// Suppress Samsung Tizen built-in screensaver during active video playback (#630)
import { configRead, configChangeEmitter } from '../config.js';
import { onPlayer } from '../utils/Player.js';

export function createScreensaverController(getWebApis, isEnabledFn) {
    let lastDisabled = null;

    function applyState(shouldDisable) {
        if (lastDisabled === shouldDisable) return false;
        const webapis = getWebApis ? getWebApis() : null;
        const appcommon = webapis?.appcommon;
        if (!appcommon || typeof appcommon.setScreenSaver !== 'function') return false;

        const states = appcommon.AppCommonScreenSaverState || {
            SCREEN_SAVER_OFF: 0,
            SCREEN_SAVER_ON: 1
        };

        try {
            let failed = false;
            appcommon.setScreenSaver(
                shouldDisable ? states.SCREEN_SAVER_OFF : states.SCREEN_SAVER_ON,
                () => { lastDisabled = shouldDisable; },
                () => { failed = true; lastDisabled = null; }
            );
            if (failed) return false;
            lastDisabled = shouldDisable;
            return true;
        } catch (_) {
            lastDisabled = null;
            return false;
        }
    }

    return {
        onPlaybackState(isPlaying) {
            if (!isEnabledFn || !isEnabledFn()) {
                return applyState(false);
            }
            return applyState(Boolean(isPlaying));
        },
        restore() {
            return applyState(false);
        }
    };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const controller = createScreensaverController(
        () => window.webapis,
        () => configRead('enableScreensaverSuppression')
    );

    onPlayer((player) => {
        player.addEventListener('onStateChange', () => {
            const hash = typeof location !== 'undefined' ? location.hash : '';
            const onWatch = hash.includes('/watch') && !hash.includes('/shorts');
            const state = player.getPlayerStateObject?.();
            controller.onPlaybackState(Boolean(onWatch && state?.isPlaying));
        });
    });

    configChangeEmitter.addEventListener('configChange', (e) => {
        if (e.detail?.key === 'enableScreensaverSuppression' && !e.detail?.value) {
            controller.restore();
        }
    });

    window.addEventListener('hashchange', () => {
        if (window.location.href.indexOf('watch') === -1) {
            controller.restore();
        }
    });

    window.addEventListener('pagehide', () => controller.restore());
    window.addEventListener('beforeunload', () => controller.restore());
}
