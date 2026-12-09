// Verified Active Radio-Browser API Mirrors (de1, de2, and global DNS pool)
const SERVERS = [
    'https://de1.api.radio-browser.info/json',
    'https://de2.api.radio-browser.info/json',
    'https://all.api.radio-browser.info/json'
];

// Retry schedule (ms) to ride out brief 502/503 spikes on Radio-Browser's backend (~7s total window)
const RETRY_DELAYS_MS = [0, 600, 1200, 2000, 3200];

// Emergency fallback country list used ONLY if both Radio-Browser API and localStorage cache are empty
const FALLBACK_COUNTRIES = [
    'Peru', 'Spain', 'Mexico', 'Argentina', 'Colombia', 'Chile', 'Ecuador', 'Bolivia',
    'Venezuela', 'Uruguay', 'Paraguay', 'Costa Rica', 'Panama', 'Guatemala', 'Dominican Republic',
    'The United States Of America', 'Canada', 'Brazil', 'The United Kingdom Of Great Britain And Northern Ireland',
    'France', 'Germany', 'Italy', 'Portugal', 'Japan', 'Australia'
].map(name => ({ name, stationcount: 100 }));

let preferredServerIndex = 0;

// In-memory & localStorage caches to eliminate duplicate downloads and survive transient 502/503 blips
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes fresh in memory
const LS_COUNTRIES_KEY = 'georadio_api_countries_v1';
const LS_COUNTRY_INDEX_KEY = 'georadio_api_country_index_v1';
const LS_COUNTRY_PREFIX = 'georadio_api_country_v1_';
const LS_MAX_COUNTRIES = 4;

let countriesCache = null;
let countriesCacheTime = 0;
const countryStationsCache = new Map(); // normalizedCountry -> { data, timestamp }
const inFlightCountryRequests = new Map(); // normalizedCountry -> Promise<Array>
const inFlightEndpoints = new Map(); // endpoint -> Promise<Array>

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function normalizeStr(str) {
    if (!str) return '';
    return str
        .toString()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

function compactStationForStorage(st) {
    return {
        stationuuid: st.stationuuid,
        name: st.name,
        url: st.url,
        url_resolved: st.url_resolved,
        homepage: st.homepage || '',
        favicon: st.favicon || '',
        tags: st.tags || '',
        country: st.country || '',
        countrycode: st.countrycode || '',
        state: st.state || '',
        city: st.city || '',
        codec: st.codec || '',
        bitrate: st.bitrate || 0,
        clickcount: st.clickcount || 0
    };
}

function readLocalCache(key) {
    try {
        if (typeof localStorage === 'undefined') return null;
        const raw = localStorage.getItem(key);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
    } catch (_) {
        return null;
    }
}

function writeLocalCache(key, data) {
    try {
        if (typeof localStorage === 'undefined' || !Array.isArray(data) || data.length === 0) return;
        localStorage.setItem(key, JSON.stringify(data));
    } catch (_) {
        // Ignore quota errors cleanly
    }
}

function saveCountryToLocalCache(cacheKey, stations) {
    try {
        if (typeof localStorage === 'undefined' || !Array.isArray(stations) || stations.length === 0) return;
        const compact = stations.slice(0, 250).map(compactStationForStorage);
        const indexRaw = localStorage.getItem(LS_COUNTRY_INDEX_KEY);
        let index = [];
        try {
            const parsed = JSON.parse(indexRaw || '[]');
            if (Array.isArray(parsed)) index = parsed;
        } catch (_) {}

        index = [cacheKey, ...index.filter(k => k !== cacheKey)];
        while (index.length > LS_MAX_COUNTRIES) {
            const evicted = index.pop();
            try { localStorage.removeItem(LS_COUNTRY_PREFIX + evicted); } catch (_) {}
        }

        localStorage.setItem(LS_COUNTRY_PREFIX + cacheKey, JSON.stringify(compact));
        localStorage.setItem(LS_COUNTRY_INDEX_KEY, JSON.stringify(index));
    } catch (_) {
        // Ignore storage quota errors
    }
}

function deduplicateStations(stations) {
    const seen = new Set();
    const result = [];
    for (const st of stations) {
        if (!st) continue;
        const key = st.stationuuid || `${normalizeStr(st.name)}|${st.url_resolved || st.url || ''}`;
        if (!seen.has(key)) {
            seen.add(key);
            result.push(st);
        }
    }
    return result;
}

/**
 * Resilient FetchWrapper with:
 * - In-flight request deduplication (avoids concurrent bursts that trigger HTTP 503)
 * - Mirror rotation + progressive backoff (rides out brief 502/503 blips on Radio-Browser)
 * - Strict JSON array validation
 */
async function fetchWithFallback(endpoint, { requireNonEmpty = false } = {}) {
    const dedupeKey = `${endpoint}|${requireNonEmpty ? '1' : '0'}`;
    if (inFlightEndpoints.has(dedupeKey)) {
        return await inFlightEndpoints.get(dedupeKey);
    }

    const requestPromise = (async () => {
        const total = SERVERS.length;
        let lastValidEmpty = null;

        for (let attempt = 0; attempt < RETRY_DELAYS_MS.length; attempt++) {
            const waitMs = RETRY_DELAYS_MS[attempt];
            if (waitMs > 0) {
                await sleep(waitMs);
            }

            const idx = (preferredServerIndex + attempt) % total;
            const server = SERVERS[idx];
            let timeoutId = null;

            try {
                const url = `${server}${endpoint}`;
                const controller = new AbortController();
                timeoutId = setTimeout(() => controller.abort(), 12000);

                const response = await fetch(url, { signal: controller.signal });
                clearTimeout(timeoutId);
                timeoutId = null;

                if (!response.ok) {
                    console.warn(`Server ${server} returned HTTP ${response.status} (attempt ${attempt + 1}/${RETRY_DELAYS_MS.length}), retrying...`);
                    continue;
                }

                const data = await response.json();
                if (!Array.isArray(data)) {
                    console.warn(`Server ${server} returned non-array payload, trying next...`);
                    continue;
                }

                if (requireNonEmpty && data.length === 0) {
                    lastValidEmpty = data;
                    console.warn(`Server ${server} returned empty array for ${endpoint}, retrying...`);
                    continue;
                }

                preferredServerIndex = idx;
                return data;
            } catch (err) {
                if (timeoutId) clearTimeout(timeoutId);
                console.warn(`Server ${server} unreachable (${err.name || err.message}), attempt ${attempt + 1}/${RETRY_DELAYS_MS.length}...`);
                continue;
            }
        }

        if (lastValidEmpty !== null) {
            return lastValidEmpty;
        }
        console.error('All API servers failed after retries for:', endpoint);
        return [];
    })();

    inFlightEndpoints.set(dedupeKey, requestPromise);
    try {
        return await requestPromise;
    } finally {
        inFlightEndpoints.delete(dedupeKey);
    }
}

/**
 * Fetch and cache all stations for a country (up to 1000 ordered by popularity).
 * Concurrent callers (e.g. getCities + getStations) share a single in-flight request.
 * Falls back to localStorage cache if Radio-Browser is temporarily returning 502/503.
 */
async function getCountryStations(countryName) {
    if (!countryName) return [];
    const cacheKey = normalizeStr(countryName);
    const cached = countryStationsCache.get(cacheKey);
    if (cached && (Date.now() - cached.timestamp) < CACHE_TTL_MS && cached.data.length > 0) {
        return cached.data;
    }

    if (inFlightCountryRequests.has(cacheKey)) {
        return await inFlightCountryRequests.get(cacheKey);
    }

    const requestPromise = (async () => {
        const endpoint = `/stations/search?country=${encodeURIComponent(countryName)}&hidebroken=true&order=clickcount&reverse=true&limit=1000`;
        const data = await fetchWithFallback(endpoint, { requireNonEmpty: true });
        if (Array.isArray(data) && data.length > 0) {
            countryStationsCache.set(cacheKey, { data, timestamp: Date.now() });
            saveCountryToLocalCache(cacheKey, data);
            return data;
        }
        // Fallback to previously cached stations in localStorage if API is temporarily down
        const stale = readLocalCache(LS_COUNTRY_PREFIX + cacheKey);
        if (stale) {
            console.warn(`Serving cached stations for ${countryName} (${stale.length}) while API recovers.`);
            return stale;
        }
        return [];
    })();

    inFlightCountryRequests.set(cacheKey, requestPromise);
    try {
        return await requestPromise;
    } finally {
        inFlightCountryRequests.delete(cacheKey);
    }
}

export async function getCountries() {
    if (countriesCache && (Date.now() - countriesCacheTime) < CACHE_TTL_MS && countriesCache.length > 0) {
        return countriesCache;
    }
    const data = await fetchWithFallback('/countries?order=stationcount&reverse=true&limit=250', { requireNonEmpty: true });
    if (Array.isArray(data) && data.length > 0) {
        countriesCache = data;
        countriesCacheTime = Date.now();
        writeLocalCache(LS_COUNTRIES_KEY, data.map(c => ({ name: c.name, iso_3166_1: c.iso_3166_1, stationcount: c.stationcount })));
        return data;
    }
    const stale = readLocalCache(LS_COUNTRIES_KEY);
    if (stale) {
        console.warn(`Serving cached countries list (${stale.length}) while API recovers.`);
        return stale;
    }
    return FALLBACK_COUNTRIES;
}

export async function getCities(countryName) {
    if (!countryName) return [];

    // Reuse cached country stations instead of making a duplicate 1000-station download
    const stations = await getCountryStations(countryName);
    if (!stations || !Array.isArray(stations)) return [];

    const cityMap = new Map();
    stations.forEach(station => {
        let city = station.city || station.state || '';
        city = city.trim();
        const lower = normalizeStr(city);
        if (lower.startsWith('lima')) {
            city = 'Lima';
        } else if (lower.startsWith('new york')) {
            city = 'New York';
        } else if (lower === 'cdmx' || lower === 'ciudad de mexico' || lower === 'mexico city' || lower === 'distrito federal') {
            city = 'Ciudad de México';
        } else if (lower.startsWith('bogota')) {
            city = 'Bogotá';
        } else if (lower.startsWith('buenos aires')) {
            city = 'Buenos Aires';
        }
        if (city.length > 2) {
            city = city.charAt(0).toUpperCase() + city.slice(1);
            cityMap.set(city, (cityMap.get(city) || 0) + 1);
        }
    });

    const citiesArray = Array.from(cityMap.entries()).map(([name, count]) => ({
        name: name,
        stationcount: count
    }));

    return citiesArray.sort((a, b) => b.stationcount - a.stationcount);
}

// --- WHATSAPP DIRECTORY (Local Override) ---
const WHATSAPP_DIRECTORY = {
    // Format: 'Station Name': 'Phone Number' (International format without +)
    // Spain
    'Los 40 Principales': '34626196799', // LOS40 Urban
    'Kiss FM': '34606388224', // Music Box
    'Europa FM': '34682525252', // Me Pones
    'MegaStar FM': '34900100016',

    // Argentina
    'Radio Disney': '541122779430',
    'Radio Mitre': '5491130030790', // Radio Mitre Buenos Aires

    // Peru
    'Radio Moda': '51993505506',
    'RPP Noticias': '51999001800',
    'Radio RPP Noticias': '51999001800', // Exact API match
    '320f8ba3-2d7b-422c-af88-09b0b526eca5': '51999001800', // RPP UUID (Definitive)
    'Radio Exitosa': '51940800800',
    'Radio Planeta': '51943748745',
    'Ritmo Romántica': '51958938400',
    'Radio Románticas Inolvidables (FMLima)': '51938239747', // La Inolvidable
    'Boleros Inolvidables (FMLima)': '51938239747', // La Inolvidable
    'La Inolvidable': '51938239747', // Fallback for fuzzy match
    'Radiomar': '51984123251',
    'Radio Nueva Q': '51920139996',
    'Radio Mágica 88.3 FM': '51945194220', // Exact match
    'Radio Mágica': '51945194220', // Fallback
    'Radio Inca': '51958731870',
    'Radio Inca Sat': '51958731870',

    // USA
    'La Mega 97.9 FM (New York)': '12123159790',
    'La Mega 97.9': '12123159790',
    'WSKQ': '12123159790',
    'Mega 97.9': '12123159790', // WSKQ-FM New York
};

function enrichWithWhatsApp(stations) {
    return stations.map(station => {
        let wa = null;

        if (WHATSAPP_DIRECTORY[station.name]) {
            wa = WHATSAPP_DIRECTORY[station.name];
        } else if (WHATSAPP_DIRECTORY[station.stationuuid]) {
            wa = WHATSAPP_DIRECTORY[station.stationuuid];
        } else {
            const nameLow = (station.name || '').toLowerCase();
            for (const [key, num] of Object.entries(WHATSAPP_DIRECTORY)) {
                if (key.length > 30 && key.includes('-')) continue;
                if (nameLow.includes(key.toLowerCase())) {
                    wa = num;
                    break;
                }
            }
        }

        if (wa) {
            return { ...station, whatsapp: wa };
        }

        return station;
    });
}

export async function getTopStations(limit = 50) {
    const data = await fetchWithFallback(`/stations/search?hidebroken=true&order=clickcount&reverse=true&limit=${limit}`, { requireNonEmpty: true });
    return enrichWithWhatsApp(data || []);
}

// --- VERIFIED / VIP PERUVIAN STATIONS ---
export const VERIFIED_PERU_STATIONS = [
    {
        stationuuid: 'pe-crp-radiomar-1063',
        name: 'Radiomar 106.3 FM',
        url: 'https://mdstrm.com/audio/6839e261d2efddf5bfbc2d3d/icecast.audio',
        url_resolved: 'https://mdstrm.com/audio/6839e261d2efddf5bfbc2d3d/icecast.audio',
        homepage: 'https://radiomar.pe/',
        favicon: 'https://mmo.aiircdn.com/766/66390ff00cacd.png',
        tags: 'salsa, tropical, timba, musica peruana',
        country: 'Peru',
        countrycode: 'PE',
        state: 'Lima',
        city: 'Lima',
        codec: 'AAC',
        bitrate: 128,
        whatsapp: '51984123251'
    },
    {
        stationuuid: 'pe-crp-magica-883',
        name: 'Radio Mágica 88.3 FM',
        url: 'https://mdstrm.com/audio/6839e28eb3fdc597ac2e2e43/icecast.audio',
        url_resolved: 'https://mdstrm.com/audio/6839e28eb3fdc597ac2e2e43/icecast.audio',
        homepage: 'https://radiomagica.pe/',
        favicon: 'https://mmo.aiircdn.com/766/64637f9984614.png',
        tags: 'classic rock, oldies, 60s, 70s, 80s, musica en ingles',
        country: 'Peru',
        countrycode: 'PE',
        state: 'Lima',
        city: 'Lima',
        codec: 'AAC',
        bitrate: 128,
        whatsapp: '51945194220'
    },
    {
        stationuuid: 'pe-crp-ritmo-romantica-931',
        name: 'Radio Ritmo Romántica 93.1 FM',
        url: 'https://mdstrm.com/audio/6839e2376607bdf6b2fcde27/icecast.audio',
        url_resolved: 'https://mdstrm.com/audio/6839e2376607bdf6b2fcde27/icecast.audio',
        homepage: 'https://ritmoromantica.pe/',
        favicon: 'https://mmo.aiircdn.com/766/6a97035cd37a8910818.png',
        tags: 'baladas, pop latino, romantica, amor, bachata',
        country: 'Peru',
        countrycode: 'PE',
        state: 'Lima',
        city: 'Lima',
        codec: 'AAC',
        bitrate: 128,
        whatsapp: '51958938400'
    },
    {
        stationuuid: 'pe-crp-la-inolvidable-937',
        name: 'Radio La Inolvidable 93.7 FM',
        url: 'https://mdstrm.com/audio/6839e24cf4eacd81ada4e6b4/icecast.audio',
        url_resolved: 'https://mdstrm.com/audio/6839e24cf4eacd81ada4e6b4/icecast.audio',
        homepage: 'https://lainolvidable.pe/',
        favicon: 'https://mmo.aiircdn.com/766/69c18f5b26674.png',
        tags: 'baladas del recuerdo, boleros, clasicos, nueva ola, 70s, 80s',
        country: 'Peru',
        countrycode: 'PE',
        state: 'Lima',
        city: 'Lima',
        codec: 'AAC',
        bitrate: 128,
        whatsapp: '51938239747'
    }
];

// --- VERIFIED / VIP NEW YORK STATIONS ---
export const VERIFIED_NY_STATIONS = [
    {
        stationuuid: 'us-sbs-mega-979-ny',
        name: 'La Mega 97.9 FM (New York)',
        url: 'https://liveaudio.lamusica.com/NY_WSKQ_icy',
        url_resolved: 'https://liveaudio.lamusica.com/NY_WSKQ_icy',
        homepage: 'https://lamega.com/',
        favicon: 'https://cdn-radiotime-logos.tunein.com/s27457q.png',
        tags: 'salsa, merengue, reggaeton, bachata, latino, new york, wskq',
        country: 'United States',
        countrycode: 'US',
        state: 'New York',
        city: 'New York',
        codec: 'AAC',
        bitrate: 128,
        whatsapp: '12123159790'
    }
];

export async function getTopCountryStations(countryName, limit = 10) {
    const data = await getCountryStations(countryName);
    let stations = [...(data || [])];
    if (countryName && normalizeStr(countryName).includes('peru')) {
        const targetKeywords = ['radiomar', 'magica', 'ritmo romantica', 'la inolvidable', 'inolvidable'];
        stations = stations.filter(s => {
            const nameNorm = normalizeStr(s.name);
            return !targetKeywords.some(kw => nameNorm.includes(kw));
        });
        stations = [...VERIFIED_PERU_STATIONS, ...stations];
    } else if (countryName && (normalizeStr(countryName).includes('united states') || normalizeStr(countryName) === 'usa')) {
        const targetKeywords = ['wskq', 'la mega 97.9', 'mega 97.9'];
        stations = stations.filter(s => {
            const nameNorm = normalizeStr(s.name);
            return !targetKeywords.some(kw => nameNorm.includes(kw));
        });
        stations = [...VERIFIED_NY_STATIONS, ...stations];
    }
    return enrichWithWhatsApp(stations.slice(0, limit));
}

export async function getStations(countryName, cityName, limit = 500) {
    if (!countryName) return [];

    // Fetch (or reuse cached) full country catalog in a single request
    const countryStations = await getCountryStations(countryName);
    let stations = [];

    if (!cityName) {
        stations = [...countryStations];
    } else {
        const cityNorm = normalizeStr(cityName);
        const cityAliases = [cityNorm];
        if (cityNorm === 'ciudad de mexico') cityAliases.push('cdmx', 'mexico city', 'distrito federal');
        if (cityNorm === 'new york') cityAliases.push('nyc');

        // Accent-insensitive match across state, city, name, and tags from the full country catalog
        const localMatches = countryStations.filter(s => {
            const sState = normalizeStr(s.state);
            const sCity = normalizeStr(s.city);
            const sName = normalizeStr(s.name);
            const sTags = normalizeStr(s.tags);
            return cityAliases.some(alias =>
                sState.includes(alias) || sCity.includes(alias) || sName.includes(alias) || sTags.includes(alias)
            );
        });

        stations = [...localMatches];

        // Only query the dedicated state endpoint for huge countries (>900 stations where top-1000 might omit smaller cities)
        if (countryStations.length >= 900) {
            const stateEndpoint = `/stations/search?country=${encodeURIComponent(countryName)}&state=${encodeURIComponent(cityName)}&hidebroken=true&order=clickcount&reverse=true&limit=500`;
            const stateStations = await fetchWithFallback(stateEndpoint);
            if (Array.isArray(stateStations) && stateStations.length > 0) {
                stations = deduplicateStations([...stations, ...stateStations]);
            }
        }
    }

    // Curated & Verified Stations Integration
    if (normalizeStr(countryName).includes('peru')) {
        const isLima = Boolean(cityName && normalizeStr(cityName).includes('lima'));
        const isAllPeru = !cityName;
        if (isLima || isAllPeru) {
            const targetKeywords = ['radiomar', 'magica', 'ritmo romantica', 'la inolvidable', 'inolvidable'];
            stations = stations.filter(s => {
                const nameNorm = normalizeStr(s.name);
                return !targetKeywords.some(kw => nameNorm.includes(kw));
            });
            stations = [...VERIFIED_PERU_STATIONS, ...stations];
        }
    } else if (normalizeStr(countryName).includes('united states') || normalizeStr(countryName) === 'usa') {
        const isNY = Boolean(cityName && normalizeStr(cityName).includes('york'));
        const isAllUSA = !cityName;
        if (isNY || isAllUSA) {
            const targetKeywords = ['wskq', 'la mega 97.9', 'mega 97.9'];
            stations = stations.filter(s => {
                const nameNorm = normalizeStr(s.name);
                return !targetKeywords.some(kw => nameNorm.includes(kw));
            });
            stations = [...VERIFIED_NY_STATIONS, ...stations];
        }
    }

    return enrichWithWhatsApp(deduplicateStations(stations).slice(0, limit));
}

/**
 * Live search across cached country stations + Radio-Browser API (country + global).
 * Ensures users can find any station even if it lacks a city/state tag in Radio-Browser.
 */
export async function searchStations(query, countryName = '', limit = 100) {
    const q = (query || '').trim();
    if (q.length < 2) return [];
    const qNorm = normalizeStr(q);

    // 1. Instant local matches from cached country stations + VIP stations
    const localPool = [];
    if (countryName) {
        const cached = countryStationsCache.get(normalizeStr(countryName));
        if (cached && Array.isArray(cached.data)) {
            localPool.push(...cached.data);
        }
    }
    localPool.push(...VERIFIED_PERU_STATIONS, ...VERIFIED_NY_STATIONS);

    const localMatches = localPool.filter(s =>
        normalizeStr(s.name).includes(qNorm) ||
        normalizeStr(s.tags).includes(qNorm) ||
        normalizeStr(s.state).includes(qNorm)
    );

    // 2. Live API search (single query first to avoid rate-limiting; prioritizes selected country)
    let apiResults = [];
    if (countryName) {
        const countryHits = await fetchWithFallback(
            `/stations/search?name=${encodeURIComponent(q)}&country=${encodeURIComponent(countryName)}&hidebroken=true&order=clickcount&reverse=true&limit=60`
        );
        apiResults = [...countryHits];
    }
    if (apiResults.length < 15) {
        const globalHits = await fetchWithFallback(
            `/stations/search?name=${encodeURIComponent(q)}&hidebroken=true&order=clickcount&reverse=true&limit=60`
        );
        apiResults = [...apiResults, ...globalHits];
    }

    const merged = deduplicateStations([
        ...localMatches,
        ...apiResults
    ]);

    return enrichWithWhatsApp(merged.slice(0, limit));
}


// --- MAINTENANCE API ---
const GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbwMr1zDSXijKHEF2gltuLOJTGAflMjQh90Z9tiwdARk3SfCCfg8ehTyhVa1vN5bTIzb/exec";

export async function checkMaintenanceStatus() {
    try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8000); // 8s safety timeout for Google Script
        const res = await fetch(`${GOOGLE_SCRIPT_URL}?action=check_status&t=${Date.now()}`, { signal: controller.signal });
        clearTimeout(timeoutId);
        const data = await res.json();
        return data.maintenance === true;
    } catch (e) {
        console.warn("Maintenance check fail:", e);
        return false; // Fail open
    }
}

export async function setMaintenanceStatus(isAdminMode) {
    try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8000);
        const val = isAdminMode ? "TRUE" : "FALSE";
        await fetch(`${GOOGLE_SCRIPT_URL}?action=set_maintenance&value=${val}`, { 
            method: 'POST',
            signal: controller.signal 
        });
        clearTimeout(timeoutId);
        return true;
    } catch (e) {
        console.error("Maint set fail:", e);
        return false;
    }
}
