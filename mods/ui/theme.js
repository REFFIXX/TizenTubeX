import { configChangeEmitter, configRead } from '../config.js';

const STYLE_ID = 'ttx-theme-style';

export const THEME_PRESETS = {
    youtube: {
        name: 'Authentic YouTube TV',
        bar: '#0f0f0f',
        bg: '#0f0f0f',
        surface: '#212121',
        focusSurface: '#383838',
        text: '#F1F1F1',
        accent: '#FFFFFF',
        highlight: '#FF0000'
    },
    amoled: {
        name: 'True Black AMOLED',
        bar: '#000000',
        bg: '#000000',
        surface: '#0A0A0A',
        focusSurface: '#1A1A1A',
        text: '#FFFFFF',
        accent: '#78DCE8',
        highlight: '#FF6188'
    },
    monokai: {
        name: 'Monokai Pro Dark',
        bar: '#221F22',
        bg: '#2D2A2E',
        surface: '#221F22',
        focusSurface: '#403E41',
        text: '#FCFCFA',
        accent: '#FFD866',
        highlight: '#FF6188'
    },
    minimalist: {
        name: 'Minimalist Matte',
        bar: '#14161A',
        bg: '#1B1E23',
        surface: '#14161A',
        focusSurface: '#272C35',
        text: '#ECEFF4',
        accent: '#88C0D0',
        highlight: '#81A1C1'
    }
};

export const ACCENT_PRESETS = [
    { key: 'default', value: 'default' },
    { key: 'pink', value: '#FF6188' },
    { key: 'cyan', value: '#78DCE8' },
    { key: 'yellow', value: '#FFD866' },
    { key: 'green', value: '#A9DC76' },
    { key: 'purple', value: '#AB9DF2' },
    { key: 'orange', value: '#FC9867' }
];

export function resolveThemeConfig(cfg) {
    const read = (k) => (cfg && cfg[k] !== undefined ? cfg[k] : configRead(k));
    const monokaiLegacy = Boolean(read('enableMonokaiTheme'));
    const presetKey = read('themePreset') || (monokaiLegacy ? 'monokai' : 'youtube');
    const preset = THEME_PRESETS[presetKey] || THEME_PRESETS.youtube;

    const customAccent = read('themeAccentColor');
    const accent = customAccent && customAccent !== 'default' ? customAccent : preset.accent;
    const barColor = presetKey === 'youtube' ? (read('focusContainerColor') || preset.bar) : preset.bar;
    const routeBg = presetKey === 'youtube' ? (read('routeColor') || preset.bg) : preset.bg;
    const density = read('layoutDensity') || 'default';
    const reducedMotion = Boolean(read('enableReducedMotion'));

    return {
        presetKey,
        preset,
        accent,
        highlight: customAccent && customAccent !== 'default' ? customAccent : preset.highlight,
        barColor,
        routeBg,
        density,
        reducedMotion
    };
}

export function buildThemeCss(cfg) {
    const resolved = resolveThemeConfig(cfg);
    const { presetKey, preset, accent, highlight, barColor, routeBg, density, reducedMotion } = resolved;

    let css = `
    ytlr-guide-response yt-focus-container {
        background-color: ${barColor};
    }

    #container {
        background-color: ${routeBg} !important;
    }
`;

    if (presetKey !== 'youtube' || (cfg ? cfg.themeAccentColor : configRead('themeAccentColor')) !== 'default') {
        css += `
    .ytaf-ui-container {
        background: ${preset.surface} !important;
        color: ${preset.text} !important;
        border: 2px solid ${preset.focusSurface} !important;
    }
    .ytaf-ui-container h1 {
        color: ${accent} !important;
    }
    .ytaf-ui-container :focus {
        outline: 3px solid ${highlight} !important;
    }
    .ytaf-notification-container .message {
        background: ${preset.surface} !important;
        color: ${preset.text} !important;
        border-right: 6px solid ${accent} !important;
        border-radius: 8px !important;
    }
    ytlr-overlay-toast-renderer,
    .ytLrOverlayToastRendererHost {
        background-color: ${preset.surface} !important;
        border: 1px solid ${preset.focusSurface} !important;
        border-left: 4px solid ${highlight} !important;
    }
    ytlr-overlay-section-renderer yt-focus-container,
    ytlr-overlay-two-panel-renderer {
        background-color: ${preset.surface} !important;
    }
    ytlr-compact-link-renderer[focused="true"],
    .ytLrCompactLinkRendererFocused {
        background-color: ${preset.focusSurface} !important;
        border-left: 4px solid ${accent} !important;
    }
    .ytLrProgressBarPlayed {
        background-color: ${highlight} !important;
    }
    .ytLrProgressBarPlayhead {
        background-color: ${accent} !important;
    }
`;
    }

    if (density === 'compact') {
        css += `
    ytlr-shelf-renderer {
        margin-bottom: -14px !important;
    }
    ytlr-tile-renderer {
        transform: scale(0.95);
    }
`;
    } else if (density === 'spacious') {
        css += `
    ytlr-shelf-renderer {
        margin-bottom: 18px !important;
    }
`;
    }

    if (reducedMotion) {
        css += `
    *, *::before, *::after {
        transition-duration: 0.01ms !important;
        animation-duration: 0.01ms !important;
    }
`;
    }

    if (configRead('enableTurboScrollMode')) {
        css += `
    /* Turbo Scroll Mode: keep TV GPU locked at 60fps when browsing */
    ytlr-tile-renderer,
    ytlr-shelf-renderer,
    ytlr-lockup-view-model,
    ytlr-tile-renderer *,
    ytlr-lockup-view-model * {
        transition: none !important;
        animation: none !important;
    }
`;
    }

    return css;
}

export function exportThemeConfig(cfg) {
    const read = (k) => (cfg && cfg[k] !== undefined ? cfg[k] : configRead(k));
    return {
        version: 1,
        themePreset: read('themePreset') || 'youtube',
        themeAccentColor: read('themeAccentColor') || 'default',
        layoutDensity: read('layoutDensity') || 'default',
        enableReducedMotion: Boolean(read('enableReducedMotion')),
        focusContainerColor: read('focusContainerColor') || '#0f0f0f',
        routeColor: read('routeColor') || '#0f0f0f'
    };
}

function getOrCreateStyleElement() {
    let styleEl = document.getElementById(STYLE_ID);
    if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = STYLE_ID;
        (document.head || document.documentElement).appendChild(styleEl);
    }
    return styleEl;
}

function updateStyle() {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    const styleEl = getOrCreateStyleElement();
    styleEl.textContent = buildThemeCss();
}

const THEME_CONFIG_KEYS = new Set([
    'enableMonokaiTheme',
    'enableTurboScrollMode',
    'focusContainerColor',
    'routeColor',
    'themePreset',
    'themeAccentColor',
    'layoutDensity',
    'enableReducedMotion'
]);

configChangeEmitter.addEventListener('configChange', (e) => {
    if (THEME_CONFIG_KEYS.has(e.detail?.key)) {
        updateStyle();
    }
});

if (typeof document !== 'undefined') {
    updateStyle();
}

export default updateStyle;
