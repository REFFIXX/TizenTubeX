import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

globalThis.window = { localStorage: {}, addEventListener: () => {}, sessionStorage: { getItem: () => null, setItem: () => {} } };
globalThis.localStorage = globalThis.window.localStorage;
globalThis.sessionStorage = globalThis.window.sessionStorage;
globalThis.document = { querySelector: () => null, addEventListener: () => {}, readyState: 'loading' };

const { selectBestQuality, shouldLockChosenQuality } = await import('../mods/features/preferredVideoQuality.js');
const { formatPlaybackStats } = await import('../mods/features/playbackInfoHud.js');
const { formatCompactCount, showInDescription, showInButtonLabel } = await import('../mods/features/returnYouTubeDislike.js');
const { createScreensaverController } = await import('../mods/features/screensaverSuppression.js');
const { isHdrFormat } = await import('../mods/features/hdr.js');
const { recordPosition, applyRememberedPosition, shouldAttachPlayhead } = await import('../mods/features/resumePosition.js');
const { formatVideoEndTime } = await import('../mods/ui/clock.js');
const { shouldAcceptUndoKey, isStillInsideSegment } = await import('../mods/features/sponsorblock.js');
const { selectTizenUpdateUrl, isNewerRelease } = await import('../mods/features/updater.js');
const { queuedPlaybackSignal } = await import('../mods/features/videoQueuing.js');
const { whosWatchingStamp } = await import('../mods/ui/disableWhosWatching.js');
const { browsePageKey } = await import('../mods/features/browsePage.js');
const { detectHardwareCapabilities, parseEngineVersion, DIAGNOSTICS_APP_VERSION } = await import('../mods/features/diagnostics.js');
const { canUseNumberKeySeek, numberKeySeekRatio, isSearchUiFocused } = await import('../mods/ui/numberKeySeek.js');
const { watchVideoIdFromHash } = await import('../mods/features/sponsorblock.js');
const { parseTimestamps } = await import('../mods/ui/chapters.js');

test('selectBestQuality ranks resolution -> HDR -> 60fps and falls back cleanly', () => {
  const qualities = [
    { quality: 'hd1080', qualityLabel: '1080p60' },
    { quality: 'hd2160', qualityLabel: '2160p' },
    { quality: 'hd2160_hdr', qualityLabel: '2160p60 HDR' }
  ];

  assert.equal(selectBestQuality(qualities, 'best'), 'hd2160_hdr');
  assert.equal(selectBestQuality(qualities, '1080p'), 'hd1080');
  assert.equal(selectBestQuality([{ quality: 'hd1080', qualityLabel: '1080p' }], '2160p'), 'hd1080');
});

test('formatPlaybackStats and formatCompactCount format HUD and RYD strings', () => {
  assert.equal(
    formatPlaybackStats({ resolution: '3840x2160@60', codecs: 'vp09.02.10.10.01.09.16.09.0', color: 'bt2020/smpte2084' }),
    '4K 60fps HDR • VP9'
  );
  assert.equal(formatPlaybackStats({ resolution: '1920x1080@30', codecs: 'avc1.640028' }), '1080p • AVC');
  assert.equal(formatCompactCount(1460), '1.5K');
  assert.equal(formatCompactCount(2400000), '2.4M');
});

test('createScreensaverController suppresses screensaver on play and restores on pause/exit (#630)', () => {
  const calls = [];
  const mockWebApis = {
    appcommon: {
      AppCommonScreenSaverState: { SCREEN_SAVER_OFF: 0, SCREEN_SAVER_ON: 1 },
      setScreenSaver: (state, onOk) => {
        calls.push(state);
        onOk?.();
      }
    }
  };
  let enabled = true;
  const ctrl = createScreensaverController(() => mockWebApis, () => enabled);

  ctrl.onPlaybackState(true);
  ctrl.onPlaybackState(true); // duplicate play should not re-call
  ctrl.onPlaybackState(false);
  ctrl.onPlaybackState(true);
  ctrl.restore();

  assert.deepEqual(calls, [0, 1, 0, 1]);
});

test('dist/userScript.js initializes cleanly on fresh install in <head> (empty localStorage, body === null)', () => {
  const userScriptCode = fs.readFileSync(path.join(process.cwd(), 'dist', 'userScript.js'), 'utf8');
  const storage = {};
  const styleNodes = [];
  const win = {
    location: { hostname: 'www.youtube.com', hash: '#/', href: 'https://www.youtube.com/tv#/', origin: 'https://www.youtube.com', host: 'www.youtube.com', protocol: 'https:' },
    localStorage: {
      getItem: k => (k in storage ? storage[k] : null),
      setItem: (k, v) => { storage[k] = String(v); }
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
    CustomEvent: function (type, opts) { this.type = type; this.detail = opts?.detail; },
    Event: function (type) { this.type = type; },
    fetch: () => Promise.resolve({ ok: false, json: () => Promise.resolve({}) }),
    URL,
    JSON: { parse: JSON.parse, stringify: JSON.stringify },
    _yttv: {},
    Element: { prototype: { getBoundingClientRect: () => ({}), setAttribute: () => {} } },
    HTMLElement: { prototype: {} },
    HTMLImageElement: { prototype: {} },
    HTMLScriptElement: { prototype: {} }
  };
  win.window = win;
  win.self = win;
  const headNode = { appendChild: (n) => styleNodes.push(n) };
  const doc = {
    readyState: 'loading',
    head: headNode,
    documentElement: headNode,
    body: null,
    createElement: (tag) => ({ tagName: tag.toUpperCase(), style: { setProperty: () => {} }, classList: { add: () => {}, remove: () => {}, contains: () => false }, setAttribute: () => {}, appendChild: () => {} }),
    getElementById: (id) => styleNodes.find(s => s.id === id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    cookie: ''
  };
  const ctx = vm.createContext({
    window: win,
    self: win,
    document: doc,
    location: win.location,
    localStorage: win.localStorage,
    navigator: { userAgent: 'Mozilla/5.0' },
    Element: win.Element,
    HTMLElement: win.HTMLElement,
    console,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    fetch: win.fetch,
    URL,
    CustomEvent: win.CustomEvent,
    Event: win.Event,
    Map, Set, Promise, Object, Array, JSON, Math, Date, RegExp, Number, String, Boolean, Error, parseInt, parseFloat, isFinite, encodeURIComponent
  });

  vm.runInContext(userScriptCode, ctx, { filename: 'dist/userScript.js' });
  assert(styleNodes.some(s => s.id === 'ttx-theme-style'));
  assert(win.preferredVideoQualityHandler);
  assert(win.playbackInfoHud);
  assert(win.returnYouTubeDislikeHandler);
});

test('isHdrFormat detects HDR codecs, labels, and colorInfo (#784)', () => {
  assert.equal(isHdrFormat({ mimeType: 'video/webm; codecs="vp09.02.10.10"' }), true);
  assert.equal(isHdrFormat({ qualityLabel: '2160p60 HDR' }), true);
  assert.equal(isHdrFormat({ colorInfo: { primaries: 'COLOR_PRIMARIES_BT2020' } }), true);
  assert.equal(isHdrFormat({ mimeType: 'video/webm; codecs="vp9"', qualityLabel: '2160p60' }), false);
});

test('recordPosition and applyRememberedPosition resume stale tiles cleanly (PR #781)', () => {
  recordPosition('vidResume1', 425, 1200);
  const endpoint = { videoId: 'vidResume1', startTimeSeconds: 0 };
  assert.equal(applyRememberedPosition(endpoint), true);
  assert.equal(endpoint.startTimeSeconds, 425);

  // Near-end clears saved position
  recordPosition('vidResume1', 1190, 1200);
  const finishedEndpoint = { videoId: 'vidResume1', startTimeSeconds: 0 };
  assert.equal(applyRememberedPosition(finishedEndpoint), false);
});

test('formatVideoEndTime accounts for playbackRate (#622)', () => {
  const base = new Date(2026, 0, 1, 20, 0, 0).getTime();
  // 1800s remaining at 2x speed = 900s = 15 minutes -> 20:15
  assert.equal(formatVideoEndTime(base, 1800, 2, false), '20:15');
  assert.equal(formatVideoEndTime(base, 1800, 2, true), '08:15 PM');
});

test('shouldAcceptUndoKey validates Back key codes and 4.5s expiry window', () => {
  const activeState = { uuid: 'seg1', returnTime: 42, expiresAt: 10000 };
  assert.equal(shouldAcceptUndoKey(10009, activeState, 9000), true);
  assert.equal(shouldAcceptUndoKey(27, activeState, 10000), true);
  assert.equal(shouldAcceptUndoKey(13, activeState, 9000), false);
  assert.equal(shouldAcceptUndoKey(10009, activeState, 10001), false);
  assert.equal(shouldAcceptUndoKey(10009, null, 9000), false);
});

test('diagnostics version matches the packaged app version', () => {
  const pkgPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  assert.equal(DIAGNOSTICS_APP_VERSION, pkg.version);
});

test('diagnostics detects hardware codecs and parses Cobalt/WebView versions', () => {
  assert.equal(parseEngineVersion('Mozilla/5.0 Cobalt/24.lts.3'), 'Cobalt 24.lts.3');
  assert.equal(parseEngineVersion('Mozilla/5.0 Chrome/120.0.0.0'), 'WebView/120.0.0.0');

  const caps = detectHardwareCapabilities({
    isTypeSupported: (mime) => mime.includes('av01') || mime.includes('ec-3') || mime.includes('opus')
  });
  assert.equal(caps.av14kHdr, true);
  assert.equal(caps.vp9Hdr, false);
  assert.equal(caps.ec3, true);
  assert.equal(caps.opus, true);
});

test('selectBestQuality filters unplayable/auto entries and falls back to lowest positive height', () => {
  const qualities = [
    { quality: 'auto', qualityLabel: 'Auto' },
    { quality: 'hd1080', qualityLabel: '1080p Premium', isPlayable: false },
    { quality: 'hd720', qualityLabel: '720p' },
    { quality: 'large', qualityLabel: '480p' }
  ];
  assert.equal(selectBestQuality(qualities, 'best'), 'hd720');
  assert.equal(selectBestQuality(qualities, '240p'), 'large');
  assert.equal(selectBestQuality([{ quality: 'auto', qualityLabel: 'Auto' }], '1080p'), null);
});

test('screensaver retries after setScreenSaver reports failure', () => {
  const calls = [];
  const mockWebApis = {
    appcommon: {
      AppCommonScreenSaverState: { SCREEN_SAVER_OFF: 0, SCREEN_SAVER_ON: 1 },
      setScreenSaver: (state, _onOk, onErr) => {
        calls.push(state);
        onErr?.();
      }
    }
  };
  const ctrl = createScreensaverController(() => mockWebApis, () => true);
  ctrl.onPlaybackState(true);
  ctrl.onPlaybackState(true);
  assert.deepEqual(calls, [0, 0]);
});

test('number keys seek only on a watch page and never while search or overlays are focused', () => {
  assert.equal(numberKeySeekRatio(48), 0);
  assert.equal(numberKeySeekRatio(53), 0.5);
  assert.equal(numberKeySeekRatio(13), null);

  const watch = { hash: '#/watch?v=abc', duration: 100, activeTag: 'DIV', searchFocused: false, overlayOpen: false, themeOpen: false };
  assert.equal(canUseNumberKeySeek(watch), true);
  assert.equal(canUseNumberKeySeek({ ...watch, hash: '#/' }), false);
  assert.equal(canUseNumberKeySeek({ ...watch, hash: '#/shorts?v=abc' }), false);
  assert.equal(canUseNumberKeySeek({ ...watch, activeTag: 'INPUT' }), false);
  assert.equal(canUseNumberKeySeek({ ...watch, searchFocused: true }), false);
  assert.equal(canUseNumberKeySeek({ ...watch, overlayOpen: true }), false);
  assert.equal(canUseNumberKeySeek({ ...watch, themeOpen: true }), false);
  assert.equal(canUseNumberKeySeek({ ...watch, duration: 0 }), false);

  const doc = {
    querySelector: (sel) => (sel.includes('ytlr-search-text-box .zylon-focus') ? { id: 'nested' } : null)
  };
  assert.equal(isSearchUiFocused(doc), true);
  assert.equal(isSearchUiFocused({ querySelector: () => null }), false);
});

test('sponsorblock reads the watch video id already present on load', () => {
  assert.equal(watchVideoIdFromHash('#/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(watchVideoIdFromHash('#/watch?v=abc&t=12'), 'abc');
  assert.equal(watchVideoIdFromHash('#/'), null);
  assert.equal(watchVideoIdFromHash('#/shorts?v=dQw4w9WgXcQ'), null);
  assert.equal(watchVideoIdFromHash(''), null);
});

test('resume keeps an explicit chapter or timestamp and ignores a foreign playhead', () => {
  recordPosition('vidChapter', 425, 1200);
  const chapter = { videoId: 'vidChapter', startTimeSeconds: 30 };
  assert.equal(applyRememberedPosition(chapter), false);
  assert.equal(chapter.startTimeSeconds, 30);

  const stale = { videoId: 'vidChapter', startTimeSeconds: 0 };
  assert.equal(applyRememberedPosition(stale), true);
  assert.equal(stale.startTimeSeconds, 425);

  assert.equal(shouldAttachPlayhead('oldId', 'newId', 400), false);
  assert.equal(shouldAttachPlayhead('same', 'same', 400), true);
  assert.equal(shouldAttachPlayhead(null, 'newId', 12), true);
});

test('quality lock waits for a real ladder instead of pinning the first low rendition', () => {
  assert.equal(shouldLockChosenQuality('best', 720, 0), false);
  assert.equal(shouldLockChosenQuality('best', 2160, 1), true);
  assert.equal(shouldLockChosenQuality('best', 720, 12), true);
  assert.equal(shouldLockChosenQuality('1080p', 720, 0), false);
  assert.equal(shouldLockChosenQuality('1080p', 1080, 0), true);
});

test('queue advance survives the transitional state after ended', () => {
  assert.equal(queuedPlaybackSignal(true, false), 'advance');
  assert.equal(queuedPlaybackSignal(false, false), 'wait');
  assert.equal(queuedPlaybackSignal(false, true), 'cancel');
});

test('update checker only offers a newer wgt', () => {
  const assets = [
    { name: 'app-arm64.apk', browser_download_url: 'https://example.com/a.apk' },
    { name: 'checksums.txt', browser_download_url: 'https://example.com/checksums.txt' },
    { name: 'TizenTubeXCobalt.wgt', browser_download_url: 'https://example.com/app.wgt' }
  ];
  assert.equal(selectTizenUpdateUrl(assets), 'https://example.com/app.wgt');
  assert.equal(selectTizenUpdateUrl([{ name: 'app.apk', browser_download_url: 'https://example.com/a.apk' }]), null);
  assert.equal(isNewerRelease('1.0.6', 'v1.0.6'), false);
  assert.equal(isNewerRelease('v1.0.6', '1.0.7'), true);
  assert.equal(isNewerRelease('1.0.10', '1.0.9'), false);
});

test('who\'s watching enable leaves YouTube\'s schedule alone', () => {
  const now = Date.UTC(2026, 11, 17);
  assert.equal(whosWatchingStamp(now, true, false), null);
  assert.equal(whosWatchingStamp(now, false, false), now + 7 * 24 * 60 * 60 * 1000);
  assert.equal(whosWatchingStamp(now, true, true), now - 7 * 24 * 60 * 60 * 1000);
});

test('sponsor skip does not run once the playhead is already past the segment', () => {
  assert.equal(isStillInsideSegment(12, 10, 20), true);
  assert.equal(isStillInsideSegment(9.9, 10, 20), true);
  assert.equal(isStillInsideSegment(20, 10, 20), false);
  assert.equal(isStillInsideSegment(9, 10, 20), false);
});

test('hide-watched treats the topics browse id as Home', () => {
  assert.equal(browsePageKey('#/'), 'home');
  assert.equal(browsePageKey('#/browse?browse_id=FEtopics'), 'home');
  assert.equal(browsePageKey('#/browse?foo=1&browse_id=FEtopics'), 'home');
  assert.equal(browsePageKey('#/search?q=tv'), 'search');
  assert.equal(browsePageKey('#/browse?browse_id=FEsubscriptions'), 'subscriptions');
});

test('chapter timestamps with an hour component are not parsed as minutes', () => {
  const chapters = parseTimestamps('0:00 Intro\n1:02:03 Deep dive\n12:30 Later');
  assert.deepEqual(chapters.map(c => c.time), [0, (1 * 3600 + 2 * 60 + 3) * 1000, (12 * 60 + 30) * 1000]);
  assert.deepEqual(chapters.map(c => c.name), ['Intro', 'Deep dive', 'Later']);
});

test('standaloneUserscript preserves src getters and rejects lookalike domains', async () => {
  const { default: initPatches } = await import('../mods/features/standaloneUserscript.js');
  const saved = {
    window: globalThis.window,
    XMLHttpRequest: globalThis.XMLHttpRequest,
    HTMLImageElement: globalThis.HTMLImageElement,
    HTMLScriptElement: globalThis.HTMLScriptElement,
    Element: globalThis.Element,
    navigator: globalThis.navigator
  };

  function FakeElement() {}
  FakeElement.prototype.setAttribute = function (k, v) {
    this._attrs = this._attrs || {};
    this._attrs[k] = String(v);
  };
  FakeElement.prototype.getAttribute = function (k) {
    return (this._attrs && this._attrs[k]) || null;
  };
  function FakeImg() {}
  FakeImg.prototype = Object.create(FakeElement.prototype);
  Object.defineProperty(FakeImg.prototype, 'src', {
    configurable: true,
    enumerable: true,
    get() { return this.getAttribute('src') || ''; },
    set(v) { this.setAttribute('src', v); }
  });
  function FakeScript() {}
  FakeScript.prototype = Object.create(FakeElement.prototype);
  Object.defineProperty(FakeScript.prototype, 'src', {
    configurable: true,
    enumerable: true,
    get() { return this.getAttribute('src') || ''; },
    set(v) { this.setAttribute('src', v); }
  });
  function FakeXHR() {}
  FakeXHR.prototype.open = function (m, url) { this.openedUrl = url; };

  globalThis.window = {
    location: { origin: 'http://localhost:8210', protocol: 'http:', host: 'localhost:8210' },
    fetch: null
  };
  globalThis.XMLHttpRequest = FakeXHR;
  globalThis.Element = FakeElement;
  globalThis.HTMLImageElement = FakeImg;
  globalThis.HTMLScriptElement = FakeScript;
  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });

  try {
    initPatches();
    const img = new FakeImg();
    img.src = 'https://www.gstatic.com/a.png';
    assert.equal(img.src, 'http://localhost:8210/cors-bypass/https://www.gstatic.com/a.png');

    img.src = 'https://evilgooglevideo.com/track.png';
    assert.equal(img.src, 'https://evilgooglevideo.com/track.png');

    const script = new FakeScript();
    script.src = 'https://notyoutube.com/x.js';
    assert.equal(script.src, 'https://notyoutube.com/x.js');
  } finally {
    globalThis.window = saved.window;
    globalThis.XMLHttpRequest = saved.XMLHttpRequest;
    globalThis.HTMLImageElement = saved.HTMLImageElement;
    globalThis.HTMLScriptElement = saved.HTMLScriptElement;
    globalThis.Element = saved.Element;
    if (saved.navigator !== undefined) {
      Object.defineProperty(globalThis, 'navigator', { value: saved.navigator, configurable: true });
    }
  }
});

test('createAdSkipper mutes, skips, fast-forwards active ads, and restores original mute state', async () => {
  const { createAdSkipper, isAdCurrentlyPlaying } = await import('../mods/features/adSkipper.js');
  let adActive = false;
  let skipAdCalled = 0;
  let skipBtnClicked = 0;
  const video = { muted: false, currentTime: 2, duration: 30 };
  const player = {
    getAdState: () => (adActive ? 1 : 0),
    skipAd: () => { skipAdCalled++; },
    classList: { contains: () => false }
  };

  const skipper = createAdSkipper({
    getPlayer: () => player,
    getVideo: () => video,
    querySelector: () => (adActive ? { click: () => { skipBtnClicked++; } } : null),
    isEnabled: () => true
  });

  assert.equal(isAdCurrentlyPlaying(player), false);
  assert.equal(skipper.tick(), false);
  assert.equal(video.muted, false);
  assert.equal(video.currentTime, 2);

  adActive = true;
  assert.equal(isAdCurrentlyPlaying(player), true);
  assert.equal(skipper.tick(), true);
  assert.equal(video.muted, true);
  assert.equal(skipAdCalled, 1);
  assert.equal(skipBtnClicked, 1);
  assert.equal(video.currentTime, 30);

  // Ad ends -> restore unmuted state
  adActive = false;
  assert.equal(skipper.tick(), false);
  assert.equal(video.muted, false);

  // If user was already muted, stay muted after ad
  video.muted = true;
  video.currentTime = 0;
  adActive = true;
  skipper.tick();
  adActive = false;
  skipper.tick();
  assert.equal(video.muted, true);
});

// Just enough of the DOM for the dislike count
class FakeNode {
  constructor(tag, { key = null, text = '', children = [] } = {}) {
    this.tag = tag; this.attrs = key ? { idomkey: key } : {}; this.text = text; this.children = []; this.style = {}; this.names = new Set();
    this.classList = { add: n => this.names.add(n) };
    children.forEach(c => this.appendChild(c));
  }
  set className(v) { this.names = new Set(v.split(' ')); }
  get textContent() { return this.text + this.children.map(c => c.textContent).join(''); }
  set textContent(v) { this.text = v; this.children = []; }
  get nextSibling() { const all = this.parentElement.children; return all[all.indexOf(this) + 1] || null; }
  appendChild(c) { return this.insertBefore(c, null); }
  insertBefore(c, ref) { c.parentElement = this; this.children.splice(ref ? this.children.indexOf(ref) : this.children.length, 0, c); return c; }
  setAttribute(k, v) { this.attrs[k] = v; }
  removeAttribute(k) { delete this.attrs[k]; }
  cloneNode() { return new FakeNode(this.tag, { key: this.attrs.idomkey, text: this.text, children: this.children.map(c => c.cloneNode()) }); }
  querySelector(sel) {
    const key = /idomkey="([^"]+)"/.exec(sel)?.[1];
    for (const c of this.children) {
      if (key ? c.attrs.idomkey === key : sel[0] === '.' ? c.names.has(sel.slice(1)) : c.tag === sel) return c;
      const deep = c.querySelector(sel);
      if (deep) return deep;
    }
    return null;
  }
}
const fakeHeader = (...facts) => new FakeNode('header', { children: [new FakeNode('div', { children: facts.map(([n, l], i) =>
  new FakeNode('div', { key: `factoid-${i}`, children: [new FakeNode('b', { text: n }), new FakeNode('i', { text: l })] })) })] });
const factTexts = header => header.children[0].children.map(f => f.children.map(c => c.textContent).join(' '));

test('dislikes are shown once, right after the likes in the description', () => {
  const header = fakeHeader(['111K', 'Likes'], ['23M', 'Views'], ['2014', 'Nov 10']);
  assert.equal(showInDescription(header, '19K', 'Dislikes'), true);
  showInDescription(header, '20K', 'Dislikes');
  assert.deepEqual(factTexts(header), ['111K Likes', '20K Dislikes', '23M Views', '2014 Nov 10']);
  assert.equal(header.children[0].style.flexWrap, 'nowrap');

  const hiddenLikes = fakeHeader(['23M', 'Views'], ['2014', 'Nov 10']);
  showInDescription(hiddenLikes, '19K', 'Dislikes');
  assert.deepEqual(factTexts(hiddenLikes), ['19K Dislikes', '23M Views', '2014 Nov 10']);
  assert.equal(showInDescription(new FakeNode('header'), '19K', 'Dislikes'), false);
});

test('the dislike button shows its count in the label, and nothing without a label', () => {
  globalThis.document.createElement = tag => new FakeNode(tag);
  const button = new FakeNode('yt-icon-button', { children: [new FakeNode('yt-formatted-string', { text: 'Dislike' })] });
  showInButtonLabel(button, '19K');
  showInButtonLabel(button, '19K');
  assert.equal(button.textContent, 'Dislike 19K');
  assert.equal(showInButtonLabel(new FakeNode('yt-icon-button'), '19K'), false);
  delete globalThis.document.createElement;
});
