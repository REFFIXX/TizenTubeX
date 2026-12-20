// Picture in Picture Mode for TizenTubeX

import resolveCommand from "../resolveCommand.js";
import { configRead } from "../config.js";

window.isPipPlaying = false;
let PlayerService = null;
let pipBodyObserver = null;

let pipLoadAttempts = 0;
function pipLoad() {
    if (!window._yttv) {
        if (pipLoadAttempts++ < 40) setTimeout(pipLoad, 250);
        return;
    }
    const mappings = Object.values(window._yttv).find(a => a && a.mappings);
    if (!mappings) {
        if (pipLoadAttempts++ < 40) setTimeout(pipLoad, 250);
        return;
    }
    PlayerService = mappings.get('PlayerService');
    const PlaybackPreviewService = mappings.get('PlaybackPreviewService');
    if (!PlaybackPreviewService) return;
    const PlaybackPreviewServiceStart = PlaybackPreviewService.start;
    const PlaybackPreviewServiceStop = PlaybackPreviewService.stop;

    PlaybackPreviewService.start = function (...args) {
        if (window.isPipPlaying || !configRead('enablePreviews') || configRead('enableTurboScrollMode')) return;
        return PlaybackPreviewServiceStart.apply(this, args);
    };

    PlaybackPreviewService.stop = function (...args) {
        if (window.isPipPlaying) return;
        return PlaybackPreviewServiceStop.apply(this, args);
    };
}

if (document.readyState === 'complete') {
    pipLoad();
} else {
    window.addEventListener('load', pipLoad);
}

const originalClasses = {
    ytlrSearchVoice: {
        length: 0,
        classes: []
    },
    ytlrSearchVoiceMicButton: {
        length: 0,
        classes: []
    }
};

function ensurePipButton() {
    if (!window.isPipPlaying) return;
    const searchBar = document.querySelector('ytlr-search-bar');
    if (!searchBar) return;
    if (document.querySelector('#tt-pip-button')) return;

    const voiceButton = searchBar.querySelector('ytlr-search-voice');
    if (voiceButton && voiceButton.children[0] && voiceButton.children[0].children[0]) {
        const iconClassNames = Object.values(window._yttv || {}).find(a => a instanceof Map && a.has("CLEAR_COOKIES"));
        const iconClassToBeRemoved = iconClassNames?.get('MICROPHONE_ON');
        const iconClearCookiesClass = iconClassNames?.get('CLEAR_COOKIES');
        const pipButton = document.createElement('ytlr-search-voice');
        for (let i = 0; i < voiceButton.classList.length; i++) {
            if (originalClasses.ytlrSearchVoice.length === 0) {
                originalClasses.ytlrSearchVoice.length = voiceButton.classList.length;
            }

            if (originalClasses.ytlrSearchVoice.length !== voiceButton.classList.length) {
                for (const className of originalClasses.ytlrSearchVoice.classes) {
                    pipButton.classList.add(className);
                }
                break;
            }

            if (!originalClasses.ytlrSearchVoice.classes.includes(voiceButton.classList[i])) {
                originalClasses.ytlrSearchVoice.classes.push(voiceButton.classList[i]);
            }
            pipButton.classList.add(voiceButton.classList[i]);
        }
        pipButton.style.left = '10.25em';
        pipButton.id = 'tt-pip-button';

        const pipButtonMicButton = document.createElement('ytlr-search-voice-mic-button');
        for (let i = 0; i < voiceButton.children[0].classList.length; i++) {
            if (originalClasses.ytlrSearchVoiceMicButton.length === 0) {
                originalClasses.ytlrSearchVoiceMicButton.length = voiceButton.children[0].classList.length;
            }

            if (originalClasses.ytlrSearchVoiceMicButton.length !== voiceButton.children[0].classList.length) {
                for (const className of originalClasses.ytlrSearchVoiceMicButton.classes) {
                    pipButtonMicButton.classList.add(className);
                }
                break;
            }

            if (!originalClasses.ytlrSearchVoiceMicButton.classes.includes(voiceButton.children[0].classList[i])) {
                originalClasses.ytlrSearchVoiceMicButton.classes.push(voiceButton.children[0].classList[i]);
            }
            pipButtonMicButton.classList.add(voiceButton.children[0].classList[i]);
        }
        const pipIcon = document.createElement('yt-icon');
        for (let i = 0; i < voiceButton.children[0].children[0].classList.length; i++) {
            pipIcon.classList.add(voiceButton.children[0].children[0].classList[i]);
        }
        if (iconClassToBeRemoved) pipIcon.classList.remove(iconClassToBeRemoved);
        if (iconClearCookiesClass) pipIcon.classList.add(iconClearCookiesClass);

        pipButtonMicButton.appendChild(pipIcon);
        pipButton.appendChild(pipButtonMicButton);
        searchBar.appendChild(pipButton);
    } else {
        const pipButton = document.createElement('ytlr-search-voice');
        pipButton.style.left = '10.25em';
        pipButton.id = 'tt-pip-button';
        pipButton.setAttribute('idomkey', 'ytLrSearchBarSearchVoice');
        pipButton.setAttribute('tabindex', '0');
        pipButton.classList.add('ytLrSearchVoiceHost', 'ytLrSearchBarSearchVoice');
        const pipButtonMicButton = document.createElement('ytlr-search-voice-mic-button');
        pipButtonMicButton.setAttribute('hybridnavfocusable', 'true');
        pipButtonMicButton.setAttribute('tabindex', '-1');
        pipButtonMicButton.classList.add('ytLrSearchVoiceMicButtonHost', 'zylon-ve');
        const pipIcon = document.createElement('yt-icon');
        pipIcon.setAttribute('tabindex', '-1');
        pipIcon.classList.add('ytContribIconTvArrowLeft', 'ytContribIconHost', 'ytLrSearchVoiceMicButtonIcon');

        pipButtonMicButton.appendChild(pipIcon);
        pipButton.appendChild(pipButtonMicButton);
        searchBar.appendChild(pipButton);
    }
}

function startPipObserver() {
    if (pipBodyObserver || !document.body) return;
    pipBodyObserver = new MutationObserver(ensurePipButton);
    pipBodyObserver.observe(document.body, { childList: true, subtree: true });
}

function stopPipObserver() {
    if (pipBodyObserver) {
        pipBodyObserver.disconnect();
        pipBodyObserver = null;
    }
}

let pipEnterObserver = null;
let pipWatchdog = null;
let pipStyleTimer = null;
let pipLoadTimer = null;
let pendingPipVideo = null;
let pendingPipPlayHandler = null;

function clearPendingPip() {
    if (pipWatchdog) {
        clearTimeout(pipWatchdog);
        pipWatchdog = null;
    }
    if (pipStyleTimer) {
        clearTimeout(pipStyleTimer);
        pipStyleTimer = null;
    }
    if (pipLoadTimer) {
        clearTimeout(pipLoadTimer);
        pipLoadTimer = null;
    }
    if (pipEnterObserver) {
        pipEnterObserver.disconnect();
        pipEnterObserver = null;
    }
    if (pendingPipVideo && pendingPipPlayHandler) {
        pendingPipVideo.removeEventListener('play', pendingPipPlayHandler);
    }
    pendingPipVideo = null;
    pendingPipPlayHandler = null;
}

function cleanupPip() {
    clearPendingPip();
    stopPipObserver();
    window.isPipPlaying = false;
    document.querySelector('#tt-pip-button')?.remove();
    const videoElement = document.querySelector('video');
    if (videoElement) {
        videoElement.style.removeProperty('width');
        videoElement.style.removeProperty('height');
        videoElement.style.removeProperty('top');
        videoElement.style.removeProperty('left');
    }
    const ytlrPlayer = document.querySelector('ytlr-player');
    if (ytlrPlayer) {
        ytlrPlayer.style.removeProperty('background-color');
        ytlrPlayer.style.removeProperty('display');
    }
    const ytlrPlayerContainer = document.querySelector('ytlr-player-container');
    if (ytlrPlayerContainer) {
        ytlrPlayerContainer.style.removeProperty('z-index');
    }
}

function enablePip() {
    if (!PlayerService) return;
    const videoElement = document.querySelector('video');
    if (!videoElement) return;
    const timestamp = Math.floor(videoElement.currentTime);

    const ytlrPlayer = document.querySelector('ytlr-player');
    const ytlrPlayerContainer = document.querySelector('ytlr-player-container');
    if (!ytlrPlayer || !ytlrPlayerContainer) return;

    clearPendingPip();
    const observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
            if (mutation.attributeName === 'class' && !ytlrPlayer.classList.contains('ytLrPlayerEnabled')) {
                if (pipWatchdog) {
                    clearTimeout(pipWatchdog);
                    pipWatchdog = null;
                }
                function setStyles() {
                    ytlrPlayerContainer.style.zIndex = '10';
                    ytlrPlayer.style.display = 'block';
                    ytlrPlayer.style.backgroundColor = 'rgba(0,0,0,0)';
                }

                setStyles();
                pipStyleTimer = setTimeout(() => {
                    pipStyleTimer = null;
                    setStyles();
                }, 500);

                function onPipEnter() {
                    videoElement.style.removeProperty('inset');
                    const pipWidth = window.innerWidth / 3.5;
                    const pipHeight = window.innerHeight / 3.5;
                    videoElement.style.width = `${pipWidth}px`;
                    videoElement.style.height = `${pipHeight}px`;
                    videoElement.style.top = '68vh';
                    videoElement.style.left = '68vw';

                    window.isPipPlaying = true;
                    startPipObserver();
                    ensurePipButton();
                    videoElement.removeEventListener('play', onPipEnter);
                    if (pendingPipVideo === videoElement) {
                        pendingPipVideo = null;
                        pendingPipPlayHandler = null;
                    }
                }

                pendingPipVideo = videoElement;
                pendingPipPlayHandler = onPipEnter;
                videoElement.addEventListener('play', onPipEnter);
                observer.disconnect();
                pipEnterObserver = null;

                pipLoadTimer = setTimeout(() => {
                    pipLoadTimer = null;
                    if (PlayerService?.loadedPlaybackConfig?.watchEndpoint) {
                        PlayerService.loadedPlaybackConfig.watchEndpoint.startTimeSeconds = timestamp;
                        PlayerService.loadVideo(PlayerService.loadedPlaybackConfig);
                    }
                }, 1000);
                return;
            }
        }
    });

    pipEnterObserver = observer;
    observer.observe(ytlrPlayer, { attributes: true });
    pipWatchdog = setTimeout(() => {
        pipWatchdog = null;
        if (pipEnterObserver === observer) {
            observer.disconnect();
            pipEnterObserver = null;
        }
    }, 5000);

    // Exit from the current video player
    resolveCommand({
        signalAction: {
            signal: "HISTORY_BACK"
        }
    });
}

function pipToFullscreen() {
    cleanupPip();
    if (!PlayerService?.loadedPlaybackConfig) {
        return;
    }
    const { clickTrackingParams, commandMetadata, watchEndpoint } = PlayerService.loadedPlaybackConfig;
    const video = document.querySelector('video');
    if (video && watchEndpoint) {
        watchEndpoint.startTimeSeconds = Math.floor(video.currentTime);
    }
    const command = {
        clickTrackingParams,
        commandMetadata,
        watchEndpoint
    };
    resolveCommand(command);
}

export {
    enablePip,
    pipToFullscreen,
    cleanupPip
};
