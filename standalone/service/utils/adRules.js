"use strict";

var BLOCKED_AD_DOMAINS = [
    'doubleclick.net',
    'googlesyndication.com',
    'googleadservices.com',
    'adservice.google.com',
    'google-analytics.com',
    'googleanalytics.com',
    'googletagmanager.com',
    'googletagservices.com',
    '2mdn.net',
    'ads.youtube.com',
    'ad.youtube.com',
    'ads.google.com',
    'pagead.l.google.com',
    'imasdk.googleapis.com'
];

var BLOCKED_AD_PATHS = [
    '/api/stats/ads',
    '/pagead/',
    '/ptracking',
    '/get_midroll_info',
    '/pcs/activeview',
    '/youtubei/v1/ad_'
];

var AD_BREAK_PATH = '/youtubei/v1/player/ad_break';

var JSON_AD_STRIP_PATHS = [
    '/youtubei/v1/player',
    '/youtubei/v1/next',
    '/youtubei/v1/browse',
    '/youtubei/v1/search',
    '/youtubei/v1/reel/reel_watch_sequence',
    '/youtubei/v1/get_watch'
];

var AD_RENDERER_KEYS = [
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

var AD_RENDERER_SET = {};
for (var i = 0; i < AD_RENDERER_KEYS.length; i++) {
    AD_RENDERER_SET[AD_RENDERER_KEYS[i]] = true;
}

var SKIP_WALK_KEYS = {
    streamingData: true,
    captions: true,
    storyboards: true,
    thumbnails: true,
    trackingParams: true,
    clickTrackingParams: true,
    accessibility: true,
    loggingDirectives: true,
    serviceTrackingParams: true,
    responseContext: true,
    thumbnailOverlays: true,
    runs: true,
    colorInfo: true,
    playabilityStatus: true,
    videoDetails: true,
    microformat: true
};

var AD_BADGE_STYLES = {
    BADGE_STYLE_TYPE_AD: true,
    BADGE_STYLE_TYPE_SPONSORED: true
};

var AD_BADGE_LABEL_RE = /^(ad|sponsored)$/i;

// Every rule below needs one of these in the raw text, so a miss means parsing cannot change anything.
var AD_MARKER_RE = new RegExp([
    '"(?:' + AD_RENDERER_KEYS.join('|') + ')"',
    '"(?:adPlacements|playerAds|adSlots|adBreakHeartbeatParams|adBreakParams|adNextParams)"',
    '"(?:enforcementMessageViewModel|bkaEnforcementMessageViewModel|adClientParams)"',
    'BADGE_STYLE_TYPE_(?:AD|SPONSORED)"',
    '"\\s*(?:ad|sponsored)\\s*"',
    // Escaped ASCII letters could spell any of the above; YouTube only escapes punctuation
    '\\\\u00[4-7]'
].join('|'), 'i');

var MAX_JSON_STRIP_BYTES = 4 * 1024 * 1024;

function isBlockedHost(hostname) {
    if (!hostname) return false;
    var lower = String(hostname).toLowerCase();
    for (var idx = 0; idx < BLOCKED_AD_DOMAINS.length; idx++) {
        var domain = BLOCKED_AD_DOMAINS[idx];
        if (lower === domain || lower.endsWith('.' + domain)) {
            return true;
        }
    }
    return false;
}

function isBlockedAdPath(pathname) {
    if (!pathname) return false;
    var p = String(pathname);
    for (var idx = 0; idx < BLOCKED_AD_PATHS.length; idx++) {
        if (p.indexOf(BLOCKED_AD_PATHS[idx]) !== -1) {
            return true;
        }
    }
    return false;
}

function shouldStripJsonPath(pathname) {
    if (!pathname) return false;
    var clean = String(pathname).split('?')[0];
    for (var idx = 0; idx < JSON_AD_STRIP_PATHS.length; idx++) {
        if (clean === JSON_AD_STRIP_PATHS[idx]) {
            return true;
        }
    }
    return false;
}

function isAdBadge(badge) {
    if (!badge || typeof badge !== 'object') return false;
    var mbr = badge.metadataBadgeRenderer;
    if (mbr) {
        if (AD_BADGE_STYLES[mbr.style]) return true;
        if (typeof mbr.label === 'string' && AD_BADGE_LABEL_RE.test(mbr.label.trim())) return true;
    }
    var bvm = badge.badgeViewModel;
    if (bvm) {
        if (AD_BADGE_STYLES[bvm.badgeStyle]) return true;
        if (typeof bvm.badgeText === 'string' && AD_BADGE_LABEL_RE.test(bvm.badgeText.trim())) return true;
    }
    return false;
}

function hasAdBadgeInLockup(lvm) {
    if (!lvm || typeof lvm !== 'object') return false;
    var meta = lvm.metadata && lvm.metadata.lockupMetadataViewModel;
    if (!meta) return false;
    var contentMeta = meta.metadata && meta.metadata.contentMetadataViewModel;
    var rows = contentMeta && contentMeta.metadataRows;
    if (Array.isArray(rows)) {
        for (var r = 0; r < rows.length; r++) {
            var parts = rows[r] && rows[r].metadataParts;
            if (!Array.isArray(parts)) continue;
            for (var p = 0; p < parts.length; p++) {
                var part = parts[p];
                if (!part) continue;
                if (part.text && typeof part.text.content === 'string' && AD_BADGE_LABEL_RE.test(part.text.content.trim())) {
                    return true;
                }
                if (Array.isArray(part.badges)) {
                    for (var b = 0; b < part.badges.length; b++) {
                        if (isAdBadge(part.badges[b])) return true;
                    }
                }
            }
        }
    }
    var imageOverlays = lvm.contentImage && lvm.contentImage.thumbnailViewModel && lvm.contentImage.thumbnailViewModel.overlays;
    if (Array.isArray(imageOverlays)) {
        for (var o = 0; o < imageOverlays.length; o++) {
            var badges = imageOverlays[o] && imageOverlays[o].thumbnailBadgeViewModel;
            if (badges && typeof badges.text === 'string' && AD_BADGE_LABEL_RE.test(badges.text.trim())) {
                return true;
            }
        }
    }
    return false;
}

function isAdItem(elm) {
    if (!elm || typeof elm !== 'object') return false;

    for (var k in elm) {
        if (AD_RENDERER_SET[k] === true && elm[k]) return true;
    }

    var tileBadges = elm.tileRenderer &&
        elm.tileRenderer.metadata &&
        elm.tileRenderer.metadata.tileMetadataRenderer &&
        elm.tileRenderer.metadata.tileMetadataRenderer.badges;
    if (Array.isArray(tileBadges)) {
        for (var tb = 0; tb < tileBadges.length; tb++) {
            if (isAdBadge(tileBadges[tb])) return true;
        }
    }

    if (elm.lockupViewModel && hasAdBadgeInLockup(elm.lockupViewModel)) {
        return true;
    }

    if (elm.command && elm.command.reelWatchEndpoint &&
        elm.command.reelWatchEndpoint.adClientParams &&
        elm.command.reelWatchEndpoint.adClientParams.isAd) {
        return true;
    }

    if (elm.itemSectionRenderer && Array.isArray(elm.itemSectionRenderer.contents) && elm.itemSectionRenderer.contents.length > 0) {
        var allAds = true;
        for (var c = 0; c < elm.itemSectionRenderer.contents.length; c++) {
            if (!isAdItem(elm.itemSectionRenderer.contents[c])) {
                allAds = false;
                break;
            }
        }
        if (allAds) return true;
    }

    if (elm.richItemRenderer && elm.richItemRenderer.content && isAdItem(elm.richItemRenderer.content)) {
        return true;
    }

    return false;
}

function stripPlayerAdFields(target) {
    var dirty = false;
    if (!target || typeof target !== 'object') return false;

    if (Array.isArray(target.adPlacements) && target.adPlacements.length > 0) {
        target.adPlacements = [];
        dirty = true;
    }
    if (target.playerAds && target.playerAds !== false) {
        target.playerAds = false;
        dirty = true;
    }
    if (Array.isArray(target.adSlots) && target.adSlots.length > 0) {
        target.adSlots = [];
        dirty = true;
    }
    if (target.adBreakHeartbeatParams !== undefined) {
        delete target.adBreakHeartbeatParams;
        dirty = true;
    }
    if (target.adBreakParams !== undefined) {
        delete target.adBreakParams;
        dirty = true;
    }
    if (target.adNextParams !== undefined) {
        delete target.adNextParams;
        dirty = true;
    }
    if (target.enforcementMessageViewModel !== undefined) {
        delete target.enforcementMessageViewModel;
        dirty = true;
    }
    if (target.auxiliaryUi && target.auxiliaryUi.messageRenderers && target.auxiliaryUi.messageRenderers.bkaEnforcementMessageViewModel !== undefined) {
        delete target.auxiliaryUi.messageRenderers.bkaEnforcementMessageViewModel;
        dirty = true;
    }
    return dirty;
}

function walkAndStripAds(node, depth) {
    var dirty = false;
    if (!node || typeof node !== 'object' || depth > 24) return false;

    if (Array.isArray(node)) {
        for (var idx = node.length - 1; idx >= 0; idx--) {
            if (isAdItem(node[idx])) {
                node.splice(idx, 1);
                dirty = true;
            } else if (walkAndStripAds(node[idx], depth + 1)) {
                dirty = true;
            }
        }
        return dirty;
    }

    if (stripPlayerAdFields(node)) {
        dirty = true;
    }

    var keys = Object.keys(node);
    for (var j = 0; j < keys.length; j++) {
        var key = keys[j];
        if (SKIP_WALK_KEYS[key] === true) continue;
        if (walkAndStripAds(node[key], depth + 1)) {
            dirty = true;
        }
    }
    return dirty;
}

var ROOT_CONTAINERS = [
    'contents',
    'continuationContents',
    'onResponseReceivedActions',
    'onResponseReceivedEndpoints',
    'onResponseReceivedCommands',
    'frameworkUpdates',
    'actions',
    'entries',
    'engagementPanels',
    'header'
];

function stripAdsFromJsonObject(data) {
    if (!data || typeof data !== 'object') return false;
    var dirty = stripPlayerAdFields(data);
    if (data.playerResponse && stripPlayerAdFields(data.playerResponse)) {
        dirty = true;
    }
    if (Array.isArray(data.entries)) {
        for (var e = data.entries.length - 1; e >= 0; e--) {
            if (isAdItem(data.entries[e])) {
                data.entries.splice(e, 1);
                dirty = true;
            }
        }
    }
    for (var c = 0; c < ROOT_CONTAINERS.length; c++) {
        var key = ROOT_CONTAINERS[c];
        if (data[key] && walkAndStripAds(data[key], 0)) {
            dirty = true;
        }
    }
    return dirty;
}

function stripAdsFromJsonString(jsonText) {
    if (typeof jsonText !== 'string' || !jsonText.length) {
        return { text: jsonText, modified: false };
    }
    if (!AD_MARKER_RE.test(jsonText)) {
        return { text: jsonText, modified: false };
    }
    var trimmed = jsonText;
    var xssiPrefix = '';
    if (trimmed.indexOf(")]}'") === 0) {
        var nl = trimmed.indexOf('\n');
        if (nl !== -1) {
            xssiPrefix = trimmed.slice(0, nl + 1);
            trimmed = trimmed.slice(nl + 1);
        }
    }
    var parsed;
    try {
        parsed = JSON.parse(trimmed);
    } catch (_) {
        return { text: jsonText, modified: false };
    }
    var modified = stripAdsFromJsonObject(parsed);
    if (!modified) {
        return { text: jsonText, modified: false };
    }
    return { text: xssiPrefix + JSON.stringify(parsed), modified: true };
}

module.exports = {
    BLOCKED_AD_DOMAINS: BLOCKED_AD_DOMAINS,
    BLOCKED_AD_PATHS: BLOCKED_AD_PATHS,
    AD_BREAK_PATH: AD_BREAK_PATH,
    AD_RENDERER_KEYS: AD_RENDERER_KEYS,
    JSON_AD_STRIP_PATHS: JSON_AD_STRIP_PATHS,
    MAX_JSON_STRIP_BYTES: MAX_JSON_STRIP_BYTES,
    isBlockedHost: isBlockedHost,
    isBlockedAdPath: isBlockedAdPath,
    shouldStripJsonPath: shouldStripJsonPath,
    stripAdsFromJsonObject: stripAdsFromJsonObject,
    stripAdsFromJsonString: stripAdsFromJsonString
};
