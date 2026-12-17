// Custom UI for video player

import { extractAssignedFunctions } from "../utils/ASTParser.js";
import { configRead, configChangeEmitter } from "../config.js";
import { ButtonRenderer } from "./ytUI.js";
import { t } from 'i18next';

let applyPatchRetries = 0;

function applyPatches() {
    if (!window._yttv || !document.querySelector('video')) {
        if (applyPatchRetries++ < 120) setTimeout(applyPatches, 250);
        return;
    }
    const methods = Object.keys(window._yttv).filter(key => {
        return typeof window._yttv[key] === 'function' && window._yttv[key].toString().includes('TRANSPORT_CONTROLS_BUTTON_TYPE_FEATURED_ACTION');
    });

    if (methods.length === 0) {
        if (applyPatchRetries++ < 120) setTimeout(applyPatches, 250);
        return;
    }

    const origMethod = window._yttv[methods[0]];
    if (origMethod.__ttxPatched) return;

    const origSource = origMethod.toString();
    const isClass = /^class\s/.test(origSource);
    let parsedFunctions = [];
    try {
        parsedFunctions = extractAssignedFunctions(origSource);
    } catch (err) {
        console.warn('TizenTubeX: AST parse failed for YtlrPlayerActionsContainer:', err);
    }

    const settingActionGroup = parsedFunctions.find(func => {
        return func.rhs.includes('TRANSPORT_CONTROLS_BUTTON_TYPE_PLAYBACK_SETTINGS');
    })?.left?.split('.')[1];

    const previousButtonName = parsedFunctions.find(func => {
        if (func.rhs.includes('skipNextButton')) {
            const skipNextButtonIndex = func.rhs.indexOf('skipNextButton');
            const skipPreviousButtonIndex = func.rhs.indexOf('skipPreviousButton');
            if (skipPreviousButtonIndex > skipNextButtonIndex) {
                return true;
            }
        }
        return false;
    })?.left?.split('.')[1];

    const nextButtonName = parsedFunctions.find(func => {
        if (func.rhs.includes('skipPreviousButton')) {
            const skipNextButtonIndex = func.rhs.indexOf('skipNextButton');
            const skipPreviousButtonIndex = func.rhs.indexOf('skipPreviousButton');
            if (skipNextButtonIndex > skipPreviousButtonIndex) {
                return true;
            }
        }
        return false;
    })?.left?.split('.')[1];

    const engagementActionButton = parsedFunctions.find(func => func.rhs.includes('props.data.engagementActions'))?.left?.split('.')[1];

    function YtlrPlayerActionsContainer() {
        const args = Array.prototype.slice.call(arguments);

        function constructAsNew(ctor, argsList) {
            if (typeof Reflect !== 'undefined' && typeof Reflect.construct === 'function') {
                return Reflect.construct(ctor, argsList, YtlrPlayerActionsContainer);
            }
            return new origMethod(...argsList);
        }

        if (!(this instanceof YtlrPlayerActionsContainer)) {
            if (isClass) return constructAsNew(origMethod, args);
            return origMethod.apply(this, args);
        }

        let inst;
        if (isClass) {
            inst = constructAsNew(origMethod, args);
        } else {
            origMethod.apply(this, args);
            inst = this;
        }

        const origSettingActionGroup = settingActionGroup ? inst[settingActionGroup] : null;
        if (settingActionGroup && origSettingActionGroup) {
            inst[settingActionGroup] = function () {
                const res = origSettingActionGroup.apply(this, arguments);
                if (!configRead('enableMPButton') || !Array.isArray(res)) return res;
                const idx = res.findIndex(item => item.type === 'TRANSPORT_CONTROLS_BUTTON_TYPE_PLAYBACK_SETTINGS');
                if (idx !== -1 && !res.find(item => item.type === 'TRANSPORT_CONTROLS_BUTTON_TYPE_PIP')) {
                    const swapPip = configRead('enableSwapMPWithPIP');
                    res.splice(idx, 0, {
                        type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_PIP',
                        button: {
                            buttonRenderer: ButtonRenderer(
                                false,
                                swapPip ? t('player.pictureInPicture') : t('player.miniPlayer'),
                                'CLEAR_COOKIES',
                                {
                                    customAction: {
                                        action: swapPip ? 'ENTER_PIP' : 'ENTER_MP'
                                    }
                                }
                            )
                        }
                    });
                }
                return res;
            };
        }

        if (engagementActionButton && inst[engagementActionButton]) {
            const origEngagementActionButton = inst[engagementActionButton];

            inst[engagementActionButton] = function () {
                let res = origEngagementActionButton.apply(this, arguments);
                if (!Array.isArray(res)) return res;

                if (configRead('enableSpeedControlsButton') && !res.find(item => item.type === 'TRANSPORT_CONTROLS_BUTTON_TYPE_SPEED')) {
                    res.push({
                        type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_SPEED',
                        button: {
                            buttonRenderer: ButtonRenderer(
                                false,
                                t('player.playbackSpeed.button'),
                                'SPEEDOMETER',
                                {
                                    customAction: {
                                        action: 'TT_SPEED_SETTINGS_SHOW',
                                    }
                                }
                            )
                        }
                    });
                }

                if (!configRead('enableSuperThanksButton')) {
                    res = res.filter(item =>
                        item.type !== 'TRANSPORT_CONTROLS_BUTTON_TYPE_SUPER_THANKS' &&
                        item.type !== 'TRANSPORT_CONTROLS_BUTTON_TYPE_SHOPPING'
                    );
                }

                if (!configRead('enableAIAskButton')) {
                    res = res.filter(item => item.type !== 'TRANSPORT_CONTROLS_BUTTON_TYPE_YOUCHAT_BUTTON');
                }

                return res;
            };
        }

        if (previousButtonName && nextButtonName) {
            const origPrev = inst[previousButtonName];
            const origNext = inst[nextButtonName];
            inst[previousButtonName] = function () {
                if (!configRead('enablePreviousNextButtons')) {
                    return typeof origPrev === 'function' ? origPrev.apply(this, arguments) : undefined;
                }
                return ButtonRenderer(
                    false,
                    t('player.previous'),
                    'SKIP_PREVIOUS',
                    {
                        signalAction: {
                            signal: 'PLAYER_PLAY_PREVIOUS'
                        }
                    }
                );
            };

            inst[nextButtonName] = function () {
                if (!configRead('enablePreviousNextButtons')) {
                    return typeof origNext === 'function' ? origNext.apply(this, arguments) : undefined;
                }
                return ButtonRenderer(
                    false,
                    t('player.next'),
                    'SKIP_NEXT',
                    {
                        signalAction: {
                            signal: 'PLAYER_PLAY_NEXT'
                        }
                    }
                );
            };
        }

        return inst;
    }

    if (configRead('enablePatchingVideoPlayer')) {
        Object.setPrototypeOf(YtlrPlayerActionsContainer, origMethod);
        YtlrPlayerActionsContainer.prototype = origMethod.prototype;
        YtlrPlayerActionsContainer.__ttxPatched = true;
        window._yttv[methods[0]] = YtlrPlayerActionsContainer;
        window.__ttxPlayerUiPatched = true;
    }
}

function bootPlayerPatches() {
    if (window.__ttxPlayerUiPatched) return;
    applyPatches();
}

configChangeEmitter.addEventListener('configChange', (event) => {
    if (event.detail?.key === 'enablePatchingVideoPlayer' && event.detail.value && !window.__ttxPlayerUiPatched) {
        applyPatchRetries = 0;
        bootPlayerPatches();
    }
});

window.addEventListener('hashchange', () => {
    if (!window.__ttxPlayerUiPatched) {
        applyPatchRetries = 0;
        bootPlayerPatches();
    }
});

if (document.readyState === 'complete' || document.readyState === 'interactive') {
    bootPlayerPatches();
} else {
    window.addEventListener('DOMContentLoaded', bootPlayerPatches);
}
