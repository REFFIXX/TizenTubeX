import { configChangeEmitter, configRead } from '../config.js';

const STYLE_ID = 'ttx-theme-style';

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
    const monokai = configRead('enableMonokaiTheme');
    const turbo = configRead('enableTurboScrollMode');
    const barColor = monokai ? '#221F22' : configRead('focusContainerColor');
    const routeBg = monokai ? '#2D2A2E' : configRead('routeColor');

    let css = `
    ytlr-guide-response yt-focus-container {
        background-color: ${barColor};
    }

    #container {
        background-color: ${routeBg} !important;
    }
`;

    if (turbo) {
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

    if (monokai) {
        css += `
    /* Monokai Pro Dark accents for TizenTubeX UI, overlays & toasts */
    .ytaf-ui-container {
        background: rgba(34, 31, 34, 0.94) !important;
        color: #FCFCFA !important;
        border: 2px solid #403E41 !important;
    }
    .ytaf-ui-container h1 {
        color: #FFD866 !important;
    }
    .ytaf-ui-container :focus {
        outline: 3px solid #FF6188 !important;
    }
    .ytaf-notification-container .message {
        background: rgba(34, 31, 34, 0.92) !important;
        color: #FCFCFA !important;
        border-right: 6px solid #A9DC76 !important;
        border-radius: 8px !important;
    }
    ytlr-overlay-toast-renderer,
    .ytLrOverlayToastRendererHost {
        background-color: #221F22 !important;
        border: 1px solid #403E41 !important;
        border-left: 4px solid #FF6188 !important;
    }
    ytlr-overlay-section-renderer yt-focus-container,
    ytlr-overlay-two-panel-renderer {
        background-color: #221F22 !important;
    }
    ytlr-compact-link-renderer[focused="true"],
    .ytLrCompactLinkRendererFocused {
        background-color: #403E41 !important;
        border-left: 4px solid #FFD866 !important;
    }
    .ytLrProgressBarPlayed {
        background-color: #FF6188 !important;
    }
    .ytLrProgressBarPlayhead {
        background-color: #FFD866 !important;
    }
`;
    }

    const styleEl = getOrCreateStyleElement();
    styleEl.textContent = css;
}

configChangeEmitter.addEventListener('configChange', (e) => {
    if (
        e.detail.key === 'enableMonokaiTheme' ||
        e.detail.key === 'enableTurboScrollMode' ||
        e.detail.key === 'focusContainerColor' ||
        e.detail.key === 'routeColor'
    ) {
        updateStyle();
    }
});

updateStyle();
export default updateStyle;
