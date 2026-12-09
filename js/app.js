import * as API from './api.js?v=v34-radio-search-fix';
import { RadioPlayer } from './audio.js?v=v33-lockscreen-resume-fix';
import { Storage } from './storage.js';
import { Auth } from './auth.js?v=v34-radio-search-fix';

// --- MAINTENANCE & ADMIN LOGIC ---
const maint = {
    overlay: document.getElementById('maintenance-overlay'),
    btnBypass: document.getElementById('btn-admin-bypass'),

    init() {
        this.check();

        // Listen for changes from other tabs
        window.addEventListener('storage', (e) => {
            if (e.key === 'MAINTENANCE_MODE') {
                this.check();
            }
        });

        // 1. LOCAL POLLING REMOVED to save battery
        // 2. REMOTE POLLING REMOVED to save battery
        // Maintenance is now checked on init() and before starting any playback.

        // Listen for Auth changes
        window.addEventListener('auth-changed', () => {
            this.check();
            updateAdminUI();
        });

        // Secret Bypass
        if (this.btnBypass) {
            this.btnBypass.addEventListener('click', () => {
                this.overlay.classList.add('hidden');
                Auth.showOverlay();
            });
        }
    },

    check() {
        const isMaint = localStorage.getItem('MAINTENANCE_MODE') === 'true';
        const user = Auth.user;

        // Admin Bypass Logic
        const isAdmin = user && (user.isAdmin === true || (user.name && user.name.toLowerCase().includes('hjalmar')));

        if (isMaint) {
            if (isAdmin) {
                // Admin allowed: Hide Overlay but show Indicator
                this.overlay.classList.add('hidden');
                this.showAdminIndicator(true);
            } else if (!user) {
                // User NOT logged in: Hide Maintenance Overlay so they can Login
                this.overlay.classList.add('hidden');
                this.showAdminIndicator(false);
            } else {
                // User IS logged in but NOT Admin: Block Access
                this.overlay.classList.remove('hidden');
                this.showAdminIndicator(false);

                // Ensure video plays
                const vid = document.getElementById('maintenance-video');
                if (vid && vid.paused) vid.play().catch(e => console.log(e));
            }
        } else {
            this.overlay.classList.add('hidden');
            this.showAdminIndicator(false);
        }
    },

    showAdminIndicator(show) {
        let indicator = document.getElementById('admin-mode-indicator');
        if (show) {
            if (!indicator) {
                indicator = document.createElement('div');
                indicator.id = 'admin-mode-indicator';
                indicator.className = 'admin-badge';
                indicator.innerHTML = '<span class="material-icons-round" style="font-size:14px">lock_open</span> MODO MANTENIMIENTO (ADMIN)';
                document.body.appendChild(indicator);
            }
        } else {
            if (indicator) indicator.remove();
        }
    }
};

function updateAdminUI() {
    // Add Toggle Button to Sidebar if Admin
    const user = Auth.user;

    // Robust check: Check isAdmin boolean OR name 'Hjalmar'
    const isAdmin = user && (user.isAdmin === true || (user.name && user.name.toLowerCase().includes('hjalmar')));

    // Always try to find the existing button to remove it if not admin
    // Always try to find the existing button
    const btn = document.getElementById('btn-maint-toggle');

    if (isAdmin) {
        if (btn) {
            btn.classList.remove('hidden'); // Show it

            // Re-apply listener logic ensuring no duplicates
            btn.onclick = async () => {
                const current = localStorage.getItem('MAINTENANCE_MODE') === 'true';
                const newState = !current;

                // Optimistic Local Update
                localStorage.setItem('MAINTENANCE_MODE', newState);
                maint.check();
                updateAdminUI();

                // Send to Server
                const success = await API.setMaintenanceStatus(newState);
                if (!success) {
                    console.error("Failed to sync maintenance status with server");
                    alert("Error al sincronizar con el servidor. El cambio es solo local.");
                }
            };

            // Update State Visually (Simple Icon Style)
            const isMaint = localStorage.getItem('MAINTENANCE_MODE') === 'true';

            if (isMaint) {
                // Active (ON)
                btn.innerHTML = '<span class="material-icons-round">warning</span>';
                btn.style.color = '#ff0055'; // Red for Warning
                btn.title = "DESACTIVAR MANTENIMIENTO";
            } else {
                // Inactive (OFF)
                btn.innerHTML = '<span class="material-icons-round">build</span>';
                btn.style.color = 'var(--accent)'; // Normal Accent
                btn.title = "ACTIVAR MANTENIMIENTO";
            }

            // Clean up visual overrides to ensure transparency
            btn.className = 'btn-icon'; // Reset class to basic
            btn.style.background = 'transparent';
            btn.style.border = 'none';
            btn.style.boxShadow = 'none';
            btn.style.marginTop = '';
            btn.style.order = '';
            btn.classList.remove('hidden'); // Ensure visible
        }

    } else {
        if (btn) btn.classList.add('hidden'); // Hide if not admin
    }
}



// --- State ---
const state = {
    selectedCountry: null,
    selectedCity: null,
    stations: [],
    trends: [], // Cache for trends
    currentStation: null,
    currentView: 'explore', // 'explore', 'trends', 'favorites'
    isFiltersVisible: false // for mobile
};

// --- DOM Elements ---
// --- DOM Elements ---
const el = {
    countrySelect: document.getElementById('country-select'),
    btnFavCountry: document.getElementById('btn-fav-country'),
    citySelect: document.getElementById('city-select'),
    btnFavCity: document.getElementById('btn-fav-city'),
    cityGroup: document.getElementById('city-group'),
    stationsGrid: document.getElementById('stations-grid'),
    favoritesGrid: document.getElementById('favorites-grid'),
    trendsGrid: document.getElementById('trends-grid'),
    loader: document.getElementById('stations-loader'),
    searchInput: document.getElementById('station-search'),
    totalStations: document.getElementById('count-stations'),
    gridTitle: document.getElementById('grid-title'),
    searchWrap: document.querySelector('.search-capsule, .search-wrap'),

    // Views
    viewExplore: document.getElementById('view-explore'),
    viewFavorites: document.getElementById('view-favorites'),
    viewTrends: document.getElementById('view-trends'),
    viewRecents: document.getElementById('view-history'),
    filtersPanel: document.getElementById('filters-panel'),

    // Layout
    contentWrapper: document.querySelector('.content-wrapper'), // To help mobile layout if needed

    // Nav Items (using querySelector with attribute for mobile/sidebar consistency)
    navExplore: document.querySelector('[data-view="explore"]'),
    navFavorites: document.querySelector('[data-view="favorites"]'),
    navTrends: document.querySelector('[data-view="trends"]'),
    navRecents: document.querySelector('[data-view="history"]'),
    navFilterToggle: document.getElementById('btn-mobile-filters'), // The 'Filtros' tab

    // Player
    playerStationName: document.getElementById('player-station-name'),
    playerStatus: document.getElementById('player-status'),
    playerLogo: document.getElementById('player-logo'),
    btnPlay: document.getElementById('btn-play-toggle'),
    btnPrev: document.getElementById('btn-prev'),
    btnNext: document.getElementById('btn-next'),
    btnSleep: document.getElementById('btn-sleep'),
    btnPlayerWhatsapp: document.getElementById('btn-player-whatsapp'),
    playIcon: document.getElementById('play-icon'),
    volumeSlider: document.getElementById('volume-slider'),

    // Sidebar specifically
    btnViewRecents: document.getElementById('btn-view-recents'),

    // Modals
    timerModal: document.getElementById('modal-sleep'),
    btnCloseTimer: document.getElementById('btn-close-sleep'),
    timerOptions: document.querySelectorAll('.btn-sleep-opt'),

    // Visualizer & Visual Effects
    visualizerCanvas: document.getElementById('visualizer-canvas'),
    btnCloseFilters: document.getElementById('btn-close-filters')
};

// --- Player Instance ---
const player = new RadioPlayer();

// --- Initialization ---
async function init() {
    Auth.init(); // Initialize Auth System
    maint.init(); // Initialize Maintenance System
    updateAdminUI(); // Check if admin UI needed
    setTimeout(updateAdminUI, 1000); // Fail-safe re-check for DOM/Auth timing
    applyTheme(Storage.getTheme()); // Apply saved theme

    setupEventListeners();
    setupPlayerCallbacks();

    // Init Visualizer
    if (typeof player.startVisualizer === 'function') {
        player.startVisualizer(el.visualizerCanvas);
    }

    // Load Countries (with one automatic retry if Radio-Browser has a brief 503 outage)
    showLoader(true);
    let countries = await API.getCountries();
    if (!countries || countries.length === 0) {
        await new Promise(r => setTimeout(r, 2500));
        countries = await API.getCountries();
    }
    populateSelect(el.countrySelect, countries.map(c => c.name), "Selecciona...", 'country');
    showLoader(false);

    // Smart default: Automatically load Peru / Lima (or user's saved choice)
    const targetCountry = localStorage.getItem('georadio_selected_country') || 'Peru';
    const targetCity = localStorage.getItem('georadio_selected_city') || 'Lima';

    const matchedCountryObj = countries.find(c => {
        const cLower = c.name.toLowerCase();
        const tLower = targetCountry.toLowerCase();
        return cLower === tLower ||
               (tLower.includes('united states') && cLower.includes('united states')) ||
               (tLower.includes('usa') && cLower.includes('united states')) ||
               (tLower.includes('peru') && cLower.includes('peru'));
    }) || countries.find(c => c.name.toLowerCase().includes('peru')) || countries[0];

    if (matchedCountryObj) {
        const matchedCountry = matchedCountryObj.name;
        el.countrySelect.value = matchedCountry;
        state.selectedCountry = matchedCountry;
        updateFavCountryButton(matchedCountry);

        const cities = await API.getCities(matchedCountry);
        populateSelect(el.citySelect, cities.map(c => c.name), `Todas las ciudades (${cities.length})`, 'city', matchedCountry);
        el.citySelect.disabled = false;
        el.cityGroup.classList.remove('disabled');

        const matchedCityObj = cities.find(c => normalizeText(c.name) === normalizeText(targetCity)) ||
                              cities.find(c => normalizeText(c.name) === 'lima') ||
                              cities[0];

        if (matchedCityObj) {
            const matchedCity = matchedCityObj.name;
            el.citySelect.value = matchedCity;
            state.selectedCity = matchedCity;
            updateFavCityButton(matchedCity);
            await loadStations(matchedCountry, matchedCity);
        } else {
            await loadStations(matchedCountry, '');
        }
    } else {
        // Emergency fallback if Radio-Browser is temporarily unreachable on cold start
        state.selectedCountry = targetCountry;
        state.selectedCity = targetCity;
        await loadStations(targetCountry, targetCity);
    }
}

// --- Web Haptics Engine (Pilar 2) ---
function triggerHaptic(type = 'light') {
    if (!('vibrate' in navigator)) return;
    try {
        if (type === 'light') navigator.vibrate(8);
        else if (type === 'medium') navigator.vibrate(16);
        else if (type === 'success') navigator.vibrate([10, 30, 15]);
        else if (type === 'toggle') navigator.vibrate([6, 20, 8]);
    } catch (e) { }
}

// --- Quick Instant Search Engine (Collapsible Apple Capsule + Live Global Fallback) ---
let _searchDebounceTimer = null;
let _searchRequestSeq = 0;

function runStationSearch(rawVal) {
    const val = (rawVal || '').trim();
    const term = normalizeText(val);
    const btnClear = document.getElementById('btn-search-clear');
    if (btnClear) btnClear.classList.toggle('hidden', val.length === 0);

    if (_searchDebounceTimer) {
        clearTimeout(_searchDebounceTimer);
        _searchDebounceTimer = null;
    }
    const seq = ++_searchRequestSeq;

    if (state.currentView === 'explore') {
        const localStations = state.stations || [];
        const localFiltered = term
            ? localStations.filter(s =>
                normalizeText(s.name).includes(term) ||
                normalizeText(s.tags).includes(term) ||
                normalizeText(s.state).includes(term)
            )
            : localStations;

        renderStationsList(el.stationsGrid, localFiltered);
        const countPill = document.getElementById('station-count-pill');
        if (countPill) countPill.textContent = `${localFiltered.length} frecuencias`;

        // Also query Radio-Browser API (country + global) when user types >= 2 chars
        if (val.length >= 2 && typeof API.searchStations === 'function') {
            _searchDebounceTimer = setTimeout(async () => {
                try {
                    const remoteResults = await API.searchStations(val, state.selectedCountry, 120);
                    if (seq !== _searchRequestSeq || state.currentView !== 'explore') return;

                    const seen = new Set();
                    const merged = [];
                    for (const st of [...localFiltered, ...remoteResults]) {
                        const key = st.stationuuid || `${normalizeText(st.name)}|${st.url_resolved || st.url || ''}`;
                        if (!seen.has(key)) {
                            seen.add(key);
                            merged.push(st);
                        }
                    }
                    renderStationsList(el.stationsGrid, merged);
                    if (countPill) countPill.textContent = `${merged.length} frecuencias`;
                } catch (err) {
                    console.warn('Live search fallback skipped:', err);
                }
            }, 320);
        }
    } else if (state.currentView === 'favorites') {
        const favs = Storage.getFavoriteStations();
        const filtered = term
            ? favs.filter(s => normalizeText(s.name).includes(term) || normalizeText(s.tags).includes(term))
            : favs;
        renderStationsList(el.favoritesGrid, filtered, true);
    } else if (state.currentView === 'trends') {
        if (!state.trends) return;
        const filtered = term
            ? state.trends.filter(s => normalizeText(s.name).includes(term) || normalizeText(s.tags).includes(term))
            : state.trends;
        renderStationsList(el.trendsGrid, filtered);
    }
}

function setupQuickSearch() {
    const btnReveal = document.getElementById('btn-search-reveal');
    const capsule = document.getElementById('apple-search-capsule');
    const input = document.getElementById('quick-search-input');
    const btnClear = document.getElementById('btn-search-clear');
    if (!input) return;

    if (btnReveal && capsule) {
        btnReveal.addEventListener('click', () => {
            triggerHaptic('light');
            const isHidden = capsule.classList.toggle('hidden');
            btnReveal.classList.toggle('active', !isHidden);
            if (!isHidden) {
                input.focus();
            } else {
                input.value = '';
                if (el.searchInput) el.searchInput.value = '';
                if (btnClear) btnClear.classList.add('hidden');
                runStationSearch('');
            }
        });
    }

    input.addEventListener('input', (e) => {
        const val = e.target.value;
        runStationSearch(val);
        if (el.searchInput && el.searchInput.value !== val) {
            el.searchInput.value = val;
        }
    });

    if (btnClear) {
        btnClear.addEventListener('click', () => {
            triggerHaptic('light');
            input.value = '';
            btnClear.classList.add('hidden');
            if (el.searchInput) el.searchInput.value = '';
            runStationSearch('');
            input.focus();
        });
    }

    if (el.searchInput) {
        el.searchInput.addEventListener('input', (e) => {
            if (input && input.value !== e.target.value) {
                input.value = e.target.value;
                if (btnClear) btnClear.classList.toggle('hidden', e.target.value.trim().length === 0);
            }
        });
    }
}

// --- Apple Music Dial FM Horizontal Shelf ---
function renderDialShelf(stations) {
    const container = document.getElementById('dial-horizontal-shelf');
    if (!container || !stations || stations.length === 0) return;

    // Filter and sort by numerical FM frequency
    const dialStations = stations.map(s => {
        const freqStr = extractFrequency(s.name);
        const match = freqStr.match(/(\d{2,3}(?:\.\d)?)/);
        const mhz = match ? parseFloat(match[1]) : 0;
        return { station: s, freqStr, mhz };
    }).filter(item => item.mhz >= 87 && item.mhz <= 108)
      .sort((a, b) => a.mhz - b.mhz);

    // Deduplicate by frequency (take one prominent station per frequency)
    const seen = new Set();
    const uniqueStations = [];
    for (const item of dialStations) {
        const key = item.mhz.toFixed(1);
        if (!seen.has(key)) {
            seen.add(key);
            uniqueStations.push(item);
        }
    }

    // If no stations have frequencies in name, fallback to first 12 stations
    const displayList = uniqueStations.length >= 3 ? uniqueStations : stations.slice(0, 12).map((s, idx) => ({
        station: s,
        freqStr: `DIAL 0${idx + 1}`,
        mhz: idx
    }));

    container.innerHTML = '';
    displayList.forEach(({ station, freqStr }) => {
        const isPlaying = state.currentStation && state.currentStation.stationuuid === station.stationuuid && player.isPlaying;
        const card = document.createElement('div');
        card.className = `dial-station-card ${isPlaying ? 'playing' : ''}`;
        card.dataset.stationuuid = station.stationuuid;

        const logoUrl = station.favicon || 'https://ui-avatars.com/api/?name=FM&background=181824&color=fff';
        const genre = (station.tags || 'Variado').split(',')[0].trim().toUpperCase();

        // Avoid repeating frequency in name if it's already displayed in the top badge
        let cleanDialName = station.name;
        if (freqStr && freqStr.includes('FM')) {
            cleanDialName = cleanDialName.replace(new RegExp(freqStr.replace('.', '\\.'), 'gi'), '')
                                         .replace(/\s*-\s*$/, '')
                                         .replace(/\(\s*\)/g, '')
                                         .trim();
        }
        if (!cleanDialName) cleanDialName = station.name;

        card.innerHTML = `
            <div class="dial-freq-pill">
                <span class="dial-mini-eq">
                    <span class="d-eq-bar b1"></span>
                    <span class="d-eq-bar b2"></span>
                    <span class="d-eq-bar b3"></span>
                </span>
                <span>${freqStr}</span>
            </div>
            <div class="dial-art-wrap">
                <img src="${logoUrl}" class="dial-logo" alt="${cleanDialName}" onerror="this.src='https://ui-avatars.com/api/?name=FM&background=181824&color=fff'">
            </div>
            <div class="dial-name" title="${cleanDialName}">${cleanDialName}</div>
            <div class="dial-genre">${genre}</div>
        `;

        card.addEventListener('click', () => {
            triggerHaptic('medium');
            if (state.currentStation && state.currentStation.stationuuid === station.stationuuid) {
                player.toggle();
            } else {
                playStation(station);
            }
            updateSpotlight(station);
            document.querySelectorAll('.dial-station-card').forEach(c => c.classList.remove('playing'));
            card.classList.add('playing');
        });

        container.appendChild(card);
    });
}

// --- Spotlight Hero Gesture Engine (Pilar 2: Swipe Navigation) ---
function setupSpotlightGestures() {
    const spot = document.getElementById('station-spotlight');
    if (!spot) return;

    let touchStartX = 0;
    let touchStartY = 0;
    let touchDeltaX = 0;
    let isSwiping = false;

    spot.addEventListener('touchstart', (e) => {
        if (e.target.closest('button')) return;
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
        touchDeltaX = 0;
        isSwiping = true;
    }, { passive: true });

    spot.addEventListener('touchmove', (e) => {
        if (!isSwiping) return;
        const currentX = e.touches[0].clientX;
        const currentY = e.touches[0].clientY;
        touchDeltaX = currentX - touchStartX;
        const deltaY = currentY - touchStartY;

        // If vertical scroll is dominating, cancel horizontal swipe
        if (Math.abs(deltaY) > Math.abs(touchDeltaX)) {
            return;
        }

        // Tactile elastic resistance while swiping
        if (Math.abs(touchDeltaX) < 140) {
            spot.style.transform = `translateX(${touchDeltaX * 0.28}px)`;
        }
    }, { passive: true });

    spot.addEventListener('touchend', () => {
        if (!isSwiping) return;
        isSwiping = false;

        spot.style.transition = 'transform 0.28s cubic-bezier(0.16, 1, 0.3, 1)';
        spot.style.transform = '';
        setTimeout(() => { spot.style.transition = ''; }, 300);

        if (touchDeltaX < -50) {
            // Swipe Left -> Next Station
            triggerHaptic('medium');
            playNextStation();
        } else if (touchDeltaX > 50) {
            // Swipe Right -> Prev Station
            triggerHaptic('medium');
            playPreviousStation();
        }
    });
}

// --- Event Listeners ---
function setupEventListeners() {
    // Quick Search (Pilar 1) & Spotlight Gestures (Pilar 2)
    setupQuickSearch();
    setupSpotlightGestures();

    // Country Change
    el.countrySelect.addEventListener('change', async (e) => {
        const country = e.target.value;
        if (!country) return;
        state.selectedCountry = country;
        state.selectedCity = '';
        localStorage.setItem('georadio_selected_country', country);
        localStorage.removeItem('georadio_selected_city');

        // Ensure we are in Explore mode
        if (state.currentView !== 'explore') {
            switchView('explore');
        }

        updateFavCountryButton(country);
        updateFavCityButton(null);

        // Immediately execute loadStations for the selected country!
        showLoader(true);
        loadStations(country, '');

        // Populate cities asynchronously
        el.citySelect.innerHTML = '<option value="">Cargando ciudades...</option>';
        el.citySelect.disabled = true;
        el.cityGroup.classList.add('disabled');

        try {
            const cities = await API.getCities(country);
            populateSelect(el.citySelect, cities.map(c => c.name), `Todas las ciudades (${cities.length})`, 'city', country);
            el.citySelect.disabled = false;
            el.cityGroup.classList.remove('disabled');
        } catch (err) {
            console.error('Error loading cities:', err);
            el.citySelect.innerHTML = '<option value="">Todas las ciudades</option>';
            el.citySelect.disabled = false;
        }

        if (el.searchInput) el.searchInput.value = '';
        const quickInput = document.getElementById('quick-search-input');
        if (quickInput) quickInput.value = '';
        toggleSearch(true);
    });

    // City Change
    el.citySelect.addEventListener('change', async (e) => {
        const city = e.target.value;
        state.selectedCity = city;
        if (city) {
            localStorage.setItem('georadio_selected_city', city);
            updateFavCityButton(city);
        } else {
            localStorage.removeItem('georadio_selected_city');
            updateFavCityButton(null);
        }

        if (state.currentView !== 'explore') {
            switchView('explore');
        }

        if (window.innerWidth <= 768) {
            toggleFilters(false);
        }

        loadStations(state.selectedCountry, city);
    });

    // Search Filter
    if (el.searchInput) {
        el.searchInput.addEventListener('input', (e) => {
            runStationSearch(e.target.value);
        });
    }

    // Player Transport Controls
    if (el.btnPlay) el.btnPlay.addEventListener('click', () => { triggerHaptic('medium'); player.toggle(); });
    if (el.btnPrev) el.btnPrev.addEventListener('click', () => { triggerHaptic('light'); playPreviousStation(); });
    if (el.btnNext) el.btnNext.addEventListener('click', () => { triggerHaptic('light'); playNextStation(); });

    // Volume Slider & Mute Toggle
    if (el.volumeSlider) {
        const savedVol = Storage.getVolume();
        el.volumeSlider.value = savedVol;
        player.setVolume(savedVol); // Initialize volume on load
        
        el.volumeSlider.addEventListener('input', (e) => {
            const vol = parseFloat(e.target.value);
            player.setVolume(vol);
            Storage.setVolume(vol);
            updateVolumeIcon(vol);
        });

        const volIcon = document.querySelector('.volume-control .material-icons-round');
        if (volIcon) {
            volIcon.style.cursor = 'pointer';
            let unmutedVol = savedVol || 0.8;
            volIcon.addEventListener('click', () => {
                const current = parseFloat(el.volumeSlider.value);
                if (current > 0) {
                    unmutedVol = current;
                    el.volumeSlider.value = 0;
                    player.setVolume(0);
                    updateVolumeIcon(0);
                } else {
                    el.volumeSlider.value = unmutedVol;
                    player.setVolume(unmutedVol);
                    updateVolumeIcon(unmutedVol);
                }
            });
        }
    }

    // Apple Music Visual Genre Tiles & Collapsible Toggle
    setupGenreTiles();
    setupGenreToggle();

    // VisionOS Spatial Header Navigation & Mobile Navigation
    document.querySelectorAll('.spatial-view-btn, .sidebar-nav-item, .mobile-nav .nav-item').forEach(item => {
        const view = item.dataset.view;
        if (view && view !== 'filters') {
            item.addEventListener('click', () => {
                switchView(view);
                if (window.innerWidth <= 768) toggleFilters(false);
            });
        }
    });

    // Tuner Toggle Button in Header
    const btnTuner = document.getElementById('btn-tuner-toggle');
    if (btnTuner) {
        btnTuner.addEventListener('click', () => {
            toggleFilters();
        });
    }

    if (el.navFilterToggle) el.navFilterToggle.addEventListener('click', () => toggleFilters());
    if (el.btnCloseFilters) el.btnCloseFilters.addEventListener('click', () => toggleFilters(false));

    // Popular World Destinations Shortcuts in Sintonizador Sheet
    document.querySelectorAll('.chip-pop-country').forEach(chip => {
        chip.addEventListener('click', async () => {
            const rawCountry = chip.dataset.country;
            const rawCity = chip.dataset.city;
            triggerHaptic('medium');
            toggleFilters(false);

            // Match against actual dropdown option values (e.g. "United States" -> "The United States Of America")
            const countryOptions = Array.from(el.countrySelect.options).map(o => o.value).filter(Boolean);
            const rawCountryNorm = normalizeText(rawCountry);
            const matchedCountry = countryOptions.find(opt => normalizeText(opt) === rawCountryNorm) ||
                                   countryOptions.find(opt => normalizeText(opt).includes(rawCountryNorm)) ||
                                   rawCountry;

            el.countrySelect.value = matchedCountry;
            state.selectedCountry = matchedCountry;
            localStorage.setItem('georadio_selected_country', matchedCountry);
            updateFavCountryButton(matchedCountry);

            showLoader(true);
            const cities = await API.getCities(matchedCountry);
            populateSelect(el.citySelect, cities.map(c => c.name), `Todas las ciudades (${cities.length})`, 'city', matchedCountry);

            const rawCityNorm = normalizeText(rawCity);
            const matchedCityObj = cities.find(c => normalizeText(c.name) === rawCityNorm) ||
                                   cities.find(c => normalizeText(c.name).includes(rawCityNorm));
            const finalCity = matchedCityObj ? matchedCityObj.name : rawCity;

            el.citySelect.value = matchedCityObj ? matchedCityObj.name : '';
            state.selectedCity = finalCity;
            localStorage.setItem('georadio_selected_city', finalCity);
            updateFavCityButton(finalCity);
            el.citySelect.disabled = false;
            el.cityGroup.classList.remove('disabled');

            if (state.currentView !== 'explore') {
                switchView('explore');
            }
            await loadStations(matchedCountry, finalCity);
        });
    });

    // Apple Bottom Sheet Backdrop Click to Dismiss
    const sheetBackdrop = document.getElementById('sheet-backdrop');
    if (sheetBackdrop) {
        sheetBackdrop.addEventListener('click', () => toggleFilters(false));
    }

    // Studio View Mode Toggle (Grid vs List Hi-Fi)
    setupViewModeToggle();

    // Dismiss Player Floating Dock
    const btnDismiss = document.getElementById('btn-player-dismiss');
    if (btnDismiss) {
        btnDismiss.addEventListener('click', (e) => {
            e.stopPropagation();
            const island = document.getElementById('dynamic-island-wrapper');
            if (island) island.classList.remove('active');
        });
    }

    // Fav Country Click
    if (el.btnFavCountry) {
        el.btnFavCountry.addEventListener('click', () => {
            const country = el.countrySelect.value;
            if (!country) return;

            const added = Storage.toggleFavoriteCountry(country);
            updateFavCountryButton(country);
        });
    }

    // Fav City Click
    if (el.btnFavCity) {
        el.btnFavCity.addEventListener('click', () => {
            const city = el.citySelect.value;
            const country = state.selectedCountry;
            if (!city || !country) return;

            Storage.toggleFavoriteCity({ name: city, country: country });
            updateFavCityButton(city);
        });
    }

    // --- Timer Logic ---
    if (el.btnSleep && el.timerModal && el.btnCloseTimer) {
        el.btnSleep.addEventListener('click', () => {
            el.timerModal.classList.remove('hidden');
        });

        el.btnCloseTimer.addEventListener('click', () => {
            el.timerModal.classList.add('hidden');
        });

        el.timerOptions.forEach(btn => {
            btn.addEventListener('click', () => {
                const mins = parseInt(btn.dataset.min);
                if (mins === 0) {
                    player.cancelSleepTimer();
                    el.btnSleep.classList.remove('active');
                } else {
                    player.startSleepTimer(mins);
                    el.btnSleep.classList.add('active');
                }
                el.timerModal.classList.add('hidden');
            });
        });
    }
}

// New Sidebar Buttons
if (el.btnViewRecents) {
    el.btnViewRecents.addEventListener('click', () => {
        switchView('history');
        toggleFilters(false);
    });
}

// Themes logic
const toggleTheme = () => {
    const currentCheck = Storage.getTheme();
    const themes = ['cyan', 'purple', 'gold', 'neon_green'];
    let idx = themes.indexOf(currentCheck);
    idx = (idx + 1) % themes.length;
    const newTheme = themes[idx];
    applyTheme(newTheme);
    Storage.setTheme(newTheme);
};

if (el.btnThemeToggle) {
    el.btnThemeToggle.addEventListener('click', toggleTheme);
}

const btnThemeMobile = document.getElementById('btn-theme-toggle-mobile');
if (btnThemeMobile) {
    btnThemeMobile.addEventListener('click', toggleTheme);
}

// Zen Mode Toggle
const btnZenMode = document.getElementById('btn-zen-mode');
if (btnZenMode) {
    btnZenMode.addEventListener('click', () => {
        document.body.classList.toggle('immersive-mode');
    });
}

// Logout
const btnLogout = document.getElementById('btn-logout');
if (btnLogout) {
    btnLogout.addEventListener('click', () => {
        Auth.logout();
        toggleFilters(false); // Close drawer
    });
}

// --- Volume Icon Helper ---
function updateVolumeIcon(vol) {
    const icon = document.querySelector('.volume-control .material-icons-round');
    if (!icon) return;
    if (vol === 0) icon.textContent = 'volume_off';
    else if (vol < 0.4) icon.textContent = 'volume_down';
    else icon.textContent = 'volume_up';
}

// --- Prev / Next Track Transport ---
function playPreviousStation() {
    if (!state.stations || state.stations.length === 0 || !state.currentStation) return;
    const currentIndex = state.stations.findIndex(s => s.stationuuid === state.currentStation.stationuuid);
    const prevIndex = (currentIndex - 1 + state.stations.length) % state.stations.length;
    playStation(state.stations[prevIndex]);
}

function playNextStation() {
    if (!state.stations || state.stations.length === 0 || !state.currentStation) return;
    const currentIndex = state.stations.findIndex(s => s.stationuuid === state.currentStation.stationuuid);
    const nextIndex = (currentIndex + 1) % state.stations.length;
    playStation(state.stations[nextIndex]);
}

// MediaSession Background Lock-Screen Track Handlers
if ('mediaSession' in navigator) {
    try {
        navigator.mediaSession.setActionHandler('previoustrack', () => playPreviousStation());
        navigator.mediaSession.setActionHandler('nexttrack', () => playNextStation());
    } catch (_) {}
}

// --- Apple Music Intelligent Hybrid Genre Section (Strip or Grid) ---
function setupGenreToggle() {
    const btnToggle = document.getElementById('btn-toggle-genres');
    const tilesContainer = document.getElementById('apple-genre-tiles');
    const stripContainer = document.getElementById('genre-compact-strip');
    if (!btnToggle || !tilesContainer) return;

    const setMode = (isGrid) => {
        tilesContainer.classList.toggle('collapsed', !isGrid);
        if (stripContainer) stripContainer.classList.toggle('hidden-strip', isGrid);
        btnToggle.classList.toggle('active', isGrid);
        
        const textEl = btnToggle.querySelector('.toggle-text');
        const iconEl = btnToggle.querySelector('.toggle-icon');
        if (textEl) textEl.textContent = isGrid ? 'Modo Compacto' : 'Ver Cuadrícula (8)';
        if (iconEl) iconEl.textContent = isGrid ? 'view_carousel' : 'grid_view';
        
        localStorage.setItem('georadio_genres_grid_mode', isGrid ? 'true' : 'false');
    };

    btnToggle.addEventListener('click', () => {
        triggerHaptic('light');
        const isCurrentlyGrid = !tilesContainer.classList.contains('collapsed');
        setMode(!isCurrentlyGrid);
    });

    // Default on mobile: compact mode (false). On desktop: grid mode (true) unless saved
    const saved = localStorage.getItem('georadio_genres_grid_mode');
    const defaultGrid = window.innerWidth > 768;
    setMode(saved !== null ? saved === 'true' : defaultGrid);
}

// --- Apple Music Visual Genre Tiles & Compact Chips ---
function setupGenreTiles() {
    const allItems = document.querySelectorAll('.genre-tile, .genre-chip');
    allItems.forEach(item => {
        item.addEventListener('click', () => {
            triggerHaptic('light');
            const genreVal = item.dataset.genre || '';
            
            // Sync active state across all chips and tiles
            document.querySelectorAll('.genre-tile, .genre-chip').forEach(el => {
                el.classList.toggle('active', (el.dataset.genre || '') === genreVal);
            });

            const genre = normalizeText(genreVal);
            updateAmbientColor(genreVal);
            filterByGenre(genre);

            const titleEl = document.getElementById('grid-title');
            if (titleEl) {
                const label = item.querySelector('.genre-tile-name, span:not(.genre-badge):not(.chip-icon)')?.textContent;
                titleEl.textContent = genre ? label : 'Todas las Emisoras';
            }
        });
    });
}

function resetGenreChips() {
    document.querySelectorAll('.genre-tile, .genre-chip').forEach(el => {
        el.classList.toggle('active', !(el.dataset.genre || ''));
    });
    const titleEl = document.getElementById('grid-title');
    if (titleEl) titleEl.textContent = 'Todas las Emisoras';
}

function filterByGenre(genre) {
    if (!state.stations) return;
    
    if (!genre) {
        renderStationsList(el.stationsGrid, state.stations);
        const countPill = document.getElementById('station-count-pill');
        if (countPill) countPill.textContent = `${state.stations.length} frecuencias`;
        return;
    }

    const filtered = state.stations.filter(s => {
        const tags = normalizeText(s.tags);
        const name = normalizeText(s.name);
        return tags.includes(genre) || name.includes(genre);
    });

    renderStationsList(el.stationsGrid, filtered);
    const countPill = document.getElementById('station-count-pill');
    if (countPill) countPill.textContent = `${filtered.length} frecuencias`;
}

// --- Reactive Ambient Color System ---
function updateAmbientColor(genreOrTags) {
    const root = document.documentElement;
    const t = (genreOrTags || '').toLowerCase();
    
    if (t.includes('salsa') || t.includes('tropical') || t.includes('cumbia')) {
        root.style.setProperty('--ambient-1', '#f43f5e'); // Warm Rose
        root.style.setProperty('--ambient-2', '#f59e0b'); // Amber Gold
        root.style.setProperty('--ambient-3', '#ec4899'); // Magenta
    } else if (t.includes('rock') || t.includes('metal') || t.includes('classic')) {
        root.style.setProperty('--ambient-1', '#38bdf8'); // Sky Ice
        root.style.setProperty('--ambient-2', '#6366f1'); // Indigo
        root.style.setProperty('--ambient-3', '#a855f7'); // Violet
    } else if (t.includes('balada') || t.includes('romant') || t.includes('love')) {
        root.style.setProperty('--ambient-1', '#fb7185'); // Soft Rose
        root.style.setProperty('--ambient-2', '#c084fc'); // Lavender
        root.style.setProperty('--ambient-3', '#f472b6'); // Pink
    } else if (t.includes('pop') || t.includes('dance') || t.includes('urban') || t.includes('reggaeton')) {
        root.style.setProperty('--ambient-1', '#8b5cf6'); // Violet
        root.style.setProperty('--ambient-2', '#06b6d4'); // Cyan
        root.style.setProperty('--ambient-3', '#ec4899'); // Fuchsia
    } else if (t.includes('news') || t.includes('noticia') || t.includes('deporte') || t.includes('talk')) {
        root.style.setProperty('--ambient-1', '#10b981'); // Emerald
        root.style.setProperty('--ambient-2', '#38bdf8'); // Cyan
        root.style.setProperty('--ambient-3', '#059669'); // Deep Green
    } else {
        root.style.setProperty('--ambient-1', '#ec4899');
        root.style.setProperty('--ambient-2', '#38bdf8');
        root.style.setProperty('--ambient-3', '#8b5cf6');
    }
}

// --- Hero Spotlight Banner ---
function updateSpotlight(station) {
    const spotlightSection = document.getElementById('station-spotlight');
    if (!spotlightSection) return;

    if (!station) {
        spotlightSection.style.display = 'none';
        return;
    }
    spotlightSection.style.display = 'block';

    // Shift ambient lighting reactively to this station's genre
    updateAmbientColor(station.tags || station.name);

    const img = document.getElementById('spotlight-img');
    const blurBg = document.getElementById('spotlight-blur-bg');
    const title = document.getElementById('spotlight-title');
    const tag = document.getElementById('spotlight-tag');
    const loc = document.getElementById('spotlight-location');
    const desc = document.getElementById('spotlight-desc');
    const btnPlay = document.getElementById('btn-spotlight-play');
    const btnFav = document.getElementById('btn-spotlight-fav');

    const logo = station.favicon || `https://ui-avatars.com/api/?name=${encodeURIComponent(station.name)}&background=181824&color=fff`;
    if (img) img.src = logo;
    if (blurBg) blurBg.style.backgroundImage = `url('${logo}')`;
    if (title) title.textContent = station.name;

    const tagsArr = station.tags ? station.tags.split(',').map(t => t.trim()).filter(Boolean) : [];
    const formattedTag = tagsArr.length > 0 ? (tagsArr[0].charAt(0).toUpperCase() + tagsArr[0].slice(1).toLowerCase()) : 'EN DIRECTO';
    if (tag) tag.textContent = formattedTag;

    if (desc) {
        desc.textContent = `Transmisión digital en directo sin pérdidas`;
    }

    if (btnPlay) {
        const isThisPlaying = state.currentStation && state.currentStation.stationuuid === station.stationuuid && player.isPlaying;
        btnPlay.innerHTML = `<span class="material-icons-round">${isThisPlaying ? 'pause' : 'play_arrow'}</span>`;
        btnPlay.onclick = () => {
            triggerHaptic('medium');
            if (state.currentStation && state.currentStation.stationuuid === station.stationuuid) {
                player.toggle();
            } else {
                playStation(station);
            }
        };
    }

    if (btnFav) {
        const isFav = Storage.isFavoriteStation(station.stationuuid);
        btnFav.className = `btn-spotlight-fav ${isFav ? 'active' : ''}`;
        btnFav.querySelector('span').textContent = isFav ? 'favorite' : 'favorite_border';
        btnFav.onclick = () => {
            triggerHaptic('success');
            const added = Storage.toggleFavoriteStation(station);
            btnFav.className = `btn-spotlight-fav ${added ? 'active' : ''}`;
            btnFav.querySelector('span').textContent = added ? 'favorite' : 'favorite_border';
            renderCurrentView();
        };
    }
}

// --- Logic ---
async function loadStations(country, city) {
    if (el.gridTitle) el.gridTitle.textContent = 'Emisoras';
    const subtitle = document.getElementById('grid-subtitle');
    if (subtitle) subtitle.textContent = `Señales transmitiendo en vivo con audio digital sin pérdidas`;

    // Update Header Location Chip
    const locChip = document.getElementById('current-location-chip');
    if (locChip) {
        const displayLoc = city && country ? `${city.toUpperCase()}, ${country.toUpperCase()}` : (country ? country.toUpperCase() : 'MUNDIAL');
        locChip.textContent = displayLoc;
        const btnTuner = document.getElementById('btn-tuner-toggle');
        if (btnTuner) {
            btnTuner.setAttribute('title', `${city ? city + ', ' : ''}${country} (Toca para sintonizar el mundo)`);
        }
    }

    showLoader(true);

    const stations = await API.getStations(country, city);
    state.stations = stations;

    if (el.totalStations) el.totalStations.textContent = stations.length;
    const countPill = document.getElementById('station-count-pill');
    if (countPill) countPill.textContent = `${stations.length} frecuencias`;
    const genreAllBadge = document.getElementById('genre-badge-all');
    if (genreAllBadge) genreAllBadge.textContent = stations.length;
    const genreCompactBadge = document.getElementById('genre-badge-compact');
    if (genreCompactBadge) genreCompactBadge.textContent = stations.length;

    // Render Apple Music Dial FM Shelf
    renderDialShelf(stations);

    // Pick top editorial featured station for spotlight banner
    if (stations && stations.length > 0) {
        const featured = stations.find(s => {
            const n = s.name.toLowerCase();
            return n.includes('radiomar') || n.includes('mágica') || n.includes('ritmo') || n.includes('mega') || n.includes('inolvidable');
        }) || stations[0];
        updateSpotlight(featured);
    } else {
        updateSpotlight(null);
    }

    resetGenreChips();
    renderCurrentView();
    showLoader(false);
    toggleSearch(true);
}

async function loadTrends() {
    showLoader(true);
    let trends = [];
    let title = 'Top Global';

    if (state.selectedCountry) {
        title = `Top 10 en ${state.selectedCountry}`;
        trends = await API.getTopCountryStations(state.selectedCountry, 10);

        if (!trends || trends.length === 0) {
            title = `Top Global (Sin datos para ${state.selectedCountry})`;
            trends = await API.getTopStations(50);
        }
    } else {
        title = 'Top Global Satelital';
        trends = await API.getTopStations(50);
    }

    el.gridTitle.textContent = title;
    const subtitle = document.getElementById('grid-subtitle');
    if (subtitle) subtitle.textContent = 'Las estaciones con mayor audiencia satelital del momento';

    state.trends = trends;
    renderStationsList(el.trendsGrid, trends);
    showLoader(false);
}

function switchView(viewName) {
    state.currentView = viewName;
    const isMobile = window.innerWidth <= 768;

    // Update Nav UI (both Desktop Spatial Nav and Mobile Bottom Nav)
    document.querySelectorAll('.spatial-view-btn, .sidebar-nav-item, .mobile-nav .nav-item').forEach(item => {
        item.classList.toggle('active', item.dataset.view === viewName);
    });

    // Default hiding
    if (el.viewExplore) el.viewExplore.classList.add('hidden');
    if (el.viewFavorites) el.viewFavorites.classList.add('hidden');
    if (el.viewTrends) el.viewTrends.classList.add('hidden');
    if (el.viewRecents) el.viewRecents.classList.add('hidden');

    const spotlightSection = document.getElementById('station-spotlight');

    // Update Content UI & Logic
    if (viewName === 'explore' && el.viewExplore) {
        el.viewExplore.classList.remove('hidden');
        if (spotlightSection && state.stations && state.stations.length > 0) {
            spotlightSection.style.display = 'block';
        }

        if (state.selectedCity) {
            el.gridTitle.textContent = 'Emisoras';
        } else {
            el.gridTitle.innerHTML = 'Explora el <span class="highlight">Mundo</span>';
        }

        if (state.stations && state.stations.length > 0) {
            const term = el.searchInput ? el.searchInput.value : '';
            if (term) {
                const filtered = state.stations.filter(s => normalizeText(s.name).includes(normalizeText(term)) || normalizeText(s.tags).includes(normalizeText(term)));
                renderStationsList(el.stationsGrid, filtered);
            } else {
                renderStationsList(el.stationsGrid, state.stations);
            }
            toggleSearch(true);
        } else {
            renderStationsList(el.stationsGrid, []);
            toggleSearch(false);
        }
    } else if (viewName === 'favorites') {
        if (el.viewFavorites) el.viewFavorites.classList.remove('hidden');
        if (el.gridTitle) el.gridTitle.innerHTML = 'Mis <span class="highlight">Favoritos</span>';
        const subtitle = document.getElementById('grid-subtitle');
        if (subtitle) subtitle.textContent = 'Tus estaciones preferidas guardadas localmente';
        loadFavorites();
    } else if (viewName === 'trends') {
        if (el.viewTrends) el.viewTrends.classList.remove('hidden');
        loadTrends();
    } else if (viewName === 'history') { 
        if (el.viewRecents) el.viewRecents.classList.remove('hidden');
        if (el.gridTitle) el.gridTitle.innerHTML = 'Historial <span class="highlight">Reciente</span>';
        const subtitle = document.getElementById('grid-subtitle');
        if (subtitle) subtitle.textContent = 'Últimas frecuencias que has sintonizado';
        loadRecents();
    }

    if (isMobile) {
        toggleFilters(false);
    }
}

function loadFavorites() {
    const favs = Storage.getFavoriteStations();
    renderStationsList(el.favoritesGrid, favs, true);
    if (el.totalStations) el.totalStations.textContent = favs.length;
}

function loadRecents() {
    const recents = Storage.getRecents();
    renderStationsList(el.recentsGrid, recents);
    if (el.totalStations) el.totalStations.textContent = recents.length;
}

function toggleFilters(forceState) {
    const newState = forceState !== undefined ? forceState : !state.isFiltersVisible;
    state.isFiltersVisible = newState;
    const isMobile = window.innerWidth <= 768;
    const backdrop = document.getElementById('sheet-backdrop');

    if (newState) {
        triggerHaptic('medium');
        el.filtersPanel.classList.add('active');
        if (backdrop && isMobile) {
            backdrop.classList.remove('hidden');
            requestAnimationFrame(() => backdrop.classList.add('active'));
        }
        if (el.navFilterToggle) el.navFilterToggle.classList.add('active');
    } else {
        triggerHaptic('light');
        el.filtersPanel.classList.remove('active');
        if (backdrop) {
            backdrop.classList.remove('active');
            setTimeout(() => { if (!state.isFiltersVisible) backdrop.classList.add('hidden'); }, 320);
        }
        if (el.navFilterToggle) el.navFilterToggle.classList.remove('active');
    }
}

function renderCurrentView() {
    if (state.currentView === 'explore') {
        renderStationsList(el.stationsGrid, state.stations);
    } else if (state.currentView === 'favorites') {
        loadFavorites();
    } else if (state.currentView === 'trends') {
        loadTrends();
    } else if (state.currentView === 'history') {
        loadRecents();
    }
}

// --- Frequency & Station Name Formatters (Hi-Fi Broadcast) ---
function extractFrequency(name) {
    if (!name) return 'FM LIVE';
    const match = name.match(/(\d{2,3}(?:\.\d)?)\s*(?:FM|AM|MHz)?/i);
    if (match) {
        const val = parseFloat(match[1]);
        if (val >= 50 && val <= 108) {
            return `${match[1]} FM`;
        } else if (val >= 500 && val <= 1700) {
            return `${match[1]} AM`;
        }
    }
    return 'FM STEREO';
}

function formatCleanStationName(name) {
    if (!name) return '';
    return name
        .replace(/\(FMLima\)|\(New York\)|\(Lima\)/gi, '')
        .trim();
}

// --- Dual View Mode Controller (Grid vs List Hi-Fi) ---
function setupViewModeToggle() {
    const btnGrid = document.getElementById('btn-view-grid');
    const btnList = document.getElementById('btn-view-list');
    const grids = document.querySelectorAll('.stations-grid');

    const setMode = (mode) => {
        state.viewMode = mode;
        localStorage.setItem('georadio_view_mode', mode);

        if (btnGrid) btnGrid.classList.toggle('active', mode === 'grid');
        if (btnList) btnList.classList.toggle('active', mode === 'list');

        grids.forEach(g => {
            g.classList.toggle('list-view', mode === 'list');
        });
    };

    if (btnGrid) btnGrid.addEventListener('click', () => { triggerHaptic('toggle'); setMode('grid'); });
    if (btnList) btnList.addEventListener('click', () => { triggerHaptic('toggle'); setMode('list'); });

    const savedMode = localStorage.getItem('georadio_view_mode') || 'grid';
    setMode(savedMode);
}

function renderStationsList(container, stations, isFavView = false) {
    if (!container) return;
    container.innerHTML = '';

    if (!stations || stations.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <span class="material-icons-round">${isFavView ? 'favorite_border' : 'sensors_off'}</span>
                <p>${isFavView ? 'Aún no tienes emisoras en favoritos.' : 'No se encontraron frecuencias en esta sintonía.'}</p>
            </div>
        `;
        return;
    }

    // Sync view mode (grid vs list)
    const currentMode = state.viewMode || localStorage.getItem('georadio_view_mode') || 'grid';
    container.classList.toggle('list-view', currentMode === 'list');

    stations.forEach((station, index) => {
        const card = document.createElement('div');
        const isPlayingThis = state.currentStation && state.currentStation.stationuuid === station.stationuuid && player.isPlaying;
        card.className = `station-card ${isPlayingThis ? 'playing' : ''}`;
        card.dataset.id = station.stationuuid;

        const isFav = Storage.isFavoriteStation(station.stationuuid);
        const logoUrl = station.favicon || '';
        const freq = extractFrequency(station.name);
        const cleanName = formatCleanStationName(station.name);
        const tagsClean = station.tags 
            ? station.tags.split(',').slice(0, 2).map(t => t.trim()).filter(Boolean).join(' • ') 
            : 'AUDIO DIGITAL';
        const indexStr = String(index + 1).padStart(2, '0');

        card.innerHTML = `
            <div class="card-top-bar">
                <div class="card-telemetry">
                    <span class="card-index-badge">${indexStr}</span>
                    <div class="card-status-pill ${isPlayingThis ? 'active' : ''}">
                        <span class="dot-live"></span>
                        <span class="status-txt">${isPlayingThis ? 'ON AIR' : freq}</span>
                    </div>
                </div>
                <div class="card-actions-row">
                    <button class="btn-card-action btn-fav ${isFav ? 'active' : ''}" data-id="${station.stationuuid}" title="${isFav ? 'Quitar de favoritos' : 'Guardar favorito'}">
                        <span class="material-icons-round">${isFav ? 'favorite' : 'favorite_border'}</span>
                    </button>
                </div>
            </div>

            <div class="card-art-box">
                <div class="card-art-canvas">
                    <img src="${logoUrl}" class="station-logo" onerror="this.src='https://ui-avatars.com/api/?name=${encodeURIComponent(cleanName)}&background=141420&color=fff'" alt="${cleanName}">
                    <div class="card-play-overlay">
                        <span class="material-icons-round">${isPlayingThis ? 'pause' : 'play_arrow'}</span>
                    </div>
                </div>
            </div>

            <div class="card-details">
                <div class="card-title-row">
                    <h3 class="station-name" title="${station.name}">${cleanName}</h3>
                    <div class="card-mini-eq ${isPlayingThis ? 'active' : ''}">
                        <span></span><span></span><span></span>
                    </div>
                </div>
                <div class="card-meta-sub">
                    <span class="station-tags">${tagsClean}</span>
                    <span class="station-freq-dot">•</span>
                    <span class="station-freq-badge">${freq}</span>
                </div>
            </div>

            <button class="btn-list-play" title="${isPlayingThis ? 'Pausar' : 'Reproducir'}">
                <span class="material-icons-round">${isPlayingThis ? 'pause' : 'play_arrow'}</span>
            </button>
        `;

        // Click on card plays
        card.addEventListener('click', (e) => {
            if (e.target.closest('.btn-fav') || e.target.closest('.btn-whatsapp')) return;
            triggerHaptic('light');
            if (state.currentStation && state.currentStation.stationuuid === station.stationuuid) {
                player.toggle();
            } else {
                playStation(station);
            }
        });

        // Click on heart
        const btnFav = card.querySelector('.btn-fav');
        btnFav.addEventListener('click', (e) => {
            e.stopPropagation();
            triggerHaptic('success');
            const added = Storage.toggleFavoriteStation(station);

            if (added) {
                btnFav.classList.add('active');
                btnFav.querySelector('span').textContent = 'favorite';
            } else {
                btnFav.classList.remove('active');
                btnFav.querySelector('span').textContent = 'favorite_border';
                if (isFavView) {
                    card.remove();
                    if (container.children.length === 0) renderStationsList(container, [], true);
                }
            }
            
            // Sync spotlight favorite button if this station is currently showcased
            const spotFav = document.getElementById('btn-spotlight-fav');
            if (spotFav && state.currentStation && state.currentStation.stationuuid === station.stationuuid) {
                spotFav.className = `btn-spotlight-fav ${added ? 'active' : ''}`;
                spotFav.querySelector('span').textContent = added ? 'favorite' : 'favorite_border';
            }
        });

        container.appendChild(card);
    });
}

async function playStation(station) {
    const isMaint = localStorage.getItem('MAINTENANCE_MODE') === 'true';
    if (isMaint) {
        maint.check();
        if (!document.getElementById('maintenance-overlay').classList.contains('hidden')) return;
    }

    state.currentStation = station;

    // Expand player bar
    const island = document.getElementById('dynamic-island-wrapper');
    if (island) island.classList.add('active');
    const playerBar = document.getElementById('player-bar');
    if (playerBar) playerBar.classList.add('active');

    // Update UI with null guards
    if (el.playerStationName) el.playerStationName.textContent = station.name;
    if (el.playerStatus) {
        el.playerStatus.textContent = "Conectando señal...";
        el.playerStatus.style.color = "var(--primary-accent)";
    }

    if (el.playerLogo) {
        if (station.favicon) {
            el.playerLogo.innerHTML = `<img src="${station.favicon}" style="width:100%; height:100%; border-radius:12px; object-fit:cover;" onerror="this.parentElement.innerHTML='<span class=\\'material-icons-round\\'>radio</span>'">`;
        } else {
            el.playerLogo.innerHTML = `<span class="material-icons-round">radio</span>`;
        }
    }

    // Enable Transport Controls
    if (el.btnPlay) el.btnPlay.disabled = false;
    if (el.btnPrev) el.btnPrev.disabled = false;
    if (el.btnNext) el.btnNext.disabled = false;

    // Update WhatsApp Button in Player
    if (el.btnPlayerWhatsapp) {
        if (station.whatsapp) {
            el.btnPlayerWhatsapp.style.display = '';
            el.btnPlayerWhatsapp.onclick = () => window.open(`https://wa.me/${station.whatsapp}`, '_blank');
        } else {
            el.btnPlayerWhatsapp.style.display = 'none';
            el.btnPlayerWhatsapp.onclick = null;
        }
    }

    // Sync Spotlight with active playing station
    updateSpotlight(station);

    // Update playing indicator on cards
    document.querySelectorAll('.station-card').forEach(c => {
        c.classList.toggle('playing', c.dataset.id === station.stationuuid);
        const icon = c.querySelector('.card-play-overlay .material-icons-round');
        if (icon) icon.textContent = c.dataset.id === station.stationuuid ? 'pause' : 'play_arrow';
    });

    // Play
    try {
        Storage.addRecent(station);
    } catch(e) { }

    if (typeof player.setMetadata === 'function') {
        player.setMetadata(station);
    }

    let finalUrl = station.url_resolved || station.url;
    if (finalUrl && finalUrl.startsWith('http://')) {
        finalUrl = finalUrl.replace('http://', 'https://');
    }
    player.play(finalUrl);
    Auth.stopIdleTimer();
}

// --- Player Callbacks ---
function setupPlayerCallbacks() {
    player.onPlay = () => {
        const island = document.getElementById('dynamic-island-wrapper');
        if (island) island.classList.add('active');
        if (el.playerStatus) { 
            el.playerStatus.textContent = "En Directo • Hi-Fi"; 
            el.playerStatus.style.color = "#10b981"; 
        }
        if (el.playIcon) el.playIcon.textContent = "pause";
        if (el.btnPlay) el.btnPlay.classList.add('playing');

        const spotSection = document.getElementById('station-spotlight');
        if (spotSection) spotSection.classList.add('playing');

        // Update cards and spotlight
        if (state.currentStation) {
            updateSpotlight(state.currentStation);
            document.querySelectorAll('.station-card').forEach(c => {
                const isThis = c.dataset.id === state.currentStation.stationuuid;
                c.classList.toggle('playing', isThis);
                const icon = c.querySelector('.card-play-overlay .material-icons-round');
                if (icon) icon.textContent = isThis ? 'pause' : 'play_arrow';
                const listPlayIcon = c.querySelector('.btn-list-play .material-icons-round');
                if (listPlayIcon) listPlayIcon.textContent = isThis ? 'pause' : 'play_arrow';
                const statusPill = c.querySelector('.card-status-pill');
                if (statusPill) statusPill.classList.toggle('active', isThis);
                const statusTxt = c.querySelector('.status-txt');
                if (statusTxt) statusTxt.textContent = isThis ? 'ON AIR' : 'LIVE';
                const miniEq = c.querySelector('.card-mini-eq');
                if (miniEq) miniEq.classList.toggle('active', isThis);
            });

            // Update Dial FM shelf cards
            document.querySelectorAll('.dial-station-card').forEach(dc => {
                dc.classList.toggle('playing', dc.dataset.stationuuid === state.currentStation.stationuuid);
            });
        }
    };

    player.onPause = () => {
        if (el.playerStatus) { 
            el.playerStatus.textContent = "Pausado"; 
            el.playerStatus.style.color = "var(--text-muted)"; 
        }
        if (el.playIcon) el.playIcon.textContent = "play_arrow";
        if (el.btnPlay) el.btnPlay.classList.remove('playing');

        const spotSection = document.getElementById('station-spotlight');
        if (spotSection) spotSection.classList.remove('playing');

        document.querySelectorAll('.dial-station-card').forEach(dc => dc.classList.remove('playing'));

        if (state.currentStation) {
            updateSpotlight(state.currentStation);
            document.querySelectorAll('.station-card').forEach(c => {
                c.classList.remove('playing');
                const icon = c.querySelector('.card-play-overlay .material-icons-round');
                if (icon) icon.textContent = 'play_arrow';
                const listPlayIcon = c.querySelector('.btn-list-play .material-icons-round');
                if (listPlayIcon) listPlayIcon.textContent = 'play_arrow';
                const statusPill = c.querySelector('.card-status-pill');
                if (statusPill) statusPill.classList.remove('active');
                const statusTxt = c.querySelector('.status-txt');
                if (statusTxt) statusTxt.textContent = 'LIVE';
                const miniEq = c.querySelector('.card-mini-eq');
                if (miniEq) miniEq.classList.remove('active');
            });
        }
        Auth.startIdleTimer();
    };

    player.onError = () => {
        if (el.playerStatus) { 
            el.playerStatus.textContent = "Error de señal satelital"; 
            el.playerStatus.style.color = "var(--accent-coral)"; 
        }
        if (el.playIcon) el.playIcon.textContent = "error_outline";
        Auth.startIdleTimer();
    };

    player.onLoadStart = () => {
        if (el.playerStatus) el.playerStatus.textContent = "Sincronizando buffer...";
        Auth.stopIdleTimer();
    };

    player.onTimerEnd = () => {
        if (el.playerStatus) { 
            el.playerStatus.textContent = "Zzz... (Temporizador)"; 
            el.playerStatus.style.color = "var(--secondary)"; 
        }
        if (el.btnSleep) el.btnSleep.classList.remove('active');
        Auth.startIdleTimer();
    };
}

// --- Helpers ---
function populateSelect(selectElement, items, defaultText = "Selecciona...", mode = null, context = null) {
    const isOptional = mode === 'city';
    selectElement.innerHTML = `<option value="" ${isOptional ? '' : 'disabled'} selected>${defaultText}</option>`;
    let unique = [...new Set(items)];

    if (mode === 'country') {
        const favs = Storage.getFavoriteCountries();
        unique.sort((a, b) => {
            const isFavA = favs.includes(a);
            const isFavB = favs.includes(b);
            if (isFavA && !isFavB) return -1;
            if (!isFavA && isFavB) return 1;
            return a.localeCompare(b);
        });
    } else if (mode === 'city' && context) {
        // Sort favorite cities to top
        const allFavs = Storage.getFavoriteCities(); // [{name, country}, ...]
        // Filter favs for this country
        const countryFavs = allFavs.filter(f => f.country === context).map(f => f.name);

        unique.sort((a, b) => {
            const isFavA = countryFavs.includes(a);
            const isFavB = countryFavs.includes(b);
            if (isFavA && !isFavB) return -1;
            if (!isFavA && isFavB) return 1;
            return a.localeCompare(b);
        });
    } else {
        unique.sort();
    }

    unique.forEach(item => {
        const option = document.createElement('option');
        option.value = item;

        let label = item;
        if (mode === 'country' && Storage.isFavoriteCountry(item)) label = '⭐ ' + item;
        if (mode === 'city' && context && Storage.isFavoriteCity(item, context)) label = '⭐ ' + item;

        option.textContent = label;
        selectElement.appendChild(option);
    });
}

function showLoader(show) {
    if (el.loader) {
        if (show) {
            el.loader.classList.remove('hidden');
        } else {
            el.loader.classList.add('hidden');
        }
    }
}

function toggleSearch(enable) {
    if (enable) {
        if (el.searchWrap) el.searchWrap.classList.remove('disabled');
        if (el.searchInput) el.searchInput.disabled = false;
    } else {
        if (el.searchWrap) el.searchWrap.classList.add('disabled');
        if (el.searchInput) el.searchInput.disabled = true;
    }
}

function normalizeText(text) {
    if (!text) return '';
    return text.toString()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim();
}


function updateFavCountryButton(countryName) {
    if (!el.btnFavCountry) return;

    // Show button only if country selected
    if (!countryName) {
        el.btnFavCountry.classList.add('hidden');
        return;
    }
    el.btnFavCountry.classList.remove('hidden');

    const isFav = Storage.isFavoriteCountry(countryName);
    const icon = el.btnFavCountry.querySelector('span');

    if (isFav) {
        el.btnFavCountry.classList.add('active');
        icon.textContent = 'star';
    } else {
        el.btnFavCountry.classList.remove('active');
        icon.textContent = 'star_border';
    }
}

function updateFavCityButton(cityName) {
    if (!el.btnFavCity) return;

    if (!cityName || !state.selectedCountry) {
        el.btnFavCity.classList.add('hidden');
        return;
    }
    el.btnFavCity.classList.remove('hidden');

    const isFav = Storage.isFavoriteCity(cityName, state.selectedCountry);
    const icon = el.btnFavCity.querySelector('span');

    if (isFav) {
        el.btnFavCity.classList.add('active');
        icon.textContent = 'star';
    } else {
        el.btnFavCity.classList.remove('active');
        icon.textContent = 'star_border';
    }
}

// --- Themes ---
function applyTheme(themeName) {
    const root = document.documentElement;
    const themes = {
        cyan: { primary: '#00f3ff', secondary: '#bc13fe', accent: '#ff0055' },
        purple: { primary: '#d946ef', secondary: '#8b5cf6', accent: '#06b6d4' },
        gold: { primary: '#fbbf24', secondary: '#f59e0b', accent: '#ea580c' },
        neon_green: { primary: '#39ff14', secondary: '#ccff00', accent: '#ff00cc' }
    };

    const t = themes[themeName] || themes['cyan'];
    root.style.setProperty('--primary', t.primary);
    root.style.setProperty('--secondary', t.secondary);
    root.style.setProperty('--accent', t.accent);
}

// Start
init();
