import { configChangeEmitter, configRead } from '../config.js';

configChangeEmitter.addEventListener('configChange', (event) => {
    const { key } = event.detail;
    if (key === 'enableWhoIsWatchingMenu' || key === 'permanentlyEnableWhoIsWatchingMenu') {
        disableWhosWatching(configRead('enableWhoIsWatchingMenu'));
    }
});

let interval = null;

function disableWhosWatching(value) {
    if (interval) {
        clearInterval(interval);
        interval = null;
    }

    const rawRecurring = localStorage['yt.leanback.default::recurring_actions'];
    if (!rawRecurring) return;

    let LeanbackRecurringActions;
    try {
        LeanbackRecurringActions = JSON.parse(rawRecurring);
    } catch (_) {
        return;
    }

    const actionsMap = LeanbackRecurringActions?.data?.data;
    if (!actionsMap) return;

    const shouldPermanentlyEnable = configRead('permanentlyEnableWhoIsWatchingMenu');
    const date = new Date();
    if (!value) {
        // Setting it after 7 days should be enough, as it'll get executed every time the app launches.
        date.setDate(date.getDate() + 7);
        actionsMap["startup-screen-account-selector-with-guest"] &&
            (actionsMap["startup-screen-account-selector-with-guest"].lastFired = date.getTime());
        actionsMap.whos_watching_fullscreen_zero_accounts &&
            (actionsMap.whos_watching_fullscreen_zero_accounts.lastFired = date.getTime());
        actionsMap["startup-screen-signed-out-welcome-back"] &&
            (actionsMap["startup-screen-signed-out-welcome-back"].lastFired = date.getTime());
        localStorage['yt.leanback.default::recurring_actions'] = JSON.stringify(LeanbackRecurringActions);
    } else {
        // Do nothing if the last fired action is less than 2 hours ago.
        const lastFired = actionsMap["startup-screen-account-selector-with-guest"]?.lastFired;
        if (lastFired && date.getTime() - lastFired > 0 && date.getTime() - lastFired < 2 * 60 * 60 * 1000 && !shouldPermanentlyEnable) {
            return;
        }
        function setActions(offsetDays = 0) {
            let parsed;
            try {
                parsed = JSON.parse(localStorage['yt.leanback.default::recurring_actions'] || '{}');
            } catch (_) {
                return;
            }
            const map = parsed?.data?.data;
            if (!map) return;
            const d = new Date();
            if (offsetDays) d.setDate(d.getDate() + offsetDays);
            const ts = d.getTime();
            map["startup-screen-account-selector-with-guest"] &&
                (map["startup-screen-account-selector-with-guest"].lastFired = ts);
            map.whos_watching_fullscreen_zero_accounts &&
                (map.whos_watching_fullscreen_zero_accounts.lastFired = ts);
            map["startup-screen-signed-out-welcome-back"] &&
                (map["startup-screen-signed-out-welcome-back"].lastFired = ts);
            localStorage['yt.leanback.default::recurring_actions'] = JSON.stringify(parsed);
        }
        setActions(0);
        if (shouldPermanentlyEnable) {
            setActions(-7);
            interval = setInterval(() => setActions(-7), 60 * 1000);
            if (typeof interval.unref === 'function') interval.unref();
        }
    }
}

disableWhosWatching(configRead('enableWhoIsWatchingMenu'));
