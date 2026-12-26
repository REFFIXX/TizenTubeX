// Pause playback after a chosen time, or when the current video ends
import { configRead, configWrite, configChangeEmitter } from '../config.js';
import { showToast } from '../ui/ytUI.js';
import { t } from 'i18next';

export const SLEEP_AT_VIDEO_END = -1;
export const SLEEP_TIMER_CHOICES = [0, SLEEP_AT_VIDEO_END, 15, 30, 45, 60, 90, 120];

const MINUTE_MS = 60 * 1000;
// timeupdate can be 250 ms apart, so pause slightly early or autoplay gets there first
const END_MARGIN_S = 0.75;

export function isAtVideoEnd(video) {
    if (!video || video.paused) return false;
    if (!Number.isFinite(video.duration) || video.duration <= 0) return false;
    const rate = video.playbackRate > 0 ? video.playbackRate : 1;
    return video.duration - video.currentTime <= END_MARGIN_S * Math.max(1, rate);
}

export function createSleepTimer(deps) {
    const setTimer = deps.setTimer || setTimeout;
    const clearTimer = deps.clearTimer || clearTimeout;
    let choice = 0;
    let warnTimer = null;
    let sleepTimer = null;

    function clearTimers() {
        if (warnTimer !== null) clearTimer(warnTimer);
        if (sleepTimer !== null) clearTimer(sleepTimer);
        warnTimer = null;
        sleepTimer = null;
    }

    function sleep() {
        clearTimers();
        choice = 0;
        const video = deps.getVideo();
        if (video && !video.paused) video.pause();
        deps.onSleep();
    }

    return {
        set(minutes) {
            clearTimers();
            choice = Number(minutes) || 0;
            if (choice > 0) {
                warnTimer = setTimer(deps.onWarn, (choice - 1) * MINUTE_MS);
                sleepTimer = setTimer(sleep, choice * MINUTE_MS);
            }
        },
        onTimeUpdate(video) {
            if (choice === SLEEP_AT_VIDEO_END && isAtVideoEnd(video)) sleep();
        }
    };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const label = (key, options) => t(`settings.options.videoPlayer.options.sleepTimer.${key}`, options);
    let isResetting = false;
    const resetChoice = () => {
        isResetting = true;
        configWrite('sleepTimer', 0);
        isResetting = false;
    };

    const timer = createSleepTimer({
        getVideo: () => document.querySelector('video'),
        onWarn: () => showToast(label('title'), label('warning')),
        onSleep: () => {
            resetChoice();
            showToast(label('title'), label('paused'));
        }
    });

    const bindVideo = () => {
        const video = document.querySelector('video');
        if (!video || video.__ttxSleepTimerBound) return;
        video.__ttxSleepTimerBound = true;
        video.addEventListener('timeupdate', () => {
            // Shorts loop, so they never really end
            if (location.hash.includes('/watch')) timer.onTimeUpdate(video);
        });
    };

    // A timer belongs to one session; never carry it over a restart
    if (configRead('sleepTimer')) resetChoice();

    configChangeEmitter.addEventListener('configChange', (e) => {
        if (e.detail?.key !== 'sleepTimer' || isResetting) return;
        const minutes = Number(e.detail.value) || 0;
        timer.set(minutes);
        bindVideo();
        if (minutes > 0) showToast(label('title'), label('set', { count: minutes }));
    });

    window.addEventListener('hashchange', bindVideo);
}
