// Player-level ad-skipper safety net for SSAI or un-stripped ad formats
import { configRead } from '../config.js';
import { onPlayer } from '../utils/Player.js';

const SKIP_BUTTON_SELECTORS = [
    '.ytp-ad-skip-button',
    '.ytp-skip-ad-button',
    '.ytp-ad-skip-button-modern',
    '.ytp-ad-skip-button-slot button',
    // No "i" flag: engines without it reject the whole selector list
    '[class*="skip-ad"] button',
    '[class*="ad-skip"] button'
].join(', ');

export function isAdCurrentlyPlaying(player) {
    if (!player) return false;
    try {
        if (typeof player.getAdState === 'function' && player.getAdState() === 1) {
            return true;
        }
    } catch (_) {}
    const cls = player.classList;
    if (cls && typeof cls.contains === 'function') {
        if (cls.contains('ad-showing') || cls.contains('ad-interrupting')) {
            return true;
        }
    }
    return false;
}

export function createAdSkipper(deps) {
    const getPlayer = deps.getPlayer;
    const getVideo = deps.getVideo;
    const querySelector = deps.querySelector || (() => null);
    const isEnabled = deps.isEnabled || (() => true);

    let savedMuted = null;
    let activeAd = false;

    function restoreMuteIfNeeded(video) {
        if (savedMuted !== null && video) {
            try {
                video.muted = savedMuted;
            } catch (_) {}
        }
        savedMuted = null;
        activeAd = false;
    }

    function tick() {
        const player = getPlayer ? getPlayer() : null;
        const video = getVideo ? getVideo() : null;

        if (!isEnabled()) {
            if (activeAd) restoreMuteIfNeeded(video);
            return false;
        }

        if (!isAdCurrentlyPlaying(player)) {
            if (activeAd) restoreMuteIfNeeded(video);
            return false;
        }

        if (!activeAd) {
            activeAd = true;
            if (video && typeof video.muted === 'boolean') {
                savedMuted = video.muted;
                video.muted = true;
            }
        }

        let skipped = false;
        try {
            if (player && typeof player.skipAd === 'function') {
                player.skipAd();
                skipped = true;
            }
        } catch (_) {}

        try {
            const skipBtn = querySelector(SKIP_BUTTON_SELECTORS);
            if (skipBtn && typeof skipBtn.click === 'function') {
                skipBtn.click();
                skipped = true;
            }
        } catch (_) {}

        if (video && Number.isFinite(video.duration) && video.duration > 0) {
            const remaining = video.duration - (Number.isFinite(video.currentTime) ? video.currentTime : 0);
            if (remaining > 0.25) {
                try {
                    video.currentTime = video.duration;
                    skipped = true;
                } catch (_) {}
            }
        }

        return skipped || activeAd;
    }

    return {
        tick,
        reset() {
            restoreMuteIfNeeded(getVideo ? getVideo() : null);
        }
    };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    let currentPlayer = null;
    const skipper = createAdSkipper({
        getPlayer: () => currentPlayer,
        getVideo: () => document.querySelector('video'),
        querySelector: (sel) => document.querySelector(sel),
        isEnabled: () => Boolean(configRead('enableAdBlock'))
    });

    const bindVideo = () => {
        const video = document.querySelector('video');
        if (!video || video.__ttxAdSkipperBound) return;
        video.__ttxAdSkipperBound = true;
        video.addEventListener('timeupdate', () => skipper.tick());
        video.addEventListener('playing', () => skipper.tick());
        video.addEventListener('durationchange', () => skipper.tick());
    };

    onPlayer((player) => {
        currentPlayer = player;
        player.addEventListener('onStateChange', () => skipper.tick());
        try {
            player.addEventListener('onAdStart', () => skipper.tick());
        } catch (_) {}
        bindVideo();
        skipper.tick();
    });

    window.addEventListener('hashchange', () => {
        bindVideo();
        skipper.reset();
    });
}
