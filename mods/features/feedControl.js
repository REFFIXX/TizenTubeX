import { configRead, configWrite } from '../config.js';

const SHOPPING_RENDERER_KEYS = [
    'productListRenderer',
    'shoppingShelfRenderer',
    'merchandiseShelfRenderer',
    'offerModuleRenderer',
    'unlimitedOfferModuleRenderer',
    'paidContentOverlayRenderer',
    'bannerPromoRenderer',
    'statementBannerRenderer'
];

const AI_SHELF_TITLES = [
    /^ask\s+music/i,
    /^made\s+for\s+you\s+with\s+ai/i,
    /^ai[- ]generated/i,
    /^jump\s+back\s+in\s*\(ai\)/i,
    /^recommended\s+topics/i
];

export function extractText(node) {
    if (!node) return '';
    if (typeof node === 'string') return node;
    if (node.simpleText) return node.simpleText;
    if (node.content) return node.content;
    if (Array.isArray(node.runs)) return node.runs.map(r => r?.text || '').join('');
    return '';
}

export function extractItemTitle(item) {
    if (!item || typeof item !== 'object') return '';
    if (item.tileRenderer) {
        return extractText(item.tileRenderer?.metadata?.tileMetadataRenderer?.title);
    }
    if (item.lockupViewModel) {
        return extractText(item.lockupViewModel?.metadata?.lockupMetadataViewModel?.title);
    }
    return extractText(item.videoRenderer?.title || item.gridVideoRenderer?.title);
}

export function extractChannelInfo(item) {
    if (!item || typeof item !== 'object') return { name: '', browseId: '' };
    if (item.tileRenderer) {
        const meta = item.tileRenderer.metadata?.tileMetadataRenderer;
        const firstLine = meta?.lines?.[0]?.lineRenderer?.items?.[0]?.lineItemRenderer?.text;
        const name = extractText(firstLine);
        const menuItems = item.tileRenderer.onLongPressCommand?.showMenuCommand?.menu?.menuRenderer?.items || [];
        let browseId = '';
        for (const mi of menuItems) {
            const id = mi?.menuNavigationItemRenderer?.navigationEndpoint?.browseEndpoint?.browseId;
            if (id && id.startsWith('UC')) {
                browseId = id;
                break;
            }
        }
        return { name, browseId };
    }
    if (item.lockupViewModel) {
        const rows = item.lockupViewModel.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows || [];
        const name = extractText(rows[0]?.metadataParts?.[0]?.text);
        const browseId = item.lockupViewModel.metadata?.lockupMetadataViewModel?.image?.decoratedAvatarViewModel?.rendererContext?.commandContext?.onTap?.innertubeCommand?.browseEndpoint?.browseId || '';
        return { name, browseId };
    }
    const vr = item.videoRenderer || item.gridVideoRenderer;
    if (vr) {
        const run = vr.shortBylineText?.runs?.[0] || vr.longBylineText?.runs?.[0];
        return {
            name: run?.text || '',
            browseId: run?.navigationEndpoint?.browseEndpoint?.browseId || ''
        };
    }
    return { name: '', browseId: '' };
}

export function isShoppingOrPromoItem(item) {
    if (!item || typeof item !== 'object') return false;
    for (let i = 0; i < SHOPPING_RENDERER_KEYS.length; i++) {
        if (item[SHOPPING_RENDERER_KEYS[i]]) return true;
    }
    if (item.tileRenderer?.style === 'TILE_STYLE_YTLR_PRODUCT' || item.lockupViewModel?.contentType === 'LOCKUP_CONTENT_TYPE_PRODUCT') {
        return true;
    }
    const shelf = item.shelfRenderer;
    if (shelf) {
        const title = extractText(shelf.shelfHeaderRenderer?.title).trim();
        if (/^(shop|featured products|products in this video|store)/i.test(title)) {
            return true;
        }
    }
    return false;
}

export function isAiRecommendationShelf(shelfRenderer) {
    if (!shelfRenderer || typeof shelfRenderer !== 'object') return false;
    if (shelfRenderer.tvhtml5ShelfRendererType === 'TVHTML5_SHELF_RENDERER_TYPE_AI_PLAYLIST') return true;
    const title = extractText(shelfRenderer.shelfHeaderRenderer?.title).trim();
    if (!title) return false;
    return AI_SHELF_TITLES.some(re => re.test(title));
}

export function isBlockedChannel(item, blockedList) {
    const list = Array.isArray(blockedList) ? blockedList : configRead('blockedChannels');
    if (!Array.isArray(list) || list.length === 0) return false;
    const info = extractChannelInfo(item);
    const itemNameLower = (info.name || '').trim().toLowerCase();
    const itemBrowseId = (info.browseId || '').trim();
    if (!itemNameLower && !itemBrowseId) return false;

    return list.some(entry => {
        if (!entry) return false;
        const entryId = typeof entry === 'object' ? (entry.browseId || '').trim() : '';
        const entryName = (typeof entry === 'object' ? entry.name : String(entry)).trim().toLowerCase();
        if (entryId && itemBrowseId && entryId === itemBrowseId) return true;
        if (entryName && itemNameLower && entryName === itemNameLower) return true;
        return false;
    });
}

export function matchesCustomFilter(item, filters) {
    const list = Array.isArray(filters) ? filters : configRead('customContentFilters');
    if (!Array.isArray(list) || list.length === 0) return false;
    const title = extractItemTitle(item).toLowerCase();
    const ch = extractChannelInfo(item).name.toLowerCase();
    const combined = `${title} ${ch}`.trim();
    if (!combined) return false;

    return list.some(keyword => {
        const clean = String(keyword || '').trim().toLowerCase();
        return clean.length > 0 && combined.includes(clean);
    });
}

export function blockChannelEntry(channelInfo) {
    const list = (configRead('blockedChannels') || []).slice();
    const name = String(channelInfo?.name || '').trim();
    const browseId = String(channelInfo?.browseId || '').trim();
    if (!name && !browseId) return false;
    const exists = list.some(e =>
        (browseId && e?.browseId === browseId) ||
        (name && String(e?.name || e).toLowerCase() === name.toLowerCase())
    );
    if (!exists) {
        list.push({ name: name || browseId, browseId });
        configWrite('blockedChannels', list);
    }
    return true;
}

export function unblockChannelEntry(identifier) {
    const target = String(identifier || '').trim().toLowerCase();
    const list = (configRead('blockedChannels') || []).filter(e => {
        const id = String(e?.browseId || '').trim().toLowerCase();
        const name = String(e?.name || e || '').trim().toLowerCase();
        return id !== target && name !== target;
    });
    configWrite('blockedChannels', list);
}

export function sortSubscriptionTabs(tabs, mode) {
    if (!Array.isArray(tabs) || tabs.length === 0) return tabs;
    if (mode === 'alphabetical') {
        return tabs.slice().sort((a, b) => {
            if (a.tabRenderer?.selected && !b.tabRenderer?.selected) return -1;
            if (!a.tabRenderer?.selected && b.tabRenderer?.selected) return 1;
            return (a.tabRenderer?.title || '').localeCompare(b.tabRenderer?.title || '');
        });
    }
    if (mode === 'latest') {
        return tabs.slice().sort((a, b) => {
            if (a.tabRenderer?.selected && !b.tabRenderer?.selected) return -1;
            if (!a.tabRenderer?.selected && b.tabRenderer?.selected) return 1;
            const aBadge = Boolean(a.tabRenderer?.presentationStyle?.style === 'NEW_CONTENT' || a.tabRenderer?.content?.tvSurfaceContentRenderer);
            const bBadge = Boolean(b.tabRenderer?.presentationStyle?.style === 'NEW_CONTENT' || b.tabRenderer?.content?.tvSurfaceContentRenderer);
            return (bBadge ? 1 : 0) - (aBadge ? 1 : 0);
        });
    }
    return tabs;
}

export function filterSubscriptionsQuery(items, query) {
    if (!Array.isArray(items) || !query || !String(query).trim()) return items;
    const needle = String(query).trim().toLowerCase();
    return items.filter(item => {
        if (!item) return false;
        const title = extractItemTitle(item).toLowerCase();
        const channel = extractChannelInfo(item).name.toLowerCase();
        return title.includes(needle) || channel.includes(needle);
    });
}
