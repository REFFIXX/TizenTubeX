// TizenTubeX Cobalt Update Checker

import { buttonItem, showModal, showToast, overlayPanelItemListRenderer, scrollPaneRenderer, overlayMessageRenderer } from '../ui/ytUI.js';
import { configRead } from '../config.js';
import { t } from 'i18next';

// If TizenTubeX is not running on Cobalt, do nothing
// Add a timeout since reloading the home page while the updater pop up is shown causes the pop up to instantly disappear.
const updateTimer = setTimeout(() => {
    if (window.h5vcc && window.h5vcc.tizentube && configRead('enableUpdater')) {
        const currentEpoch = Math.floor(Date.now() / 1000);
        if (configRead('dontCheckUpdateUntil') > currentEpoch) {
            console.info('Skipping update check until', new Date(configRead('dontCheckUpdateUntil') * 1000).toLocaleString());
        } else checkForUpdates();
    }
}, 2500);
if (updateTimer && typeof updateTimer.unref === 'function') updateTimer.unref();

export function selectTizenUpdateUrl(assets) {
    const list = Array.isArray(assets) ? assets : [];
    const packages = list.filter(asset => typeof asset?.name === 'string'
        && asset.name.toLowerCase().endsWith('.wgt')
        && asset.browser_download_url);
    // GitHub does not guarantee asset order, and the starter is a different app.
    const wgt = packages.find(asset => /cobalt/i.test(asset.name))
        || packages.find(asset => !/starter/i.test(asset.name));
    return wgt ? wgt.browser_download_url : null;
}

export function isNewerRelease(current, latest) {
    const parse = (value) => String(value || '').trim().replace(/^v/i, '').split('.').map(part => parseInt(part, 10) || 0);
    const currentParts = parse(current);
    const latestParts = parse(latest);
    const length = Math.max(currentParts.length, latestParts.length);
    for (let i = 0; i < length; i++) {
        const currentPart = currentParts[i] || 0;
        const latestPart = latestParts[i] || 0;
        if (latestPart > currentPart) return true;
        if (latestPart < currentPart) return false;
    }
    return false;
}

function getLatestRelease() {
    return fetch('https://api.github.com/repos/REFFIXX/TizenTubeX/releases/latest')
        .then(response => {
            if (!response.ok) {
                throw new Error('Network response was not ok');
            }
            return response.json();
        });
}

function checkForUpdates(showNoUpdateToast) {
    if (!window.h5vcc?.tizentube?.GetVersion) return;
    const currentAppVersion = window.h5vcc.tizentube.GetVersion();
    const currentEpoch = Math.floor(Date.now() / 1000);

    getLatestRelease()
        .then(release => {
            const latestVersion = release.tag_name || '';
            const releaseDate = new Date(release.published_at).getTime() / 1000;
            const downloadUrl = selectTizenUpdateUrl(release?.assets);
            if (!downloadUrl) return;

            if (isNewerRelease(currentAppVersion, latestVersion)) {
                console.info(`New version available: ${latestVersion} (current: ${currentAppVersion})`);
                const msg = `${t('settings.options.updater.releaseDate', { date: new Date(releaseDate * 1000).toLocaleString() })}\n${release.body || ''}`.replace(/#/g, '').replace(/\*/g, '').trim();

                const buttons = [
                    buttonItem(
                        { title: t('settings.options.updater.updateNow.title'), subtitle: t('settings.options.updater.updateNow.subtitle') },
                        { icon: 'DOWN_ARROW' },
                        [
                            {
                                customAction: {
                                    action: 'UPDATE_DOWNLOAD',
                                    parameters: downloadUrl
                                }
                            },
                            {
                                signalAction: {
                                    signal: 'POPUP_BACK'
                                }
                            }
                        ]
                    ),
                    buttonItem(
                        { title: t('settings.options.updater.remindLater.title'), subtitle: t('settings.options.updater.remindLater.subtitle') },
                        { icon: 'SEARCH_HISTORY' },
                        [
                            {
                                customAction: {
                                    action: 'UPDATE_REMIND_LATER',
                                    parameters: currentEpoch + 86400
                                }
                            },
                            {
                                signalAction: {
                                    signal: 'POPUP_BACK'
                                }
                            }
                        ]
                    )
                ];

                // Add an empty message so the CSS doesn't get screwed after user input
                buttons.push(overlayMessageRenderer(' '));
                buttons.push(overlayMessageRenderer(msg));

                showModal(
                    {
                        title: t('settings.options.updater.updateAvailable.title'),
                        subtitle: t('settings.options.updater.updateAvailable.subtitle', { latestVersion, currentVersion: currentAppVersion })
                    },
                    overlayPanelItemListRenderer(buttons),
                    'tt-update-modal',
                    false
                )
            } else {
                console.info('You are using the latest version of TizenTubeX.');
                if (showNoUpdateToast) {
                    showToast(t('settings.options.updater.upToDate.title'), t('settings.options.updater.upToDate.subtitle', { version: currentAppVersion }), null);
                }
            }
        })
        .catch(error => {
            console.error('Error fetching the latest release:', error);
            if (showNoUpdateToast) {
                showToast(t('settings.options.updater.checkFailed.title'), t('settings.options.updater.checkFailed.subtitle'), null);
            }
        });
}

export default checkForUpdates;