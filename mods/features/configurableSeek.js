// Configurable Left/Right seek interval while progress bar has focus (PR #593)
import { configRead } from '../config.js';

const LEFT_KEY_CODE = 37;
const RIGHT_KEY_CODE = 39;
const DEFAULT_SEEK_INTERVAL = 10;
const PROGRESS_BAR_SELECTOR = 'ytlr-progress-bar, ytlr-redux-connect-ytlr-progress-bar';

let handledKeyCode = null;

function getSeekInterval() {
    const configuredInterval = Number(configRead('seekInterval'));
    return [5, 10, 15, 20, 30, 60].includes(configuredInterval)
        ? configuredInterval
        : DEFAULT_SEEK_INTERVAL;
}

function isProgressBarFocused() {
    const progressBars = document.querySelectorAll(PROGRESS_BAR_SELECTOR);
    for (const progressBar of progressBars) {
        if (progressBar.matches(':focus, .zylon-focus')) return true;
        if (progressBar.querySelector(':focus, .zylon-focus')) return true;
    }
    return false;
}

function consumeEvent(evt) {
    evt.preventDefault();
    evt.stopImmediatePropagation();
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    document.addEventListener('keydown', (evt) => {
        if (evt.keyCode !== LEFT_KEY_CODE && evt.keyCode !== RIGHT_KEY_CODE) return;
        if (!location.hash.includes('/watch')) return;
        if (document.querySelector('ytlr-overlay-section-renderer')) return;
        const seekInterval = getSeekInterval();
        if (seekInterval === DEFAULT_SEEK_INTERVAL) return;
        if (!isProgressBarFocused()) return;

        const video = document.querySelector('video');
        if (!video || video.ended || !Number.isFinite(video.currentTime)) return;

        consumeEvent(evt);
        handledKeyCode = evt.keyCode;

        const direction = evt.keyCode === LEFT_KEY_CODE ? -1 : 1;
        const duration = Number.isFinite(video.duration) ? video.duration : Infinity;
        const targetTime = video.currentTime + direction * seekInterval;
        video.currentTime = Math.min(duration, Math.max(0, targetTime));
    }, true);

    document.addEventListener('keyup', (evt) => {
        if (evt.keyCode !== handledKeyCode) return;
        consumeEvent(evt);
        handledKeyCode = null;
    }, true);

    window.addEventListener('blur', () => { handledKeyCode = null; });
    window.addEventListener('hashchange', () => { handledKeyCode = null; });
}
