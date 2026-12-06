import { buttonItem, showModal, overlayPanelItemListRenderer } from '../ui/ytUI.js';
import { t } from 'i18next';

export const DIAGNOSTICS_APP_VERSION = '1.0.5';
const PROBE_TIMEOUT_MS = 3000;

export function parseEngineVersion(userAgent) {
    if (!userAgent || typeof userAgent !== 'string') return 'Unknown';
    const cobaltMatch = userAgent.match(/Cobalt\/([^\s;)]+)/i);
    if (cobaltMatch) return `Cobalt ${cobaltMatch[1]}`;
    const chromeMatch = userAgent.match(/Chrome\/([^\s;)]+)/i);
    if (chromeMatch) return `WebView/${chromeMatch[1]}`;
    return 'Tizen Browser';
}

export function detectHardwareCapabilities(mediaSourceApi) {
    const ms = mediaSourceApi || (typeof window !== 'undefined' ? window.MediaSource : null);
    const supports = (mime) => {
        if (!ms || typeof ms.isTypeSupported !== 'function') return null;
        try {
            return Boolean(ms.isTypeSupported(mime));
        } catch (_) {
            return false;
        }
    };

    const av14kHdr = supports('video/mp4; codecs="av01.0.13M.10"');
    const vp9Hdr = supports('video/webm; codecs="vp09.02.51.10"');
    const vp94k = supports('video/webm; codecs="vp09.00.51.08"');
    const hevc4k = supports('video/mp4; codecs="hvc1.1.6.L153.B0"');
    const avc = supports('video/mp4; codecs="avc1.640033"');
    const ec3 = supports('audio/mp4; codecs="ec-3"');
    const opus = supports('audio/webm; codecs="opus"');

    return {
        av14kHdr,
        vp9Hdr,
        vp94k,
        hevc4k,
        avc,
        ec3,
        opus
    };
}

async function timedProbe(label, url) {
    if (typeof fetch !== 'function') {
        return { label, ok: false, latencyMs: null, detail: 'fetch unavailable' };
    }
    const start = Date.now();
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => {
        try { controller.abort(); } catch (_) {}
    }, PROBE_TIMEOUT_MS) : null;

    try {
        const res = await fetch(url, {
            cache: 'no-store',
            signal: controller ? controller.signal : undefined
        });
        const latencyMs = Date.now() - start;
        return {
            label,
            ok: Boolean(res && res.ok),
            latencyMs,
            detail: res ? `HTTP ${res.status}` : 'No response'
        };
    } catch (err) {
        return {
            label,
            ok: false,
            latencyMs: null,
            detail: err?.name === 'AbortError' ? 'Timeout' : 'Unreachable'
        };
    } finally {
        if (timer) clearTimeout(timer);
    }
}

function formatProbeValue(probe) {
    if (!probe) return t('settings.options.diagnostics.statusUnknown');
    if (probe.ok) {
        return `${t('settings.options.diagnostics.statusOk')} (${probe.latencyMs} ms)`;
    }
    return `${t('settings.options.diagnostics.statusFail')} (${probe.detail})`;
}

export async function runDiagnosticsAndShowModal(update = false) {
    const caps = detectHardwareCapabilities();
    const nativeVersion = typeof window !== 'undefined' && window.h5vcc?.tizentube?.GetVersion
        ? window.h5vcc.tizentube.GetVersion()
        : DIAGNOSTICS_APP_VERSION;
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const engine = parseEngineVersion(ua);

    const proxyUrl = '/__tizentubex__/ping';

    const [proxyProbe, sbProbe, daProbe, rydProbe] = await Promise.all([
        timedProbe('Proxy :8211', proxyUrl),
        timedProbe('SponsorBlock', 'https://sponsor.ajay.app/api/skipSegments?videoID=dQw4w9WgXcQ'),
        timedProbe('DeArrow', 'https://sponsor.ajay.app/api/branding?videoID=dQw4w9WgXcQ'),
        timedProbe('Return YouTube Dislike', 'https://returnyoutubedislikeapi.com/votes?videoId=dQw4w9WgXcQ')
    ]);
    // SponsorBlock/DeArrow return 404 when reachable if a video has no entries
    if (!sbProbe.ok && sbProbe.detail === 'HTTP 404') sbProbe.ok = true;
    if (!daProbe.ok && daProbe.detail === 'HTTP 404') daProbe.ok = true;

    const videoBadges = [
        caps.av14kHdr ? 'AV1 4K HDR' : 'AV1: No',
        caps.vp9Hdr ? 'VP9 HDR' : (caps.vp94k ? 'VP9 4K' : 'VP9: No'),
        caps.hevc4k ? 'HEVC' : null,
        caps.avc ? 'H.264' : null
    ].filter(Boolean).join(' • ');

    const audioBadges = [
        caps.opus ? 'Opus' : 'Opus: No',
        caps.ec3 ? '5.1 Dolby (EC-3)' : 'Stereo AAC/Opus'
    ].join(' • ');

    const rows = [
        buttonItem(
            {
                title: t('settings.options.diagnostics.appAndEngine'),
                subtitle: `TizenTubeX ${nativeVersion} • ${engine}`
            },
            { icon: 'INFO' },
            []
        ),
        buttonItem(
            {
                title: t('settings.options.diagnostics.proxyHealth'),
                subtitle: formatProbeValue(proxyProbe)
            },
            { icon: 'SETTINGS' },
            []
        ),
        buttonItem(
            {
                title: t('settings.options.diagnostics.videoDecoders'),
                subtitle: videoBadges
            },
            { icon: 'VIDEO_QUALITY' },
            []
        ),
        buttonItem(
            {
                title: t('settings.options.diagnostics.audioDecoders'),
                subtitle: audioBadges
            },
            { icon: 'VOLUME_UP' },
            []
        ),
        buttonItem(
            {
                title: t('settings.options.diagnostics.apiReachability'),
                subtitle: `SponsorBlock: ${formatProbeValue(sbProbe)} | DeArrow: ${formatProbeValue(daProbe)} | RYD: ${formatProbeValue(rydProbe)}`
            },
            { icon: 'SYSTEM_UPDATE' },
            []
        ),
        buttonItem(
            {
                title: t('settings.options.diagnostics.retest'),
                subtitle: t('settings.options.diagnostics.retestSub')
            },
            { icon: 'REFRESH' },
            [
                {
                    customAction: {
                        action: 'RUN_DIAGNOSTICS',
                        parameters: { update: true }
                    }
                }
            ]
        )
    ];

    showModal(
        {
            title: t('settings.options.diagnostics.title'),
            subtitle: t('settings.options.diagnostics.subtitle')
        },
        overlayPanelItemListRenderer(rows, rows.length - 1),
        'tt-diagnostics-modal',
        Boolean(update)
    );
}
