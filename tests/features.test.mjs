import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

globalThis.window = { localStorage: {}, addEventListener: () => {} };
globalThis.document = { querySelector: () => null };

const { selectBestQuality } = await import('../mods/features/preferredVideoQuality.js');
const { formatPlaybackStats } = await import('../mods/features/playbackInfoHud.js');
const { formatCompactCount } = await import('../mods/features/returnYouTubeDislike.js');
const { createScreensaverController } = await import('../mods/features/screensaverSuppression.js');
const { isHdrFormat } = await import('../mods/features/hdr.js');
const { recordPosition, applyRememberedPosition } = await import('../mods/features/resumePosition.js');
const { formatVideoEndTime } = await import('../mods/ui/clock.js');
const { shouldAcceptUndoKey } = await import('../mods/features/sponsorblock.js');
const { detectHardwareCapabilities, parseEngineVersion, DIAGNOSTICS_APP_VERSION } = await import('../mods/features/diagnostics.js');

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

test('diagnostics detects hardware codecs and parses Cobalt/WebView versions', () => {
  assert.equal(DIAGNOSTICS_APP_VERSION, '1.0.5');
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
