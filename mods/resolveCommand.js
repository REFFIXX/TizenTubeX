import { configWrite, configRead } from './config.js';
import { enablePip } from './features/pictureInPicture.js';
import modernUI, { optionShow } from './ui/settings.js';
import { speedSettings } from './ui/speedUI.js';
import { showToast, buttonItem, showModal, QrCodeRenderer, overlayPanelItemListRenderer, overlayMessageRenderer } from './ui/ytUI.js';
import checkForUpdates from './features/updater.js';
import { t, changeLanguage } from 'i18next';
import { requestNextAndNavigateChannel, getFeedbackPanelTokens, sendFeedbackToken } from './utils/innerTubeCalls.js';
import qrcode from 'qrcode-npm';
import showGuideSettings from './ui/sidebarModification.js';
import { applyRememberedPosition } from './features/resumePosition.js';
import { resetDecoderHealth } from './features/xtremePlayback.js';
import { togglePerformanceHudOverlay } from './features/performanceHud.js';
import { blockChannelEntry, unblockChannelEntry } from './features/feedControl.js';
import updateStyle, { exportThemeConfig } from './ui/theme.js';
import { runDiagnosticsAndShowModal } from './features/diagnostics.js';

export default function resolveCommand(cmd, _) {
    // resolveCommand function is pretty OP, it can do from opening modals, changing client settings and way more.
    // Because the client might change, we should find it first.

    for (const key in window._yttv) {
        if (window._yttv[key] && window._yttv[key].instance && window._yttv[key].instance.resolveCommand) {
            return window._yttv[key].instance.resolveCommand(cmd, _);
        }
    }
}

export function findFunction(funcName) {
    for (const key in window._yttv) {
        if (window._yttv[key] && window._yttv[key][funcName] && typeof window._yttv[key][funcName] === 'function') {
            return window._yttv[key][funcName];
        }
    }
}

// Patch resolveCommand to be able to change TizenTubeX settings
// Hold back Shorts pivot commands fired merely by focusing the sidebar item (#721 / PR #722)
let pendingShortsCommand = null;
let shortsKeyListenerAdded = false;
let shortsReplayUntil = 0;

function guardShortsFocusKeys() {
    if (shortsKeyListenerAdded || typeof window === 'undefined') return;
    shortsKeyListenerAdded = true;
    window.addEventListener('keydown', (e) => {
        if (e.keyCode === 13 && pendingShortsCommand) {
            const pending = pendingShortsCommand;
            pendingShortsCommand = null;
            shortsReplayUntil = Date.now() + 3000;
            setTimeout(pending, 150);
        } else if (e.keyCode !== 13) {
            pendingShortsCommand = null;
            shortsReplayUntil = 0;
        }
    }, true);
}

function isShortsPivotCommand(cmd) {
    return cmd?.reelWatchEndpoint?.watchEndpointSource === 'REEL_WATCH_ENDPOINT_SOURCE_SHORTS_PIVOT_BAR';
}

function hasPopupCustomAction(items, actionName) {
    if (!Array.isArray(items)) return false;
    return items.some(item => {
        const commands = item?.compactLinkRenderer?.serviceEndpoint?.commandExecutorCommand?.commands;
        return Array.isArray(commands) && commands.some(c => c?.customAction?.action === actionName);
    });
}

function isPlaybackSettingsPopupPatched(items) {
    if (!Array.isArray(items)) return false;
    return items.some(item => {
        const iconType = item?.compactLinkRenderer?.icon?.iconType;
        if (iconType === 'SLOW_MOTION_VIDEO' || iconType === 'SPEEDOMETER') {
            return item?.compactLinkRenderer?.serviceEndpoint?.signalAction?.customAction?.action === 'TT_SPEED_SETTINGS_SHOW';
        }
        return false;
    });
}

export function patchResolveCommand() {
    guardShortsFocusKeys();
    for (const key in window._yttv) {
        if (window._yttv[key] && window._yttv[key].instance && window._yttv[key].instance.resolveCommand) {
            const ogResolve = window._yttv[key].instance.resolveCommand;
            if (ogResolve.isPatchedByTizenTubeX) continue;

            const patchedResolve = function (cmd, _) {
                if (!cmd) return ogResolve.call(this, cmd, _);
                if (cmd && isShortsPivotCommand(cmd) && Date.now() > shortsReplayUntil) {
                    pendingShortsCommand = () => ogResolve.call(this, cmd, _);
                    return true;
                }
                if (cmd?.startInlinePlaybackCommand) {
                    if (!configRead('enablePreviews') || configRead('enableTurboScrollMode')) {
                        return false;
                    }
                    const watchDefault = document.querySelector('ytlr-watch-default');
                    const isWatching = location.hash.includes('/watch') ||
                        (watchDefault && watchDefault.getAttribute('hybridnavfocusable') === 'true');
                    if (isWatching) return false;
                }
                if (cmd.setClientSettingEndpoint) {
                    // Command to change client settings. Use TizenTubeX configuration to change settings.
                    for (const settings of cmd.setClientSettingEndpoint.settingDatas) {
                        if (!settings.clientSettingEnum.item.includes('_')) {
                            for (const setting of cmd.setClientSettingEndpoint.settingDatas) {
                                const valName = Object.keys(setting).find(key => key.includes('Value'));
                                const value = valName === 'intValue' ? Number(setting[valName]) : setting[valName];
                                if (valName === 'arrayValue') {
                                    const arr = configRead(setting.clientSettingEnum.item);
                                    if (arr.includes(value)) {
                                        arr.splice(arr.indexOf(value), 1);
                                    } else {
                                        arr.push(value);
                                    }
                                    configWrite(setting.clientSettingEnum.item, arr);
                                } else configWrite(setting.clientSettingEnum.item, value);
                            }
                        } else if (settings.clientSettingEnum.item === 'I18N_LANGUAGE') {
                            const lang = settings.stringValue;
                            const date = new Date();
                            date.setFullYear(date.getFullYear() + 10);
                            const expires = date.toUTCString();
                            document.cookie = `PREF=hl=${lang}; expires=${expires}; path=/; domain=.youtube.com`;
                            document.cookie = `PREF=hl=${lang}; expires=${expires}; path=/`;
                            try {
                                if (typeof changeLanguage === 'function') changeLanguage(lang);
                            } catch (_) {}
                            resolveCommand({
                                signalAction: {
                                    signal: 'RELOAD_PAGE'
                                }
                            });
                            return true;
                        }
                    }
                } else if (cmd.customAction) {
                    customAction(cmd.customAction.action, cmd.customAction.parameters);
                    return true;
                } else if (cmd?.signalAction?.customAction) {
                    customAction(cmd.signalAction.customAction.action, cmd.signalAction.customAction.parameters);
                    return true;
                } else if (cmd?.showEngagementPanelEndpoint?.customAction) {
                    customAction(cmd.showEngagementPanelEndpoint.customAction.action, cmd.showEngagementPanelEndpoint.customAction.parameters);
                    return true;
                } else if (cmd?.playlistEditEndpoint?.customAction) {
                    customAction(cmd.playlistEditEndpoint.customAction.action, cmd.playlistEditEndpoint.customAction.parameters);
                    return true;
                } else if (cmd?.openPopupAction?.uniqueId === 'playback-settings') {
                    // Patch the playback settings popup to use TizenTubeX speed settings (idempotent across reused commands)
                    const items = cmd.openPopupAction.popup?.overlaySectionRenderer?.overlay?.overlayTwoPanelRenderer?.actionPanel?.overlayPanelRenderer?.content?.overlayPanelItemListRenderer?.items;
                    if (Array.isArray(items)) {
                        if (!isPlaybackSettingsPopupPatched(items)) {
                            for (const item of items) {
                                const iconType = item?.compactLinkRenderer?.icon?.iconType;
                                if (iconType === 'SLOW_MOTION_VIDEO' || iconType === 'SPEEDOMETER') {
                                    item.compactLinkRenderer.subtitle && (item.compactLinkRenderer.subtitle.simpleText = t('player.withTizenTube'));
                                    item.compactLinkRenderer.serviceEndpoint = {
                                        clickTrackingParams: "null",
                                        signalAction: {
                                            customAction: {
                                                action: 'TT_SPEED_SETTINGS_SHOW',
                                                parameters: []
                                            }
                                        }
                                    };
                                }
                            }
                        }

                        if (!hasPopupCustomAction(items, 'ENTER_MP')) {
                            items.splice(Math.min(2, items.length), 0,
                                buttonItem(
                                    { title: t('player.miniPlayer') },
                                    { icon: 'CLEAR_COOKIES' }, [
                                    {
                                        customAction: {
                                            action: 'ENTER_MP'
                                        }
                                    }
                                ])
                            );
                        }

                        if (!hasPopupCustomAction(items, 'TOGGLE_PERFORMANCE_HUD')) {
                            const hudMode = configRead('performanceHudMode') || 'toast';
                            const hudModeLabel = t(`settings.options.xtremePlayback.perfHudMode.${hudMode}`);
                            items.splice(Math.min(3, items.length), 0,
                                buttonItem(
                                    {
                                        title: t('settings.options.xtremePlayback.perfHudMode.title'),
                                        subtitle: hudModeLabel
                                    },
                                    { icon: 'INFO' }, [
                                    {
                                        customAction: {
                                            action: 'TOGGLE_PERFORMANCE_HUD'
                                        }
                                    },
                                    {
                                        signalAction: {
                                            signal: 'POPUP_BACK'
                                        }
                                    }
                                ])
                            );
                        }

                        if (!hasPopupCustomAction(items, 'SHARE')) {
                            items.splice(Math.min(3, items.length), 0,
                                buttonItem(
                                    { title: t('player.share.button') },
                                    { icon: 'OPEN_IN_NEW' }, [
                                    {
                                        customAction: {
                                            action: 'SHARE'
                                        }
                                    }
                                ])
                            );
                        }

                        if (!hasPopupCustomAction(items, 'SCREEN_OFF')) {
                            items.splice(Math.min(3, items.length), 0,
                                buttonItem(
                                    { title: t('player.screenOff') },
                                    { icon: 'EYE_OFF' }, [
                                    {
                                        customAction: {
                                            action: 'SCREEN_OFF'
                                        }
                                    }
                                ])
                            );
                        }

                        if (window.h5vcc && window.h5vcc.tizentube && window.h5vcc.tizentube.HasSystemFeature &&
                            window.h5vcc.tizentube.HasSystemFeature('android.software.picture_in_picture') &&
                            !hasPopupCustomAction(items, 'ENTER_PIP')) {
                            items.splice(Math.min(3, items.length), 0,
                                buttonItem(
                                    { title: t('player.pictureInPicture') },
                                    { icon: 'TV' }, [
                                    {
                                        customAction: {
                                            action: 'ENTER_PIP'
                                        }
                                    },
                                    {
                                        signalAction: {
                                            signal: 'POPUP_BACK'
                                        }
                                    }
                                ])
                            );
                        }

                        if (!hasPopupCustomAction(items, 'TT_SETTINGS_SHOW')) {
                            items.push(
                                buttonItem(
                                    { title: t('settings.ttSettings.title') },
                                    { icon: 'SETTINGS' }, [
                                    {
                                        signalAction: {
                                            signal: 'POPUP_BACK'
                                        }
                                    },
                                    {
                                        customAction: {
                                            action: 'TT_SETTINGS_SHOW'
                                        }
                                    }
                                ])
                            );
                        }
                    }
                } else if (cmd?.watchEndpoint?.videoId) {
                    window.isPipPlaying = false;
                    applyRememberedPosition(cmd.watchEndpoint);
                    const ytlrPlayerContainer = document.querySelector('ytlr-player-container');
                    if (ytlrPlayerContainer) ytlrPlayerContainer.style.removeProperty('z-index');
                }

                if (cmd.customAction) return window._yttv[key].instance.resolveCommand(cmd, _);

                if (cmd.commandExecutorCommand && cmd.commandExecutorCommand.commands) {
                    for (const command of cmd.commandExecutorCommand.commands) {
                        if (command.customAction) {
                            customAction(command.customAction.action, command.customAction.parameters);
                        } else if (command.signalAction?.customAction) {
                            customAction(command.signalAction.customAction.action, command.signalAction.customAction.parameters);
                        } else if (command.showEngagementPanelEndpoint?.customAction) {
                            customAction(command.showEngagementPanelEndpoint.customAction.action, command.showEngagementPanelEndpoint.customAction.parameters);
                        } else if (command.playlistEditEndpoint?.customAction) {
                            customAction(command.playlistEditEndpoint.customAction.action, command.playlistEditEndpoint.customAction.parameters);
                        } else {
                            window._yttv[key].instance.resolveCommand(command, _);
                        }
                    }
                    return true;
                }

                if (cmd?.requestAccountSelectorCommand
                    && cmd.requestAccountSelectorCommand?.identityActionContext?.eventTrigger === 'ACCOUNT_EVENT_TRIGGER_ON_EXIT') {
                    if (!configRead('enableWhosWatchingMenuOnAppExit')) {
                        ogResolve.call(this, {
                            signalAction: {
                                signal: 'EXIT_APP'
                            }
                        });
                        return false;
                    }
                }

                return ogResolve.call(this, cmd, _);
            };
            patchedResolve.isPatchedByTizenTubeX = true;
            window._yttv[key].instance.resolveCommand = patchedResolve;
        }
    }
}

function customAction(action, parameters) {
    switch (action) {
        case 'SETTINGS_UPDATE':
            modernUI(true, parameters);
            break;
        case 'OPTIONS_SHOW':
            optionShow(parameters, parameters.update);
            break;
        case 'SKIP':
            const kE = document.createEvent('Event');
            kE.initEvent('keydown', true, true);
            kE.keyCode = 27;
            kE.which = 27;
            document.dispatchEvent(kE);

            document.querySelector('video').currentTime = parameters.time;
            break;
        case 'TT_SETTINGS_SHOW':
            modernUI();
            break;
        case 'TT_SPEED_SETTINGS_SHOW':
            speedSettings();
            break;
        case 'UPDATE_REMIND_LATER':
            configWrite('dontCheckUpdateUntil', parameters);
            break;
        case 'UPDATE_DOWNLOAD':
            window.h5vcc.tizentube.InstallAppFromURL(parameters);
            showToast(t('settings.options.updater.downloading.title'), t('settings.options.updater.downloading.subtitle'));
            break;
        case 'SET_PLAYER_SPEED':
            const speed = Number(parameters);
            document.querySelector('video').playbackRate = speed;
            break;
        case 'ENTER_MP':
            enablePip();
            break;
        case 'ENTER_PIP':
            window.h5vcc.tizentube.EnterPIP();
            break;
        case 'SHOW_TOAST':
            showToast('TizenTubeX', parameters);
            break;
        case 'ADD_TO_QUEUE':
            window.queuedVideos.videos.push(parameters);
            showToast('TizenTubeX', t('toasts.videoAddedToQueue'));
            break;
        case 'CLEAR_QUEUE':
            window.queuedVideos.videos = [];
            showToast('TizenTubeX', t('toasts.videoQueueCleared'));
            break;
        case 'CHECK_FOR_UPDATES':
            checkForUpdates(true);
            break;
        case 'GO_TO_CHANNEL':
            requestNextAndNavigateChannel(parameters);
            break;
        case 'NOT_INTERESTED':
            markFeedback(parameters, 0, true);
            break;
        case 'DONT_RECOMMEND_CHANNEL':
            markFeedback(parameters, 1, false);
            break;
        case 'FEEDBACK_REASON':
            sendFeedbackToken(parameters.token)
                .then(() => {
                    resolveCommand({
                        signalAction: {
                            signal: 'POPUP_BACK'
                        }
                    });
                    showToast('TizenTubeX', t('toasts.feedbackSent'));
                })
                .catch(err => console.error('TizenTubeX: failed to send feedback:', err));
            break;
        case 'SHARE':
            const videoPlayer = document.querySelector('.html5-video-player');
            const videoData = videoPlayer.getVideoData();
            const videoId = videoData.video_id;
            const shareUrl = `https://www.youtube.com/watch?v=${videoId}`;

            const qr = qrcode.qrcode(6, 'H');
            qr.addData(shareUrl);
            qr.make();

            const qrDataImgTag = qr.createImgTag(8, 8);
            const qrDataUrl = qrDataImgTag.match(/src="([^"]+)"/)[1];

            showModal({
                title: t('player.share.title'),
            }, overlayPanelItemListRenderer([
                overlayMessageRenderer(t('player.share.qrCodeScanMessage')),
                QrCodeRenderer(qrDataUrl)
            ]), 'tt-share-modal');
            break;
        case 'SHOW_GUIDE_BUTTONS':
            showGuideSettings('SHOW_GUIDE_BUTTONS', parameters);
            break;
        case 'RELOAD_GUIDE_OPTIONS':
            showGuideSettings(parameters.settingType, true);
            break;
        case 'MOVE_GUIDE_BUTTON':
            showGuideSettings('MOVE_GUIDE_BUTTON', parameters);
            break;
        case 'SHOW_GUIDE_SETTINGS':
            showGuideSettings(parameters);
            break;
        case 'ADD_OR_REMOVE_CHANNEL_TO_SIDEBAR':
            const sortedSidebarContents = configRead('sidebarContentsOrder');

            if (sortedSidebarContents.find(item => item.browseId === parameters.browseId)) {
                sortedSidebarContents.splice(sortedSidebarContents.findIndex(item => item.browseId === parameters.browseId), 1);
            } else {
                sortedSidebarContents.push({
                    browseId: parameters.browseId,
                    title: parameters.title,
                });
            }
            configWrite('sidebarContentsOrder', sortedSidebarContents);
            showToast(t('toasts.sidebarContentsUpdated.title'), t('toasts.sidebarContentsUpdated.subtitle'));
            break;
        case 'SCREEN_OFF':
            window.__ttxHiddenByScreenOff = [];
            for (const child of document.body.children) {
                const tag = child.tagName.toLowerCase();
                if (tag === 'script' || tag === 'svg' || tag === 'style') continue;
                if (child.classList?.contains('ytaf-ui-container')) continue;
                const prevDisplay = child.style.display;
                const prevPriority = child.style.getPropertyPriority('display');
                if (prevDisplay === 'none') continue;
                window.__ttxHiddenByScreenOff.push({ el: child, prevDisplay, prevPriority });
                child.style.setProperty('display', 'none', 'important');
            }
            window.screenTurnedOffAt = Date.now();
            break;
        case 'BACKUP_SETTINGS': {
            const rawCfg = window.localStorage['ytaf-configuration'] || '{}';
            fetch('/__tizentubex__/backup', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: rawCfg
            })
                .then(res => {
                    if (!res.ok) throw new Error('Backup failed');
                    showToast('TizenTubeX', t('toasts.backupSaved'));
                })
                .catch(() => showToast('TizenTubeX', t('toasts.backupFailed')));
            break;
        }
        case 'RESTORE_SETTINGS':
            fetch('/__tizentubex__/backup')
                .then(res => {
                    if (!res.ok) throw new Error('No backup');
                    return res.json();
                })
                .then(data => {
                    if (!data || typeof data !== 'object') throw new Error('Invalid backup');
                    window.localStorage['ytaf-configuration'] = JSON.stringify(data);
                    showToast('TizenTubeX', t('toasts.backupRestored'));
                    setTimeout(() => location.reload(), 1200);
                })
                .catch(() => showToast('TizenTubeX', t('toasts.backupNotFound')));
            break;
        case 'RESET_SETTINGS':
            delete window.localStorage['ytaf-configuration'];
            showToast('TizenTubeX', t('toasts.settingsReset'));
            setTimeout(() => location.reload(), 1200);
            break;
        case 'TOGGLE_PERFORMANCE_HUD':
            togglePerformanceHudOverlay();
            break;
        case 'RESET_DECODER_HEALTH':
            resetDecoderHealth();
            showToast('TizenTubeX', t('toasts.decoderHealthReset'));
            break;
        case 'BLOCK_CHANNEL':
            if (blockChannelEntry(parameters)) {
                showToast('TizenTubeX', t('toasts.channelBlocked', { channel: parameters?.name || parameters?.browseId || '' }));
            }
            break;
        case 'UNBLOCK_CHANNEL':
            unblockChannelEntry(parameters?.identifier);
            showToast('TizenTubeX', t('toasts.channelUnblocked', { channel: parameters?.name || parameters?.identifier || '' }));
            customAction('MANAGE_BLOCKED_CHANNELS', { update: true });
            break;
        case 'MANAGE_BLOCKED_CHANNELS': {
            const blocked = configRead('blockedChannels') || [];
            const items = blocked.length === 0
                ? [overlayMessageRenderer(t('settings.options.feedControl.noBlocked'))]
                : blocked.map(entry => {
                    const name = typeof entry === 'object' ? (entry.name || entry.browseId) : String(entry);
                    const id = typeof entry === 'object' ? (entry.browseId || entry.name) : String(entry);
                    return buttonItem({ title: name, subtitle: t('videoMenu.blockChannel') }, { icon: 'REMOVE' }, [{
                        customAction: { action: 'UNBLOCK_CHANNEL', parameters: { identifier: id, name } }
                    }]);
                });
            showModal({ title: t('settings.options.feedControl.blockedChannels') }, overlayPanelItemListRenderer(items), 'tt-blocked-channels', Boolean(parameters?.update));
            break;
        }
        case 'ADD_CONTENT_FILTER':
            openTvTextPrompt(
                t('settings.options.feedControl.customFilters'),
                '',
                (kw) => {
                    const clean = String(kw || '').trim();
                    if (!clean) return;
                    const list = (configRead('customContentFilters') || []).slice();
                    if (!list.some(k => k.toLowerCase() === clean.toLowerCase())) {
                        list.push(clean);
                        configWrite('customContentFilters', list);
                    }
                    showToast('TizenTubeX', t('toasts.filterAdded', { keyword: clean }));
                }
            );
            break;
        case 'REMOVE_CONTENT_FILTER': {
            const target = String(parameters?.keyword || '').toLowerCase();
            const filtered = (configRead('customContentFilters') || []).filter(k => String(k).toLowerCase() !== target);
            configWrite('customContentFilters', filtered);
            showToast('TizenTubeX', t('toasts.filterRemoved', { keyword: parameters?.keyword || '' }));
            customAction('MANAGE_CONTENT_FILTERS', { update: true });
            break;
        }
        case 'MANAGE_CONTENT_FILTERS': {
            const filters = configRead('customContentFilters') || [];
            const items = [
                buttonItem({ title: t('settings.options.feedControl.addFilter') }, { icon: 'ADD' }, [{
                    customAction: { action: 'ADD_CONTENT_FILTER' }
                }])
            ];
            if (filters.length === 0) {
                items.push(overlayMessageRenderer(t('settings.options.feedControl.noFilters')));
            } else {
                for (const kw of filters) {
                    items.push(buttonItem({ title: kw }, { icon: 'REMOVE' }, [{
                        customAction: { action: 'REMOVE_CONTENT_FILTER', parameters: { keyword: kw } }
                    }]));
                }
            }
            showModal({ title: t('settings.options.feedControl.customFilters') }, overlayPanelItemListRenderer(items), 'tt-content-filters', Boolean(parameters?.update));
            break;
        }
        case 'SEARCH_SUBSCRIPTIONS':
            openTvTextPrompt(
                t('settings.options.feedControl.searchSubs'),
                window.__ttxSubscriptionSearchQuery || '',
                (q) => {
                    window.__ttxSubscriptionSearchQuery = String(q || '').trim();
                    resolveCommand({ browseEndpoint: { browseId: 'FEsubscriptions' } });
                    setTimeout(() => resolveCommand({ signalAction: { signal: 'SOFT_RELOAD_PAGE' } }), 350);
                }
            );
            break;
        case 'CLEAR_SUBSCRIPTIONS_SEARCH':
            window.__ttxSubscriptionSearchQuery = '';
            resolveCommand({ browseEndpoint: { browseId: 'FEsubscriptions' } });
            setTimeout(() => resolveCommand({ signalAction: { signal: 'SOFT_RELOAD_PAGE' } }), 350);
            break;
        case 'SAVE_CUSTOM_THEME':
            fetch('/__tizentubex__/themes', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(exportThemeConfig())
            })
                .then(res => {
                    if (!res.ok) throw new Error('Save failed');
                    showToast('TizenTubeX', t('toasts.themeSaved'));
                })
                .catch(() => showToast('TizenTubeX', t('toasts.backupFailed')));
            break;
        case 'LOAD_CUSTOM_THEME':
            fetch('/__tizentubex__/themes')
                .then(res => {
                    if (!res.ok) throw new Error('Not found');
                    return res.json();
                })
                .then(themeData => {
                    if (!themeData || typeof themeData !== 'object') throw new Error('Invalid');
                    if (themeData.themePreset) configWrite('themePreset', themeData.themePreset);
                    if (themeData.themeAccentColor) configWrite('themeAccentColor', themeData.themeAccentColor);
                    if (themeData.layoutDensity) configWrite('layoutDensity', themeData.layoutDensity);
                    if (themeData.enableReducedMotion !== undefined) configWrite('enableReducedMotion', Boolean(themeData.enableReducedMotion));
                    if (themeData.focusContainerColor) configWrite('focusContainerColor', themeData.focusContainerColor);
                    if (themeData.routeColor) configWrite('routeColor', themeData.routeColor);
                    updateStyle();
                    showToast('TizenTubeX', t('toasts.themeLoaded'));
                })
                .catch(() => showToast('TizenTubeX', t('toasts.themeLoadFailed')));
            break;
        case 'EXPORT_THEME_JSON': {
            const payload = JSON.stringify(exportThemeConfig());
            const qr = qrcode.qrcode(8, 'L');
            qr.addData(payload);
            qr.make();
            const qrUrl = qr.createImgTag(6, 6).match(/src="([^"]+)"/)[1];
            showModal(
                { title: t('settings.options.themeStudio.exportProfile'), subtitle: payload },
                overlayPanelItemListRenderer([QrCodeRenderer(qrUrl), overlayMessageRenderer(payload)]),
                'tt-theme-export'
            );
            break;
        }
        case 'RUN_DIAGNOSTICS':
            runDiagnosticsAndShowModal();
            break;
    }
}

function openTvTextPrompt(title, initialValue, onSubmit) {
    if (typeof document === 'undefined' || !document.body) return;
    document.getElementById('ttx-text-input-modal')?.remove();

    const overlay = document.createElement('div');
    overlay.id = 'ttx-text-input-modal';
    overlay.style.cssText = 'position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483646;background:rgba(15,14,16,0.85);display:flex;align-items:center;justify-content:center;';
    overlay.innerHTML = [
        '<div style="background:#221F22;border:2px solid #78DCE8;border-radius:14px;padding:28px 34px;min-width:540px;color:#FCFCFA;font-family:Roboto,Arial,sans-serif;">',
        '<div id="ttx-prompt-title" style="font-size:28px;font-weight:700;margin-bottom:14px;color:#FFD866;"></div>',
        '<input id="ttx-prompt-input" type="text" style="width:100%;box-sizing:border-box;padding:14px 16px;font-size:24px;background:#2D2A2E;color:#FCFCFA;border:2px solid #403E41;border-radius:8px;outline:none;" />',
        '<div style="margin-top:8px;font-size:16px;color:#939293;">Press OK to type • Down for OK / Cancel • Back to close</div>',
        '<div style="margin-top:16px;display:flex;justify-content:flex-end;">',
        '<button id="ttx-prompt-cancel" style="padding:10px 22px;font-size:20px;border-radius:8px;border:2px solid #403E41;background:#2D2A2E;color:#FCFCFA;">Cancel</button>',
        '<button id="ttx-prompt-ok" style="padding:10px 24px;font-size:20px;margin-left:12px;border-radius:8px;border:2px solid transparent;background:#78DCE8;color:#221F22;font-weight:700;">OK</button>',
        '</div>',
        '</div>'
    ].join('');
    document.body.appendChild(overlay);

    const titleEl = document.getElementById('ttx-prompt-title');
    const input = document.getElementById('ttx-prompt-input');
    const cancelBtn = document.getElementById('ttx-prompt-cancel');
    const okBtn = document.getElementById('ttx-prompt-ok');
    if (titleEl) titleEl.textContent = String(title || '');
    input.value = initialValue || '';

    const setFocusOutline = (target) => {
        input.style.borderColor = target === input ? '#FFD866' : '#403E41';
        cancelBtn.style.borderColor = target === cancelBtn ? '#FFD866' : '#403E41';
        okBtn.style.borderColor = target === okBtn ? '#FFD866' : 'transparent';
        target.focus();
    };
    setFocusOutline(input);

    const close = () => overlay.remove();
    const submit = () => {
        const val = input.value;
        close();
        onSubmit(val);
    };
    okBtn.addEventListener('click', submit);
    cancelBtn.addEventListener('click', close);
    overlay.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.keyCode === 40) {
            e.preventDefault();
            if (document.activeElement === input) setFocusOutline(okBtn);
        } else if (e.keyCode === 38) {
            e.preventDefault();
            if (document.activeElement === okBtn || document.activeElement === cancelBtn) setFocusOutline(input);
        } else if (e.keyCode === 37 && document.activeElement === okBtn) {
            e.preventDefault();
            setFocusOutline(cancelBtn);
        } else if (e.keyCode === 39 && document.activeElement === cancelBtn) {
            e.preventDefault();
            setFocusOutline(okBtn);
        } else if (e.keyCode === 13) {
            if (document.activeElement === cancelBtn) {
                e.preventDefault();
                close();
            } else if (document.activeElement === okBtn) {
                e.preventDefault();
                submit();
            }
        } else if (e.keyCode === 65376) {
            e.preventDefault();
            if (input.value.trim()) submit();
            else setFocusOutline(okBtn);
        } else if (e.keyCode === 65385) {
            e.preventDefault();
            close();
        } else if (e.keyCode === 10009 || e.keyCode === 27) {
            e.preventDefault();
            close();
        }
    }, true);
}

// YouTube moved the "Not interested" / "Don't recommend channel" feedback tokens
// out of the long press menu into an engagement panel (see getFeedbackPanel in
// adblock.js). Fetch the panel first, then send the feedback with the token it
// returns (token 0 = "Not interested", token 1 = "Don't recommend channel").
// If YouTube asks for a dismissal reason, present the reasons in a modal and send
// the selected one (see FEEDBACK_REASON).
async function markFeedback(parameters, tokenIndex, showReasons) {
    try {
        const tokens = await getFeedbackPanelTokens(parameters.panelId, parameters.params);
        const token = tokens[tokenIndex];
        if (!token) return;

        const response = await sendFeedbackToken(token);
        if (!showReasons) return;

        const dismissal = response?.feedbackResponses?.[0]?.followUpDialog?.dismissalFollowUpRenderer;
        const reasons = dismissal?.reasons;
        if (!Array.isArray(reasons) || !reasons.length) return;

        const buttons = reasons.map((reason) => buttonItem(
            { title: extractText(reason.title) },
            null,
            [
                {
                    signalAction: {
                        signal: 'POPUP_BACK'
                    }
                },
                {
                    customAction: {
                        action: 'FEEDBACK_REASON',
                        parameters: { token: reason.token }
                    }
                }
            ]
        ));
        showModal(extractText(dismissal.dismissalReasonsPrompt), overlayPanelItemListRenderer(buttons), 'tt-feedback-reasons');
    } catch (err) {
        console.error('TizenTubeX: failed to mark feedback:', err);
    }
}

function extractText(text) {
    if (!text) return '';
    if (text.simpleText) return text.simpleText;
    if (text.content) return text.content;
    if (Array.isArray(text.runs)) return text.runs.map((run) => run?.text ?? '').join('');
    return String(text);
}