import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const adRules = require('../standalone/service/utils/adRules.js');
const startServer = require('../standalone/service/utils/cobaltProxyServer.js');
const forge = require('../standalone/service/node_modules/node-forge');

globalThis.window = { localStorage: {}, addEventListener: () => {} };
globalThis.localStorage = globalThis.window.localStorage;
globalThis.document = { querySelector: () => null, addEventListener: () => {}, readyState: 'loading' };

const { createSleepTimer, isAtVideoEnd, SLEEP_AT_VIDEO_END } = await import('../mods/features/sleepTimer.js');
const { selectTizenUpdateUrl } = await import('../mods/features/updater.js');
const { formatSavedTime } = await import('../mods/features/sponsorblock.js');

function sleepHarness(video) {
  const timers = new Map();
  const events = [];
  let id = 0;
  const timer = createSleepTimer({
    getVideo: () => video,
    onWarn: () => events.push('warn'),
    onSleep: () => events.push('sleep'),
    setTimer: (fn, ms) => { timers.set(++id, { fn, ms }); return id; },
    clearTimer: (key) => timers.delete(key)
  });
  return { timer, timers, events };
}

function fakeVideo(overrides) {
  return { paused: false, duration: 100, currentTime: 10, playbackRate: 1, pause() { this.paused = true; }, ...overrides };
}

test('sleep timer warns a minute early, pauses, and drops old timers when changed or turned off', () => {
  const video = fakeVideo();
  const { timer, timers, events } = sleepHarness(video);
  timer.set(30);
  timer.set(15);
  assert.deepEqual([...timers.values()].map(x => x.ms), [14 * 60000, 15 * 60000]);
  const [warn, sleep] = [...timers.values()];
  warn.fn();
  assert.equal(video.paused, false);
  sleep.fn();
  assert.equal(video.paused, true);
  assert.deepEqual(events, ['warn', 'sleep']);

  timer.set(45);
  timer.set(0);
  assert.equal(timers.size, 0);
});

test('sleep timer at end of video pauses before autoplay, once, and only when chosen', () => {
  const video = fakeVideo({ currentTime: 99.5 });
  const { timer, events } = sleepHarness(video);
  timer.onTimeUpdate(video);
  assert.equal(video.paused, false);
  timer.set(SLEEP_AT_VIDEO_END);
  timer.onTimeUpdate(fakeVideo({ currentTime: 50 }));
  assert.deepEqual(events, []);
  timer.onTimeUpdate(video);
  assert.equal(video.paused, true);
  video.paused = false;
  timer.onTimeUpdate(video);
  assert.deepEqual(events, ['sleep']);

  assert.equal(isAtVideoEnd(fakeVideo({ currentTime: 98.6, playbackRate: 2 })), true);
  assert.equal(isAtVideoEnd(fakeVideo({ duration: Infinity })), false, 'live streams have no end');
});

test('updater never offers the starter package, whatever order GitHub lists assets in', () => {
  const asset = name => ({ name, browser_download_url: `https://x/${name}` });
  const starter = asset('TizenTubeXStarter.wgt');
  assert.equal(selectTizenUpdateUrl([starter, asset('latest.wgt'), asset('TizenTubeXCobalt.wgt')]), 'https://x/TizenTubeXCobalt.wgt');
  assert.equal(selectTizenUpdateUrl([starter, asset('latest.wgt')]), 'https://x/latest.wgt');
  assert.equal(selectTizenUpdateUrl([starter]), null);
});

test('SponsorBlock saved time is readable', () => {
  assert.equal(formatSavedTime(0), '0m');
  assert.equal(formatSavedTime(3599), '59m');
  assert.equal(formatSavedTime(7380), '2h 3m');
});

test('raw-text ad marker check agrees with a full parse for every rule', () => {
  const cases = adRules.AD_RENDERER_KEYS.map(key => ({ contents: [{ [key]: { a: 1 } }, { keep: 1 }] }));
  for (const key of ['adPlacements', 'adSlots']) cases.push({ [key]: [{ a: 1 }] });
  for (const key of ['playerAds', 'adBreakHeartbeatParams', 'adBreakParams', 'adNextParams', 'enforcementMessageViewModel']) cases.push({ [key]: 'x' });
  cases.push(
    { auxiliaryUi: { messageRenderers: { bkaEnforcementMessageViewModel: {} } } },
    { entries: [{ command: { reelWatchEndpoint: { adClientParams: { isAd: true } } } }] },
    ...['BADGE_STYLE_TYPE_AD', 'BADGE_STYLE_TYPE_SPONSORED'].map(style => ({
      contents: [{ tileRenderer: { metadata: { tileMetadataRenderer: { badges: [{ metadataBadgeRenderer: { style } }] } } } }]
    })),
    ...['Ad', ' SPONSORED '].map(label => ({
      contents: [{ tileRenderer: { metadata: { tileMetadataRenderer: { badges: [{ metadataBadgeRenderer: { label } }] } } } }]
    }))
  );
  for (const data of cases) {
    const text = JSON.stringify(data);
    assert.equal(adRules.stripAdsFromJsonObject(JSON.parse(text)), true, text);
    assert.equal(adRules.stripAdsFromJsonString(text).modified, true, text);
  }
  const escaped = JSON.stringify({ contents: [{ adSlotRenderer: { a: 1 } }] }).replace('adSlot', '\\u0061dSlot');
  assert.equal(adRules.stripAdsFromJsonString(escaped).modified, true);
  const clean = '{"contents":[{"title":"Adventure \\u0026 more","constructor":{"a":1}}]}';
  assert.deepEqual(adRules.stripAdsFromJsonString(clean), { text: clean, modified: false });
});

test('gzip is only requested upstream when the client can read it', () => {
  const accepts = value => startServer.clientAcceptsGzip({ 'accept-encoding': value });
  assert.equal(accepts('gzip, deflate, br'), true);
  assert.equal(accepts('br, gzip;q=0.8'), true);
  assert.equal(accepts('gzip;q=0'), false);
  assert.equal(accepts('identity'), false);
  assert.equal(startServer.clientAcceptsGzip({}), false);
});

test('proxy keeps connections alive, resumes TLS, and strips compressed responses end to end', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ttx-mitm-'));
  try {
    const keys = forge.pki.rsa.generateKeyPair(2048);
    const ca = forge.pki.createCertificate();
    ca.publicKey = keys.publicKey;
    ca.serialNumber = '01';
    ca.validity.notBefore = new Date(Date.UTC(2025, 0, 1));
    ca.validity.notAfter = new Date(Date.UTC(2035, 0, 1));
    const name = [{ name: 'commonName', value: 'TizenTubeX Test CA' }];
    ca.setSubject(name);
    ca.setIssuer(name);
    ca.setExtensions([{ name: 'basicConstraints', cA: true, critical: true }, { name: 'subjectKeyIdentifier' }]);
    ca.sign(keys.privateKey, forge.md.sha256.create());
    fs.writeFileSync(path.join(dir, 'ca.crt'), forge.pki.certificateToPem(ca));
    fs.writeFileSync(path.join(dir, 'ca.key'), forge.pki.privateKeyToPem(keys.privateKey));

    const { stdout } = await promisify(execFile)(process.execPath, [path.join(root, 'tests/helpers/mitm-check.cjs'), dir], {
      env: { ...process.env, NODE_EXTRA_CA_CERTS: path.join(dir, 'ca.crt') },
      timeout: 30000
    });
    const seen = JSON.parse(stdout);
    for (const check of ['adsStripped', 'cleanUntouched', 'identityRespected', 'adBreakStub', 'blockedPath', 'truncatedFailsFast']) {
      assert.equal(seen[check], true, `${check}: ${stdout}`);
    }
    assert.equal(seen.keepAliveConnections, 1, '25 requests should share one connection');
    assert.equal(seen.clientResumed, seen.clientConnections - 1, 'later connections should resume TLS');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function runBundle(language, fetchImpl) {
  const node = () => ({ style: { setProperty() {} }, classList: { add() {}, remove() {}, contains: () => false }, setAttribute() {}, appendChild() {} });
  const win = {
    location: { hostname: 'www.youtube.com', hash: '#/', href: 'https://www.youtube.com/tv#/', origin: 'https://www.youtube.com', host: 'www.youtube.com', protocol: 'https:' },
    localStorage: { 'ytaf-configuration': JSON.stringify({ enableDeArrow: true, enableDeArrowThumbnails: true, sleepTimer: 30 }) },
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    CustomEvent: function (type, opts) { this.type = type; this.detail = opts?.detail; },
    Event: function (type) { this.type = type; },
    fetch: fetchImpl || (() => Promise.resolve({ ok: false })),
    URL, _yttv: {},
    Element: { prototype: { setAttribute() {} } }, HTMLElement: { prototype: {} }, HTMLImageElement: { prototype: {} }, HTMLScriptElement: { prototype: {} }
  };
  win.window = win.self = win;
  win.JSON = { parse: JSON.parse, stringify: JSON.stringify };
  const doc = {
    readyState: 'loading', head: node(), documentElement: node(), body: null, cookie: '',
    createElement: node, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}
  };
  const ctx = vm.createContext({
    ...win, document: doc, navigator: { userAgent: 'Mozilla/5.0', language }, console,
    setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {}
  });
  vm.runInContext(fs.readFileSync(path.join(root, 'dist/userScript.js'), 'utf8'), ctx);
  return win;
}

const tile = (videoId, title) => ({
  tileRenderer: {
    style: 'TILE_STYLE_YTLR_DEFAULT', contentId: videoId,
    onSelectCommand: { watchEndpoint: { videoId } },
    header: { tileHeaderRenderer: { thumbnail: { thumbnails: [{ url: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` }] } } },
    metadata: { tileMetadataRenderer: { title: { simpleText: title }, lines: [{ lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: 'Channel' } } }] } }] } }
  }
});
const feed = items => JSON.stringify({ continuationContents: { gridContinuation: { items } } });

test('bundle loads the right language lazily, falls back to English, and resets a stale sleep timer', () => {
  const buttonLabel = (language) => {
    const win = runBundle(language);
    assert.equal(win.localStorage['ytaf-configuration'].includes('"sleepTimer":0'), true);
    const out = win.JSON.parse(JSON.stringify({
      contents: { tvBrowseRenderer: { content: { tvSurfaceContentRenderer: { header: { channelHeaderRenderer: { title: { simpleText: 'C' }, buttons: [] } } } } } },
      responseContext: { serviceTrackingParams: [{ params: [{ key: 'browse_id', value: 'UC1' }] }] }
    }));
    return JSON.stringify(out.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.header.channelHeaderRenderer.buttons);
  };
  const read = file => JSON.parse(fs.readFileSync(path.join(root, 'mods/translations/resources', file), 'utf8'))
    .settings.options.uiSettings.options.sortSidebarContents.addToSidebar;
  assert.notEqual(read('dk.json'), read('en.json'));
  assert.ok(buttonLabel('da-DK').includes(read('dk.json')));
  assert.ok(buttonLabel('xx').includes(read('en.json')));
});

test('DeArrow uses the first trusted title without formatter marks', async () => {
  const answers = {
    tie: { titles: [{ title: '>iPhone review > all', votes: 0 }, { title: 'Second', votes: 0 }], thumbnails: [{ timestamp: 5, votes: 0 }, { timestamp: 9, votes: 0 }] },
    bad: { titles: [{ title: 'Downvoted', votes: -1, locked: false }], thumbnails: [{ timestamp: 5, votes: -2 }] },
    locked: { titles: [{ title: 'Locked', votes: -1, locked: true }], thumbnails: [] }
  };
  const win = runBundle('en', url => {
    const id = String(url).split('videoID=')[1];
    return Promise.resolve({ ok: true, json: () => Promise.resolve(answers[id]) });
  });
  const items = win.JSON.parse(feed(Object.keys(answers).map(id => tile(id, 'Original')))).continuationContents.gridContinuation.items;
  await new Promise(resolve => setTimeout(resolve, 20));
  const titles = items.map(i => i.tileRenderer.metadata.tileMetadataRenderer.title.simpleText);
  assert.deepEqual([...titles], ['iPhone review > all', 'Original', 'Locked']);
  const thumbs = items.map(i => i.tileRenderer.header.tileHeaderRenderer.thumbnail.thumbnails[0].url);
  assert.ok(thumbs[0].endsWith('time=5'));
  assert.ok(!thumbs[1].includes('dearrow'));
});
