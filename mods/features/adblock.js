import { configRead } from '../config.js';
import { browsePageKey } from './browsePage.js';
import resolveCommand from '../resolveCommand.js';
import { timelyAction, longPressData, MenuServiceItemRenderer, ShelfRenderer, TileRenderer, ButtonRenderer } from '../ui/ytUI.js';
import { findFeedbackToken } from '../utils/innerTubeCalls.js';
import { PatchSettings } from '../ui/customYTSettings.js';
import { transformGuideJson } from '../ui/customGuideAction.js';
import { isHdrFormat } from './hdr.js';
import { t } from 'i18next';

const origParse = JSON.parse;
const origStringify = JSON.stringify;

function safeClone(obj) {
  return origParse(origStringify(obj));
}

const DEARROW_CACHE_MAX = 500;
const DEARROW_HIT_TTL_MS = 2 * 60 * 60 * 1000;
const DEARROW_MISS_TTL_MS = 30 * 60 * 1000;
const DEARROW_MAX_CONCURRENT = 5;
const deArrowCache = new Map();
const deArrowInFlight = new Map();
const deArrowQueue = [];
let deArrowActiveCount = 0;

function drainDeArrowQueue() {
  while (deArrowActiveCount < DEARROW_MAX_CONCURRENT && deArrowQueue.length > 0) {
    const job = deArrowQueue.shift();
    deArrowActiveCount++;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      deArrowActiveCount--;
      deArrowInFlight.delete(job.videoID);
      drainDeArrowQueue();
    };
    fetch(`https://sponsor.ajay.app/api/branding?videoID=${job.videoID}`)
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        const value = data || null;
        if (deArrowCache.size >= DEARROW_CACHE_MAX) {
          const oldestKey = deArrowCache.keys().next().value;
          deArrowCache.delete(oldestKey);
        }
        deArrowCache.set(job.videoID, { value, ts: Date.now() });
        job.resolve(value);
        finish();
      })
      .catch(() => {
        if (deArrowCache.size >= DEARROW_CACHE_MAX) {
          const oldestKey = deArrowCache.keys().next().value;
          deArrowCache.delete(oldestKey);
        }
        deArrowCache.set(job.videoID, { value: null, ts: Date.now() });
        job.resolve(null);
        finish();
      });
  }
}

function fetchDeArrowCached(videoID) {
  const now = Date.now();
  if (deArrowCache.has(videoID)) {
    const entry = deArrowCache.get(videoID);
    const ttl = entry.value ? DEARROW_HIT_TTL_MS : DEARROW_MISS_TTL_MS;
    if (now - entry.ts < ttl) {
      return Promise.resolve(entry.value);
    }
    deArrowCache.delete(videoID);
  }
  if (deArrowInFlight.has(videoID)) {
    return deArrowInFlight.get(videoID);
  }

  const req = new Promise(resolve => {
    deArrowQueue.push({ videoID, resolve });
    drainDeArrowQueue();
  });

  deArrowInFlight.set(videoID, req);
  return req;
}

const AD_RENDERER_KEYS = [
  'adSlotRenderer',
  'promotedSparklesWebRenderer',
  'promotedSparklesTextSearchRenderer',
  'promotedVideoRenderer',
  'compactPromotedVideoRenderer',
  'compactPromotedItemRenderer',
  'inFeedAdLayoutRenderer',
  'brandVideoShelfRenderer',
  'brandVideoSingletonRenderer',
  'bannerPromoRenderer',
  'statementBannerRenderer',
  'playerLegacyDesktopWatchAdsRenderer',
  'displayAdRenderer',
  'searchPyvRenderer',
  'tvMastheadRenderer',
  'mastheadAdRenderer',
  'actionCompanionAdRenderer',
  'companionAdRenderer',
  'linearAdSequenceRenderer',
  'instreamVideoAdRenderer',
  'videoDisplayFullButtonedAdRenderer',
  'videoDisplayFullAdRenderer',
  'adVideoRenderer',
  'feedAdRenderer',
  'sparkleAdRenderer',
  'adBadgeRenderer',
  'adHoverTextButtonRenderer',
  'adPreviewRenderer',
  'adThumbnailOverlayRenderer',
  'tvhtml5AdBannerRenderer',
  'fullWidthPortraitAdLayoutRenderer',
  'reelsAdSlotRenderer',
  'reelPlayerOverlayAdRenderer',
  'instreamAdPlayerOverlayRenderer',
  'inPlayerAdLayoutRenderer'
];

// Items carry one to three keys, so checking those beats probing every known renderer name.
const AD_RENDERER_SET = new Set(AD_RENDERER_KEYS);

const AD_BADGE_STYLES = new Set([
  'BADGE_STYLE_TYPE_AD',
  'BADGE_STYLE_TYPE_SPONSORED'
]);
const AD_BADGE_LABEL_RE = /^(ad|sponsored)$/i;

function isAdBadge(badge) {
  if (!badge || typeof badge !== 'object') return false;
  const mbr = badge.metadataBadgeRenderer;
  if (mbr) {
    if (AD_BADGE_STYLES.has(mbr.style)) return true;
    if (typeof mbr.label === 'string' && AD_BADGE_LABEL_RE.test(mbr.label.trim())) return true;
  }
  const bvm = badge.badgeViewModel;
  if (bvm) {
    if (AD_BADGE_STYLES.has(bvm.badgeStyle)) return true;
    if (typeof bvm.badgeText === 'string' && AD_BADGE_LABEL_RE.test(bvm.badgeText.trim())) return true;
  }
  return false;
}

function hasLockupAdBadge(lvm) {
  if (!lvm || typeof lvm !== 'object') return false;
  const rows = lvm.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows;
  if (Array.isArray(rows)) {
    for (let r = 0; r < rows.length; r++) {
      const parts = rows[r]?.metadataParts;
      if (!Array.isArray(parts)) continue;
      for (let p = 0; p < parts.length; p++) {
        const part = parts[p];
        if (!part) continue;
        if (typeof part.text?.content === 'string' && AD_BADGE_LABEL_RE.test(part.text.content.trim())) {
          return true;
        }
        if (Array.isArray(part.badges) && part.badges.some(isAdBadge)) {
          return true;
        }
      }
    }
  }
  const overlays = lvm.contentImage?.thumbnailViewModel?.overlays;
  if (Array.isArray(overlays)) {
    for (let o = 0; o < overlays.length; o++) {
      const text = overlays[o]?.thumbnailBadgeViewModel?.text;
      if (typeof text === 'string' && AD_BADGE_LABEL_RE.test(text.trim())) {
        return true;
      }
    }
  }
  return false;
}

const UPSELL_RENDERER_KEYS = [
  'mealbarPromoRenderer',
  'upsellDialogRenderer',
  'primetimePromoRenderer',
  'interstitialPodRenderer',
  'commandWrapperPromoRenderer',
  'offerModuleRenderer',
  'unlimitedOfferModuleRenderer'
];

function isAdOrPromoItem(elm, adBlockEnabled, blockUpsells, signinReminderEnabled) {
  if (!elm || typeof elm !== 'object') return false;

  if (!signinReminderEnabled && (elm.feedNudgeRenderer || elm.alertWithActionsRenderer)) {
    return true;
  }

  if (adBlockEnabled) {
    for (const key in elm) {
      if (AD_RENDERER_SET.has(key) && elm[key]) return true;
    }
    const tileBadges = elm.tileRenderer?.metadata?.tileMetadataRenderer?.badges;
    if (Array.isArray(tileBadges)) {
      for (let i = 0; i < tileBadges.length; i++) {
        if (isAdBadge(tileBadges[i])) {
          return true;
        }
      }
    }
    if (elm.lockupViewModel && hasLockupAdBadge(elm.lockupViewModel)) {
      return true;
    }
    if (elm.command?.reelWatchEndpoint?.adClientParams?.isAd) {
      return true;
    }
    if (elm.itemSectionRenderer && Array.isArray(elm.itemSectionRenderer.contents) && elm.itemSectionRenderer.contents.length > 0) {
      const hasOnlyAds = elm.itemSectionRenderer.contents.every(c => isAdOrPromoItem(c, true, blockUpsells, signinReminderEnabled));
      if (hasOnlyAds) return true;
    }
    if (elm.richItemRenderer?.content && isAdOrPromoItem(elm.richItemRenderer.content, true, blockUpsells, signinReminderEnabled)) {
      return true;
    }
  }

  if (blockUpsells) {
    for (let i = 0; i < UPSELL_RENDERER_KEYS.length; i++) {
      if (elm[UPSELL_RENDERER_KEYS[i]]) return true;
    }
    if (elm.dismissableDialogRenderer && (elm.dismissableDialogRenderer.dialogMessages || elm.dismissableDialogRenderer.metadata)) {
      const rawText = origStringify(elm.dismissableDialogRenderer).toLowerCase();
      if (rawText.includes('premium') || rawText.includes('trial') || rawText.includes('ad-free')) {
        return true;
      }
    }
  }

  return false;
}

function stripPlayerAdFieldsOnly(target, adBlockEnabled, blockUpsells) {
  if (!target || typeof target !== 'object') return;

  if (adBlockEnabled) {
    if (target.adPlacements) target.adPlacements = [];
    if (target.playerAds) target.playerAds = false;
    if (target.adSlots) target.adSlots = [];
    if (target.adBreakHeartbeatParams) delete target.adBreakHeartbeatParams;
    if (target.adBreakParams) delete target.adBreakParams;
    if (target.adNextParams) delete target.adNextParams;
    if (target.enforcementMessageViewModel) delete target.enforcementMessageViewModel;
    if (target.auxiliaryUi?.messageRenderers?.bkaEnforcementMessageViewModel) {
      delete target.auxiliaryUi.messageRenderers.bkaEnforcementMessageViewModel;
    }
  }

  if (blockUpsells) {
    if (target.auxiliaryUi?.messageRenderers?.upsellDialogRenderer) {
      delete target.auxiliaryUi.messageRenderers.upsellDialogRenderer;
    }
    if (target.overlay?.mealbarPromoRenderer) {
      delete target.overlay.mealbarPromoRenderer;
    }
  }
}

function stripPlayerAds(target, adBlockEnabled, blockUpsells, preferredCodec) {
  if (!target || typeof target !== 'object') return;

  stripPlayerAdFieldsOnly(target, adBlockEnabled, blockUpsells);

  if (target.paidContentOverlay && !configRead('enablePaidPromotionOverlay')) {
    target.paidContentOverlay = null;
  }

  if (target?.streamingData?.adaptiveFormats) {
    let videoFormats = [];
    let audioFormats = [];
    for (let i = 0; i < target.streamingData.adaptiveFormats.length; i++) {
      const fmt = target.streamingData.adaptiveFormats[i];
      if (fmt?.mimeType && fmt.mimeType.startsWith('audio/')) {
        audioFormats.push(fmt);
      } else if (fmt) {
        videoFormats.push(fmt);
      }
    }

    if (!configRead('enableHdr')) {
      const sdrFormats = videoFormats.filter(fmt => !isHdrFormat(fmt));
      if (sdrFormats.length > 0) {
        videoFormats = sdrFormats;
      }
    }

    if (preferredCodec && preferredCodec !== 'any') {
      const codecVideos = videoFormats.filter(fmt => {
        const mime = fmt?.mimeType;
        if (!mime) return false;
        if (preferredCodec === 'vp9') return /vp0?9/i.test(mime);
        return mime.toLowerCase().includes(preferredCodec.toLowerCase());
      });
      if (codecVideos.length > 0) {
        const priority = configRead('videoQualityPriority') || 'resolution';
        if (priority === 'codec') {
          videoFormats = codecVideos;
        } else {
          const maxVideoHeight = videoFormats.reduce((m, f) => Math.max(m, f.height || 0), 0);
          const maxCodecHeight = codecVideos.reduce((m, f) => Math.max(m, f.height || 0), 0);
          const prefQual = configRead('preferredVideoQuality');
          const targetHeight = (prefQual && prefQual !== 'auto' && prefQual !== 'best') ? (parseInt(String(prefQual), 10) || 0) : 0;
          const effectiveTargetHeight = targetHeight > 0 ? Math.min(targetHeight, maxVideoHeight) : maxVideoHeight;
          if (maxCodecHeight >= effectiveTargetHeight) {
            videoFormats = codecVideos;
          }
        }
      }
    }

    if (configRead('preferSurroundAudio')) {
      const surroundAudio = audioFormats.filter(
        fmt => (fmt.audioChannels && fmt.audioChannels > 2) || /ac-?3|ec-?3/i.test(fmt.mimeType || '')
      );
      if (surroundAudio.length > 0) {
        audioFormats = surroundAudio;
      }
    }

    target.streamingData.adaptiveFormats = videoFormats.concat(audioFormats);
  }
}

function isMembersOnlyItem(item) {
  if (!item || typeof item !== 'object') return false;
  const tileBadges = item.tileRenderer?.metadata?.tileMetadataRenderer?.badges;
  if (Array.isArray(tileBadges)) {
    for (const b of tileBadges) {
      const style = b?.metadataBadgeRenderer?.style || '';
      const label = b?.metadataBadgeRenderer?.label || '';
      if (style === 'BADGE_STYLE_TYPE_MEMBERS_ONLY' || /members?\s*only/i.test(label)) return true;
    }
  }
  const overlays = item.tileRenderer?.header?.tileHeaderRenderer?.thumbnailOverlays;
  if (Array.isArray(overlays)) {
    for (const ov of overlays) {
      const text = ov?.thumbnailOverlayBottomPanelRenderer?.text?.simpleText || '';
      if (/members?\s*only/i.test(text)) return true;
    }
  }
  const lockupRows = item.lockupViewModel?.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows;
  if (Array.isArray(lockupRows)) {
    for (const row of lockupRows) {
      for (const part of row?.metadataParts || []) {
        const text = part?.text?.content || '';
        if (/members?\s*only/i.test(text)) return true;
      }
    }
  }
  return false;
}

function getShelfTitle(shelfRenderer) {
  const titleObj = shelfRenderer?.shelfHeaderRenderer?.title;
  if (!titleObj) return '';
  if (titleObj.simpleText) return titleObj.simpleText;
  if (Array.isArray(titleObj.runs)) return titleObj.runs.map(r => r?.text || '').join('');
  return '';
}

function filterItemsArray(items, adBlockEnabled, blockUpsells, signinReminderEnabled) {
  if (!Array.isArray(items)) return items;
  const hideMembersOnly = configRead('hideMembersOnlyVideos');
  return items.filter(item => {
    if (isAdOrPromoItem(item, adBlockEnabled, blockUpsells, signinReminderEnabled)) return false;
    if (hideMembersOnly && isMembersOnlyItem(item)) return false;
    return true;
  });
}

function stripPopupActions(actions, blockUpsells) {
  if (!Array.isArray(actions) || !blockUpsells) return actions;
  return actions.filter(action => {
    const popup = action?.openPopupAction?.popup;
    if (!popup) return true;
    for (let i = 0; i < UPSELL_RENDERER_KEYS.length; i++) {
      if (popup[UPSELL_RENDERER_KEYS[i]]) return false;
    }
    return true;
  });
}

const SKIP_AD_WALK_KEYS = new Set([
  'streamingData',
  'captions',
  'storyboards',
  'thumbnails',
  'trackingParams',
  'clickTrackingParams',
  'accessibility',
  'loggingDirectives',
  'serviceTrackingParams',
  'responseContext',
  'thumbnailOverlays',
  'runs',
  'colorInfo',
  'playabilityStatus',
  'videoDetails',
  'microformat'
]);

function stripAdSlots(node, adBlockEnabled, blockUpsells, signinReminderEnabled, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 24) return;
  if (Array.isArray(node)) {
    for (let i = node.length - 1; i >= 0; i--) {
      if (isAdOrPromoItem(node[i], adBlockEnabled, blockUpsells, signinReminderEnabled)) {
        node.splice(i, 1);
      } else {
        stripAdSlots(node[i], adBlockEnabled, blockUpsells, signinReminderEnabled, depth + 1);
      }
    }
  } else {
    if (adBlockEnabled || blockUpsells) {
      stripPlayerAdFieldsOnly(node, adBlockEnabled, blockUpsells);
    }
    for (const key in node) {
      if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
      if (SKIP_AD_WALK_KEYS.has(key)) continue;
      stripAdSlots(node[key], adBlockEnabled, blockUpsells, signinReminderEnabled, depth + 1);
    }
  }
}

function hasYouTubeResponseRootKey(r) {
  return (
    r.contents !== undefined ||
    r.continuationContents !== undefined ||
    r.adPlacements !== undefined ||
    r.playerAds !== undefined ||
    r.adSlots !== undefined ||
    r.streamingData !== undefined ||
    r.playerResponse !== undefined ||
    r.onResponseReceivedActions !== undefined ||
    r.onResponseReceivedEndpoints !== undefined ||
    r.onResponseReceivedCommands !== undefined ||
    r.actions !== undefined ||
    r.header !== undefined ||
    r.engagementPanels !== undefined ||
    r.overlay !== undefined ||
    r.auxiliaryUi !== undefined ||
    r.frameworkUpdates !== undefined ||
    r.endscreen !== undefined ||
    r.messages !== undefined ||
    r.entries !== undefined ||
    r.title !== undefined ||
    r.playerOverlays !== undefined ||
    r.transportControls !== undefined ||
    r.items !== undefined
  );
}

const transformedObjects = new WeakSet();

export function transformYouTubeJson(r) {
  if (!r || typeof r !== 'object') return r;
  if (!Array.isArray(r) && !hasYouTubeResponseRootKey(r)) return r;
  if (transformedObjects.has(r)) return r;
  transformedObjects.add(r);

  try {
    if (Array.isArray(r.items) && r.items[0]?.guideSectionRenderer) {
      transformGuideJson(r);
    }
    const adBlockEnabled = configRead('enableAdBlock');
    const blockUpsells = configRead('enableBlockPremiumUpsells');
    const signinReminderEnabled = configRead('enableSigninReminder');
    const preferredCodec = configRead('preferredVideoCodec') || 'any';

    stripPlayerAds(r, adBlockEnabled, blockUpsells, preferredCodec);
    if (r.playerResponse) {
      stripPlayerAds(r.playerResponse, adBlockEnabled, blockUpsells, preferredCodec);
    }

    if (r.onResponseReceivedActions) {
      r.onResponseReceivedActions = stripPopupActions(r.onResponseReceivedActions, blockUpsells);
    }
    if (r.onResponseReceivedEndpoints) {
      r.onResponseReceivedEndpoints = stripPopupActions(r.onResponseReceivedEndpoints, blockUpsells);
    }
    if (r.onResponseReceivedCommands) {
      r.onResponseReceivedCommands = stripPopupActions(r.onResponseReceivedCommands, blockUpsells);
    }

    // Recursively strip ad/promo slots across continuation, refresh, and nested response payloads (#725 / PR #726)
    if (adBlockEnabled || blockUpsells || !signinReminderEnabled) {
      if (r.continuationContents) stripAdSlots(r.continuationContents, adBlockEnabled, blockUpsells, signinReminderEnabled);
      if (r.onResponseReceivedActions) stripAdSlots(r.onResponseReceivedActions, adBlockEnabled, blockUpsells, signinReminderEnabled);
      if (r.onResponseReceivedEndpoints) stripAdSlots(r.onResponseReceivedEndpoints, adBlockEnabled, blockUpsells, signinReminderEnabled);
      if (r.onResponseReceivedCommands) stripAdSlots(r.onResponseReceivedCommands, adBlockEnabled, blockUpsells, signinReminderEnabled);
      if (r.actions) stripAdSlots(r.actions, adBlockEnabled, blockUpsells, signinReminderEnabled);
      if (r.entries) stripAdSlots(r.entries, adBlockEnabled, blockUpsells, signinReminderEnabled);
      if (r.engagementPanels) stripAdSlots(r.engagementPanels, adBlockEnabled, blockUpsells, signinReminderEnabled);
      if (r.header) stripAdSlots(r.header, adBlockEnabled, blockUpsells, signinReminderEnabled);
      if (r.contents) stripAdSlots(r.contents, adBlockEnabled, blockUpsells, signinReminderEnabled);
      if (r.frameworkUpdates) stripAdSlots(r.frameworkUpdates, adBlockEnabled, blockUpsells, signinReminderEnabled);
    }

    // Home screen shelves
    if (
      r?.contents?.tvBrowseRenderer?.content?.tvSurfaceContentRenderer?.content
        ?.sectionListRenderer?.contents
    ) {
      let contents = r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents;
      contents = filterItemsArray(contents, adBlockEnabled, blockUpsells, signinReminderEnabled);
      contents = processShelves(contents, true, adBlockEnabled, blockUpsells, signinReminderEnabled);
      r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents = contents;
    }

    if (
      r?.contents?.tvBrowseRenderer?.content?.tvSurfaceContentRenderer?.content
        ?.gridRenderer?.items
    ) {
      let gridItems = filterItemsArray(
        r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.gridRenderer.items,
        adBlockEnabled,
        blockUpsells,
        signinReminderEnabled
      );
      processVideoItems(gridItems, false);
      gridItems = hideVideo(gridItems);
      r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.gridRenderer.items = gridItems;
    }

    if (r.endscreen && configRead('enableHideEndScreenCards')) {
      r.endscreen = null;
    }

    if (r.messages && Array.isArray(r.messages) && !configRead('enableYouThereRenderer')) {
      r.messages = r.messages.filter(msg => !msg?.youThereRenderer);
    }

    // Remove shorts ads
    if (!Array.isArray(r) && Array.isArray(r?.entries) && adBlockEnabled) {
      r.entries = r.entries.filter(
        elm => !elm?.command?.reelWatchEndpoint?.adClientParams?.isAd
      );
    }

    // Patch settings
    if (r?.title?.runs) {
      PatchSettings(r);
    }

    // Search / channel / browse sections
    if (r?.contents?.sectionListRenderer?.contents) {
      let contents = filterItemsArray(r.contents.sectionListRenderer.contents, adBlockEnabled, blockUpsells, signinReminderEnabled);
      contents = processShelves(contents, true, adBlockEnabled, blockUpsells, signinReminderEnabled);
      r.contents.sectionListRenderer.contents = contents;
    }

    if (r?.continuationContents?.sectionListContinuation?.contents) {
      let contents = filterItemsArray(r.continuationContents.sectionListContinuation.contents, adBlockEnabled, blockUpsells, signinReminderEnabled);
      contents = processShelves(contents, true, adBlockEnabled, blockUpsells, signinReminderEnabled);
      r.continuationContents.sectionListContinuation.contents = contents;
    }

    if (r?.continuationContents?.horizontalListContinuation?.items) {
      let items = filterItemsArray(r.continuationContents.horizontalListContinuation.items, adBlockEnabled, blockUpsells, signinReminderEnabled);
      processVideoItems(items, false);
      items = hideVideo(items);
      r.continuationContents.horizontalListContinuation.items = items;
    }

    if (r?.continuationContents?.gridContinuation?.items) {
      let items = filterItemsArray(r.continuationContents.gridContinuation.items, adBlockEnabled, blockUpsells, signinReminderEnabled);
      processVideoItems(items, false);
      items = hideVideo(items);
      r.continuationContents.gridContinuation.items = items;
    }

    if (r?.contents?.tvBrowseRenderer?.content?.tvSecondaryNavRenderer?.sections) {
      for (let i = 0; i < r.contents.tvBrowseRenderer.content.tvSecondaryNavRenderer.sections.length; i++) {
        const section = r.contents.tvBrowseRenderer.content.tvSecondaryNavRenderer.sections[i].tvSecondaryNavSectionRenderer;
        if (!section || !section.tabs) continue;

        if (configRead('sortSubscriptionsByAlphabet')) {
          section.tabs.sort((a, b) => {
            const aSel = Boolean(a?.tabRenderer?.selected);
            const bSel = Boolean(b?.tabRenderer?.selected);
            if (aSel && !bSel) return -1;
            if (!aSel && bSel) return 1;
            return (a?.tabRenderer?.title || '').localeCompare(b?.tabRenderer?.title || '');
          });
        }

        for (let j = 0; j < section.tabs.length; j++) {
          const tab = section.tabs[j];
          const content = tab.tabRenderer?.content?.tvSurfaceContentRenderer?.content;
          if (content?.sectionListRenderer?.contents) {
            let tabContents = filterItemsArray(content.sectionListRenderer.contents, adBlockEnabled, blockUpsells, signinReminderEnabled);
            tabContents = processShelves(tabContents, true, adBlockEnabled, blockUpsells, signinReminderEnabled);
            content.sectionListRenderer.contents = tabContents;
          }
          if (content?.gridRenderer?.items) {
            let gridItems = filterItemsArray(content.gridRenderer.items, adBlockEnabled, blockUpsells, signinReminderEnabled);
            processVideoItems(gridItems, false);
            gridItems = hideVideo(gridItems);
            content.gridRenderer.items = gridItems;
          }
        }
      }
    }

    if (r?.contents?.singleColumnWatchNextResults?.pivot?.sectionListRenderer) {
      if (configRead('hideRelatedVideosPlayer')) {
        r.contents.singleColumnWatchNextResults.pivot.sectionListRenderer.contents = [{}];
        r.contents.singleColumnWatchNextResults.pivot.sectionListRenderer.continuations = [];
      } else {
        let pivotContents = filterItemsArray(
          r.contents.singleColumnWatchNextResults.pivot.sectionListRenderer.contents,
          adBlockEnabled,
          blockUpsells,
          signinReminderEnabled
        );
        pivotContents = processShelves(pivotContents, false, adBlockEnabled, blockUpsells, signinReminderEnabled);
        r.contents.singleColumnWatchNextResults.pivot.sectionListRenderer.contents = pivotContents;
      }

      if (window.queuedVideos?.videos?.length > 0) {
        const queuedVideosClone = window.queuedVideos.videos.slice();
        queuedVideosClone.unshift(TileRenderer(
          t('player.queue.clear'),
          {
            customAction: {
              action: 'CLEAR_QUEUE'
            }
          }));
        const selectedIdx = queuedVideosClone.findIndex(v =>
          (v.tileRenderer?.contentId || v.lockupViewModel?.contentId || v.contentId) === window.queuedVideos.lastVideoId
        );
        r.contents.singleColumnWatchNextResults.pivot.sectionListRenderer.contents.unshift(ShelfRenderer(
          t('player.queue.title'),
          queuedVideosClone,
          selectedIdx !== -1 ? selectedIdx : 0
        ));
      }
    }

    // Manual SponsorBlock Skips
    if (r?.playerOverlays?.playerOverlayRenderer) {
      if (r.playerOverlays.playerOverlayRenderer.timelyActionRenderers) {
        r.playerOverlays.playerOverlayRenderer.timelyActionRenderers =
          r.playerOverlays.playerOverlayRenderer.timelyActionRenderers.filter(a => a.timelyActionRenderer?.type !== 'TIMELY_ACTION_TYPE_SHOPPING' &&
            a.timelyActionRenderer?.type !== 'TIMELY_ACTION_TYPE_NFL_WATERMARK');
      } else {
        r.playerOverlays.playerOverlayRenderer.timelyActionRenderers = [];
      }

      const sbEnabled = configRead('enableSponsorBlock');
      const sbVideoId = window?.sponsorblock?.videoID;
      const respVideoId = r?.currentVideoEndpoint?.watchEndpoint?.videoId;
      const sbMatchesVideo = Boolean(window?.sponsorblock?.segments) && (!respVideoId || !sbVideoId || sbVideoId === respVideoId);

      if (sbEnabled && sbMatchesVideo && configRead('sponsorBlockManualSkips').length > 0) {
        const manualSkippedSegments = configRead('sponsorBlockManualSkips');
        const activeCategories = window.sponsorblock.skippableCategories || [];
        for (const segment of window.sponsorblock.segments) {
          if (manualSkippedSegments.includes(segment.category) && activeCategories.includes(segment.category)) {
            const alreadyAdded = r.playerOverlays.playerOverlayRenderer.timelyActionRenderers.some(existing =>
              existing?.timelyActionRenderer?.actionButtons?.[0]?.buttonRenderer?.command?.showEngagementPanelEndpoint?.customAction?.action === 'SKIP' &&
              existing?.timelyActionRenderer?.actionButtons?.[0]?.buttonRenderer?.command?.showEngagementPanelEndpoint?.customAction?.parameters?.time === segment.segment[1]
            );
            if (alreadyAdded) continue;
            const timelyActionData = timelyAction(
              t('sponsorblock.toasts.skip', { segment: t(`sponsorblock.segments.${segment.category}`) }),
              'SKIP_NEXT',
              {
                clickTrackingParams: null,
                showEngagementPanelEndpoint: {
                  customAction: {
                    action: 'SKIP',
                    parameters: {
                      time: segment.segment[1]
                    }
                  }
                }
              },
              segment.segment[0] * 1000,
              segment.segment[1] * 1000 - segment.segment[0] * 1000
            );
            r.playerOverlays.playerOverlayRenderer.timelyActionRenderers.push(timelyActionData);
          }
        }
      }
    }

    if (r?.transportControls?.transportControlsRenderer?.promotedActions && configRead('enableSponsorBlock') && configRead('enableSponsorBlockHighlight')) {
      const sbVid = window?.sponsorblock?.videoID;
      const resVid = r?.currentVideoEndpoint?.watchEndpoint?.videoId;
      if (window?.sponsorblock?.segments && (!resVid || !sbVid || sbVid === resVid)) {
        const category = window.sponsorblock.segments.find(seg => seg.category === 'poi_highlight');
        const alreadyHasHighlight = r.transportControls.transportControlsRenderer.promotedActions.some(
          a => a?.type === 'TRANSPORT_CONTROLS_BUTTON_TYPE_SPONSORBLOCK_HIGHLIGHT'
        );
        if (category && !alreadyHasHighlight) {
          r.transportControls.transportControlsRenderer.promotedActions.push({
            type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_SPONSORBLOCK_HIGHLIGHT',
            button: {
              buttonRenderer: ButtonRenderer(
                false,
                t('sponsorblock.toasts.skipToHighlight'),
                'SKIP_NEXT',
                {
                  clickTrackingParams: null,
                  customAction: {
                    action: 'SKIP',
                    parameters: {
                      time: category.segment[0]
                    }
                  }
                })
            }
          });
        }
      }
    }

    if (r?.contents?.tvBrowseRenderer?.content?.tvSurfaceContentRenderer?.header?.channelHeaderRenderer?.buttons) {
      let browseId = null;
      const title = r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.header.channelHeaderRenderer.title?.simpleText;
      for (const service of r.responseContext?.serviceTrackingParams || []) {
        for (const param of service.params || []) {
          if (param.key === 'browse_id') {
            browseId = param.value;
            break;
          }
        }
        if (browseId) break;
      }

      if (browseId) {
        const inSidebar = configRead('sidebarContentsOrder')?.some(orderItem =>
          (typeof orderItem === 'object' ? orderItem.browseId : orderItem) === browseId);
        const buttons = r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.header.channelHeaderRenderer.buttons;
        const alreadyHasSidebarBtn = buttons.some(
          b => b?.buttonRenderer?.command?.customAction?.action === 'ADD_OR_REMOVE_CHANNEL_TO_SIDEBAR'
        );
        if (!alreadyHasSidebarBtn) {
          buttons.push({
            buttonRenderer: ButtonRenderer(
              false,
              inSidebar ? t('settings.options.uiSettings.options.sortSidebarContents.removeFromSidebar') : t('settings.options.uiSettings.options.sortSidebarContents.addToSidebar'),
              inSidebar ? 'REMOVE' : 'ADD',
              {
                customAction: {
                  action: 'ADD_OR_REMOVE_CHANNEL_TO_SIDEBAR',
                  parameters: {
                    browseId,
                    title
                  }
                }
              }
            )
          });
        }
      }
    }
  } catch (e) {
    console.error('An error occurred while processing the JSON:', e);
  }

  return r;
}

JSON.parse = function () {
  const r = origParse.apply(this, arguments);
  return transformYouTubeJson(r);
};

// Fix playback issues without recursive JSON.parse
JSON.stringify = function (value, replacer, space) {
  if (
    configRead('enableAdBlock') &&
    value?.playbackContext?.contentPlaybackContext &&
    !value.playbackContext.contentPlaybackContext.isInlinePlaybackNoAd
  ) {
    try {
      const copiedValue = safeClone(value);
      copiedValue.playbackContext.contentPlaybackContext.isInlinePlaybackNoAd = true;
      return origStringify.call(this, copiedValue, replacer, space);
    } catch (_) {
      return origStringify.call(this, value, replacer, space);
    }
  }
  return origStringify.call(this, value, replacer, space);
};

window.JSON.stringify = JSON.stringify;
window.JSON.parse = JSON.parse;

if (typeof Response !== 'undefined' && Response.prototype && typeof Response.prototype.json === 'function' && !Response.prototype.json.__ttxPatched) {
  const origResponseJson = Response.prototype.json;
  const wrappedResponseJson = function () {
    return origResponseJson.apply(this, arguments).then(data => transformYouTubeJson(data));
  };
  wrappedResponseJson.__ttxPatched = true;
  Response.prototype.json = wrappedResponseJson;
}

function sanitizeInitialGlobals() {
  if (typeof window === 'undefined') return;
  if (window.ytInitialData && typeof window.ytInitialData === 'object') {
    transformYouTubeJson(window.ytInitialData);
  }
  if (window.ytInitialPlayerResponse && typeof window.ytInitialPlayerResponse === 'object') {
    transformYouTubeJson(window.ytInitialPlayerResponse);
  }
}

function patchYttvJson() {
  sanitizeInitialGlobals();
  if (!window._yttv) return;
  for (const key in window._yttv) {
    if (window._yttv[key] && window._yttv[key].JSON && window._yttv[key].JSON.parse) {
      window._yttv[key].JSON.parse = JSON.parse;
    }
  }
}

patchYttvJson();
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', patchYttvJson);
  } else {
    setTimeout(patchYttvJson, 500);
  }
}

function processVideoItems(items, shouldHandlePreviews) {
  deArrowify(items);
  hqify(items);
  addLongPress(items);
  if (shouldHandlePreviews || !configRead('enablePreviews') || configRead('enableTurboScrollMode')) {
    handlePreviews(items);
  }
}

function processShelves(shelves, shouldAddPreviews = true, adBlockEnabled = true, blockUpsells = true, signinReminderEnabled = false) {
  if (!Array.isArray(shelves)) return shelves;
  const hideShorts = !configRead('enableShorts');
  const hideMostRelevant = configRead('hideSubscriptionsMostRelevant');
  const turbo = configRead('enableTurboScrollMode');
  const disableEnlarging = turbo || configRead('disableEnlargingThumbnails');
  const enableShrinking = configRead('enableShrinkingThumbnails');

  const result = [];
  for (let i = 0; i < shelves.length; i++) {
    const shelve = shelves[i];
    if (!shelve) continue;

    if (isAdOrPromoItem(shelve, adBlockEnabled, blockUpsells, signinReminderEnabled)) {
      continue;
    }

    if (shelve.shelfRenderer) {
      if (hideShorts && shelve.shelfRenderer.tvhtml5ShelfRendererType === 'TVHTML5_SHELF_RENDERER_TYPE_SHORTS') {
        continue;
      }
      if (hideMostRelevant && /^most relevant$/i.test(getShelfTitle(shelve.shelfRenderer).trim())) {
        continue;
      }

      if (!shelve.shelfRenderer.tvhtml5Style) shelve.shelfRenderer.tvhtml5Style = { effects: {} };
      if (!shelve.shelfRenderer.tvhtml5Style.effects) shelve.shelfRenderer.tvhtml5Style.effects = {};
      if (disableEnlarging) shelve.shelfRenderer.tvhtml5Style.effects.enlarge = false;
      if (enableShrinking) shelve.shelfRenderer.tvhtml5Style.effects.shrink = true;

      if (shelve.shelfRenderer.content?.horizontalListRenderer?.items) {
        let items = filterItemsArray(shelve.shelfRenderer.content.horizontalListRenderer.items, adBlockEnabled, blockUpsells, signinReminderEnabled);
        if (hideShorts) {
          items = filterShorts(items);
        }
        processVideoItems(items, shouldAddPreviews);
        items = hideVideo(items);
        shelve.shelfRenderer.content.horizontalListRenderer.items = items;
      }

      if (shelve.shelfRenderer.content?.gridRenderer?.items) {
        let gridItems = filterItemsArray(shelve.shelfRenderer.content.gridRenderer.items, adBlockEnabled, blockUpsells, signinReminderEnabled);
        if (hideShorts) {
          gridItems = filterShorts(gridItems);
        }
        processVideoItems(gridItems, shouldAddPreviews);
        gridItems = hideVideo(gridItems);
        shelve.shelfRenderer.content.gridRenderer.items = gridItems;
      }
    }

    result.push(shelve);
  }
  return result;
}

function filterShorts(items) {
  return items.filter(item =>
    item.tileRenderer?.tvhtml5ShelfRendererType !== 'TVHTML5_TILE_RENDERER_TYPE_SHORTS' &&
    item.lockupViewModel?.contentType !== 'LOCKUP_CONTENT_TYPE_SHORT' &&
    !item.tileRenderer?.onSelectCommand?.reelWatchEndpoint
  );
}

function shallowCopyCommand(cmd) {
  if (!cmd || typeof cmd !== 'object') return cmd;
  const out = Object.assign({}, cmd);
  if (cmd.watchEndpoint && typeof cmd.watchEndpoint === 'object') {
    out.watchEndpoint = Object.assign({}, cmd.watchEndpoint);
  }
  return out;
}

function commandHasInlinePlayback(cmd) {
  if (!cmd || typeof cmd !== 'object') return false;
  if (cmd.startInlinePlaybackCommand) return true;
  if (cmd.innertubeCommand?.startInlinePlaybackCommand) return true;
  const cmds = cmd.commandExecutorCommand?.commands || cmd.innertubeCommand?.commandExecutorCommand?.commands;
  return Array.isArray(cmds) && cmds.some(c => Boolean(c?.startInlinePlaybackCommand));
}

function handlePreviews(items) {
  const enabled = Boolean(configRead('enablePreviews')) && !configRead('enableTurboScrollMode');
  if (!enabled) {
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      if (item.tileRenderer?.onFocusCommand && commandHasInlinePlayback(item.tileRenderer.onFocusCommand)) {
        delete item.tileRenderer.onFocusCommand;
      }
      const lockupCtx = item.lockupViewModel?.rendererContext?.commandContext;
      if (lockupCtx?.onFocus && commandHasInlinePlayback(lockupCtx.onFocus)) {
        delete lockupCtx.onFocus;
      }
    }
    return;
  }

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    if (item.tileRenderer) {
      const watchEndpoint = item.tileRenderer.onSelectCommand;
      if (!watchEndpoint) continue;
      if (item.tileRenderer?.onFocusCommand?.playbackEndpoint) continue;
      if (item.tileRenderer?.onFocusCommand?.commandExecutorCommand) continue;
      const copiedEndpoint = shallowCopyCommand(watchEndpoint);
      item.tileRenderer.onFocusCommand = {
        startInlinePlaybackCommand: {
          blockAdoption: true,
          caption: false,
          delayMs: 3000,
          durationMs: 40000,
          muted: false,
          restartPlaybackBeforeSeconds: 10,
          resumeVideo: true,
          playbackEndpoint: copiedEndpoint
        }
      };
    }
  }
}

// The API returns submissions best first; the first one only counts when it is locked or not voted down.
export function pickTrustedSubmission(submissions) {
  const best = Array.isArray(submissions) ? submissions[0] : null;
  if (!best) return null;
  return best.locked === true || best.votes >= 0 ? best : null;
}

// A ">" in front of a word is a DeArrow formatter hint, not part of the title.
export function cleanDeArrowTitle(title) {
  if (typeof title !== 'string') return '';
  return title.replace(/(^|\s)>(\S)/g, '$1$2').trim();
}

function deArrowify(items) {
  if (!configRead('enableDeArrow')) return;
  const replaceThumbnails = configRead('enableDeArrowThumbnails');

  for (const item of items) {
    if (!item || (!item.tileRenderer && !item.lockupViewModel)) continue;
    if (item.tileRenderer && item.tileRenderer.style !== 'TILE_STYLE_YTLR_DEFAULT') continue;
    if (item.lockupViewModel && item.lockupViewModel.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') continue;

    const videoID = item.tileRenderer?.contentId || item.tileRenderer?.onSelectCommand?.watchEndpoint?.videoId || item.lockupViewModel?.contentId;
    if (!videoID) continue;

    fetchDeArrowCached(videoID).then(data => {
      if (!data) return;
      const bestTitle = pickTrustedSubmission(data.titles);
      const newTitle = bestTitle && !bestTitle.original ? cleanDeArrowTitle(bestTitle.title) : '';
      if (newTitle) {
        if (item.tileRenderer?.metadata?.tileMetadataRenderer?.title) {
          item.tileRenderer.metadata.tileMetadataRenderer.title.simpleText = newTitle;
        } else if (item.lockupViewModel?.metadata?.lockupMetadataViewModel?.title) {
          item.lockupViewModel.metadata.lockupMetadataViewModel.title.content = newTitle;
        }
      }

      if (replaceThumbnails) {
        const bestThumbnail = pickTrustedSubmission(data.thumbnails);
        if (typeof bestThumbnail?.timestamp === 'number' && !bestThumbnail.original) {
          const thumbObj = {
            url: `https://dearrow-thumb.ajay.app/api/v1/getThumbnail?videoID=${videoID}&time=${bestThumbnail.timestamp}`,
            width: 1280,
            height: 720
          };
          if (item.tileRenderer?.header?.tileHeaderRenderer?.thumbnail) {
            item.tileRenderer.header.tileHeaderRenderer.thumbnail.thumbnails = [thumbObj];
          } else if (item.lockupViewModel?.contentImage?.thumbnailViewModel?.image) {
            item.lockupViewModel.contentImage.thumbnailViewModel.image.sources = [thumbObj];
          }
        }
      }
    });
  }
}

function hqify(items) {
  if (!configRead('enableHqThumbnails') || configRead('enableTurboScrollMode')) return;
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    if (!item.tileRenderer && !item.lockupViewModel) continue;
    if (item?.tileRenderer?.style !== 'TILE_STYLE_YTLR_DEFAULT' && item?.lockupViewModel?.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') continue;
    if (!item?.tileRenderer?.onSelectCommand?.watchEndpoint?.videoId && !item?.lockupViewModel?.contentId) continue;

    const existingUrl = item.tileRenderer
      ? item.tileRenderer.header?.tileHeaderRenderer?.thumbnail?.thumbnails?.[0]?.url
      : item.lockupViewModel.contentImage?.thumbnailViewModel?.image?.sources?.[0]?.url;
    if (!existingUrl) continue;

    const videoID = item.tileRenderer ? item.tileRenderer.onSelectCommand.watchEndpoint.videoId : item.lockupViewModel.contentId;
    const queryArgs = existingUrl.split('?')[1];
    const hqThumb = {
      url: `https://i.ytimg.com/vi/${videoID}/hq720.jpg${queryArgs ? `?${queryArgs}` : ''}`,
      width: 1280,
      height: 720
    };

    if (item.tileRenderer) {
      item.tileRenderer.header.tileHeaderRenderer.thumbnail.thumbnails = [hqThumb];
    } else {
      item.lockupViewModel.contentImage.thumbnailViewModel.image.sources = [hqThumb];
    }
  }
}

function createSlimQueueTile(item) {
  if (!item || typeof item !== 'object') return item;
  if (item.tileRenderer) {
    const tr = item.tileRenderer;
    return {
      tileRenderer: {
        style: tr.style,
        contentId: tr.contentId,
        header: tr.header ? { tileHeaderRenderer: tr.header.tileHeaderRenderer } : undefined,
        metadata: tr.metadata ? { tileMetadataRenderer: tr.metadata.tileMetadataRenderer } : undefined,
        onSelectCommand: shallowCopyCommand(tr.onSelectCommand)
      }
    };
  }
  if (item.lockupViewModel) {
    const lvm = item.lockupViewModel;
    return {
      lockupViewModel: {
        contentId: lvm.contentId,
        contentType: lvm.contentType,
        contentImage: lvm.contentImage,
        metadata: lvm.metadata,
        rendererContext: {
          commandContext: {
            onTap: lvm.rendererContext?.commandContext?.onTap
              ? { innertubeCommand: shallowCopyCommand(lvm.rendererContext.commandContext.onTap.innertubeCommand) }
              : undefined
          }
        }
      }
    };
  }
  return item;
}

function addLongPress(items) {
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    if (!item.tileRenderer && !item.lockupViewModel) continue;
    if (item?.tileRenderer?.style !== 'TILE_STYLE_YTLR_DEFAULT' && item?.lockupViewModel?.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') continue;
    if (item?.tileRenderer?.onLongPressCommand?.showMenuCommand?.menu?.menuRenderer?.items
      || item?.lockupViewModel?.rendererContext?.commandContext?.onLongPress?.innertubeCommand?.showMenuCommand?.menu?.menuRenderer?.items) {
      const slimItem = createSlimQueueTile(item);
      const button = MenuServiceItemRenderer(t('videoMenu.addToQueue'), {
        clickTrackingParams: null,
        playlistEditEndpoint: {
          customAction: {
            action: 'ADD_TO_QUEUE',
            parameters: slimItem
          }
        }
      });
      const menuItems = item.tileRenderer ? item.tileRenderer.onLongPressCommand.showMenuCommand.menu.menuRenderer.items
        : item.lockupViewModel.rendererContext.commandContext.onLongPress.innertubeCommand.showMenuCommand.menu.menuRenderer.items;
      const hasAddToQueue = menuItems.some(
        m => m?.menuServiceItemRenderer?.serviceEndpoint?.playlistEditEndpoint?.customAction?.action === 'ADD_TO_QUEUE'
      );
      if (!hasAddToQueue) {
        menuItems.push(button);
      }
      restoreFeedbackMenuItems(item, menuItems);
      continue;
    }
    if (!configRead('enableLongPress')) continue;
    if (!item.tileRenderer?.metadata?.tileMetadataRenderer && !item.lockupViewModel?.metadata?.lockupMetadataViewModel) continue;
    if (!item.tileRenderer?.header?.tileHeaderRenderer?.thumbnail?.thumbnails &&
      !item.lockupViewModel?.contentImage?.thumbnailViewModel?.image?.sources) continue;
    if (!item?.tileRenderer?.onSelectCommand?.watchEndpoint &&
      !item?.lockupViewModel?.rendererContext?.commandContext?.onTap?.innertubeCommand?.watchEndpoint) continue;
    const slimItem = createSlimQueueTile(item);
    const subtitleNode = slimItem?.tileRenderer ? slimItem.tileRenderer.metadata?.tileMetadataRenderer?.lines?.[0]?.lineRenderer?.items?.[0]?.lineItemRenderer?.text :
      slimItem.lockupViewModel.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text?.content;
    if (!subtitleNode) continue;
    const subtitle = subtitleNode;
    const data = longPressData({
      videoId: slimItem?.tileRenderer?.contentId || slimItem?.lockupViewModel?.contentId,
      thumbnails: slimItem?.tileRenderer?.header?.tileHeaderRenderer?.thumbnail?.thumbnails || slimItem?.lockupViewModel?.contentImage?.thumbnailViewModel?.image?.sources,
      title: slimItem?.tileRenderer?.metadata?.tileMetadataRenderer?.title?.simpleText || slimItem?.lockupViewModel?.metadata?.lockupMetadataViewModel?.title?.content,
      subtitle: subtitle.length && subtitle.length > 0 ? subtitle : subtitle.runs ? (subtitle.runs[0]?.text || '') : (subtitle.simpleText || ''),
      watchEndpointData: shallowCopyCommand(slimItem?.tileRenderer?.onSelectCommand?.watchEndpoint || slimItem?.lockupViewModel?.rendererContext?.commandContext?.onTap?.innertubeCommand?.watchEndpoint),
      item: slimItem
    });
    restoreFeedbackMenuItems(item, data.showMenuCommand.menu.menuRenderer.items);
    if (item.tileRenderer) {
      item.tileRenderer.onLongPressCommand = data;
    } else {
      item.lockupViewModel.rendererContext.commandContext.onLongPress = {
        innertubeCommand: data
      };
    }
  }
}

function getFeedbackPanel(item) {
  const onLongPress = item?.tileRenderer
    ? item.tileRenderer.onLongPressCommand
    : item?.lockupViewModel?.rendererContext?.commandContext?.onLongPress;
  const endpoint = onLongPress?.showEngagementPanelEndpoint
    ?? onLongPress?.innertubeCommand?.showEngagementPanelEndpoint;
  if (endpoint?.identifier?.tag && endpoint?.globalConfiguration?.params) {
    return {
      panelId: endpoint.identifier.tag,
      params: endpoint.globalConfiguration.params
    };
  }
  return null;
}

function restoreFeedbackMenuItems(item, menuItems) {
  const panel = getFeedbackPanel(item);
  if (!panel || menuHasFeedbackItems(menuItems)) return;
  for (const feedbackItem of feedbackMenuItems(panel)) {
    menuItems.push(feedbackItem);
  }
}

function menuHasFeedbackItems(menuItems) {
  return menuItems?.some((menuItem) =>
    !!findFeedbackToken(menuItem?.menuServiceItemRenderer?.serviceEndpoint)
    || !!findFeedbackToken(menuItem?.menuNavigationItemRenderer?.navigationEndpoint));
}

function feedbackMenuItems(panel) {
  return [
    MenuServiceItemRenderer(t('videoMenu.notInterested'), {
      clickTrackingParams: null,
      customAction: {
        action: 'NOT_INTERESTED',
        parameters: panel
      }
    }),
    MenuServiceItemRenderer(t('videoMenu.dontRecommendChannel'), {
      clickTrackingParams: null,
      customAction: {
        action: 'DONT_RECOMMEND_CHANNEL',
        parameters: panel
      }
    })
  ];
}

function hideVideo(items) {
  const pages = configRead('hideWatchedVideosPages');
  if (!configRead('enableHideWatchedVideos') || !pages || !pages.length) return items;

  const pageName = browsePageKey(location.hash);
  if (!pages.includes(pageName)) return items;

  const threshold = configRead('hideWatchedVideosThreshold');
  return items.filter(item => {
    if (!item.tileRenderer && !item.lockupViewModel) return true;
    const progressBar = item?.tileRenderer
      ? item.tileRenderer.header?.tileHeaderRenderer?.thumbnailOverlays?.find(overlay => overlay.thumbnailOverlayResumePlaybackRenderer)?.thumbnailOverlayResumePlaybackRenderer
      : item.lockupViewModel?.contentImage?.thumbnailViewModel?.overlays?.find(overlay => overlay.thumbnailBottomOverlayViewModel?.progressBar)?.thumbnailBottomOverlayViewModel?.progressBar?.thumbnailOverlayProgressBarViewModel;
    if (!progressBar) return true;

    const percentWatched = (progressBar?.percentDurationWatched || progressBar?.startPercent || 0);
    return threshold === 0 ? percentWatched === 0 : percentWatched < threshold;
  });
}

export {
  isAdOrPromoItem,
  stripAdSlots,
  stripPlayerAds,
  processShelves,
  patchYttvJson
};
