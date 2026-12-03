import { configRead, configWrite, configChangeEmitter } from '../config.js';
import { onPlayer } from '../utils/Player.js';
import { showToast } from '../ui/ytUI.js';
import { t } from 'i18next';

const HUD_ELEMENT_ID = 'ttx-perf-hud';
const REFRESH_MS = 1000;
const PROXY_CHECK_TTL_MS = 60000;

export function escapeHtml(str) {
    return String(str === undefined || str === null ? '' : str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function parseCobaltVersion(userAgent) {
    if (!userAgent || typeof userAgent !== 'string') return 'Unknown';
    const cobaltMatch = userAgent.match(/Cobalt\/([^\s;)]+)/i);
    if (cobaltMatch) return `Cobalt ${cobaltMatch[1]}`;
    const chromeMatch = userAgent.match(/Chrome\/([^\s;)]+)/i);
    if (chromeMatch) return `WebView/${chromeMatch[1]}`;
    return 'Tizen Browser';
}

function getBufferSeconds(video) {
    if (!video || !video.buffered || typeof video.buffered.length !== 'number') return null;
    const currentTime = Number(video.currentTime) || 0;
    for (let i = 0; i < video.buffered.length; i++) {
        const start = video.buffered.start(i);
        const end = video.buffered.end(i);
        if (currentTime >= start - 0.5 && currentTime <= end + 0.5) {
            return Math.max(0, end - currentTime);
        }
    }
    return 0;
}

function formatCodecPair(mimeOrCodecs) {
    const raw = String(mimeOrCodecs || '');
    const lower = raw.toLowerCase();
    let videoCodec = 'Unknown';
    if (lower.includes('av01') || lower.includes('av1')) videoCodec = 'AV1';
    else if (lower.includes('vp09') || lower.includes('vp9')) videoCodec = 'VP9';
    else if (lower.includes('avc1') || lower.includes('h264')) videoCodec = 'AVC1';
    else if (lower.includes('hev1') || lower.includes('hvc1')) videoCodec = 'HEVC';

    let audioCodec = 'Auto';
    if (lower.includes('ec-3') || lower.includes('ac-3')) audioCodec = '5.1';
    else if (lower.includes('opus')) audioCodec = 'Opus';
    else if (lower.includes('mp4a')) audioCodec = 'AAC';

    return { videoCodec, audioCodec };
}

export function buildPerformanceHudSnapshot({ stats = {}, video = null, userAgent = '', proxyStatus = 'OK', engineStatus = null, selectedQuality = 'best' } = {}) {
    const resStr = String(stats.resolution || stats.optimal_resolution || '');
    const resMatch = resStr.match(/(\d+)\s*x\s*(\d+)(?:@([\d.]+))?/i);
    const width = resMatch ? parseInt(resMatch[1], 10) : (video?.videoWidth || 0);
    const height = resMatch ? parseInt(resMatch[2], 10) : (video?.videoHeight || 0);
    const fps = resMatch && resMatch[3] ? Math.round(parseFloat(resMatch[3])) : 30;
    const resolution = height >= 2160 ? `4K (${width}x${height})` : height > 0 ? `${height}p (${width}x${height})` : 'Waiting...';

    const { videoCodec, audioCodec } = formatCodecPair(stats.codecs || stats.mimeType || '');
    const colorStr = `${stats.color || ''} ${stats.colorInfo || ''} ${stats.codecs || ''}`;
    let hdr = 'SDR';
    if (/smpte2084|pq|vp09\.02/i.test(colorStr)) hdr = 'HDR10 (PQ)';
    else if (/arib-std-b67|hlg/i.test(colorStr)) hdr = 'HDR (HLG)';
    else if (/bt2020|hdr/i.test(colorStr)) hdr = 'HDR';

    const q = video && typeof video.getVideoPlaybackQuality === 'function' ? video.getVideoPlaybackQuality() : null;
    const dropMatch = String(stats.dropped_frames || '').match(/(\d+)\s*\/\s*(\d+)/);
    const droppedFrames = q ? Number(q.droppedVideoFrames) || 0 : (dropMatch ? parseInt(dropMatch[1], 10) : 0);
    const totalFrames = q ? Number(q.totalVideoFrames) || 0 : (dropMatch ? parseInt(dropMatch[2], 10) : 0);
    const dropPercent = totalFrames > 0 ? Number(((droppedFrames / totalFrames) * 100).toFixed(2)) : 0;

    const kbpsMatch = String(stats.connection_speed || stats.bandwidth_kbps || '').match(/(\d+)/);
    const kbps = kbpsMatch ? parseInt(kbpsMatch[1], 10) : 0;
    const bitrateLabel = kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mbps` : kbps > 0 ? `${kbps} kbps` : 'Adaptive';

    const buf = getBufferSeconds(video);
    const bufferSeconds = buf === null ? 0 : Number(buf.toFixed(1));
    const bufferHealth = buf === null ? 'Unknown' : bufferSeconds >= 8 ? 'Healthy' : bufferSeconds >= 3 ? 'Moderate' : 'Low';

    return {
        resolution,
        fps,
        hdr,
        videoCodec,
        audioCodec,
        droppedFrames,
        totalFrames,
        dropPercent,
        bitrateLabel,
        bufferSeconds,
        bufferHealth,
        cobaltVersion: parseCobaltVersion(userAgent),
        proxyHealth: proxyStatus,
        selectedQuality: String(selectedQuality || 'best'),
        engineState: engineStatus?.action || (engineStatus?.enabled ? 'Xtreme Active' : 'Standard')
    };
}

class PerformanceHudOverlay {
    #player = null;
    #container = null;
    #timer = null;
    #proxyStatus = 'Local Script Active';
    #lastProxyCheck = 0;

    constructor() {
        onPlayer((player) => {
            this.#player = player;
            if (this.#player && !this.#player.__ttxHudBound) {
                this.#player.__ttxHudBound = true;
                this.#player.addEventListener('onStateChange', () => this.#syncVisibility());
            }
            this.#syncVisibility();
        });

        configChangeEmitter.addEventListener('configChange', (ev) => {
            if (ev.detail?.key === 'performanceHudMode') {
                this.#syncVisibility();
            }
        });

        window.addEventListener('hashchange', () => this.#syncVisibility());
        window.addEventListener('keydown', (evt) => {
            if (evt.keyCode === 405 && this.#isWatching()) {
                evt.preventDefault();
                evt.stopImmediatePropagation();
                togglePerformanceHudOverlay();
            }
        }, true);
    }

    #isWatching() {
        const statsObj = this.#player?.getVideoStats?.();
        if (statsObj && Object.values(statsObj).includes('shortspage')) return false;
        if (typeof location !== 'undefined' && location.hash.includes('/watch')) return true;
        const watchDefault = document.querySelector('ytlr-watch-default');
        if (watchDefault && watchDefault.getAttribute('hybridnavfocusable') === 'true') return true;
        const state = this.#player?.getPlayerStateObject?.();
        const vid = this.#player?.getVideoData?.()?.video_id;
        return Boolean(vid && (state?.isPlaying || state?.isBuffering));
    }

    #checkProxyHealth() {
        const now = Date.now();
        if (now - this.#lastProxyCheck < PROXY_CHECK_TTL_MS || typeof fetch !== 'function') return;
        this.#lastProxyCheck = now;
        fetch('/__tizentubex__/ping', { cache: 'no-store' })
            .then(r => {
                this.#proxyStatus = r.ok ? 'Proxy OK (:8211)' : `Proxy HTTP ${r.status}`;
            })
            .catch(() => {
                this.#proxyStatus = window.location?.hostname === 'localhost' ? 'Service (:8210)' : 'Local Injection';
            });
    }

    #ensureElement() {
        if (this.#container && document.body && document.body.contains(this.#container)) return this.#container;
        if (!document.body) return null;
        const el = document.createElement('div');
        el.id = HUD_ELEMENT_ID;
        el.style.cssText = [
            'position:fixed',
            'top:28px',
            'left:28px',
            'z-index:2147483640',
            'padding:14px 18px',
            'border-radius:12px',
            'background:rgba(24, 22, 25, 0.88)',
            'border:1px solid #403E41',
            'border-left:4px solid #78DCE8',
            'color:#FCFCFA',
            'font:500 18px/1.45 Roboto, Arial, sans-serif',
            'min-width:390px',
            'pointer-events:none',
            'display:none',
            'box-shadow:0 8px 28px rgba(0,0,0,0.45)'
        ].join(';');
        document.body.appendChild(el);
        this.#container = el;
        return el;
    }

    #syncVisibility() {
        const mode = configRead('performanceHudMode');
        if (mode !== 'overlay' || !this.#isWatching()) {
            this.hide();
            return;
        }
        this.#checkProxyHealth();
        this.#render();
        if (!this.#timer) {
            this.#timer = setInterval(() => this.#render(), REFRESH_MS);
            if (this.#timer && typeof this.#timer.unref === 'function') {
                this.#timer.unref();
            }
        }
    }

    hide() {
        if (this.#timer) {
            clearInterval(this.#timer);
            this.#timer = null;
        }
        if (this.#container) {
            this.#container.style.display = 'none';
        }
    }

    #render() {
        if (configRead('performanceHudMode') !== 'overlay' || !this.#isWatching()) {
            this.hide();
            return;
        }
        const el = this.#ensureElement();
        if (!el) return;
        const video = document.querySelector('video');
        const stats = this.#player?.getStatsForNerds?.() || {};
        const snap = buildPerformanceHudSnapshot({
            stats,
            video,
            userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
            proxyStatus: this.#proxyStatus,
            engineStatus: window.ttxXtremeEngine?.getStatus?.(),
            selectedQuality: configRead('preferredVideoQuality')
        });

        const dropColor = snap.dropPercent >= 5 ? '#FF6188' : snap.dropPercent >= 1 ? '#FFD866' : '#A9DC76';
        const bufColor = snap.bufferHealth === 'Low' ? '#FF6188' : snap.bufferHealth === 'Moderate' ? '#FFD866' : '#A9DC76';
        const hdrColor = snap.hdr === 'SDR' ? '#939293' : '#FFD866';

        el.style.display = 'block';
        el.innerHTML = [
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;border-bottom:1px solid #403E41;padding-bottom:4px;">',
            '<span style="color:#FF6188;font-weight:700;letter-spacing:0.5px;">TIZEN<span style="color:#FCFCFA;">TUBE</span><span style="color:#78DCE8;">X</span> HUD</span>',
            `<span style="color:#AB9DF2;font-size:15px;">${escapeHtml(snap.cobaltVersion)}</span>`,
            '</div>',
            `<div style="display:flex;justify-content:space-between;"><span style="color:#939293;">Stream</span><span>${escapeHtml(snap.resolution)} @ ${escapeHtml(snap.fps)}fps &bull; <strong style="color:#78DCE8;">${escapeHtml(snap.videoCodec)}</strong> / ${escapeHtml(snap.audioCodec)}</span></div>`,
            `<div style="display:flex;justify-content:space-between;"><span style="color:#939293;">Color / Quality</span><span><strong style="color:${hdrColor};">${escapeHtml(snap.hdr)}</strong> &bull; Target: ${escapeHtml(snap.selectedQuality)}</span></div>`,
            `<div style="display:flex;justify-content:space-between;"><span style="color:#939293;">Frames</span><span style="color:${dropColor};">${escapeHtml(snap.droppedFrames)} dropped / ${escapeHtml(snap.totalFrames)} (${escapeHtml(snap.dropPercent)}%)</span></div>`,
            `<div style="display:flex;justify-content:space-between;"><span style="color:#939293;">Bitrate / Buffer</span><span>${escapeHtml(snap.bitrateLabel)} &bull; <span style="color:${bufColor};">${escapeHtml(snap.bufferSeconds)}s (${escapeHtml(snap.bufferHealth)})</span></span></div>`,
            `<div style="display:flex;justify-content:space-between;"><span style="color:#939293;">Engine / Proxy</span><span style="color:#A9DC76;">${escapeHtml(snap.engineState)} &bull; ${escapeHtml(snap.proxyHealth)}</span></div>`
        ].join('');
    }
}

export function togglePerformanceHudOverlay() {
    const order = ['off', 'toast', 'overlay'];
    const current = configRead('performanceHudMode') || 'toast';
    const next = order[(order.indexOf(current) + 1) % order.length];
    configWrite('performanceHudMode', next);
    const labelMap = {
        off: t('settings.options.xtremePlayback.perfHudMode.off'),
        toast: t('settings.options.xtremePlayback.perfHudMode.toast'),
        overlay: t('settings.options.xtremePlayback.perfHudMode.overlay')
    };
    showToast('TizenTubeX', t('toasts.perfHudMode', { mode: labelMap[next] || next }));
    return next;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    window.ttxPerformanceHud = new PerformanceHudOverlay();
}
