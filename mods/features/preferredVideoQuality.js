import { configRead, configChangeEmitter } from "../config.js";
import { onPlayer } from "../utils/Player.js";

const EVENTS = {
    YT_STATE_CHANGE: 'onStateChange',
    CONFIG_CHANGE: 'configChange',
};

const CONFIG_KEYS = {
    QUALITY: 'preferredVideoQuality',
};

const MAX_APPLY_RETRIES = 12;
const APPLY_RETRY_MS = 250;

function parseQualityEntry(entry) {
    const label = String(entry?.qualityLabel || '');
    const heightMatch = label.match(/(\d{3,4})p/i);
    const height = heightMatch ? parseInt(heightMatch[1], 10) : 0;
    const fpsMatch = label.match(/p(\d{2,3})/i);
    const fps = fpsMatch ? parseInt(fpsMatch[1], 10) : 30;
    const isHDR = /hdr/i.test(label);
    return { entry, height, fps, isHDR };
}

export function shouldLockChosenQuality(preference, height, attempt, maxAttempts = MAX_APPLY_RETRIES) {
    if (attempt >= maxAttempts) return true;
    if (preference === 'best') return height >= 2160;
    const target = parseInt(String(preference), 10) || 0;
    if (!target) return true;
    return height >= target;
}

export function selectBestQuality(availableQualities, preference) {
    if (!Array.isArray(availableQualities) || availableQualities.length === 0) {
        return null;
    }

    const playable = availableQualities.filter(e => e && e.isPlayable !== false);
    const parsed = playable.map(parseQualityEntry).filter(item => item.height > 0);
    if (parsed.length === 0) {
        return null;
    }

    parsed.sort((a, b) => {
        if (b.height !== a.height) return b.height - a.height;
        if (b.isHDR !== a.isHDR) return (b.isHDR ? 1 : 0) - (a.isHDR ? 1 : 0);
        return b.fps - a.fps;
    });

    if (preference === 'best') {
        return parsed[0].entry.quality;
    }

    const targetHeight = parseInt(String(preference), 10) || 0;
    if (!targetHeight) {
        return parsed[0].entry.quality;
    }

    const atOrBelow = parsed.find(item => item.height <= targetHeight);
    if (atOrBelow) {
        return atOrBelow.entry.quality;
    }

    return parsed[parsed.length - 1].entry.quality;
}

class PreferredQualityHandler {
    #player = null;
    #retryTimeout = null;
    #retryCount = 0;
    #lastVideoId = null;
    #hasAppliedQuality = false;

    constructor() {
        this.init();
    }

    init() {
        onPlayer((playerElement) => {
            this.#player = playerElement;
            this.#player.addEventListener(EVENTS.YT_STATE_CHANGE, this.#handleStateChange);
            this.#handleStateChange();
        });
        this.#setupConfigListener();
    }

    #setupConfigListener() {
        configChangeEmitter.addEventListener(EVENTS.CONFIG_CHANGE, (ev) => {
            if (ev.detail?.key === CONFIG_KEYS.QUALITY) {
                this.#hasAppliedQuality = false;
                this.#retryCount = 0;
                this.#applyQuality();
            }
        });
    }

    #handleStateChange = () => {
        const state = this.#player?.getPlayerStateObject?.();
        const videoData = this.#player?.getVideoData?.();
        const videoId = videoData?.video_id;

        if (videoId && videoId !== this.#lastVideoId) {
            this.#lastVideoId = videoId;
            this.#hasAppliedQuality = false;
            this.#retryCount = 0;
            clearTimeout(this.#retryTimeout);
        }

        const stats = this.#player?.getVideoStats?.();
        const isShorts = stats ? Object.values(stats).includes('shortspage') : false;

        if ((state?.isPlaying || state?.isBuffering) && !this.#hasAppliedQuality && !isShorts) {
            this.#applyQuality();
        }
    };

    #applyQuality() {
        clearTimeout(this.#retryTimeout);
        const preferredQuality = configRead(CONFIG_KEYS.QUALITY);
        if (!preferredQuality || !this.#player) return;
        if (preferredQuality === 'auto') {
            try {
                this.#player.setPlaybackQualityRange?.('tiny', 'highres');
                this.#player.setPlaybackQuality?.('default');
                this.#hasAppliedQuality = true;
            } catch (_) { }
            return;
        }

        try {
            const availableQualities = this.#player.getAvailableQualityData?.();
            const quality = Array.isArray(availableQualities) && availableQualities.length > 0
                ? selectBestQuality(availableQualities, preferredQuality)
                : null;
            if (!quality) {
                if (this.#retryCount < MAX_APPLY_RETRIES) {
                    this.#retryCount++;
                    this.#retryTimeout = setTimeout(() => this.#applyQuality(), APPLY_RETRY_MS);
                }
                return;
            }

            this.#player.setPlaybackQualityRange?.(quality, quality);
            this.#player.setPlaybackQuality?.(quality);
            const chosen = availableQualities.find(entry => entry?.quality === quality);
            const heightMatch = String(chosen?.qualityLabel || '').match(/(\d{3,4})p/i);
            const height = heightMatch ? parseInt(heightMatch[1], 10) : 0;
            if (shouldLockChosenQuality(preferredQuality, height, this.#retryCount)) {
                this.#hasAppliedQuality = true;
            } else if (this.#retryCount < MAX_APPLY_RETRIES) {
                this.#retryCount++;
                this.#retryTimeout = setTimeout(() => this.#applyQuality(), APPLY_RETRY_MS);
            } else {
                this.#hasAppliedQuality = true;
            }
        } catch (e) {
            console.warn('[PreferredQuality] Failed to apply quality:', e);
        }
    }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    window.preferredVideoQualityHandler = new PreferredQualityHandler();
}
