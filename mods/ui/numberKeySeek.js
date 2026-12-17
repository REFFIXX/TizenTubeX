const KEY_RATIOS = {
    48: 0,
    49: 0.1,
    50: 0.2,
    51: 0.3,
    52: 0.4,
    53: 0.5,
    54: 0.6,
    55: 0.7,
    56: 0.8,
    57: 0.9
};

export function numberKeySeekRatio(keyCode) {
    return Object.prototype.hasOwnProperty.call(KEY_RATIOS, keyCode) ? KEY_RATIOS[keyCode] : null;
}

export function canUseNumberKeySeek(state) {
    const hash = String(state?.hash || '');
    if (!hash.includes('/watch') || hash.includes('/shorts')) return false;
    if (state.overlayOpen || state.themeOpen || state.searchFocused) return false;
    const tag = String(state.activeTag || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA') return false;
    const duration = Number(state.duration);
    if (!Number.isFinite(duration) || duration <= 0) return false;
    return true;
}

const SEARCH_FOCUS_SELECTOR = [
    'ytlr-search-text-box.zylon-focus',
    'ytlr-search-text-box .zylon-focus',
    'ytlr-search-bar.zylon-focus',
    'ytlr-search-bar .zylon-focus'
].join(', ');

export function isSearchUiFocused(doc) {
    if (!doc || typeof doc.querySelector !== 'function') return false;
    return Boolean(doc.querySelector(SEARCH_FOCUS_SELECTOR));
}
