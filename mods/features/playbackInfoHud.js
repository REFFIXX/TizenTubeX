import { configRead } from '../config.js';
import { onPlayer } from '../utils/Player.js';
import { showToast } from '../ui/ytUI.js';

const HUD_DELAY_MS = 1200;

function formatResolutionLabel(height) {
    if (!height) return null;
    if (height >= 4320) return '8K';
    if (height >= 2160) return '4K';
    if (height >= 1440) return '1440p';
    if (height >= 1080) return '1080p';
    if (height >= 720) return '720p';
    if (height >= 480) return '480p';
    if (height >= 360) return '360p';
    return `${height}p`;
}

function formatCodecName(codecsStr) {
    if (!codecsStr) return null;
    const lower = String(codecsStr).toLowerCase();
    if (lower.includes('av01') || lower.includes('av1')) return 'AV1';
    if (lower.includes('vp09') || lower.includes('vp9')) return 'VP9';
    if (lower.includes('avc1') || lower.includes('h264')) return 'AVC';
    if (lower.includes('hev1') || lower.includes('hvc1')) return 'HEVC';
    return codecsStr.split('.')[0].toUpperCase();
}

export function formatPlaybackStats(stats) {
    if (!stats || typeof stats !== 'object') return null;

    const resStr = String(stats.resolution || stats.optimal_resolution || '');
    const resMatch = resStr.match(/(\d+)\s*x\s*(\d+)(?:@([\d.]+))?/i);
    const height = resMatch ? parseInt(resMatch[2], 10) : 0;
    const fps = resMatch && resMatch[3] ? Math.round(parseFloat(resMatch[3])) : 0;

    const resLabel = formatResolutionLabel(height);
    if (!resLabel) return null;

    const codecStr = String(stats.codecs || stats.mimeType || '');
    const codecLabel = formatCodecName(codecStr);
    const colorStr = String(stats.color || stats.colorInfo || '');
    const isHdr = /smpte2084|arib-std-b67|bt2020|hdr|pq|hlg|vp09\.02/i.test(colorStr + ' ' + codecStr);

    const parts = [resLabel];
    if (fps && fps > 30) parts.push(`${fps}fps`);
    if (isHdr) parts.push('HDR');

    const left = parts.join(' ');
    return codecLabel ? `${left} • ${codecLabel}` : left;
}

class PlaybackInfoHud {
    #player = null;
    #lastShownVideoId = null;
    #hudTimeout = null;

    constructor() {
        onPlayer((player) => {
            this.#player = player;
            this.#player.addEventListener('onStateChange', this.#handleStateChange);
        });
        if (typeof window !== 'undefined') {
            window.addEventListener('hashchange', () => {
                if (!location.hash.includes('/watch')) {
                    clearTimeout(this.#hudTimeout);
                    this.#lastShownVideoId = null;
                }
            });
        }
    }

    #handleStateChange = () => {
        if (!configRead('enablePlaybackInfoHud')) return;
        const state = this.#player?.getPlayerStateObject?.();
        if (state?.isEnded) {
            clearTimeout(this.#hudTimeout);
            this.#lastShownVideoId = null;
            return;
        }
        const videoData = this.#player?.getVideoData?.();
        const videoId = videoData?.video_id;

        if (!state?.isPlaying) {
            clearTimeout(this.#hudTimeout);
            return;
        }
        if (!videoId || videoId === this.#lastShownVideoId) return;

        const statsObj = this.#player?.getVideoStats?.();
        if (statsObj && Object.values(statsObj).includes('shortspage')) return;

        clearTimeout(this.#hudTimeout);
        this.#hudTimeout = setTimeout(() => {
            if (!configRead('enablePlaybackInfoHud')) return;
            if (!this.#player?.getPlayerStateObject?.()?.isPlaying) return;
            const currentId = this.#player?.getVideoData?.()?.video_id;
            if (!currentId || currentId === this.#lastShownVideoId) return;

            const stats = this.#player?.getStatsForNerds?.();
            const formatted = formatPlaybackStats(stats);
            if (formatted) {
                this.#lastShownVideoId = currentId;
                showToast('TizenTubeX', formatted);
            }
        }, HUD_DELAY_MS);
    };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    window.playbackInfoHud = new PlaybackInfoHud();
}
