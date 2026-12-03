import { configChangeEmitter, configRead } from '../config.js';

export function formatVideoEndTime(nowMs, remainingSeconds, playbackRate = 1, is12HourFormat = false) {
    if (!isFinite(remainingSeconds) || remainingSeconds <= 0) return '';
    const rate = (isFinite(playbackRate) && playbackRate > 0) ? playbackRate : 1;
    const effectiveMs = (remainingSeconds / rate) * 1000;
    const end = new Date(nowMs + effectiveMs);
    let hours = end.getHours();
    const isPm = hours >= 12;
    if (is12HourFormat) {
        hours = hours % 12 || 12;
    }
    const hoursStr = hours.toString().padStart(2, '0');
    const minutesStr = end.getMinutes().toString().padStart(2, '0');
    return `${hoursStr}:${minutesStr}${is12HourFormat ? (isPm ? ' PM' : ' AM') : ''}`;
}

let actualClock = null;
let clockInterval = null;

function ensureClockEnabled() {
    return Boolean(configRead('enableClock') || configRead('showVideoEndTime'));
}

function toggleClock(value) {
    if (typeof document === 'undefined' || !document.body) {
        if (typeof window !== 'undefined') {
            window.addEventListener('DOMContentLoaded', () => toggleClock(ensureClockEnabled()), { once: true });
        }
        return;
    }

    const existingClock = document.getElementById('tizentube-clock');
    if (value && existingClock) return;
    if (!value) {
        if (clockInterval) {
            clearInterval(clockInterval);
            clockInterval = null;
        }
        if (existingClock) {
            existingClock.remove();
        }
        actualClock = null;
        return;
    }

    const clock = document.createElement('div');
    clock.id = 'tizentube-clock';
    clock.style.height = '45rem';
    clock.style.width = '80rem';
    clock.style.position = 'absolute';
    clock.style.top = '50%';
    clock.style.left = '50%';
    clock.style.marginTop = '-22.5rem';
    clock.style.marginLeft = '-40rem';
    clock.style.pointerEvents = 'none';

    actualClock = document.createElement('div');
    actualClock.id = 'tizentubex-clock-display';
    actualClock.style.position = 'absolute';
    actualClock.style.zIndex = '9999';
    actualClock.style.right = '5%';
    actualClock.style.top = '2%';
    actualClock.style.fontSize = '1.5em';
    actualClock.style.padding = '0.2em 0.55em';
    actualClock.style.borderRadius = '0.45em';
    clock.appendChild(actualClock);
    document.body.appendChild(clock);

    function updateClock() {
        if (!actualClock) return;
        const showClock = Boolean(configRead('enableClock'));
        const showEndTime = Boolean(configRead('showVideoEndTime'));
        const is12HourFormat = Boolean(configRead('isClock12HourFormat'));
        const secondsEnabled = Boolean(configRead('clockShowSeconds'));
        const shouldHideWhenVideoPlaying = Boolean(configRead('clockHideWhenVideoPlaying'));
        const ytlrWatchDefault = document.querySelector('ytlr-watch-default');
        const isWatching = Boolean(ytlrWatchDefault && ytlrWatchDefault.getAttribute('hybridnavfocusable') === 'true');

        const parts = [];

        if (showClock && !(shouldHideWhenVideoPlaying && isWatching)) {
            const now = new Date();
            let hours = now.getHours();
            if (is12HourFormat) {
                hours = hours % 12 || 12;
            }
            const hoursStr = hours.toString().padStart(2, '0');
            const minutes = now.getMinutes().toString().padStart(2, '0');
            const seconds = now.getSeconds().toString().padStart(2, '0');
            parts.push(`${hoursStr}:${minutes}${secondsEnabled ? `:${seconds}` : ''}${is12HourFormat ? (now.getHours() >= 12 ? ' PM' : ' AM') : ''}`);
        }

        if (showEndTime && isWatching) {
            const video = document.querySelector('video');
            if (video && isFinite(video.duration) && video.duration > 0) {
                const remaining = video.duration - video.currentTime;
                const endStr = formatVideoEndTime(Date.now(), remaining, video.playbackRate || 1, is12HourFormat);
                if (endStr) parts.push(`Ends ${endStr}`);
            }
        }

        if (parts.length === 0) {
            actualClock.style.display = 'none';
            return;
        }

        actualClock.style.display = 'block';
        if (configRead('enableMonokaiTheme')) {
            actualClock.style.backgroundColor = 'rgba(34, 31, 34, 0.78)';
            actualClock.style.color = '#FCFCFA';
            actualClock.style.border = '1px solid rgba(255, 216, 102, 0.35)';
        } else {
            actualClock.style.backgroundColor = 'rgba(15, 15, 15, 0.72)';
            actualClock.style.color = '#ffffff';
            actualClock.style.border = 'none';
        }

        actualClock.textContent = parts.join(' • ');
    }

    updateClock();
    clockInterval = setInterval(updateClock, 1000);
    if (clockInterval && typeof clockInterval.unref === 'function') clockInterval.unref();
}

configChangeEmitter.addEventListener('configChange', (e) => {
    if (e.detail.key === 'enableClock' || e.detail.key === 'showVideoEndTime') {
        toggleClock(ensureClockEnabled());
    }
});

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    toggleClock(ensureClockEnabled());
}
