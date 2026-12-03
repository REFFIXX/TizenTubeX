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

export function selectBestQuality(availableQualities, preference) {
    if (!Array.isArray(availableQualities) || availableQualities.length === 0) {
        return null;
    }

    const parsed = availableQualities.map(parseQualityEntry);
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

    const atOrBelow = parsed.find(item => item.height > 0 && item.height <= targetHeight);
    if (atOrBelow) {
        return atOrBelow.entry.quality;
    }

    return parsed[0].entry.quality;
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
        if (!preferredQuality || preferredQuality === 'auto' || !this.#player) return;

        try {
            const availableQualities = this.#player.getAvailableQualityData?.();
            if (!Array.isArray(availableQualities) || availableQualities.length === 0) {
                if (this.#retryCount < MAX_APPLY_RETRIES) {
                    this.#retryCount++;
                    this.#retryTimeout = setTimeout(() => this.#applyQuality(), APPLY_RETRY_MS);
                }
                return;
            }

            const quality = selectBestQuality(availableQualities, preferredQuality);
            if (quality) {
                this.#player.setPlaybackQualityRange?.(quality, quality);
                this.#player.setPlaybackQuality?.(quality);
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
