import { configRead, configChangeEmitter } from "../config.js";

function attachToVideoPlayer() {
    const player = document.querySelector('.html5-video-player');
    if (!player) return setTimeout(attachToVideoPlayer, 500);

    let pauseTimer = null;
    let lastAppliedFps = 0;

    const resetFrameRate = () => {
        if (pauseTimer) {
            clearTimeout(pauseTimer);
            pauseTimer = null;
        }
        if (lastAppliedFps !== 0 && window.h5vcc?.tizentube?.SetFrameRate) {
            window.h5vcc.tizentube.SetFrameRate(0);
            lastAppliedFps = 0;
        }
    };

    player.addEventListener('onPlaybackStartExternal', () => {
        try {
            if (pauseTimer) {
                clearTimeout(pauseTimer);
                pauseTimer = null;
            }
            if (window.location.href.indexOf('watch') === -1) return;
            const statsForNerds = player.getStatsForNerds?.();
            if (!statsForNerds?.resolution) return;

            const resolutionMatch = statsForNerds.resolution.match(/(\d+)x(\d+)@([\d.]+)/);
            const pauseFor = configRead('autoFrameRatePauseVideoFor');

            if (resolutionMatch) {
                const fps = parseFloat(resolutionMatch[3]);
                if (configRead('autoFrameRate') && window.h5vcc?.tizentube?.SetFrameRate) {
                    const video = document.querySelector('video');
                    if (pauseFor > 0 && video) {
                        video.pause();
                        pauseTimer = setTimeout(() => {
                            pauseTimer = null;
                            if (window.location.href.indexOf('watch') !== -1) {
                                const playPromise = video.play();
                                if (playPromise && typeof playPromise.catch === 'function') {
                                    playPromise.catch(() => {});
                                }
                            }
                        }, pauseFor);
                    }
                    window.h5vcc.tizentube.SetFrameRate(fps);
                    lastAppliedFps = fps;
                }
            }
        } catch (e) {
            console.error('Error in auto frame rate handling:', e);
        }
    });

    window.addEventListener('hashchange', () => {
        // Reset display frame rate when leaving the watch page
        if (window.location.href.indexOf('watch') === -1) {
            resetFrameRate();
        }
    });

    configChangeEmitter.addEventListener('configChange', (e) => {
        if (e.detail?.key === 'autoFrameRate' && !e.detail?.value) {
            resetFrameRate();
        }
    });
}

attachToVideoPlayer();
