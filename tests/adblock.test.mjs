import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const repoRoot = process.cwd();
const userScriptPath = path.join(repoRoot, 'dist', 'userScript.js');
const nativeJsonParse = JSON.parse;
const nativeJsonStringify = JSON.stringify;

function createUserScriptSandbox(configOverrides = {}) {
  const userScriptCode = fs.readFileSync(userScriptPath, 'utf8');
  const storage = {
    'ytaf-configuration': JSON.stringify({
      enableAdBlock: true,
      enableBlockPremiumUpsells: true,
      enableSigninReminder: false,
      preferredVideoCodec: 'any',
      enableDeArrow: false,
      enableHqThumbnails: true,
      enableLongPress: false,
      enablePreviews: false,
      enableShorts: false,
      enableHideWatchedVideos: false,
      enableMonokaiTheme: false,
      enableWhoIsWatchingMenu: true,
      ...configOverrides
    })
  };
  const styleNodes = [];
  const win = {
    location: {
      hostname: 'www.youtube.com',
      hash: '#/',
      href: 'https://www.youtube.com/tv#/',
      origin: 'https://www.youtube.com',
      host: 'www.youtube.com',
      protocol: 'https:'
    },
    localStorage: {
      getItem: k => (k in storage ? storage[k] : null),
      setItem: (k, v) => { storage[k] = String(v); },
      ...storage
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
    CustomEvent: function (type, opts) { this.type = type; this.detail = opts?.detail; },
    Event: function (type) { this.type = type; },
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
  const headNode = { appendChild: (n) => styleNodes.push(n) };
  const doc = {
    readyState: 'loading',
    head: headNode,
    documentElement: headNode,
    body: null,
    createElement: (tag) => ({
      tagName: tag.toUpperCase(),
      style: { setProperty: () => {} },
      classList: { add: () => {}, remove: () => {}, contains: () => false },
      setAttribute: () => {},
      appendChild: () => {}
    }),
    getElementById: (id) => styleNodes.find(s => s.id === id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    cookie: ''
  };
  function FakeResponse(payload) {
    this._payload = payload;
  }
  FakeResponse.prototype.json = function () {
    return Promise.resolve(this._payload);
  };
  const ctx = vm.createContext({
    window: win,
    self: win,
    document: doc,
    location: win.location,
    localStorage: win.localStorage,
    navigator: { userAgent: 'Mozilla/5.0', language: 'en-US' },
    Element: win.Element,
    HTMLElement: win.HTMLElement,
    Response: FakeResponse,
    console,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    fetch: win.fetch,
    URL,
    CustomEvent: win.CustomEvent,
    Event: win.Event,
    Map, Set, Promise, Object, Array, JSON: win.JSON, Math, Date, RegExp, Number, String, Boolean, Error, parseInt, parseFloat, isFinite, encodeURIComponent
  });
  vm.runInContext(userScriptCode, ctx, { filename: 'dist/userScript.js' });
  return { ctx, win };
}

function makeVideoTile(videoId) {
  return {
    tileRenderer: {
      style: 'TILE_STYLE_YTLR_DEFAULT',
      contentId: videoId,
      onSelectCommand: { watchEndpoint: { videoId } },
      header: {
        tileHeaderRenderer: {
          thumbnail: { thumbnails: [{ url: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` }] }
        }
      }
    }
  };
}

test('1. Initial home feed strips masthead ads, nudges, upsells, and upgrades thumbnails', () => {
  const { ctx } = createUserScriptSandbox();
  const payload = {
    contents: {
      tvBrowseRenderer: {
        content: {
          tvSurfaceContentRenderer: {
            content: {
              sectionListRenderer: {
                contents: [
                  { adSlotRenderer: { adSlotMetadata: {} } },
                  { feedNudgeRenderer: {} },
                  { mealbarPromoRenderer: {} },
                  {
                    shelfRenderer: {
                      content: {
                        horizontalListRenderer: {
                          items: [
                            { adSlotRenderer: {} },
                            { promotedSparklesWebRenderer: {} },
                            makeVideoTile('abc123')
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

  const out = ctx.JSON.parse(JSON.stringify(payload));
  const sections = out.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents;
  assert.equal(sections.length, 1);
  const items = sections[0].shelfRenderer.content.horizontalListRenderer.items;
  assert.equal(items.length, 1);
  assert.match(items[0].tileRenderer.header.tileHeaderRenderer.thumbnail.thumbnails[0].url, /hq720\.jpg/);
});

test('2. Home feed Refresh continuation strips nested adSlotRenderer (#725 / PR #726)', () => {
  const { ctx } = createUserScriptSandbox();
  const refreshPayload = {
    continuationContents: {
      sectionListContinuation: {
        contents: [
          { adSlotRenderer: { adSlotMetadata: { slotType: 'SLOT_TYPE_IN_FEED' } } },
          {
            itemSectionRenderer: {
              contents: [{ adSlotRenderer: {} }]
            }
          },
          {
            shelfRenderer: {
              content: {
                horizontalListRenderer: {
                  items: [{ adSlotRenderer: {} }, makeVideoTile('fresh01')]
                }
              }
            }
          }
        ]
      }
    },
    onResponseReceivedActions: [
      {
        appendContinuationItemsAction: {
          continuationItems: [
            { adSlotRenderer: {} },
            { richItemRenderer: { content: { adSlotRenderer: {} } } },
            makeVideoTile('fresh02')
          ]
        }
      }
    ]
  };

  const out = ctx.JSON.parse(JSON.stringify(refreshPayload));
  const contSections = out.continuationContents.sectionListContinuation.contents;
  assert.equal(contSections.length, 1);
  assert.equal(contSections[0].shelfRenderer.content.horizontalListRenderer.items.length, 1);
  const appended = out.onResponseReceivedActions[0].appendContinuationItemsAction.continuationItems;
  assert.equal(appended.length, 1);
  assert.equal(appended[0].tileRenderer.contentId, 'fresh02');
});

test('3. Subscription feed strips promoted items and keeps subscribed videos', () => {
  const { ctx } = createUserScriptSandbox();
  const subPayload = {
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
                        title: 'Subscriptions',
                        content: {
                          tvSurfaceContentRenderer: {
                            content: {
                              sectionListRenderer: {
                                contents: [
                                  { brandVideoShelfRenderer: {} },
                                  {
                                    shelfRenderer: {
                                      content: {
                                        horizontalListRenderer: {
                                          items: [
                                            { inFeedAdLayoutRenderer: {} },
                                            makeVideoTile('subVid01')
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

  const out = ctx.JSON.parse(JSON.stringify(subPayload));
  const subSections = out.contents.tvBrowseRenderer.content.tvSecondaryNavRenderer.sections[0].tvSecondaryNavSectionRenderer.tabs[0].tabRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents;
  assert.equal(subSections.length, 1);
  assert.equal(subSections[0].shelfRenderer.content.horizontalListRenderer.items.length, 1);
});

test('4. Search results strip searchPyvRenderer and promotedVideoRenderer', () => {
  const { ctx } = createUserScriptSandbox();
  const searchPayload = {
    contents: {
      sectionListRenderer: {
        contents: [
          {
            shelfRenderer: {
              content: {
                horizontalListRenderer: {
                  items: [
                    { searchPyvRenderer: {} },
                    { promotedVideoRenderer: {} },
                    { compactPromotedVideoRenderer: {} },
                    makeVideoTile('searchHit1')
                  ]
                }
              }
            }
          }
        ]
      }
    }
  };

  const out = ctx.JSON.parse(JSON.stringify(searchPayload));
  const items = out.contents.sectionListRenderer.contents[0].shelfRenderer.content.horizontalListRenderer.items;
  assert.equal(items.length, 1);
  assert.equal(items[0].tileRenderer.contentId, 'searchHit1');
});

test('5. Recommended / watch-next videos strip alerts, ads, and promos', () => {
  const { ctx } = createUserScriptSandbox();
  const watchNextPayload = {
    contents: {
      singleColumnWatchNextResults: {
        pivot: {
          sectionListRenderer: {
            contents: [
              { alertWithActionsRenderer: {} },
              { displayAdRenderer: {} },
              {
                shelfRenderer: {
                  content: {
                    horizontalListRenderer: {
                      items: [{ adSlotRenderer: {} }, makeVideoTile('rec01')]
                    }
                  }
                }
              }
            ]
          }
        }
      }
    }
  };

  const out = ctx.JSON.parse(JSON.stringify(watchNextPayload));
  const pivot = out.contents.singleColumnWatchNextResults.pivot.sectionListRenderer.contents;
  assert.equal(pivot.length, 1);
  assert.equal(pivot[0].shelfRenderer.content.horizontalListRenderer.items.length, 1);
});

test('6 & 7. Video player responses strip pre-roll, mid-roll, nested playerResponse ads, and lock codec', () => {
  const { ctx } = createUserScriptSandbox({ preferredVideoCodec: 'vp9' });
  const playerPayload = {
    adPlacements: [{ adPlacementRenderer: { config: { placementType: 'PREROLL' } } }],
    playerAds: [{ playerLegacyDesktopWatchAdsRenderer: {} }],
    adSlots: [{ adSlotRenderer: { slotType: 'MIDROLL' } }],
    adBreakHeartbeatParams: 'midroll-heartbeat',
    adNextParams: 'next-ad',
    auxiliaryUi: { messageRenderers: { upsellDialogRenderer: { title: 'Get Premium' } } },
    playerResponse: {
      adPlacements: [{ adPlacementRenderer: {} }],
      adSlots: [{ adSlotRenderer: {} }],
      adBreakHeartbeatParams: 'nested-heartbeat',
      streamingData: {
        adaptiveFormats: [
          { mimeType: 'video/mp4; codecs="avc1.640028"', height: 1080 },
          { mimeType: 'video/webm; codecs="vp9"', height: 2160 },
          { mimeType: 'audio/webm; codecs="opus"' }
        ]
      }
    }
  };

  const out = ctx.JSON.parse(JSON.stringify(playerPayload));
  assert.equal(out.adPlacements.length, 0);
  assert.equal(out.playerAds, false);
  assert.equal(out.adSlots.length, 0);
  assert.equal(out.adBreakHeartbeatParams, undefined);
  assert.equal(out.adNextParams, undefined);
  assert.equal(out.auxiliaryUi.messageRenderers.upsellDialogRenderer, undefined);
  assert.equal(out.playerResponse.adPlacements.length, 0);
  assert.equal(out.playerResponse.adSlots.length, 0);
  assert.equal(out.playerResponse.adBreakHeartbeatParams, undefined);
  assert.equal(out.playerResponse.streamingData.adaptiveFormats.length, 2);
});

test('8. Sponsored cards, Premium upsell popups, and Shorts ads are stripped', () => {
  const { ctx } = createUserScriptSandbox();
  const payload = {
    onResponseReceivedActions: [
      { openPopupAction: { popup: { mealbarPromoRenderer: {} } } },
      { openPopupAction: { popup: { upsellDialogRenderer: {} } } },
      { openPopupAction: { popup: { regularToast: {} } } }
    ],
    entries: [
      { command: { reelWatchEndpoint: { adClientParams: { isAd: true } } } },
      { command: { reelWatchEndpoint: { videoId: 'short01' } } }
    ]
  };

  const out = ctx.JSON.parse(JSON.stringify(payload));
  assert.equal(out.onResponseReceivedActions.length, 1);
  assert.equal(out.entries.length, 1);
  assert.equal(out.entries[0].command.reelWatchEndpoint.videoId, 'short01');
});

test('9. YouTube adblock remains separate from SponsorBlock and handles unknown schemas safely', () => {
  const { ctx } = createUserScriptSandbox();
  assert.doesNotThrow(() => ctx.JSON.parse('null'));
  assert.doesNotThrow(() => ctx.JSON.parse('[]'));
  const sbData = ctx.JSON.parse(JSON.stringify([
    { videoID: 'vid1', segments: [{ category: 'sponsor', segment: [10, 30], UUID: 'u1' }] }
  ]));
  assert.equal(sbData.length, 1);
  assert.equal(sbData[0].segments[0].category, 'sponsor');
});

test('10. Resolution vs Codec priority (#785), HDR disable (#784), and Surround audio (#772)', () => {
  const formatsPayload = {
    streamingData: {
      adaptiveFormats: [
        { mimeType: 'video/mp4; codecs="av01.0.08M.08"', height: 1080 },
        { mimeType: 'video/webm; codecs="vp09.02.10.10"', height: 2160, qualityLabel: '2160p60 HDR' },
        { mimeType: 'video/webm; codecs="vp9"', height: 2160, qualityLabel: '2160p60' },
        { mimeType: 'audio/mp4; codecs="mp4a.40.2"', audioChannels: 2 },
        { mimeType: 'audio/mp4; codecs="ec-3"', audioChannels: 6 }
      ]
    }
  };

  // Resolution priority preserves 2160p VP9 instead of downgrading to 1080p AV1
  const resCtx = createUserScriptSandbox({
    preferredVideoCodec: 'av01',
    videoQualityPriority: 'resolution',
    preferredVideoQuality: 'best',
    preferSurroundAudio: true
  }).ctx;
  const outRes = resCtx.JSON.parse(JSON.stringify(formatsPayload));
  const resVideos = outRes.streamingData.adaptiveFormats.filter(f => f.mimeType.startsWith('video/'));
  const resAudios = outRes.streamingData.adaptiveFormats.filter(f => f.mimeType.startsWith('audio/'));
  assert.equal(resVideos.length, 3, 'Should keep 2160p formats when av01 caps at 1080p');
  assert.equal(resAudios.length, 1);
  assert.match(resAudios[0].mimeType, /ec-3/, 'Should keep 5.1 ec-3 audio when preferSurroundAudio is true');

  // Codec priority enforces av01 even if capped at 1080p
  const codecCtx = createUserScriptSandbox({
    preferredVideoCodec: 'av01',
    videoQualityPriority: 'codec'
  }).ctx;
  const outCodec = codecCtx.JSON.parse(JSON.stringify(formatsPayload));
  const codecVideos = outCodec.streamingData.adaptiveFormats.filter(f => f.mimeType.startsWith('video/'));
  assert.equal(codecVideos.length, 1);
  assert.match(codecVideos[0].mimeType, /av01/);

  // Disabling HDR strips HDR formats while keeping SDR 2160p
  const sdrCtx = createUserScriptSandbox({ enableHdr: false }).ctx;
  const outSdr = sdrCtx.JSON.parse(JSON.stringify(formatsPayload));
  assert.equal(outSdr.streamingData.adaptiveFormats.some(f => /HDR/i.test(f.qualityLabel || '')), false);
  assert.equal(outSdr.streamingData.adaptiveFormats.some(f => f.height === 2160), true);
});

test('11. Hide "Most relevant" row (#525), members-only videos (#599), and deduplicate sidebar channels (#778)', () => {
  const { ctx } = createUserScriptSandbox({
    hideSubscriptionsMostRelevant: true,
    hideMembersOnlyVideos: true,
    enableSidebarRefreshButton: true,
    sidebarContentsOrder: ['FEtopics', { browseId: 'UC123', title: 'Channel A' }]
  });

  const feedPayload = {
    contents: {
      sectionListRenderer: {
        contents: [
          {
            shelfRenderer: {
              shelfHeaderRenderer: { title: { simpleText: 'Most relevant' } },
              content: { horizontalListRenderer: { items: [makeVideoTile('rel1')] } }
            }
          },
          {
            shelfRenderer: {
              shelfHeaderRenderer: { title: { simpleText: 'Latest' } },
              content: {
                horizontalListRenderer: {
                  items: [
                    {
                      tileRenderer: {
                        ...makeVideoTile('mem1').tileRenderer,
                        metadata: { tileMetadataRenderer: { badges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_MEMBERS_ONLY', label: 'Members only' } }] } }
                      }
                    },
                    makeVideoTile('pub1')
                  ]
                }
              }
            }
          }
        ]
      }
    }
  };

  const outFeed = ctx.JSON.parse(JSON.stringify(feedPayload));
  assert.equal(outFeed.contents.sectionListRenderer.contents.length, 1);
  assert.equal(outFeed.contents.sectionListRenderer.contents[0].shelfRenderer.content.horizontalListRenderer.items.length, 1);
  assert.equal(outFeed.contents.sectionListRenderer.contents[0].shelfRenderer.content.horizontalListRenderer.items[0].tileRenderer.contentId, 'pub1');

  const guidePayload = {
    items: [
      {
        guideSectionRenderer: {
          items: [
            { guideEntryRenderer: { navigationEndpoint: { browseEndpoint: { browseId: 'FEtopics' } }, formattedTitle: { simpleText: 'Home' } } },
            { guideEntryRenderer: { navigationEndpoint: { browseEndpoint: { browseId: 'UC123' } }, formattedTitle: { simpleText: 'Channel A' } } }
          ]
        }
      }
    ]
  };
  const outGuide = ctx.JSON.parse(JSON.stringify(guidePayload));
  const guideItems = outGuide.items[0].guideSectionRenderer.items;
  const uc123Count = guideItems.filter(i => i.guideEntryRenderer?.navigationEndpoint?.browseEndpoint?.browseId === 'UC123').length;
  assert.equal(uc123Count, 1, 'Channel UC123 must not appear twice in sidebar');
  assert.equal(guideItems.some(i => i.guideEntryRenderer?.icon?.iconType === 'REFRESH'), true, 'Refresh button should be present');
});

test('12. Response.prototype.json hook, BADGE_STYLE_TYPE_AD, and enforcement/adBreak stripping', async () => {
  const { ctx } = createUserScriptSandbox();
  const payload = {
    adPlacements: [{ adPlacementRenderer: {} }],
    adBreakParams: 'midroll-token',
    enforcementMessageViewModel: { text: 'Ad blockers violate...' },
    auxiliaryUi: {
      messageRenderers: {
        bkaEnforcementMessageViewModel: { text: 'Disable adblock' }
      }
    },
    contents: {
      sectionListRenderer: {
        contents: [
          { tvMastheadRenderer: { banner: {} } },
          {
            shelfRenderer: {
              content: {
                horizontalListRenderer: {
                  items: [
                    {
                      tileRenderer: {
                        ...makeVideoTile('adTile1').tileRenderer,
                        metadata: { tileMetadataRenderer: { badges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_AD', label: 'Sponsored' } }] } }
                      }
                    },
                    makeVideoTile('realVid1')
                  ]
                }
              }
            }
          }
        ]
      }
    }
  };

  const resp = new ctx.Response(payload);
  const out = await resp.json();
  assert.equal(out.adPlacements.length, 0);
  assert.equal(out.adBreakParams, undefined);
  assert.equal(out.enforcementMessageViewModel, undefined);
  assert.equal(out.auxiliaryUi.messageRenderers.bkaEnforcementMessageViewModel, undefined);
  assert.equal(out.contents.sectionListRenderer.contents.length, 1);
  const items = out.contents.sectionListRenderer.contents[0].shelfRenderer.content.horizontalListRenderer.items;
  assert.equal(items.length, 1);
  assert.equal(items[0].tileRenderer.contentId, 'realVid1');
});

test('13. Idempotent settings/popup patching and strict TizenTubeX branding in bundle', async () => {
  const { ctx } = createUserScriptSandbox();

  // Trigger a Response.json() on a YouTube settings object with a second JSON.parse pass
  const settingsObj = {
    title: { runs: [{ text: 'Settings' }] },
    items: [{ settingCategoryCollectionRenderer: { categoryId: 'existing_cat', items: [] } }]
  };
  const outSettings = ctx.JSON.parse(JSON.stringify(settingsObj));
  const outSettingsAgain = await (new ctx.Response(outSettings)).json();
  const ttxCats = outSettingsAgain.items.filter(i => i?.settingCategoryCollectionRenderer?.categoryId === 'tizentube_category');
  assert.equal(ttxCats.length, 1, 'TizenTubeX Settings category must appear exactly once');

  // Verify bundled patchResolveCommand never duplicates playback-settings popup items when invoked twice
  const userScriptCode = fs.readFileSync(userScriptPath, 'utf8');
  const intervalCallbacks = [];
  const doc2 = {
    readyState: 'complete',
    head: { appendChild: () => {} },
    documentElement: { appendChild: () => {} },
    body: { classList: { contains: () => false, remove: () => {} }, appendChild: () => {} },
    createElement: (tag) => ({
      tagName: tag.toUpperCase(),
      style: { setProperty: () => {} },
      classList: { add: () => {}, remove: () => {}, contains: () => false },
      setAttribute: () => {},
      appendChild: () => {},
      addEventListener: () => {},
      querySelector: () => ({ value: '', addEventListener: () => {} }),
      focus: () => {},
      blur: () => {}
    }),
    getElementById: () => null,
    querySelector: (sel) => (sel === 'video' ? { duration: 100, currentTime: 0 } : null),
    querySelectorAll: () => [],
    addEventListener: () => {},
    cookie: ''
  };
  const win2 = {
    location: { hostname: 'www.youtube.com', hash: '#/', href: 'https://www.youtube.com/tv#/', origin: 'https://www.youtube.com', host: 'www.youtube.com', protocol: 'https:' },
    localStorage: { getItem: () => null, setItem: () => {} },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
    CustomEvent: function (type, opts) { this.type = type; this.detail = opts?.detail; },
    Event: function (type) { this.type = type; },
    fetch: () => Promise.resolve({ ok: false, json: () => Promise.resolve({}) }),
    URL,
    JSON: { parse: nativeJsonParse, stringify: nativeJsonStringify },
    _yttv: {
      main: {
        instance: {
          resolveCommand(c) { return c; }
        }
      }
    },
    Element: { prototype: { getBoundingClientRect: () => ({}), setAttribute: () => {} } },
    HTMLElement: { prototype: {} },
    HTMLImageElement: { prototype: {} },
    HTMLScriptElement: { prototype: {} }
  };
  win2.window = win2;
  win2.self = win2;
  const ctx2 = vm.createContext({
    window: win2,
    self: win2,
    document: doc2,
    location: win2.location,
    localStorage: win2.localStorage,
    navigator: { userAgent: 'Mozilla/5.0', language: 'en-US' },
    Element: win2.Element,
    HTMLElement: win2.HTMLElement,
    Response: function (p) { this._payload = p; this.json = () => Promise.resolve(this._payload); },
    console,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: (fn) => { intervalCallbacks.push(fn); return intervalCallbacks.length; },
    clearInterval: () => {},
    fetch: win2.fetch,
    URL,
    CustomEvent: win2.CustomEvent,
    Event: win2.Event,
    WeakSet, Map, Set, Promise, Object, Array, JSON: win2.JSON, Math, Date, RegExp, Number, String, Boolean, Error, parseInt, parseFloat, isFinite, encodeURIComponent
  });
  vm.runInContext(userScriptCode, ctx2, { filename: 'dist/userScript.js' });
  intervalCallbacks.forEach(fn => { try { fn(); } catch (_) {} });
  assert.equal(Boolean(win2._yttv.main.instance.resolveCommand.isPatchedByTizenTubeX), true);

  const popupCmd = {
    openPopupAction: {
      uniqueId: 'playback-settings',
      popup: {
        overlaySectionRenderer: {
          overlay: {
            overlayTwoPanelRenderer: {
              actionPanel: {
                overlayPanelRenderer: {
                  content: {
                    overlayPanelItemListRenderer: {
                      items: [
                        { compactLinkRenderer: { icon: { iconType: 'SLOW_MOTION_VIDEO' }, subtitle: { simpleText: '1x' } } },
                        { compactLinkRenderer: { title: { simpleText: 'Quality' } } },
                        { compactLinkRenderer: { title: { simpleText: 'Captions' } } }
                      ]
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  };
  win2._yttv.main.instance.resolveCommand(popupCmd);
  win2._yttv.main.instance.resolveCommand(popupCmd);
  const popupItems = popupCmd.openPopupAction.popup.overlaySectionRenderer.overlay.overlayTwoPanelRenderer.actionPanel.overlayPanelRenderer.content.overlayPanelItemListRenderer.items;
  const countAction = (act) => popupItems.filter(it => it?.compactLinkRenderer?.serviceEndpoint?.commandExecutorCommand?.commands?.some(c => c?.customAction?.action === act)).length;
  assert.equal(countAction('ENTER_MP'), 1, 'Mini Player must only be inserted once in playback popup');
  assert.equal(countAction('SHARE'), 1, 'Share must only be inserted once in playback popup');
  assert.equal(countAction('SCREEN_OFF'), 1, 'Screen Off must only be inserted once in playback popup');
  assert.equal(countAction('TT_SETTINGS_SHOW'), 1, 'TizenTubeX Settings must only be inserted once in playback popup');

  // Verify TizenTubeX branding and One Remote UI across bundle and launcher
  assert.equal(userScriptCode.includes('TizenTubeX-indstillinger'), true);
  assert.equal(userScriptCode.includes('TizenTubeX Settings'), true);
  assert.equal(userScriptCode.includes('TizenTube-indstillinger'), false);
  assert.equal(userScriptCode.includes('Støt TizenTube'), false);
  assert.equal(userScriptCode.includes('Based on TizenTube'), false);
  assert.equal(userScriptCode.includes('Baseret på TizenTube'), false);
  assert.equal(userScriptCode.includes('Links til Sociale Medier'), false);
  assert.equal(userScriptCode.includes('__spatialNavigation__'), false, 'spatial-navigation-polyfill should be removed');

  const launcherHtml = fs.readFileSync(path.join(process.cwd(), 'standalone/index.html'), 'utf8');
  assert.equal(launcherHtml.includes('splash-actions'), true, 'Launcher diagnostics must render D-Pad focusable action buttons');
  assert.equal(launcherHtml.includes('Press Yellow'), false, 'Launcher diagnostics must not instruct users to press Yellow key');
});

test('14. Hover auto-play previews disabled by default, Turbo Scroll Mode, and slim queue tiles', () => {
  // Fresh default config (no override) has enablePreviews === false
  const { ctx: defaultCtx, win: defaultWin } = createUserScriptSandbox();
  delete defaultWin.localStorage['ytaf-configuration'];

  const { ctx } = createUserScriptSandbox({ enableLongPress: true, enableTurboScrollMode: false, enablePreviews: false, enableHqThumbnails: true });
  const tileWithPreview = {
    tileRenderer: {
      style: 'TILE_STYLE_YTLR_DEFAULT',
      contentId: 'prev1',
      onSelectCommand: { watchEndpoint: { videoId: 'prev1' } },
      onFocusCommand: { startInlinePlaybackCommand: { videoId: 'prev1' } },
      header: { tileHeaderRenderer: { thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/vi/prev1/hqdefault.jpg' }] } } },
      metadata: { tileMetadataRenderer: { title: { simpleText: 'Preview Test' }, lines: [{ lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: 'Chan' } } }] } }] } }
    }
  };
  const homePayload = {
    contents: {
      tvBrowseRenderer: {
        content: {
          tvSurfaceContentRenderer: {
            content: {
              sectionListRenderer: {
                contents: [{ shelfRenderer: { content: { horizontalListRenderer: { items: [tileWithPreview] } } } }]
              }
            }
          }
        }
      }
    }
  };

  const outHome = ctx.JSON.parse(JSON.stringify(homePayload));
  const outTile = outHome.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents[0].shelfRenderer.content.horizontalListRenderer.items[0];
  assert.equal(outTile.tileRenderer.onFocusCommand, undefined, 'Hover auto-play onFocusCommand must be stripped when enablePreviews is false');

  // Verify slim queue tile inside long-press menu does NOT nest onFocusCommand or onLongPressCommand
  const lpItems = outTile.tileRenderer.onLongPressCommand.showMenuCommand.menu.menuRenderer.items;
  const queueEntry = lpItems.find(m => m?.menuServiceItemRenderer?.serviceEndpoint?.playlistEditEndpoint?.customAction?.action === 'ADD_TO_QUEUE');
  assert.ok(queueEntry, 'Add to Queue menu entry must exist');
  const slimParam = queueEntry.menuServiceItemRenderer.serviceEndpoint.playlistEditEndpoint.customAction.parameters;
  assert.equal(slimParam.tileRenderer.onLongPressCommand, undefined);
  assert.equal(slimParam.tileRenderer.onFocusCommand, undefined);

  // Verify Turbo Scroll Mode disables tile enlarging & skips 720p thumbnail upscaling
  const { ctx: turboCtx } = createUserScriptSandbox({ enableTurboScrollMode: true, enableHqThumbnails: true, enablePreviews: true });
  const turboPayload = {
    contents: {
      tvBrowseRenderer: {
        content: {
          tvSurfaceContentRenderer: {
            content: {
              sectionListRenderer: {
                contents: [{ shelfRenderer: { content: { horizontalListRenderer: { items: [makeVideoTile('turbo1')] } } } }]
              }
            }
          }
        }
      }
    }
  };
  const outTurbo = turboCtx.JSON.parse(JSON.stringify(turboPayload));
  const shelf = outTurbo.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents[0].shelfRenderer;
  assert.equal(shelf.tvhtml5Style.effects.enlarge, false, 'Turbo Scroll Mode must disable tile enlarge');
  assert.equal(shelf.content.horizontalListRenderer.items[0].tileRenderer.header.tileHeaderRenderer.thumbnail.thumbnails[0].url.includes('hqdefault.jpg'), true, 'Turbo Scroll Mode must keep lightweight thumbnails');
});

test('15. DeArrow caches negative misses and caps concurrent fetches', async () => {
  const { ctx, win } = createUserScriptSandbox({ enableDeArrow: true, enableHqThumbnails: false, enableLongPress: false });
  let inFlight = 0;
  let maxInFlight = 0;
  let fetchCount = 0;
  const resolvers = [];
  win.fetch = () => {
    fetchCount++;
    inFlight++;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    return new Promise((resolve) => {
      resolvers.push(() => {
        inFlight--;
        resolve({ ok: false, json: () => Promise.resolve(null) });
      });
    });
  };
  ctx.fetch = win.fetch;

  const items = Array.from({ length: 10 }, (_, idx) => makeVideoTile(`da${idx}`));
  const payload1 = {
    contents: { sectionListRenderer: { contents: [{ shelfRenderer: { content: { horizontalListRenderer: { items } } } }] } }
  };
  ctx.JSON.parse(JSON.stringify(payload1));
  assert.equal(maxInFlight <= 5, true, `DeArrow concurrent fetches (${maxInFlight}) must not exceed 5`);

  while (resolvers.length > 0) {
    resolvers.shift()();
    await new Promise(r => setTimeout(r, 0));
  }
  assert.equal(fetchCount, 10);

  // Second pass with same IDs should hit negative-miss cache (0 new fetches)
  const payload2 = {
    contents: { sectionListRenderer: { contents: [{ shelfRenderer: { content: { horizontalListRenderer: { items: [makeVideoTile('da0'), makeVideoTile('da1')] } } } }] } }
  };
  ctx.JSON.parse(JSON.stringify(payload2));
  assert.equal(fetchCount, 10, 'Negative DeArrow cache must prevent duplicate 404 fetches');
});

test('16. preferredVideoCodec vp9 matches vp09.* streams and SponsorBlock overlay checks videoID', () => {
  const { ctx, win } = createUserScriptSandbox({
    preferredVideoCodec: 'vp9',
    videoQualityPriority: 'codec',
    enableHdr: true,
    enableSponsorBlock: true,
    sponsorBlockManualSkips: ['intro']
  });

  const playerPayload = {
    streamingData: {
      adaptiveFormats: [
        { itag: 137, mimeType: 'video/mp4; codecs="avc1.640028"', height: 1080 },
        { itag: 303, mimeType: 'video/webm; codecs="vp09.02.51.10"', height: 2160 },
        { itag: 251, mimeType: 'audio/webm; codecs="opus"', height: 0 }
      ]
    }
  };
  const outPlayer = ctx.JSON.parse(JSON.stringify(playerPayload));
  const outVideos = outPlayer.streamingData.adaptiveFormats.filter(f => f.mimeType.startsWith('video/'));
  assert.equal(outVideos.length, 1);
  assert.equal(outVideos[0].itag, 303, 'vp9 preference must retain vp09.* streams');

  // Stale SponsorBlock segments for videoA must NOT inject into videoB /next payload
  win.sponsorblock = {
    videoID: 'videoA',
    skippableCategories: ['intro'],
    segments: [{ UUID: 'u1', category: 'intro', segment: [0, 10] }]
  };
  const nextPayload = {
    currentVideoEndpoint: { watchEndpoint: { videoId: 'videoB' } },
    playerOverlays: { playerOverlayRenderer: { timelyActionRenderers: [] } }
  };
  const outNext = ctx.JSON.parse(JSON.stringify(nextPayload));
  assert.equal(outNext.playerOverlays.playerOverlayRenderer.timelyActionRenderers.length, 0);
});

test('17. Extended adblock strips lockupViewModel Sponsored badges, newer renderers, actions/commands/headers, and nested playerResponse ads', () => {
  const { ctx } = createUserScriptSandbox({ enableAdBlock: true, enableBlockPremiumUpsells: true });

  const payload = {
    actions: [
      { tvhtml5AdBannerRenderer: { id: 'b1' } },
      { keepMe: true }
    ],
    header: {
      items: [
        { reelsAdSlotRenderer: { id: 'r1' } },
        {
          lockupViewModel: {
            contentId: 'ad1',
            metadata: {
              lockupMetadataViewModel: {
                metadata: {
                  contentMetadataViewModel: {
                    metadataRows: [{ metadataParts: [{ text: { content: 'Sponsored' } }] }]
                  }
                }
              }
            }
          }
        },
        {
          lockupViewModel: {
            contentId: 'vid1',
            metadata: {
              lockupMetadataViewModel: {
                metadata: {
                  contentMetadataViewModel: {
                    metadataRows: [{ metadataParts: [{ text: { content: 'Creator Name' } }] }]
                  }
                }
              }
            }
          }
        }
      ]
    },
    onResponseReceivedCommands: [
      { openPopupAction: { popup: { mealbarPromoRenderer: {} } } },
      {
        playerResponse: {
          adPlacements: [{ id: 'p1' }],
          playerAds: [{ id: 'pa1' }],
          adSlots: [{ id: 's1' }],
          adBreakHeartbeatParams: 'hb'
        }
      }
    ],
    engagementPanels: [
      { inPlayerAdLayoutRenderer: { id: 'ip1' } },
      { keepPanel: true }
    ]
  };

  const out = JSON.parse(JSON.stringify(ctx.JSON.parse(JSON.stringify(payload))));
  assert.deepEqual(out.actions, [{ keepMe: true }]);
  assert.equal(out.header.items.length, 1);
  assert.equal(out.header.items[0].lockupViewModel.contentId, 'vid1');
  assert.equal(out.onResponseReceivedCommands.length, 1);
  assert.deepEqual(out.onResponseReceivedCommands[0].playerResponse.adPlacements, []);
  assert.equal(out.onResponseReceivedCommands[0].playerResponse.playerAds, false);
  assert.deepEqual(out.onResponseReceivedCommands[0].playerResponse.adSlots, []);
  assert.equal(out.onResponseReceivedCommands[0].playerResponse.adBreakHeartbeatParams, undefined);
  assert.deepEqual(out.engagementPanels, [{ keepPanel: true }]);
});

