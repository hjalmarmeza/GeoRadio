import { checkMaintenanceStatus } from './api.js?v=v34-radio-search-fix';

export const Auth = {
    user: {
        name: "Hjalmar (Admin)",
        email: "admin@georadio.app",
        id: "SUPER_ADMIN",
        isAdmin: true
    },

    init() {
        // Persist default admin user locally for maintenance and technical controls
        localStorage.setItem('georadio_user', JSON.stringify(this.user));

        const portal = document.getElementById('welcome-portal');
        const btnEnter = document.getElementById('btn-enter-app');

        // Check if user already dismissed portal during this active session
        const isDismissed = sessionStorage.getItem('georadio_portal_dismissed') === '1';
        if (isDismissed && portal) {
            portal.classList.add('portal-dismiss');
            portal.style.display = 'none';
        }

        const dismissPortal = () => {
            if (!portal) return;
            if (portal.classList.contains('portal-dismiss')) return;

            // Tactile haptic feedback
            if ('vibrate' in navigator) {
                try { navigator.vibrate(12); } catch (_) {}
            }

            portal.classList.add('portal-dismiss');
            sessionStorage.setItem('georadio_portal_dismissed', '1');
            localStorage.setItem('georadio_started', '1');

            setTimeout(() => {
                portal.style.display = 'none';
            }, 480);
        };

        const handleDismiss = (e) => {
            if (e) {
                try { e.preventDefault(); e.stopPropagation(); } catch (_) {}
            }
            dismissPortal();
        };

        if (btnEnter) {
            btnEnter.addEventListener('click', handleDismiss);
            btnEnter.addEventListener('touchend', handleDismiss);
            btnEnter.addEventListener('pointerup', handleDismiss);
        }

        if (portal) {
            portal.addEventListener('click', handleDismiss);
            portal.addEventListener('touchend', (e) => {
                if (e.target === portal || e.target.closest('.welcome-stage')) {
                    handleDismiss(e);
                }
            });
        }

        // Check Maintenance overlay in background
        this.verifyMaintenanceAccess();
    },

    async verifyMaintenanceAccess() {
        try {
            const isMaint = await checkMaintenanceStatus();
            if (isMaint) {
                const isAdmin = this.user && (this.user.isAdmin === true || (this.user.name && this.user.name.toLowerCase().includes('hjalmar')));
                if (!isAdmin) {
                    const maintOverlay = document.getElementById('maintenance-overlay');
                    if (maintOverlay) maintOverlay.classList.remove('hidden');
                }
            }
        } catch (e) {
            console.log('Maintenance check skipped:', e);
        }
    },

    showOverlay() {
        const portal = document.getElementById('welcome-portal');
        if (portal) {
            portal.style.display = 'flex';
            portal.classList.remove('portal-dismiss');
            sessionStorage.removeItem('georadio_portal_dismissed');
        }
    },

    hideOverlay() {
        const portal = document.getElementById('welcome-portal');
        if (portal) {
            portal.classList.add('portal-dismiss');
            setTimeout(() => {
                portal.style.display = 'none';
            }, 450);
        }
    },

    logout() {
        this.showOverlay();
    },

    startIdleTimer() {},
    stopIdleTimer() {}
};
