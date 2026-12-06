window.queuedVideos = {
    videos: [],
    lastVideoId: null
};

import resolveCommand from '../resolveCommand.js';

function getVideoId(item) {
    return item?.tileRenderer?.contentId || item?.lockupViewModel?.contentId || item?.contentId;
}

function getWatchEndpoint(element) {
    return element?.tileRenderer
        ? element.tileRenderer.onSelectCommand
        : element?.lockupViewModel?.rendererContext?.commandContext?.onTap?.innertubeCommand;
}

function addListener() {
    const videoPlayer = document.querySelector('.html5-video-player');
    if (!videoPlayer) return setTimeout(addListener, 250);

    let nextVideoTimeout = null;
    const scheduleNext = (endpoint) => {
        if (!endpoint || nextVideoTimeout) return;
        nextVideoTimeout = setTimeout(() => {
            nextVideoTimeout = null;
            resolveCommand(endpoint);
        }, 500);
    };
    const clearScheduled = () => {
        if (nextVideoTimeout) {
            clearTimeout(nextVideoTimeout);
            nextVideoTimeout = null;
        }
    };

    window.addEventListener('hashchange', clearScheduled);

    videoPlayer.addEventListener('onStateChange', () => {
        const playerStateObject = videoPlayer.getPlayerStateObject?.();
        const videoData = videoPlayer.getVideoData?.();
        if (!playerStateObject || !videoData || window.queuedVideos.videos.length === 0) {
            clearScheduled();
            return;
        }

        if (playerStateObject.isEnded) {
            const index = window.queuedVideos.videos.findIndex(v => getVideoId(v) === videoData.video_id);
            if (index !== -1) {
                if (index + 1 >= window.queuedVideos.videos.length) {
                    resolveCommand({
                        customAction: {
                            action: 'CLEAR_QUEUE'
                        }
                    });
                    return;
                }
                const element = window.queuedVideos.videos[index + 1];
                scheduleNext(getWatchEndpoint(element));
            } else if (window.queuedVideos.lastVideoId) {
                const lastIndex = window.queuedVideos.videos.findIndex(v => getVideoId(v) === window.queuedVideos.lastVideoId);
                if (lastIndex !== -1 && lastIndex + 1 < window.queuedVideos.videos.length) {
                    const element = window.queuedVideos.videos[lastIndex + 1];
                    scheduleNext(getWatchEndpoint(element));
                } else {
                    resolveCommand({
                        customAction: {
                            action: 'CLEAR_QUEUE'
                        }
                    });
                    return;
                }
            } else {
                const element = window.queuedVideos.videos[0];
                scheduleNext(getWatchEndpoint(element));
            }
        } else {
            clearScheduled();
            if (playerStateObject.isPlaying) {
                const container = document.getElementById('container');
                if (container) container.style.setProperty('opacity', '1', 'important');
                if (window.queuedVideos.videos.find(v => getVideoId(v) === videoData.video_id)) {
                    window.queuedVideos.lastVideoId = videoData.video_id;
                }
            }
        }
    });
}

addListener();
