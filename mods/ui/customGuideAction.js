import { configChangeEmitter, configRead, configWrite } from "../config.js";
import getCommandExecutor from "./customCommandExecution.js";
import { GuideEntryRenderer } from "./ytUI.js";

function shallowCloneGuideItem(item) {
    if (!item || typeof item !== 'object') return item;
    if (item.guideEntryRenderer) {
        return {
            guideEntryRenderer: Object.assign({}, item.guideEntryRenderer)
        };
    }
    return Object.assign({}, item);
}

let isUpdatingOrderFromGuide = false;

export function transformGuideJson(r) {
    if (!r || typeof r !== 'object') return r;
    try {
        const guideSection = r.items?.[0]?.guideSectionRenderer;
        if (!guideSection || !Array.isArray(guideSection.items)) return r;

        if (!configRead('enableShorts')) {
            guideSection.items = guideSection.items.filter(item =>
                item.guideEntryRenderer?.navigationEndpoint?.reelWatchEndpoint?.watchEndpointSource !== 'REEL_WATCH_ENDPOINT_SOURCE_SHORTS_PIVOT_BAR');
        }
        const order = configRead('sidebarContentsOrder');
        if (Array.isArray(order)) {
            const nextOrder = order.slice();
            let orderChanged = false;
            for (const item of guideSection.items) {
                const itemOrder = item.guideEntryRenderer?.navigationEndpoint?.browseEndpoint?.browseId
                    || (item.guideEntryRenderer?.navigationEndpoint?.searchEndpoint && 'search');
                if (itemOrder && !nextOrder.some(orderItem =>
                    (typeof orderItem === 'object' && orderItem !== null ? orderItem.browseId : orderItem) === itemOrder)) {
                    nextOrder.push(itemOrder);
                    orderChanged = true;
                }
            }
            if (orderChanged) {
                isUpdatingOrderFromGuide = true;
                try {
                    configWrite('sidebarContentsOrder', nextOrder);
                } finally {
                    isUpdatingOrderFromGuide = false;
                }
            }
        }
        if (configRead('sidebarContentsOrder')?.length === 0) {
            const newOrder = [];
            for (const item of guideSection.items) {
                const browseId = item.guideEntryRenderer?.navigationEndpoint?.browseEndpoint?.browseId;
                if (browseId) {
                    newOrder.push(browseId);
                } else if (item.guideEntryRenderer?.navigationEndpoint?.searchEndpoint) {
                    newOrder.push('search');
                }
            }
            isUpdatingOrderFromGuide = true;
            try {
                configWrite('sidebarContentsOrder', newOrder);
            } finally {
                isUpdatingOrderFromGuide = false;
            }
        } else {
            const currentOrder = configRead('sidebarContentsOrder');
            const items = guideSection.items;
            const copiedItems = items.map(shallowCloneGuideItem);

            const existingBrowseIds = new Set();
            for (const item of copiedItems) {
                const id = item.guideEntryRenderer?.navigationEndpoint?.browseEndpoint?.browseId;
                if (id) existingBrowseIds.add(id);
            }

            // Append custom pinned channels only if not already returned by YouTube (#778)
            for (const orderItem of currentOrder) {
                if (typeof orderItem === 'object' && orderItem !== null && orderItem.browseId && !existingBrowseIds.has(orderItem.browseId)) {
                    existingBrowseIds.add(orderItem.browseId);
                    copiedItems.push(GuideEntryRenderer(
                        orderItem.title,
                        {
                            browseEndpoint: {
                                browseId: orderItem.browseId
                            }
                        },
                        'PERSON'
                    ));
                }
            }

            const orderedItems = [];
            const placed = new Set();
            const placedIds = new Set();
            for (const orderItem of currentOrder) {
                const browseId = typeof orderItem === 'object' && orderItem !== null ? orderItem.browseId : orderItem;
                if (browseId && placedIds.has(browseId)) continue;
                const index = copiedItems.findIndex(item => {
                    const itemBrowseId = item.guideEntryRenderer?.navigationEndpoint?.browseEndpoint?.browseId;
                    return itemBrowseId === browseId || (browseId === 'search' && item.guideEntryRenderer?.navigationEndpoint?.searchEndpoint);
                });
                if (index !== -1 && !placed.has(index)) {
                    orderedItems.push(copiedItems[index]);
                    placed.add(index);
                    if (browseId) placedIds.add(browseId);
                }
            }
            copiedItems.forEach((item, index) => {
                if (!placed.has(index)) {
                    const itemBrowseId = item.guideEntryRenderer?.navigationEndpoint?.browseEndpoint?.browseId;
                    if (itemBrowseId && placedIds.has(itemBrowseId)) return;
                    if (itemBrowseId) placedIds.add(itemBrowseId);
                    orderedItems.push(item);
                }
            });
            guideSection.items = orderedItems;
        }

        // Optional sidebar Refresh button (#780)
        if (configRead('enableSidebarRefreshButton')) {
            const hasRefresh = guideSection.items.some(item => item.guideEntryRenderer?.icon?.iconType === 'REFRESH');
            if (!hasRefresh) {
                guideSection.items.push(GuideEntryRenderer(
                    'Refresh',
                    {
                        signalAction: {
                            signal: 'SOFT_RELOAD_PAGE'
                        }
                    },
                    'REFRESH'
                ));
            }
        }

        const disabledSidebarContents = configRead('disabledSidebarContents');
        const disableChannelsOnSidebar = configRead('disableChannelsOnSidebar');
        for (let i = 0; i < r.items.length; i++) {
            const section = r.items[i].guideSectionRenderer;
            if (!section || !Array.isArray(section.items)) continue;
            section.originalItems = section.items.slice();
            for (let j = 0; j < section.items.length; j++) {
                const item = section.items[j].guideEntryRenderer;
                if (!item) continue;
                const itemId = item.navigationEndpoint?.browseEndpoint?.browseId
                    || (item.navigationEndpoint?.searchEndpoint ? 'search' : null);
                if ((disabledSidebarContents?.length && itemId && disabledSidebarContents.includes(itemId))
                    || (disableChannelsOnSidebar && item?.thumbnail)) {
                    section.items.splice(j, 1);
                    j--;
                }
            }
        }
    } catch (e) {
        console.error('TizenTubeX guide parse error:', e);
    }

    return r;
}

configChangeEmitter.addEventListener('configChange', (e) => {
    if (isUpdatingOrderFromGuide) return;
    if (
        e.detail.key === 'disabledSidebarContents' ||
        e.detail.key === 'disableChannelsOnSidebar' ||
        e.detail.key === 'sidebarContentsOrder' ||
        e.detail.key === 'enableSidebarRefreshButton' ||
        e.detail.key === 'enableShorts'
    ) {
        const commandExecutor = getCommandExecutor();
        if (commandExecutor) {
            commandExecutor.executeFunction(new commandExecutor.commandFunction('reloadGuideAction'));
        }
    }
});
