// Resume playback from the last watched position when opening a stale tile (PR #781)
import { configRead } from '../config.js';
import { onPlayer } from '../utils/Player.js';

const STORE_KEY = 'tt-resume-positions';
const MAX_ENTRIES = 200;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const SAVE_EVERY_MS = 5000;
const MIN_POSITION_S = 10;
const END_MARGIN_S = 20;
const END_RATIO = 0.95;

function getStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch (_) {
    return null;
  }
}

function loadStore() {
  const ls = getStorage();
  if (!ls) return {};
  try {
    const raw = ls[STORE_KEY];
    const data = raw ? JSON.parse(raw) : {};
    return data && typeof data === 'object' ? data : {};
  } catch (_) {
    return {};
  }
}

function saveStore(data) {
  const ls = getStorage();
  if (!ls) return;
  try {
    const now = Date.now();
    const ids = Object.keys(data).filter((id) => data[id] && (now - data[id].ts < MAX_AGE_MS));
    ids.sort((a, b) => data[b].ts - data[a].ts);
    const trimmed = {};
    for (const id of ids.slice(0, MAX_ENTRIES)) trimmed[id] = data[id];
    ls[STORE_KEY] = JSON.stringify(trimmed);
  } catch (_) {}
}

export function recordPosition(videoId, currentTime, duration) {
  if (!videoId || !isFinite(currentTime) || currentTime < 0) return;
  const store = loadStore();

  const isNearEnd = isFinite(duration) && duration > 0 && (
    duration - currentTime < END_MARGIN_S || currentTime / duration >= END_RATIO
  );

  if (isNearEnd || currentTime < MIN_POSITION_S) {
    if (store[videoId]) {
      delete store[videoId];
      saveStore(store);
    }
    return;
  }

  store[videoId] = { pos: Math.floor(currentTime), ts: Date.now() };
  saveStore(store);
}

export function shouldAttachPlayhead(previousVideoId, nextVideoId, currentTime) {
  if (!nextVideoId || !isFinite(currentTime)) return false;
  if (previousVideoId && previousVideoId !== nextVideoId) return false;
  return true;
}

export function applyRememberedPosition(watchEndpoint) {
  if (!watchEndpoint || !watchEndpoint.videoId) return false;
  if (!configRead('enableResumeFix')) return false;

  const store = loadStore();
  const entry = store[watchEndpoint.videoId];
  if (!entry || typeof entry.pos !== 'number') return false;
  if (Date.now() - entry.ts >= MAX_AGE_MS) return false;

  const rawStart = watchEndpoint.startTimeSeconds;
  const explicitStart = rawStart != null && rawStart !== '' && Number(rawStart) > 0;
  if (explicitStart) return false;

  watchEndpoint.startTimeSeconds = entry.pos;
  return true;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  let lastSavedAt = 0;
  let lastWatchedVideoId = null;

  onPlayer((player) => {
    const saveCurrent = (force) => {
      if (!configRead('enableResumeFix')) return;
      if (typeof location !== 'undefined' && (!location.hash.includes('/watch') || location.hash.startsWith('#/shorts'))) {
        return;
      }
      const now = Date.now();
      if (!force && now - lastSavedAt < SAVE_EVERY_MS) return;
      const videoId = player.getVideoData?.()?.video_id;
      const video = document.querySelector('video');
      if (!videoId || !video || !isFinite(video.duration) || video.duration <= 0) return;
      if (force && video.currentTime === 0) return;
      if (!shouldAttachPlayhead(lastWatchedVideoId, videoId, video.currentTime)) {
        lastWatchedVideoId = videoId;
        return;
      }
      lastWatchedVideoId = videoId;
      lastSavedAt = now;
      recordPosition(videoId, video.currentTime, video.duration);
    };

    const attachVideoListeners = (attempts = 0) => {
      const video = document.querySelector('video');
      if (!video) {
        if (attempts < 40) setTimeout(() => attachVideoListeners(attempts + 1), 250);
        return;
      }
      if (video.__ttxResumeBound) return;
      video.__ttxResumeBound = true;
      video.addEventListener('timeupdate', () => saveCurrent(false));
      video.addEventListener('pause', () => saveCurrent(true));
      video.addEventListener('ended', () => {
        const vid = player.getVideoData?.()?.video_id;
        if (vid && isFinite(video.duration) && video.duration > 0) {
          recordPosition(vid, video.duration, video.duration);
        }
      });
    };

    attachVideoListeners();
    window.addEventListener('hashchange', () => {
      attachVideoListeners();
      saveCurrent(true);
    });
  });
}
