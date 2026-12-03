import { configChangeEmitter, configRead } from '../config.js';

configChangeEmitter.addEventListener('configChange', (event) => {
    const { key, value } = event.detail;
    if (key === 'enableWhoIsWatchingMenu') {
        disableWhosWatching(value);
    }
});

let interval;

function disableWhosWatching(value) {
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
        function setActions() {
            actionsMap["startup-screen-account-selector-with-guest"] &&
                (actionsMap["startup-screen-account-selector-with-guest"].lastFired = date.getTime());
            actionsMap.whos_watching_fullscreen_zero_accounts &&
                (actionsMap.whos_watching_fullscreen_zero_accounts.lastFired = date.getTime());
            actionsMap["startup-screen-signed-out-welcome-back"] &&
                (actionsMap["startup-screen-signed-out-welcome-back"].lastFired = date.getTime());
            localStorage['yt.leanback.default::recurring_actions'] = JSON.stringify(LeanbackRecurringActions);
        }
        setActions();
        if (shouldPermanentlyEnable) {
            date.setDate(date.getDate() - 7);
            setActions();
            interval = setInterval(setActions, 60 * 1000);
        } else if (interval) clearInterval(interval);
    }
}

disableWhosWatching(configRead('enableWhoIsWatchingMenu'));
