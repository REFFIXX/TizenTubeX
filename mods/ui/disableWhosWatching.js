import { configChangeEmitter, configRead } from '../config.js';

configChangeEmitter.addEventListener('configChange', (event) => {
    const { key } = event.detail;
    if (key === 'enableWhoIsWatchingMenu' || key === 'permanentlyEnableWhoIsWatchingMenu') {
        disableWhosWatching(configRead('enableWhoIsWatchingMenu'));
    }
});

const WATCHING_KEYS = [
    'startup-screen-account-selector-with-guest',
    'whos_watching_fullscreen_zero_accounts',
    'startup-screen-signed-out-welcome-back'
];

export function whosWatchingStamp(now, enabled, permanent) {
    const week = 7 * 24 * 60 * 60 * 1000;
    if (!enabled) return now + week;
    if (permanent) return now - week;
    return null;
}

function stampRecurringActions(timestamp) {
    const rawRecurring = localStorage['yt.leanback.default::recurring_actions'];
    if (!rawRecurring) return;
    let parsed;
    try {
        parsed = JSON.parse(rawRecurring);
    } catch (_) {
        return;
    }
    const actionsMap = parsed?.data?.data;
    if (!actionsMap) return;
    for (const key of WATCHING_KEYS) {
        if (actionsMap[key]) actionsMap[key].lastFired = timestamp;
    }
    localStorage['yt.leanback.default::recurring_actions'] = JSON.stringify(parsed);
}

function disableWhosWatching(value) {
    const stamp = whosWatchingStamp(
        Date.now(),
        Boolean(value),
        Boolean(configRead('permanentlyEnableWhoIsWatchingMenu'))
    );
    if (stamp == null) return;
    stampRecurringActions(stamp);
}

disableWhosWatching(configRead('enableWhoIsWatchingMenu'));
