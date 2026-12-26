import { configWrite, configRead, configReplaceAll, configReset } from './config.js';
import { enablePip, cleanupPip } from './features/pictureInPicture.js';
import modernUI, { optionShow, sleepTimerMenu } from './ui/settings.js';
import { speedSettings } from './ui/speedUI.js';
import { showToast, buttonItem, showModal, QrCodeRenderer, overlayPanelItemListRenderer, overlayMessageRenderer } from './ui/ytUI.js';
import checkForUpdates from './features/updater.js';
import { t, changeLanguage } from 'i18next';
import { requestNextAndNavigateChannel, getFeedbackPanelTokens, sendFeedbackToken } from './utils/innerTubeCalls.js';
import qrcode from 'qrcode-npm';
import showGuideSettings from './ui/sidebarModification.js';
import { applyRememberedPosition } from './features/resumePosition.js';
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
                    const settingDatas = cmd.setClientSettingEndpoint.settingDatas;
                    if (Array.isArray(settingDatas)) {
                        let handledCustom = false;
                        for (const setting of settingDatas) {
                            const item = setting?.clientSettingEnum?.item;
                            if (!item) continue;
                            if (!item.includes('_')) {
                                handledCustom = true;
                                const valName = Object.keys(setting).find(k => k.includes('Value'));
                                if (!valName) continue;
                                const value = valName === 'intValue' ? Number(setting[valName]) : setting[valName];
                                if (valName === 'arrayValue') {
                                    const existing = configRead(item);
                                    const arr = Array.isArray(existing) ? existing.slice() : [];
                                    if (arr.includes(value)) {
                                        arr.splice(arr.indexOf(value), 1);
                                    } else {
                                        arr.push(value);
                                    }
                                    configWrite(item, arr);
                                } else {
                                    configWrite(item, value);
                                }
                            } else if (item === 'I18N_LANGUAGE') {
                                const lang = setting.stringValue;
                                const date = new Date();
                                date.setFullYear(date.getFullYear() + 10);
                                const expires = date.toUTCString();
                                const prefMatch = document.cookie.match(/(?:^|;\s*)PREF=([^;]*)/);
                                const parts = prefMatch && prefMatch[1]
                                    ? prefMatch[1].split('&').filter(p => p && !p.startsWith('hl='))
                                    : [];
                                parts.push(`hl=${lang}`);
                                const domainAttr = window.location?.hostname?.endsWith('youtube.com') ? '; domain=.youtube.com' : '';
                                document.cookie = `PREF=${parts.join('&')}; expires=${expires}; path=/${domainAttr}`;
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
                        if (handledCustom) return true;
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

                        if (!hasPopupCustomAction(items, 'SLEEP_TIMER_SHOW')) {
                            items.push(
                                buttonItem(
                                    { title: t('settings.options.videoPlayer.options.sleepTimer.title') },
                                    { icon: 'TIMER' }, [
                                    {
                                        customAction: {
                                            action: 'SLEEP_TIMER_SHOW'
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
                    cleanupPip();
                    applyRememberedPosition(cmd.watchEndpoint);
                    const ytlrPlayerContainer = document.querySelector('ytlr-player-container');
                    if (ytlrPlayerContainer) ytlrPlayerContainer.style.removeProperty('z-index');
                }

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
        case 'SKIP': {
            const kE = document.createEvent('Event');
            kE.initEvent('keydown', true, true);
            kE.keyCode = 27;
            kE.which = 27;
            document.dispatchEvent(kE);

            const skipVideo = document.querySelector('video');
            const skipTime = Number(parameters?.time);
            if (skipVideo && Number.isFinite(skipTime)) {
                skipVideo.currentTime = skipTime;
            }
            break;
        }
        case 'TT_SETTINGS_SHOW':
            modernUI();
            break;
        case 'SLEEP_TIMER_SHOW': {
            const menu = sleepTimerMenu();
            const current = menu.options.findIndex(option => option.value === configRead('sleepTimer'));
            optionShow(Object.assign({ selectedIndex: Math.max(0, current) }, menu), false);
            break;
        }
        case 'TT_SPEED_SETTINGS_SHOW':
            speedSettings();
            break;
        case 'UPDATE_REMIND_LATER':
            configWrite('dontCheckUpdateUntil', parameters);
            break;
        case 'UPDATE_DOWNLOAD':
            if (window.h5vcc?.tizentube?.InstallAppFromURL) {
                window.h5vcc.tizentube.InstallAppFromURL(parameters);
                showToast(t('settings.options.updater.downloading.title'), t('settings.options.updater.downloading.subtitle'));
            }
            break;
        case 'SET_PLAYER_SPEED': {
            const speed = Number(parameters);
            const speedVideo = document.querySelector('video');
            if (speedVideo && Number.isFinite(speed) && speed > 0) {
                speedVideo.playbackRate = speed;
            }
            break;
        }
        case 'ENTER_MP':
            enablePip();
            break;
        case 'ENTER_PIP':
            window.h5vcc?.tizentube?.EnterPIP?.();
            break;
        case 'SHOW_TOAST':
            showToast('TizenTubeX', parameters);
            break;
        case 'ADD_TO_QUEUE':
            if (!window.queuedVideos) window.queuedVideos = { videos: [], lastVideoId: null };
            window.queuedVideos.videos.push(parameters);
            showToast('TizenTubeX', t('toasts.videoAddedToQueue'));
            break;
        case 'CLEAR_QUEUE':
            if (!window.queuedVideos) window.queuedVideos = { videos: [], lastVideoId: null };
            window.queuedVideos.videos = [];
            window.queuedVideos.lastVideoId = null;
            showToast('TizenTubeX', t('toasts.videoQueueCleared'));
            break;
        case 'CHECK_FOR_UPDATES':
            checkForUpdates(true);
            break;
        case 'RUN_DIAGNOSTICS':
            runDiagnosticsAndShowModal(Boolean(parameters?.update));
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
                    showToast('TizenTubeX', t('toasts.feedbackSent'));
                })
                .catch(err => console.error('TizenTubeX: failed to send feedback:', err));
            break;
        case 'SHARE': {
            const videoPlayer = document.querySelector('.html5-video-player');
            const videoData = videoPlayer?.getVideoData?.();
            const videoId = videoData?.video_id;
            if (!videoId) break;
            const shareUrl = `https://www.youtube.com/watch?v=${videoId}`;

            const qr = qrcode.qrcode(6, 'H');
            qr.addData(shareUrl);
            qr.make();

            const qrDataImgTag = qr.createImgTag(8, 8);
            const qrMatch = qrDataImgTag.match(/src="([^"]+)"/);
            if (!qrMatch) break;
            const qrDataUrl = qrMatch[1];

            showModal({
                title: t('player.share.title'),
            }, overlayPanelItemListRenderer([
                overlayMessageRenderer(t('player.share.qrCodeScanMessage')),
                QrCodeRenderer(qrDataUrl)
            ]), 'tt-share-modal');
            break;
        }
        case 'SHOW_GUIDE_BUTTONS':
            showGuideSettings('SHOW_GUIDE_BUTTONS', parameters);
            break;
        case 'RELOAD_GUIDE_OPTIONS':
            showGuideSettings(parameters.settingType, true, parameters.idx);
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
            if (window.screenTurnedOffAt) break;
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
                    configReplaceAll(data);
                    showToast('TizenTubeX', t('toasts.backupRestored'));
                    setTimeout(() => location.reload(), 1200);
                })
                .catch(() => showToast('TizenTubeX', t('toasts.backupNotFound')));
            break;
        case 'RESET_SETTINGS':
            configReset();
            showToast('TizenTubeX', t('toasts.settingsReset'));
            setTimeout(() => location.reload(), 1200);
            break;
    }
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