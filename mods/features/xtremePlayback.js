import { configRead } from '../config.js';
import { onPlayer } from '../utils/Player.js';
import { isHdrFormat } from './hdr.js';

const DECODER_HEALTH_KEY = 'ttx-decoder-health';
const FORMAT_MEMORY_KEY = 'ttx-format-memory';
const HEALTH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const POLL_INTERVAL_MS = 2000;
const STALL_STEPDOWN_COUNT = 2;
const DROP_RATIO_THRESHOLD = 0.05;
const MIN_FRAMES_FOR_DROP_CHECK = 120;

const QUALITY_LADDER = ['hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium', 'small'];

function getStorage() {
    try {
        return typeof window !== 'undefined' ? window.localStorage : null;
    } catch (_) {
        return null;
    }
}

function readJsonStore(key) {
    const ls = getStorage();
    if (!ls) return {};
    try {
        const raw = ls.getItem ? ls.getItem(key) : ls[key];
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
        return {};
    }
}

function writeJsonStore(key, obj) {
    const ls = getStorage();
    if (!ls) return;
    try {
        const serialized = JSON.stringify(obj);
        if (typeof ls.setItem === 'function') ls.setItem(key, serialized);
        else ls[key] = serialized;
    } catch (_) {}
}

export function getCodecFamily(mimeType) {
    if (!mimeType || typeof mimeType !== 'string') return 'unknown';
    const lower = mimeType.toLowerCase();
    if (lower.includes('av01') || lower.includes('av1')) return 'av01';
    if (lower.includes('vp09') || lower.includes('vp9')) return 'vp9';
    if (lower.includes('avc1') || lower.includes('h264')) return 'avc1';
    if (lower.includes('hev1') || lower.includes('hvc1')) return 'hev1';
    if (lower.includes('opus')) return 'opus';
    if (lower.includes('mp4a')) return 'aac';
    if (lower.includes('ec-3') || lower.includes('ac-3')) return 'surround';
    return 'other';
}

export function probeDecoderSupport(mimeType, mediaSourceImpl) {
    const ms = mediaSourceImpl || (typeof window !== 'undefined' ? window.MediaSource : null);
    if (!ms || typeof ms.isTypeSupported !== 'function') {
        return true;
    }
    if (!mimeType || typeof mimeType !== 'string') return true;
    try {
        return Boolean(ms.isTypeSupported(mimeType));
    } catch (_) {
        return true;
    }
}

export function getBadCodecs() {
    const store = readJsonStore(DECODER_HEALTH_KEY);
    const now = Date.now();
    const active = [];
    for (const codec of Object.keys(store)) {
        const entry = store[codec];
        if (entry && entry.bad && (now - (entry.ts || 0) < HEALTH_TTL_MS)) {
            active.push(codec);
        }
    }
    return active;
}

export function markCodecDropping(codecFamily) {
    if (!codecFamily || codecFamily === 'unknown' || codecFamily === 'avc1') return;
    const store = readJsonStore(DECODER_HEALTH_KEY);
    store[codecFamily] = { bad: true, ts: Date.now() };
    writeJsonStore(DECODER_HEALTH_KEY, store);
}

export function recordSuccessfulFormat(codecFamily, height, fps) {
    if (!codecFamily || codecFamily === 'unknown') return;
    const store = readJsonStore(FORMAT_MEMORY_KEY);
    store.lastGood = {
        codec: codecFamily,
        height: Number(height) || 0,
        fps: Number(fps) || 30,
        ts: Date.now()
    };
    writeJsonStore(FORMAT_MEMORY_KEY, store);
}

export function getRememberedGoodCodec() {
    const store = readJsonStore(FORMAT_MEMORY_KEY);
    if (!store.lastGood) return null;
    if (Date.now() - (store.lastGood.ts || 0) > HEALTH_TTL_MS) return null;
    return store.lastGood;
}

export function resetDecoderHealth() {
    writeJsonStore(DECODER_HEALTH_KEY, {});
    writeJsonStore(FORMAT_MEMORY_KEY, {});
}

export function scoreStreamFormat(fmt, opts = {}) {
    if (!fmt || typeof fmt !== 'object') return -1;
    const height = Number(fmt.height) || 0;
    const fpsMatch = String(fmt.qualityLabel || '').match(/p(\d{2,3})/i);
    const fps = Number(fmt.fps) || (fpsMatch ? parseInt(fpsMatch[1], 10) : 30) || 30;
    const bitrateMbps = Math.min(Number(fmt.bitrate) || 0, 100000000) / 1000000;
    const codec = getCodecFamily(fmt.mimeType);
    const badCodecs = Array.isArray(opts.badCodecs) ? opts.badCodecs : [];
    const remembered = opts.rememberedFormat || null;
    const allowHdr = opts.allowHdr !== false;

    let score = 0;
    // Prefer 2160p60 where available
    score += height * 100;
    if (height >= 2160 && fps >= 50) {
        score += 35000;
    } else if (fps >= 50) {
        score += 8000;
    }
    if (allowHdr && isHdrFormat(fmt)) {
        score += 12000;
    }
    score += Math.round(bitrateMbps * 50);

    if (remembered && remembered.codec === codec) {
        score += 2500;
    }
    if (badCodecs.includes(codec)) {
        score -= 800000;
    }
    return score;
}

export function selectXtremeAdaptiveFormats(videoFormats, opts = {}) {
    if (!Array.isArray(videoFormats) || videoFormats.length === 0) return videoFormats || [];

    const mediaSourceImpl = opts.mediaSourceImpl;
    const avoidDroppingCodecs = opts.avoidDroppingCodecs !== false;
    const allowHdr = opts.allowHdr !== false;
    const badCodecs = avoidDroppingCodecs
        ? (Array.isArray(opts.badCodecs) ? opts.badCodecs : getBadCodecs())
        : [];
    const rememberedFormat = opts.rememberedFormat !== undefined ? opts.rememberedFormat : getRememberedGoodCodec();

    let candidates = videoFormats.slice();

    // Remove unsupported hardware/MSE codecs only if safe alternatives remain
    const supported = candidates.filter(fmt => probeDecoderSupport(fmt.mimeType, mediaSourceImpl));
    if (supported.length > 0) {
        candidates = supported;
    }

    // Avoid codecs with recorded dropped-frame penalties if safe alternatives remain
    if (badCodecs.length > 0) {
        const healthy = candidates.filter(fmt => !badCodecs.includes(getCodecFamily(fmt.mimeType)));
        if (healthy.length > 0) {
            candidates = healthy;
        }
    }

    const scoreOpts = { allowHdr, badCodecs, rememberedFormat };
    return candidates.slice().sort((a, b) => scoreStreamFormat(b, scoreOpts) - scoreStreamFormat(a, scoreOpts));
}

export function evaluatePlaybackHealth({ droppedFrames = 0, totalFrames = 0, stallCount = 0, bufferAheadSec = 10 } = {}) {
    if (totalFrames >= MIN_FRAMES_FOR_DROP_CHECK) {
        const dropRatio = droppedFrames / totalFrames;
        if (dropRatio >= DROP_RATIO_THRESHOLD) {
            return 'step_down_drops';
        }
    }
    if (stallCount >= STALL_STEPDOWN_COUNT && bufferAheadSec < 4) {
        return 'step_down_buffer';
    }
    return 'healthy';
}

const QUALITY_TO_HEIGHT = {
    hd2160: 2160,
    hd1440: 1440,
    hd1080: 1080,
    hd720: 720,
    large: 480,
    medium: 360,
    small: 240
};

function resolveQualityHeight(q) {
    const code = typeof q === 'string' ? q : q?.quality;
    const label = typeof q === 'object' ? String(q?.qualityLabel || '') : '';
    const labelMatch = label.match(/(\d{3,4})p/i);
    if (labelMatch) return parseInt(labelMatch[1], 10);
    if (code) {
        const lower = code.toLowerCase();
        for (const k of Object.keys(QUALITY_TO_HEIGHT)) {
            if (lower === k || lower.startsWith(k + '_')) return QUALITY_TO_HEIGHT[k];
        }
    }
    return 0;
}

export function getNextLowerQuality(currentQuality, availableQualities) {
    if (!Array.isArray(availableQualities) || availableQualities.length === 0) return null;
    const curHeight = resolveQualityHeight(
        availableQualities.find(q => q?.quality === currentQuality) || currentQuality
    );
    const ranked = availableQualities
        .filter(q => q && q.quality && q.quality !== 'auto' && q.quality !== currentQuality)
        .map(q => ({ quality: q.quality, height: resolveQualityHeight(q) }))
        .sort((a, b) => b.height - a.height);

    if (curHeight > 0) {
        const strictlyLower = ranked.find(r => r.height > 0 && r.height < curHeight);
        if (strictlyLower) return strictlyLower.quality;
    }

    const baseCode = typeof currentQuality === 'string'
        ? QUALITY_LADDER.find(k => currentQuality === k || currentQuality.startsWith(k + '_'))
        : null;
    const availableCodes = availableQualities.map(q => q && q.quality).filter(Boolean);
    const curIdx = baseCode ? QUALITY_LADDER.indexOf(baseCode) : -1;
    if (curIdx !== -1) {
        for (let i = curIdx + 1; i < QUALITY_LADDER.length; i++) {
            const match = availableCodes.find(c => c === QUALITY_LADDER[i] || c.startsWith(QUALITY_LADDER[i] + '_'));
            if (match) return match;
        }
    }
    return ranked.length > 0 ? ranked[0].quality : null;
}

class XtremePlaybackEngine {
    #player = null;
    #video = null;
    #pollTimer = null;
    #stallCount = 0;
    #lastSeekAt = 0;
    #lastVideoId = null;
    #activeCodec = null;
    #lastAction = 'Idle';
    #steppedDown = false;
    #healthyTicks = 0;

    constructor() {
        onPlayer((player) => {
            this.#player = player;
            this.#video = document.querySelector('video');
            this.#bindEvents();
        });
    }

    #bindVideo(video) {
        if (!video || video.__ttxXtremeBound) return;
        video.__ttxXtremeBound = true;
        video.addEventListener('seeking', () => {
            this.#lastSeekAt = Date.now();
        });
        video.addEventListener('waiting', () => {
            if (!video.paused && Date.now() - this.#lastSeekAt > 2500) {
                this.#stallCount++;
            }
        });
        video.addEventListener('playing', () => {
            this.#ensurePolling();
        });
    }

    #bindEvents() {
        this.#bindVideo(this.#video);

        if (this.#player && !this.#player.__ttxXtremePlayerBound) {
            this.#player.__ttxXtremePlayerBound = true;
            this.#player.addEventListener('onStateChange', () => {
                const vid = this.#player.getVideoData?.()?.video_id;
                if (vid && vid !== this.#lastVideoId) {
                    this.#lastVideoId = vid;
                    this.#stallCount = 0;
                    this.#steppedDown = false;
                    this.#healthyTicks = 0;
                    this.#lastAction = 'Monitoring';
                }
            });
        }

        this.#ensurePolling();
    }

    #ensurePolling() {
        if (this.#pollTimer) return;
        this.#pollTimer = setInterval(() => this.#tick(), POLL_INTERVAL_MS);
        if (this.#pollTimer && typeof this.#pollTimer.unref === 'function') {
            this.#pollTimer.unref();
        }
    }

    #getBufferAheadSec(video) {
        if (!video || !video.buffered || video.buffered.length === 0) return 0;
        const t = video.currentTime || 0;
        for (let i = 0; i < video.buffered.length; i++) {
            const start = video.buffered.start(i);
            const end = video.buffered.end(i);
            if (t >= start - 0.5 && t <= end) {
                return Math.max(0, end - t);
            }
        }
        return 0;
    }

    #tick() {
        if (!configRead('enableXtremePlayback')) return;
        const player = this.#player;
        const video = document.querySelector('video') || this.#video;
        if (video && video !== this.#video) {
            this.#video = video;
            this.#bindVideo(video);
        }
        if (!player || !video || video.paused || video.ended) return;

        const stats = player.getStatsForNerds?.();
        if (!stats) return;

        const codec = getCodecFamily(stats.codecs || stats.mimeType || '');
        this.#activeCodec = codec;

        const dropMatch = String(stats.dropped_frames || '').match(/(\d+)\s*\/\s*(\d+)/);
        const q = typeof video.getVideoPlaybackQuality === 'function' ? video.getVideoPlaybackQuality() : null;
        const droppedFrames = q ? q.droppedVideoFrames : (dropMatch ? parseInt(dropMatch[1], 10) : 0);
        const totalFrames = q ? q.totalVideoFrames : (dropMatch ? parseInt(dropMatch[2], 10) : 0);
        const bufferAheadSec = this.#getBufferAheadSec(video);

        const health = evaluatePlaybackHealth({
            droppedFrames,
            totalFrames,
            stallCount: this.#stallCount,
            bufferAheadSec
        });

        if (health === 'healthy') {
            this.#healthyTicks++;
            if (this.#stallCount > 0 && this.#healthyTicks % 3 === 0) {
                this.#stallCount--;
            }
            if (this.#healthyTicks === 5 && codec !== 'unknown') {
                const resMatch = String(stats.resolution || '').match(/(\d+)x(\d+)(?:@([\d.]+))?/);
                const height = resMatch ? parseInt(resMatch[2], 10) : 0;
                const fps = resMatch && resMatch[3] ? parseInt(resMatch[3], 10) : 30;
                recordSuccessfulFormat(codec, height, fps);
                this.#lastAction = `Optimal (${codec.toUpperCase()})`;
            }
            return;
        }

        if (health === 'step_down_drops' && configRead('xtremeAvoidDroppingCodecs') && codec !== 'unknown') {
            markCodecDropping(codec);
            this.#lastAction = `Avoiding dropping codec (${codec.toUpperCase()})`;
        }

        if ((health === 'step_down_buffer' || health === 'step_down_drops') && !this.#steppedDown && configRead('xtremeAdaptiveDowngrade')) {
            const currentQuality = player.getPlaybackQuality?.();
            const available = player.getAvailableQualityData?.();
            const lower = getNextLowerQuality(currentQuality, available);
            if (lower) {
                this.#steppedDown = true;
                this.#stallCount = 0;
                player.setPlaybackQualityRange?.(lower, lower);
                player.setPlaybackQuality?.(lower);
                this.#lastAction = `Stepped down to ${lower} (${health === 'step_down_drops' ? 'frame drops' : 'buffering'})`;
            }
        }
    }

    getStatus() {
        return {
            enabled: Boolean(configRead('enableXtremePlayback')),
            activeCodec: this.#activeCodec,
            stallCount: this.#stallCount,
            action: this.#lastAction,
            badCodecs: getBadCodecs(),
            rememberedFormat: getRememberedGoodCodec()
        };
    }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const engine = new XtremePlaybackEngine();
    window.ttxXtremeEngine = {
        getStatus: () => engine.getStatus(),
        resetDecoderHealth
    };
}
