import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const nativeJsonParse = JSON.parse;
const nativeJsonStringify = JSON.stringify;

globalThis.window = { localStorage: {}, addEventListener: () => {} };
globalThis.document = { querySelector: () => null };

const {
  getCodecFamily,
  probeDecoderSupport,
  scoreStreamFormat,
  selectXtremeAdaptiveFormats,
  evaluatePlaybackHealth,
  getNextLowerQuality
} = await import('../mods/features/xtremePlayback.js');
const {
  parseCobaltVersion,
  buildPerformanceHudSnapshot,
  escapeHtml
} = await import('../mods/features/performanceHud.js');
const {
  isShoppingOrPromoItem,
  isAiRecommendationShelf,
  isBlockedChannel,
  matchesCustomFilter,
  sortSubscriptionTabs,
  filterSubscriptionsQuery
} = await import('../mods/features/feedControl.js');
const { buildThemeCss, exportThemeConfig } = await import('../mods/ui/theme.js');

test('Xtreme Playback Engine prefers 2160p60, probes MSE support, and avoids frame-dropping codecs', () => {
  assert.equal(getCodecFamily('video/mp4; codecs="av01.0.08M.08"'), 'av01');
  assert.equal(getCodecFamily('video/webm; codecs="vp09.02.10.10"'), 'vp9');

  const fakeMS = {
    isTypeSupported: (mime) => !mime.includes('hev1')
  };
  assert.equal(probeDecoderSupport('video/mp4; codecs="hev1"', fakeMS), false);
  assert.equal(probeDecoderSupport('video/webm; codecs="vp9"', fakeMS), true);

  const formats = [
    { mimeType: 'video/mp4; codecs="av01.0.08M.08"', height: 2160, fps: 60, bitrate: 18000000 },
    { mimeType: 'video/mp4; codecs="hev1"', height: 2160, fps: 60, bitrate: 20000000 },
    { mimeType: 'video/webm; codecs="vp09.02.10.10"', height: 2160, fps: 60, qualityLabel: '2160p60 HDR', bitrate: 22000000 },
    { mimeType: 'video/mp4; codecs="avc1.640028"', height: 1080, fps: 60, bitrate: 6000000 }
  ];

  // Filter unsupported hev1 + penalized bad av01 -> selects 2160p60 HDR vp9 first
  const selected = selectXtremeAdaptiveFormats(formats, {
    mediaSourceImpl: fakeMS,
    badCodecs: ['av01'],
    allowHdr: true
  });
  assert.equal(selected.length, 2);
  assert.match(selected[0].mimeType, /vp09/);
  assert.equal(selected[0].height, 2160);

  // Score check prefers 2160p60 over 2160p30
  const s60 = scoreStreamFormat({ mimeType: 'video/webm; codecs="vp9"', height: 2160, fps: 60 }, {});
  const s30 = scoreStreamFormat({ mimeType: 'video/webm; codecs="vp9"', height: 2160, fps: 30 }, {});
  assert(s60 > s30);

  // Adaptive playback health evaluation
  assert.equal(evaluatePlaybackHealth({ droppedFrames: 0, totalFrames: 600, stallCount: 0, bufferAheadSec: 12 }), 'healthy');
  assert.equal(evaluatePlaybackHealth({ droppedFrames: 45, totalFrames: 300, stallCount: 0, bufferAheadSec: 10 }), 'step_down_drops');
  assert.equal(evaluatePlaybackHealth({ droppedFrames: 0, totalFrames: 100, stallCount: 2, bufferAheadSec: 1.5 }), 'step_down_buffer');
  assert.equal(getNextLowerQuality('hd2160', [{ quality: 'hd2160' }, { quality: 'hd1440' }, { quality: 'hd1080' }]), 'hd1440');
  assert.equal(
    getNextLowerQuality('hd2160_hdr', [
      { quality: 'hd2160_hdr', qualityLabel: '2160p60 HDR' },
      { quality: 'hd1440', qualityLabel: '1440p60' },
      { quality: 'hd1080', qualityLabel: '1080p60' },
      { quality: 'small', qualityLabel: '240p' }
    ]),
    'hd1440',
    'Non-standard hd2160_hdr quality ID must step down strictly one tier to hd1440, never straight to small'
  );
});

test('Performance HUD parses Cobalt version and computes drop ratio + buffer health snapshot', () => {
  assert.equal(escapeHtml('<script>"test"&\'x\'</script>'), '&lt;script&gt;&quot;test&quot;&amp;&#39;x&#39;&lt;/script&gt;');
  assert.equal(parseCobaltVersion('Mozilla/5.0 Cobalt/24.lts.3.1032-gold'), 'Cobalt 24.lts.3.1032-gold');
  const snap = buildPerformanceHudSnapshot({
    stats: {
      resolution: '3840x2160@60',
      codecs: 'vp09.02.51.10.01.09.16.09.00, opus',
      connection_speed: '42500 kbps',
      dropped_frames: '2 / 1000'
    },
    video: { currentTime: 20, buffered: { length: 1, start: () => 0, end: () => 34.5 } },
    userAgent: 'Cobalt/24.lts.3',
    proxyStatus: 'Proxy OK (:8211)',
    engineStatus: { enabled: true, action: 'Optimal (VP9)' },
    selectedQuality: 'best'
  });

  assert.equal(snap.resolution, '4K (3840x2160)');
  assert.equal(snap.fps, 60);
  assert.equal(snap.videoCodec, 'VP9');
  assert.equal(snap.audioCodec, 'Opus');
  assert.equal(snap.hdr, 'HDR10 (PQ)');
  assert.equal(snap.dropPercent, 0.2);
  assert.equal(snap.bitrateLabel, '42.5 Mbps');
  assert.equal(snap.bufferSeconds, 14.5);
  assert.equal(snap.bufferHealth, 'Healthy');
  assert.equal(snap.cobaltVersion, 'Cobalt 24.lts.3');
  assert.equal(snap.proxyHealth, 'Proxy OK (:8211)');
});

test('Ultimate Feed Control filters shopping, AI shelves, blocked channels, keywords, and sorts/searches subscriptions', () => {
  assert.equal(isShoppingOrPromoItem({ productListRenderer: {} }), true);
  assert.equal(isShoppingOrPromoItem({ shelfRenderer: { shelfHeaderRenderer: { title: { simpleText: 'Products in this video' } } } }), true);
  assert.equal(isAiRecommendationShelf({ shelfHeaderRenderer: { title: { simpleText: 'Made for you with AI' } } }), true);

  const tile = {
    tileRenderer: {
      style: 'TILE_STYLE_YTLR_DEFAULT',
      contentId: 'v1',
      metadata: {
        tileMetadataRenderer: {
          title: { simpleText: '10 CRAZY Crypto Scams' },
          lines: [{ lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: 'ClickbaitTV' } } }] } }]
        }
      }
    }
  };
  assert.equal(isBlockedChannel(tile, [{ name: 'ClickbaitTV', browseId: 'UC999' }]), true);
  assert.equal(isBlockedChannel(tile, [{ name: 'GoodChannel', browseId: 'UC111' }]), false);
  assert.equal(matchesCustomFilter(tile, ['crypto', 'sponsored']), true);
  assert.equal(matchesCustomFilter(tile, ['linux']), false);

  const sortedLatest = sortSubscriptionTabs([
    { tabRenderer: { title: 'Selected', selected: true } },
    { tabRenderer: { title: 'Older', selected: false } },
    { tabRenderer: { title: 'Fresh', selected: false, presentationStyle: { style: 'NEW_CONTENT' } } }
  ], 'latest');
  assert.deepEqual(sortedLatest.map(t => t.tabRenderer.title), ['Selected', 'Fresh', 'Older']);

  const subFiltered = filterSubscriptionsQuery([tile, { tileRenderer: { metadata: { tileMetadataRenderer: { title: { simpleText: 'Debian 13 Review' }, lines: [{ lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: 'LinuxLab' } } }] } }] } } } }], 'linux');
  assert.equal(subFiltered.length, 1);
});

test('UI Theme Studio generates AMOLED, Monokai, compact density, custom accent, and reduced-motion CSS', () => {
  const css = buildThemeCss({
    themePreset: 'amoled',
    themeAccentColor: '#78DCE8',
    layoutDensity: 'compact',
    enableReducedMotion: true
  });
  assert(css.includes('background-color: #000000'), 'AMOLED preset sets true black background');
  assert(css.includes('#78DCE8'), 'Custom accent applied');
  assert(css.includes('margin-bottom: -14px'), 'Compact density applied');
  assert(css.includes('0.01ms'), 'Reduced motion applied');

  const exported = exportThemeConfig({ themePreset: 'monokai', themeAccentColor: '#FF6188', layoutDensity: 'spacious', enableReducedMotion: false });
  assert.equal(exported.themePreset, 'monokai');
  assert.equal(exported.themeAccentColor, '#FF6188');
  assert.equal(exported.layoutDensity, 'spacious');
});

test('dist/userScript.js end-to-end applies Ultimate Feed Control (blockedChannels, custom filters, shopping, AI shelves)', () => {
  const userScriptCode = fs.readFileSync(path.join(process.cwd(), 'dist', 'userScript.js'), 'utf8');
  const storage = {
    'ytaf-configuration': JSON.stringify({
      enableAdBlock: true,
      enableBlockPremiumUpsells: true,
      hideShoppingAndPromos: true,
      hideAiRecommendations: true,
      blockedChannels: [{ name: 'BadChannel' }],
      customContentFilters: ['leak'],
      enableXtremePlayback: true
    })
  };
  const win = {
    location: { hostname: 'www.youtube.com', hash: '#/', href: 'https://www.youtube.com/tv#/', origin: 'https://www.youtube.com', host: 'www.youtube.com', protocol: 'https:' },
    localStorage: { getItem: k => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = String(v); }, ...storage },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
    CustomEvent: function () {},
    Event: function () {},
    fetch: () => Promise.resolve({ ok: false, json: () => Promise.resolve({}) }),
    URL,
    JSON: { parse: nativeJsonParse, stringify: nativeJsonStringify },
    _yttv: {},
    Element: { prototype: { getBoundingClientRect: () => ({}), setAttribute: () => {} } },
    HTMLElement: { prototype: {} },
    HTMLImageElement: { prototype: {} },
    HTMLScriptElement: { prototype: {} }
  };
  win.window = win;
  win.self = win;
  const head = { appendChild: () => {} };
  const doc = { readyState: 'loading', head, documentElement: head, body: null, createElement: t => ({ tagName: t.toUpperCase(), style: { setProperty: () => {} }, classList: { add: () => {}, remove: () => {}, contains: () => false }, setAttribute: () => {}, appendChild: () => {} }), getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {}, cookie: '' };
  const ctx = vm.createContext({
    window: win, self: win, document: doc, location: win.location, localStorage: win.localStorage,
    navigator: { userAgent: 'Mozilla/5.0', language: 'en-US' },
    Element: win.Element, HTMLElement: win.HTMLElement, console,
    setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
    fetch: win.fetch, URL, CustomEvent: win.CustomEvent, Event: win.Event,
    Map, Set, Promise, Object, Array, JSON: win.JSON, Math, Date, RegExp, Number, String, Boolean, Error, parseInt, parseFloat, isFinite, encodeURIComponent
  });
  vm.runInContext(userScriptCode, ctx);

  const feed = {
    contents: {
      tvBrowseRenderer: {
        content: {
          tvSurfaceContentRenderer: {
            content: {
              sectionListRenderer: {
                contents: [
                  { shelfRenderer: { shelfHeaderRenderer: { title: { simpleText: 'Made for you with AI' } }, content: { horizontalListRenderer: { items: [] } } } },
                  {
                    shelfRenderer: {
                      shelfHeaderRenderer: { title: { simpleText: 'Recommended' } },
                      content: {
                        horizontalListRenderer: {
                          items: [
                            { productListRenderer: {} },
                            { tileRenderer: { style: 'TILE_STYLE_YTLR_DEFAULT', contentId: 'blocked1', metadata: { tileMetadataRenderer: { title: { simpleText: 'Blocked Video' }, lines: [{ lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: 'BadChannel' } } }] } }] } } } },
                            { tileRenderer: { style: 'TILE_STYLE_YTLR_DEFAULT', contentId: 'filtered1', metadata: { tileMetadataRenderer: { title: { simpleText: 'Huge Leak Today' }, lines: [{ lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: 'GoodChannel' } } }] } }] } } } },
                            { tileRenderer: { style: 'TILE_STYLE_YTLR_DEFAULT', contentId: 'keep1', metadata: { tileMetadataRenderer: { title: { simpleText: 'Clean Science Doc' }, lines: [{ lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: 'ScienceTV' } } }] } }] } } } }
                          ]
                        }
                      }
                    }
                  }
                ]
              }
            }
          }
        }
      }
    }
  };

  const out = ctx.JSON.parse(JSON.stringify(feed));
  const shelves = out.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents;
  assert.equal(shelves.length, 1, 'AI shelf stripped');
  const items = shelves[0].shelfRenderer.content.horizontalListRenderer.items;
  assert.equal(items.length, 1, 'Shopping, blocked channel, and keyword filter items stripped');
  assert.equal(items[0].tileRenderer.contentId, 'keep1');

  // Verify subscription search filters shelf items inside tvSecondaryNavRenderer
  ctx.window.__ttxSubscriptionSearchQuery = 'sciencetv';
  const subBrowse = {
    contents: {
      tvBrowseRenderer: {
        content: {
          tvSecondaryNavRenderer: {
            sections: [
              {
                tvSecondaryNavSectionRenderer: {
                  tabs: [
                    {
                      tabRenderer: {
                        selected: true,
                        content: {
                          tvSurfaceContentRenderer: {
                            content: {
                              sectionListRenderer: {
                                contents: [
                                  {
                                    shelfRenderer: {
                                      shelfHeaderRenderer: { title: { simpleText: 'Subscriptions' } },
                                      content: {
                                        horizontalListRenderer: {
                                          items: [
                                            { tileRenderer: { style: 'TILE_STYLE_YTLR_DEFAULT', contentId: 'match1', metadata: { tileMetadataRenderer: { title: { simpleText: 'Physics Explained' }, lines: [{ lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: 'ScienceTV' } } }] } }] } } } },
                                            { tileRenderer: { style: 'TILE_STYLE_YTLR_DEFAULT', contentId: 'other1', metadata: { tileMetadataRenderer: { title: { simpleText: 'Gaming Stream' }, lines: [{ lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: 'GameCh' } } }] } }] } } } }
                                          ]
                                        }
                                      }
                                    }
                                  }
                                ]
                              }
                            }
                          }
                        }
                      }
                    }
                  ]
                }
              }
            ]
          }
        }
      }
    }
  };
  const outSub = ctx.JSON.parse(JSON.stringify(subBrowse));
  const subShelves = outSub.contents.tvBrowseRenderer.content.tvSecondaryNavRenderer.sections[0].tvSecondaryNavSectionRenderer.tabs[0].tabRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents;
  assert.equal(subShelves[0].shelfRenderer.content.horizontalListRenderer.items.length, 1);
  assert.equal(subShelves[0].shelfRenderer.content.horizontalListRenderer.items[0].tileRenderer.contentId, 'match1');
});
