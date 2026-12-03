// Hold OK button for 2x (configurable) playback speed (PR #592)
import { configRead } from '../config.js';

const SELECT_KEY_CODE = 13;
const HOLD_DELAY_MS = 500;
const SPEED_TOAST_ID = 'tt-hold-speed-toast';

let holdTimer = null;
let heldVideo = null;
let previousPlaybackRate = null;
let selectPressTarget = null;
let isReplayingSelectPress = false;

function getPlayingVideo() {
    const video = document.querySelector('video');
    if (!video || video.paused || video.ended) return null;
    const watchDefault = document.querySelector('ytlr-watch-default');
    if (watchDefault && watchDefault.getAttribute('hybridnavfocusable') !== 'true') return null;
    if (document.querySelector('ytlr-overlay-section-renderer')) return null;
    return video;
}

function getHoldPlaybackRate() {
    const configuredSpeed = Number(configRead('holdToSpeed'));
    return configuredSpeed > 0 ? configuredSpeed : 0;
}

function showSpeedToast(playbackRate) {
    if (document.getElementById(SPEED_TOAST_ID) || !document.body) return;

    const toast = document.createElement('div');
    toast.id = SPEED_TOAST_ID;
    toast.textContent = `${playbackRate}x >>`;
    toast.style.cssText = [
        'position:fixed',
        'top:48px',
        'left:50%',
        'transform:translateX(-50%)',
        'z-index:2147483647',
        'padding:12px 24px',
        'border-radius:999px',
        'background:rgba(34, 31, 34, 0.92)',
        'border:2px solid #FFD866',
        'color:#FCFCFA',
        'font:700 28px Roboto, Arial, sans-serif',
        'line-height:1',
        'pointer-events:none'
    ].join(';');
    document.body.appendChild(toast);
}

function hideSpeedToast() {
    document.getElementById(SPEED_TOAST_ID)?.remove();
}

function restorePlaybackRate() {
    if (holdTimer !== null) {
        clearTimeout(holdTimer);
        holdTimer = null;
    }

    if (heldVideo && previousPlaybackRate !== null) {
        heldVideo.playbackRate = previousPlaybackRate;
    }

    heldVideo = null;
    previousPlaybackRate = null;
    hideSpeedToast();
}

function replaySelectPress(target) {
    if (!target || typeof target.dispatchEvent !== 'function') return;
    isReplayingSelectPress = true;
    try {
        for (const type of ['keydown', 'keyup']) {
            const ev = document.createEvent('Event');
            ev.initEvent(type, true, true);
            ev.keyCode = SELECT_KEY_CODE;
            ev.which = SELECT_KEY_CODE;
            target.dispatchEvent(ev);
        }
    } finally {
        isReplayingSelectPress = false;
    }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    document.addEventListener('keydown', (evt) => {
        if (isReplayingSelectPress || evt.keyCode !== SELECT_KEY_CODE) return;
        const holdRate = getHoldPlaybackRate();
        if (!holdRate) return;

        if (heldVideo) {
            evt.preventDefault();
            evt.stopImmediatePropagation();
            return;
        }

        const video = getPlayingVideo();
        if (!video) return;

        evt.preventDefault();
        evt.stopImmediatePropagation();

        if (holdTimer !== null) return;
        selectPressTarget = evt.target;

        holdTimer = setTimeout(() => {
            holdTimer = null;
            const activeVideo = getPlayingVideo();
            if (!activeVideo) return;
            heldVideo = activeVideo;
            previousPlaybackRate = activeVideo.playbackRate;
            activeVideo.playbackRate = holdRate;
            showSpeedToast(holdRate);
        }, HOLD_DELAY_MS);
    }, true);

    document.addEventListener('keyup', (evt) => {
        if (isReplayingSelectPress || evt.keyCode !== SELECT_KEY_CODE) return;
        if (holdTimer !== null) {
            clearTimeout(holdTimer);
            holdTimer = null;
            const target = selectPressTarget;
            selectPressTarget = null;
            evt.preventDefault();
            evt.stopImmediatePropagation();
            replaySelectPress(target);
            return;
        }
        if (heldVideo) {
            evt.preventDefault();
            evt.stopImmediatePropagation();
            selectPressTarget = null;
            restorePlaybackRate();
        }
    }, true);

    window.addEventListener('blur', restorePlaybackRate);
    window.addEventListener('hashchange', restorePlaybackRate);
}
