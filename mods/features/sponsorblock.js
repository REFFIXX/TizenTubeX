import sha256 from '../tiny-sha256.js';
import { configRead, configWrite } from '../config.js';
import { showToast } from '../ui/ytUI.js';
import { t } from 'i18next';

const barTypes = {
  sponsor: {
    color: '#00d400',
    opacity: '0.7',
    name: t('sponsorblock.segments.sponsor') || 'sponsored segment'
  },
  intro: {
    color: '#00ffff',
    opacity: '0.7',
    name: t('sponsorblock.segments.intro') || 'intro'
  },
  outro: {
    color: '#0202ed',
    opacity: '0.7',
    name: t('sponsorblock.segments.outro') || 'outro'
  },
  interaction: {
    color: '#cc00ff',
    opacity: '0.7',
    name: t('sponsorblock.segments.interaction') || 'interaction reminder'
  },
  selfpromo: {
    color: '#ffff00',
    opacity: '0.7',
    name: t('sponsorblock.segments.selfpromo') || 'self-promotion'
  },
  preview: {
    color: '#008fd6',
    opacity: '0.7',
    name: t('sponsorblock.segments.preview') || 'recap or preview'
  },
  filler: {
    color: '#7300FF',
    opacity: '0.9',
    name: t('sponsorblock.segments.filler') || 'tangents'
  },
  music_offtopic: {
    color: '#ff9900',
    opacity: '0.7',
    name: t('sponsorblock.segments.music_offtopic') || 'non-music part'
  },
  poi_highlight: {
    color: '#9b044c',
    opacity: '0.7',
    name: t('sponsorblock.segments.poi_highlight') || 'highlight'
  }
};

const sponsorblockAPI = 'https://sponsor.ajay.app/api';
const UNDO_WINDOW_MS = 4500;
const UNDO_KEY_CODES = new Set([27, 10009, 8, 461]);

export function isStillInsideSegment(currentTime, start, end) {
  return currentTime >= start - 0.15 && currentTime < end - 0.05;
}

export function shouldAcceptUndoKey(keyCode, undoState, now = Date.now()) {
  if (!undoState || !undoState.uuid) return false;
  if (!UNDO_KEY_CODES.has(keyCode)) return false;
  return now <= undoState.expiresAt;
}

export function formatSavedTime(totalSeconds) {
  const minutes = Math.floor((Number(totalSeconds) || 0) / 60);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

function recordSkip(seconds) {
  if (!(seconds > 0)) return;
  configWrite('sponsorBlockSkipCount', (configRead('sponsorBlockSkipCount') || 0) + 1);
  configWrite('sponsorBlockSecondsSaved', Math.round((configRead('sponsorBlockSecondsSaved') || 0) + seconds));
}

class SponsorBlockHandler {
  video = null;
  active = true;

  attachVideoTimeout = null;
  nextSkipTimeout = null;
  sliderInterval = null;
  buildOverlayTimeout = null;
  overlayDuration = 0;
  scheduledTargetTime = null;
  undoTimer = null;
  lastUndoState = null;

  observer = null;
  scheduleSkipHandler = null;
  playPauseHandler = null;
  durationChangeHandler = null;
  resizeHandler = null;
  undoKeyHandler = null;
  segments = null;
  skippableCategories = [];
  manualSkippableCategories = [];
  skippedCategories = new Map();
  undoneSegments = new Set();

  constructor(videoID) {
    this.videoID = videoID;
  }

  async init() {
    const videoHash = sha256(this.videoID).substring(0, 4);
    const categories = [
      'sponsor',
      'intro',
      'outro',
      'interaction',
      'selfpromo',
      'preview',
      'filler',
      'music_offtopic',
      'poi_highlight'
    ];
    let results;
    try {
      const resp = await fetch(
        `${sponsorblockAPI}/skipSegments/${videoHash}?categories=${encodeURIComponent(
          JSON.stringify(categories)
        )}`
      );
      if (!resp.ok) return;
      results = await resp.json();
    } catch (_) {
      return;
    }

    if (!this.active || !Array.isArray(results)) return;

    const result = results.find((v) => v.videoID === this.videoID);
    if (!result || !result.segments || !result.segments.length) {
      return;
    }

    this.segments = result.segments;
    this.manualSkippableCategories = configRead('sponsorBlockManualSkips') || [];
    this.skippableCategories = this.getSkippableCategories();

    this.scheduleSkipHandler = () => {
      // Only reschedule on timeupdate if no skip is queued or playhead moved significantly
      if (this.nextSkipTimeout && this.scheduledTargetTime !== null && this.video) {
        const remaining = this.scheduledTargetTime - this.video.currentTime;
        if (remaining > 0.15 && remaining < 60) {
          return;
        }
      }
      this.scheduleSkip();
    };
    this.playPauseHandler = () => this.scheduleSkip();
    this.durationChangeHandler = () => {
      if (this.video && this.video.duration && Math.abs(this.video.duration - (this.overlayDuration || 0)) > 0.5) {
        if (this.segmentsoverlay) {
          this.segmentsoverlay.remove();
          this.segmentsoverlay = null;
        }
      }
      this.buildOverlay();
      this.positionOldUiOverlay();
    };
    this.resizeHandler = () => this.positionOldUiOverlay();

    this.attachVideo();
    this.buildOverlay();
  }

  positionOldUiOverlay() {
    if (!this.segmentsoverlay) return;
    const slider = document.querySelector('div[idomkey="slider"]');
    const sliderRect = slider?.getBoundingClientRect();
    const isOldUI = !document.querySelector('div[idomkey="Metadata-Section"]');
    if (isOldUI && sliderRect) {
      this.segmentsoverlay.style.setProperty('top', `${sliderRect.top}px`, 'important');
    }
  }

  getSkippableCategories() {
    const skippableCategories = [];
    if (configRead('enableSponsorBlockSponsor')) skippableCategories.push('sponsor');
    if (configRead('enableSponsorBlockIntro')) skippableCategories.push('intro');
    if (configRead('enableSponsorBlockOutro')) skippableCategories.push('outro');
    if (configRead('enableSponsorBlockInteraction')) skippableCategories.push('interaction');
    if (configRead('enableSponsorBlockSelfPromo')) skippableCategories.push('selfpromo');
    if (configRead('enableSponsorBlockPreview')) skippableCategories.push('preview');
    if (configRead('enableSponsorBlockFiller')) skippableCategories.push('filler');
    if (configRead('enableSponsorBlockMusicOfftopic')) skippableCategories.push('music_offtopic');
    return skippableCategories;
  }

  attachVideo() {
    clearTimeout(this.attachVideoTimeout);
    this.attachVideoTimeout = null;

    this.video = document.querySelector('video');
    if (!this.video) {
      this.attachVideoTimeout = setTimeout(() => this.attachVideo(), 100);
      return;
    }

    this.video.addEventListener('play', this.playPauseHandler);
    this.video.addEventListener('pause', this.playPauseHandler);
    this.video.addEventListener('seeked', this.playPauseHandler);
    this.video.addEventListener('timeupdate', this.scheduleSkipHandler);
    this.video.addEventListener('durationchange', this.durationChangeHandler);
    window.addEventListener('resize', this.resizeHandler);
    this.buildOverlay();
  }

  buildOverlay() {
    if (this.segmentsoverlay || !this.active) {
      return;
    }

    if (!this.video || !this.video.duration) {
      return;
    }

    clearTimeout(this.buildOverlayTimeout);
    this.buildOverlayTimeout = null;
    const videoDuration = this.video.duration;
    const slider = document.querySelector('div[idomkey="slider"]');
    if (!slider) {
      this.buildOverlayTimeout = setTimeout(() => this.buildOverlay(), 100);
      return;
    }
    this.overlayDuration = videoDuration;

    this.segmentsoverlay = document.createElement('div');
    this.segmentsoverlay.classList.add('ytLrProgressBarSlider', 'ytLrProgressBarSliderRectangularProgressBar');
    this.segmentsoverlay.style.setProperty('z-index', '10', 'important');
    this.segmentsoverlay.style.setProperty('background-color', 'rgba(0, 0, 0, 0)', 'important');
    this.segmentsoverlay.style.setProperty('width', '72rem', 'important');
    this.segmentsoverlay.style.setProperty('left', '4rem', 'important');

    const sliderRect = slider.getBoundingClientRect();
    if (!slider.classList.contains('ytLrProgressBarSlider')) {
      for (let i = 0; i < slider.classList.length; i++) {
        this.segmentsoverlay.classList.add(slider.classList[i]);
      }
      this.segmentsoverlay.style.setProperty('height', `${sliderRect.height}px`, 'important');
      this.segmentsoverlay.style.setProperty('bottom', `${sliderRect.bottom - sliderRect.top}px`, 'important');
    }

    this.segments.forEach((segment) => {
      const [start, end] = segment.segment;
      const barType = barTypes[segment.category] || {
        color: 'blue',
        opacity: 0.7
      };

      const leftPercent = videoDuration ? (100.0 * start) / videoDuration : 0;
      const widthPercent = videoDuration ? (100.0 * (end - start)) / videoDuration : 0;

      const elm = document.createElement('div');
      elm.style.setProperty('background-color', barType.color, 'important');
      elm.style.setProperty('opacity', barType.opacity, 'important');
      elm.style.setProperty('height', '100%', 'important');
      elm.style.setProperty('width', `${segment.category === 'poi_highlight' ? 1 : widthPercent}%`, 'important');
      elm.style.setProperty('left', `${leftPercent}%`, 'important');
      elm.style.setProperty('position', 'absolute', 'important');
      this.segmentsoverlay.appendChild(elm);
    });

    this.positionOldUiOverlay();

    this.observer = new MutationObserver((mutations) => {
      if (!this.segmentsoverlay) return;
      for (const m of mutations) {
        if (m.removedNodes) {
          for (const node of m.removedNodes) {
            if (node === this.segmentsoverlay && this.slider) {
              this.slider.appendChild(this.segmentsoverlay);
            }
          }
        }
      }

      const progressBar = document.querySelector('ytlr-progress-bar');
      if (progressBar) {
        if (progressBar.getAttribute('hybridnavfocusable') === 'false') {
          this.segmentsoverlay.style.setProperty('display', 'none', 'important');
        } else {
          this.segmentsoverlay.style.setProperty('display', 'block', 'important');
        }
      }
    });

    this.sliderInterval = setInterval(() => {
      this.slider = document.querySelector('ytlr-redux-connect-ytlr-progress-bar');
      if (this.slider) {
        clearInterval(this.sliderInterval);
        this.sliderInterval = null;
        this.observer.observe(this.slider, {
          childList: true,
          subtree: true
        });
        this.slider.appendChild(this.segmentsoverlay);
      }
    }, 500);
  }

  scheduleSkip() {
    clearTimeout(this.nextSkipTimeout);
    this.nextSkipTimeout = null;
    this.scheduledTargetTime = null;

    if (!this.active || !this.video || this.video.paused || !this.segments) {
      return;
    }
    if (location.hash.includes('/shorts')) {
      return;
    }

    const currentTime = this.video.currentTime;
    // Only schedule segments that are both enabled for auto-skip AND not manual-only or undone
    const nextSegments = this.segments.filter(
      (seg) =>
        !this.undoneSegments.has(seg.UUID) &&
        this.skippableCategories.includes(seg.category) &&
        !this.manualSkippableCategories.includes(seg.category) &&
        seg.segment[1] > currentTime + 0.1
    );
    nextSegments.sort((s1, s2) => s1.segment[0] - s2.segment[0]);

    if (!nextSegments.length) {
      return;
    }

    const [segment] = nextSegments;
    const [start, end] = segment.segment;
    const rate = this.video.playbackRate > 0 ? this.video.playbackRate : 1;
    const delayMs = Math.max(0, ((start - currentTime) / rate) * 1000);
    this.scheduledTargetTime = start;

    this.nextSkipTimeout = setTimeout(() => {
      this.nextSkipTimeout = null;
      this.scheduledTargetTime = null;
      if (!this.active || !this.video || this.video.paused) return;
      if (!isStillInsideSegment(this.video.currentTime, start, end)) {
        this.scheduleSkip();
        return;
      }

      const skipName = t(`sponsorblock.segments.${segment.category}`) || barTypes[segment.category]?.name || segment.category;
      const wasSkippedBefore = this.skippedCategories.get(segment.UUID);
      if (wasSkippedBefore) {
        wasSkippedBefore.count++;
        wasSkippedBefore.lastSkipped = Date.now();
        this.skippedCategories.set(segment.UUID, wasSkippedBefore);

        if (wasSkippedBefore.lastSkipped - wasSkippedBefore.firstSkipped < 1000) {
          if (!wasSkippedBefore.hasShownToast) {
            if (configRead('enableSponsorBlockToasts')) {
              showToast('SponsorBlock', t('sponsorblock.toasts.notSkipping', { segment: skipName, count: wasSkippedBefore.count }));
            }
            wasSkippedBefore.hasShownToast = true;
            this.skippedCategories.set(segment.UUID, wasSkippedBefore);
          }
          return;
        }
      } else {
        this.skippedCategories.set(segment.UUID, {
          count: 1,
          firstSkipped: Date.now(),
          lastSkipped: Date.now(),
          hasShownToast: false
        });
      }

      if (configRead('enableSponsorBlockToasts')) {
        showToast('SponsorBlock', t('sponsorblock.toasts.skippingWithUndo', { segment: skipName }));
      }

      this.armUndoWindow(segment.UUID, this.video.currentTime, skipName);
      if (!wasSkippedBefore) recordSkip(end - this.video.currentTime);

      if (this.video.duration - end < 1) {
        this.undoneSegments.add(segment.UUID);
        this.video.currentTime = Math.max(0, end - 1);
      } else {
        this.video.currentTime = end;
      }
      this.scheduleSkip();
    }, delayMs);
  }

  clearUndoWindow() {
    if (this.undoTimer) {
      clearTimeout(this.undoTimer);
      this.undoTimer = null;
    }
    if (this.undoKeyHandler && typeof document !== 'undefined') {
      document.removeEventListener('keydown', this.undoKeyHandler, true);
      this.undoKeyHandler = null;
    }
    this.lastUndoState = null;
  }

  armUndoWindow(uuid, returnTime, skipName) {
    this.clearUndoWindow();
    const undoState = {
      uuid,
      returnTime: Math.max(0, returnTime),
      skipName,
      expiresAt: Date.now() + UNDO_WINDOW_MS
    };
    this.lastUndoState = undoState;

    if (typeof document === 'undefined') return;

    this.undoKeyHandler = (evt) => {
      // Ignore synthetic keys (e.g. the Escape dispatched by the manual "Skip" action)
      if (evt.isTrusted === false) return;
      if (!this.active || !shouldAcceptUndoKey(evt.keyCode, this.lastUndoState)) return;
      evt.preventDefault();
      evt.stopImmediatePropagation();
      const target = this.lastUndoState;
      this.undoneSegments.add(target.uuid);
      this.clearUndoWindow();
      if (this.video) {
        this.video.currentTime = target.returnTime;
      }
      if (configRead('enableSponsorBlockToasts')) {
        showToast('SponsorBlock', t('sponsorblock.toasts.undone', { segment: target.skipName }));
      }
      this.scheduleSkip();
    };

    document.addEventListener('keydown', this.undoKeyHandler, true);
    this.undoTimer = setTimeout(() => {
      this.clearUndoWindow();
    }, UNDO_WINDOW_MS);
  }

  destroy() {
    this.active = false;
    this.clearUndoWindow();

    if (this.nextSkipTimeout) {
      clearTimeout(this.nextSkipTimeout);
      this.nextSkipTimeout = null;
    }

    if (this.attachVideoTimeout) {
      clearTimeout(this.attachVideoTimeout);
      this.attachVideoTimeout = null;
    }

    if (this.buildOverlayTimeout) {
      clearTimeout(this.buildOverlayTimeout);
      this.buildOverlayTimeout = null;
    }

    if (this.sliderInterval) {
      clearInterval(this.sliderInterval);
      this.sliderInterval = null;
    }

    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }

    if (this.segmentsoverlay) {
      this.segmentsoverlay.remove();
      this.segmentsoverlay = null;
    }

    if (this.resizeHandler) {
      window.removeEventListener('resize', this.resizeHandler);
    }

    if (this.video) {
      this.video.removeEventListener('play', this.playPauseHandler);
      this.video.removeEventListener('pause', this.playPauseHandler);
      this.video.removeEventListener('seeked', this.playPauseHandler);
      this.video.removeEventListener('timeupdate', this.scheduleSkipHandler);
      this.video.removeEventListener('durationchange', this.durationChangeHandler);
    }

    this.skippedCategories.clear();
    this.undoneSegments.clear();
  }
}

window.sponsorblock = null;

export function watchVideoIdFromHash(hash) {
  const rawHash = String(hash || '').replace(/^#/, '');
  if (rawHash.startsWith('/shorts') || !rawHash.includes('watch')) return null;
  try {
    return new URL(rawHash, 'https://www.youtube.com/tv').searchParams.get('v');
  } catch (_) {
    return null;
  }
}

function destroySponsorBlock() {
  if (!window.sponsorblock) return;
  try {
    window.sponsorblock.destroy();
  } catch (err) {
    console.warn('window.sponsorblock.destroy() failed!', err);
  }
  window.sponsorblock = null;
}

function syncSponsorBlock(hash) {
  const rawHash = String(hash || '').replace(/^#/, '');
  const isShortsOrNonWatch = rawHash.startsWith('/shorts') || !rawHash.includes('watch');
  if (isShortsOrNonWatch) {
    destroySponsorBlock();
    return;
  }

  const videoID = watchVideoIdFromHash(hash);
  if (!videoID) return;
  if (window.sponsorblock && window.sponsorblock.videoID == videoID) return;

  destroySponsorBlock();
  if (configRead('enableSponsorBlock')) {
    window.sponsorblock = new SponsorBlockHandler(videoID);
    window.sponsorblock.init();
  }
}

window.addEventListener('hashchange', () => syncSponsorBlock(location.hash), false);
if (typeof location !== 'undefined') {
  syncSponsorBlock(location.hash);
}
