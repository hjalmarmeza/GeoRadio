export class RadioPlayer {
    constructor() {
        this.audio = new Audio();
        this.audio.setAttribute('playsinline', '');
        this.audio.setAttribute('webkit-playsinline', '');
        this.audio.preload = 'none';
        if (this.audio.style) {
            this.audio.style.display = 'none';
        }
        // Attach hidden <audio> to DOM so iOS Safari/PWA keeps lock-screen MediaSession anchored
        if (typeof document !== 'undefined') {
            const attachAudio = () => {
                if (document.body && !this.audio.isConnected) {
                    document.body.appendChild(this.audio);
                }
            };
            if (document.body) {
                attachAudio();
            } else if (typeof document.addEventListener === 'function') {
                document.addEventListener('DOMContentLoaded', attachAudio, { once: true });
            }
        }

        this.isPlaying = false;
        this.shouldPlay = false;
        this.isInterrupted = false;
        this._isSwitchingSrc = false;
        this._pendingResumeOnVisible = false;
        this.pausedAt = 0;

        // Hooks for UI updates (to be set by app)
        this.onPlay = null;
        this.onPause = null;
        this.onError = null;
        this.onLoadStart = null;
        this.onTimerEnd = null; // New hook

        this.sleepTimerId = null;
        this.retryTimerId = null;
        this.resumeWatchdogId = null;
        this.retryCount = 0;
        this.maxRetries = 3;
        this.currentUrl = null;
        this._resumeStartTime = 0;

        this._initAudioSession();
        this._initListeners();
        this._initVisibilityRecovery();
    }

    _initAudioSession() {
        // iOS 16.4+ / Safari PWA Audio Session API for clean call & Siri interruptions
        if ('audioSession' in navigator) {
            try {
                navigator.audioSession.type = 'playback';
                navigator.audioSession.addEventListener('statechange', () => {
                    const sessionState = navigator.audioSession.state;
                    if (sessionState === 'interrupted') {
                        this.isInterrupted = true;
                        this._pendingResumeOnVisible = false;
                        this.pause();
                    } else {
                        // Both 'active' and 'inactive' mean the call/system interruption ended
                        this.isInterrupted = false;
                    }
                });
            } catch (e) {
                console.warn('AudioSession configuration skipped:', e);
            }
        }
    }

    _initVisibilityRecovery() {
        // Never pause when locking/hiding the screen — only recover if a lock-screen resume was gesture-blocked
        if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
                if ('audioSession' in navigator) {
                    try { navigator.audioSession.type = 'playback'; } catch (_) {}
                }
                this._registerMediaSessionHandlers();
                if (this._pendingResumeOnVisible && this.currentUrl && this.audio.paused && !this.isInterrupted) {
                    this._pendingResumeOnVisible = false;
                    this.resume();
                }
            }
        });
    }

    _registerMediaSessionHandlers() {
        if (!('mediaSession' in navigator)) return;
        const safeSet = (action, handler) => {
            try {
                navigator.mediaSession.setActionHandler(action, handler);
            } catch (_) {}
        };
        // Explicit non-toggling handlers prevent OS call 'pause' signals from re-triggering play()
        safeSet('play', () => this.resume());
        safeSet('pause', () => this.pause());
        // Treat OS 'stop' (call/Bluetooth interruption) as pause so src & lock-screen play stay resumable
        safeSet('stop', () => this.pause());
        // Clear seek handlers for live radio streams to avoid iOS lock-screen session quirks
        safeSet('seekto', null);
        safeSet('seekbackward', null);
        safeSet('seekforward', null);
    }

    _clearRetryTimer() {
        if (this.retryTimerId) {
            clearTimeout(this.retryTimerId);
            this.retryTimerId = null;
        }
    }

    _clearResumeWatchdog() {
        if (this.resumeWatchdogId) {
            clearTimeout(this.resumeWatchdogId);
            this.resumeWatchdogId = null;
        }
    }

    _initListeners() {
        this.audio.addEventListener('error', (e) => {
            // Ignore errors when intentionally paused, stopped, or interrupted by a call
            if (!this.shouldPlay || this.isInterrupted || !this.audio.getAttribute('src')) {
                return;
            }
            this._clearResumeWatchdog();
            console.error('Audio Error:', e);
            if (this.retryCount < this.maxRetries && this.currentUrl) {
                this.retryCount++;
                console.log(`Retrying connection... Attempt ${this.retryCount}`);
                if (this.onLoadStart) this.onLoadStart();
                this._clearRetryTimer();
                this.retryTimerId = setTimeout(() => {
                    this.retryTimerId = null;
                    if (!this.shouldPlay || this.isInterrupted) return;
                    this.play(this.currentUrl, true);
                }, 2500);
            } else {
                this._isSwitchingSrc = false;
                this.shouldPlay = false;
                this.isPlaying = false;
                if ('mediaSession' in navigator) {
                    navigator.mediaSession.playbackState = 'paused';
                }
                if (this.onError) this.onError(e);
            }
        });

        this.audio.addEventListener('playing', () => {
            this._isSwitchingSrc = false;
            this.isInterrupted = false;
            this._pendingResumeOnVisible = false;
            this.isPlaying = true;
            this.shouldPlay = true;
            this.retryCount = 0;
            this._registerMediaSessionHandlers();
            if (this.onPlay) this.onPlay();
            if (this.canvas && !this.animationId) this._animateVisualizer();
            if ('mediaSession' in navigator) {
                navigator.mediaSession.playbackState = 'playing';
            }
        });

        this.audio.addEventListener('timeupdate', () => {
            if (this.resumeWatchdogId && !this.audio.paused) {
                const currentTime = this.audio.currentTime || 0;
                if (currentTime > this._resumeStartTime + 0.2) {
                    this._clearResumeWatchdog();
                }
            }
        });

        this.audio.addEventListener('ended', () => {
            // Live streams hit EOF after playing leftover buffer if server closed socket during a call
            if (!this.shouldPlay || this.isInterrupted || !this.currentUrl) return;
            this._reconnectLive();
        });

        this.audio.addEventListener('pause', () => {
            if (this._isSwitchingSrc) return;
            this.isPlaying = false;
            this.shouldPlay = false;
            this._clearRetryTimer();
            this._clearResumeWatchdog();
            this.pausedAt = Date.now();
            if (this.onPause) this.onPause();
            if ('mediaSession' in navigator) {
                navigator.mediaSession.playbackState = 'paused';
            }
        });

        this.audio.addEventListener('waiting', () => {
            if (!this.shouldPlay) return;
            if (this.onLoadStart) this.onLoadStart();
        });

        this._registerMediaSessionHandlers();
    }

    setMetadata(station) {
        if ('mediaSession' in navigator) {
            navigator.mediaSession.metadata = new MediaMetadata({
                title: station.name || 'Emisora Desconocida',
                artist: station.tags ? station.tags.split(',')[0] : 'GeoRadio',
                album: station.country || 'Global',
                artwork: [
                    { src: station.favicon || 'https://ui-avatars.com/api/?name=' + encodeURIComponent(station.name || 'R') + '&background=00f3ff&color=000', sizes: '96x96', type: 'image/png' },
                    { src: station.favicon || 'https://ui-avatars.com/api/?name=' + encodeURIComponent(station.name || 'R') + '&background=00f3ff&color=000', sizes: '512x512', type: 'image/png' }
                ]
            });
            this._registerMediaSessionHandlers();
        }
    }

    play(url, isRetry = false) {
        if (!url) return;
        this._clearRetryTimer();
        this._clearResumeWatchdog();
        this.isInterrupted = false;
        this._pendingResumeOnVisible = false;
        this._isSwitchingSrc = true;
        this.shouldPlay = true;
        if (!isRetry) {
            this.retryCount = 0;
            this.currentUrl = url;
        }
        if ('audioSession' in navigator) {
            try { navigator.audioSession.type = 'playback'; } catch (_) {}
        }
        this.audio.src = url;
        const playPromise = this.audio.play();
        if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(e => {
                if (e && e.name === 'AbortError') return; // Expected when rapidly switching stations
                this._isSwitchingSrc = false;
                this.shouldPlay = false;
                this.isPlaying = false;
                if ('mediaSession' in navigator) {
                    navigator.mediaSession.playbackState = 'paused';
                }
                console.error("Play failed", e);
                // Don't auto-retry on play() catch, it's usually a user interaction requirement
                if (this.onError) this.onError(e);
            });
        }
    }

    pause() {
        this._isSwitchingSrc = false;
        this.shouldPlay = false;
        this._pendingResumeOnVisible = false;
        this._clearRetryTimer();
        this._clearResumeWatchdog();
        this.pausedAt = Date.now();
        if (!this.audio.paused) {
            this.audio.pause();
        } else {
            this.isPlaying = false;
            if (this.onPause) this.onPause();
        }
        if ('mediaSession' in navigator) {
            navigator.mediaSession.playbackState = 'paused';
        }
    }

    stop() {
        this._isSwitchingSrc = false;
        this.shouldPlay = false;
        this._pendingResumeOnVisible = false;
        this._clearRetryTimer();
        this._clearResumeWatchdog();
        this.pausedAt = Date.now();
        this.audio.pause();
        this.audio.removeAttribute('src');
        this.audio.load();
        this.isPlaying = false;
        if (this.onPause) this.onPause();
        if ('mediaSession' in navigator) {
            navigator.mediaSession.playbackState = 'none';
        }
    }

    _reconnectLive() {
        if (!this.currentUrl) return;
        this._clearRetryTimer();
        this._clearResumeWatchdog();
        this.isInterrupted = false;
        this._pendingResumeOnVisible = false;
        this._isSwitchingSrc = true;
        this.shouldPlay = true;

        if ('audioSession' in navigator) {
            try { navigator.audioSession.type = 'playback'; } catch (_) {}
        }

        if (this.onLoadStart) this.onLoadStart();

        if (this.audio.getAttribute('src') !== this.currentUrl) {
            this.audio.src = this.currentUrl;
        }
        this.audio.load();

        const playPromise = this.audio.play();
        if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(e => {
                if (e && e.name === 'AbortError') return;
                this._isSwitchingSrc = false;
                this.shouldPlay = false;
                this.isPlaying = false;
                if ('mediaSession' in navigator) {
                    navigator.mediaSession.playbackState = 'paused';
                }
                if (e && e.name === 'NotAllowedError') {
                    this._pendingResumeOnVisible = true;
                    if (this.onPause) this.onPause();
                    return;
                }
                console.error("Live reconnect failed", e);
                if (this.onError) this.onError(e);
            });
        }
    }

    resume() {
        if (!this.currentUrl) return;
        this._clearRetryTimer();
        this._clearResumeWatchdog();
        this.isInterrupted = false;
        this._pendingResumeOnVisible = false;

        if ('audioSession' in navigator) {
            try { navigator.audioSession.type = 'playback'; } catch (_) {}
        }

        const hasSrc = Boolean(this.audio.getAttribute('src'));
        const isDeadSource = !hasSrc || Boolean(this.audio.error) || Boolean(this.audio.ended) || this.audio.networkState === 3;

        if (isDeadSource) {
            this._reconnectLive();
            return;
        }

        // CRITICAL FOR iOS LOCK SCREEN:
        // Call audio.play() directly on the existing authorized <audio> element first (without reassigning src).
        // Reassigning src inside a lock-screen MediaSession 'play' handler can drop authorization or stall on iOS WebKit.
        this.shouldPlay = true;
        this._resumeStartTime = this.audio.currentTime || 0;
        const pausedDurationMs = this.pausedAt ? (Date.now() - this.pausedAt) : 0;

        if (pausedDurationMs > 8000) {
            this.resumeWatchdogId = setTimeout(() => {
                this.resumeWatchdogId = null;
                if (!this.shouldPlay || this.isInterrupted) return;
                const currentTime = this.audio.currentTime || 0;
                const hasProgressed = currentTime > this._resumeStartTime + 0.2;
                if (!this.isPlaying || this.audio.paused || !hasProgressed) {
                    this._reconnectLive();
                }
            }, 4500);
        }

        const playPromise = this.audio.play();
        if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(e => {
                if (e && e.name === 'AbortError') return;
                this._clearResumeWatchdog();
                if (e && e.name === 'NotAllowedError') {
                    this.shouldPlay = false;
                    this.isPlaying = false;
                    this._pendingResumeOnVisible = true;
                    if ('mediaSession' in navigator) {
                        navigator.mediaSession.playbackState = 'paused';
                    }
                    if (this.onPause) this.onPause();
                    return;
                }
                // Buffer expired or socket dead — reconnect to live edge
                this._reconnectLive();
            });
        }
    }

    toggle() {
        if (this.audio.paused) {
            this.resume();
        } else {
            this.pause();
        }
    }

    setVolume(value) {
        this.audio.volume = Math.max(0, Math.min(1, value));
    }

    /**
     * Start sleep timer
     * @param {number} minutes 
     */
    startSleepTimer(minutes) {
        this.cancelSleepTimer(); // Clear existing
        if (minutes <= 0) return;

        console.log(`Sleep timer set for ${minutes} minutes`);
        this.sleepTimerId = setTimeout(() => {
            this.pause();
            if (this.onTimerEnd) this.onTimerEnd();
        }, minutes * 60 * 1000);
    }

    cancelSleepTimer() {
        if (this.sleepTimerId) {
            clearTimeout(this.sleepTimerId);
            this.sleepTimerId = null;
        }
    }

    // --- Visualizer (Simulation) ---
    startVisualizer(canvas) {
        if (!canvas) return;
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.bars = 30; // Number of bars
        this._animateVisualizer();
    }

    _animateVisualizer() {
        const draw = () => {
            if (!this.isPlaying) {
                this.animationId = null;
                return;
            }

            this.animationId = requestAnimationFrame(draw);

            if (!this.ctx || !this.canvas) return;

            const ctx = this.ctx;
            const w = this.canvas.width;
            const h = this.canvas.height;

            ctx.clearRect(0, 0, w, h);

            const time = Date.now() / 1000;
            const centerY = h / 2;
            const lines = 8;

            ctx.globalCompositeOperation = 'screen';

            const baseColor = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim() || '#00f3ff';
            const secondaryColor = getComputedStyle(document.documentElement).getPropertyValue('--secondary').trim() || '#bc13fe';

            for (let j = 0; j < lines; j++) {
                ctx.beginPath();
                ctx.strokeStyle = j % 2 === 0 ? baseColor : secondaryColor;

                const alpha = 0.1 + (Math.sin((j / lines) * Math.PI) * 0.4);
                ctx.globalAlpha = alpha;
                ctx.lineWidth = 1.5;

                for (let x = 0; x < w; x += 5) {
                    const nx = x / w;
                    const wave1 = Math.sin(nx * 10 + time * 2 + j * 0.2);
                    const wave2 = Math.cos(nx * 20 - time * 3 + j * 0.3);
                    const wave3 = Math.sin(nx * 5 + time + j * 0.1);
                    const envelope = Math.pow(Math.sin(nx * Math.PI), 2);
                    const yOffset = (wave1 * 15 + wave2 * 10 + wave3 * 20) * envelope;

                    if (x === 0) ctx.moveTo(x, centerY + yOffset);
                    else ctx.lineTo(x, centerY + yOffset);
                }
                ctx.stroke();
            }

            ctx.globalAlpha = 1.0;
            ctx.globalCompositeOperation = 'source-over';
        };
        draw();
    }
}
