import { configChangeEmitter, configRead, configWrite } from "../config.js";
import getCommandExecutor from "./customCommandExecution.js";
import { GuideEntryRenderer } from "./ytUI.js";

const origParse = JSON.parse;
JSON.parse = function () {
    const r = origParse.apply(this, arguments);
    if (!r || typeof r !== 'object') return r;
    try {
        const guideSection = r.items?.[0]?.guideSectionRenderer;
        if (guideSection && !configRead('enableShorts')) {
            guideSection.items = guideSection.items.filter(item =>
                item.guideEntryRenderer?.navigationEndpoint?.reelWatchEndpoint?.watchEndpointSource !== 'REEL_WATCH_ENDPOINT_SOURCE_SHORTS_PIVOT_BAR');
        }
        const order = configRead('sidebarContentsOrder');
        if (guideSection && Array.isArray(order)) {
            let orderChanged = false;
            for (const item of guideSection.items) {
                const itemOrder = item.guideEntryRenderer?.navigationEndpoint?.browseEndpoint?.browseId
                    || (item.guideEntryRenderer?.navigationEndpoint?.searchEndpoint && 'search');
                if (itemOrder && !order.some(orderItem =>
                    (typeof orderItem === 'object' ? orderItem.browseId : orderItem) === itemOrder)) {
                    order.push(itemOrder);
                    orderChanged = true;
                }
            }
            if (orderChanged) configWrite('sidebarContentsOrder', order);
        }
        if (configRead('sidebarContentsOrder')?.length === 0) {
            if (r.items && Array.isArray(r.items) && r.items[0].guideSectionRenderer) {
                const newOrder = [];
                for (const item of r.items[0].guideSectionRenderer.items) {
                    const browseId = item.guideEntryRenderer?.navigationEndpoint?.browseEndpoint?.browseId;
                    if (browseId) {
                        newOrder.push(browseId);
                    } else if (item.guideEntryRenderer?.navigationEndpoint?.searchEndpoint) {
                        newOrder.push('search');
                    }
                }
                configWrite('sidebarContentsOrder', newOrder);
            }
        } else if (r.items && Array.isArray(r.items) && r.items[0].guideSectionRenderer) {
            const currentOrder = configRead('sidebarContentsOrder');
            const items = r.items[0].guideSectionRenderer.items;
            const copiedItems = origParse(JSON.stringify(items));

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
                const browseId = typeof orderItem === 'object' ? orderItem.browseId : orderItem;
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
            r.items[0].guideSectionRenderer.items = orderedItems;
        }

        // Optional sidebar Refresh button (#780)
        if (guideSection && configRead('enableSidebarRefreshButton')) {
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
        if (r.items && Array.isArray(r.items) && r.items[0].guideSectionRenderer) {
            for (let i = 0; i < r.items.length; i++) {
                const section = r.items[i].guideSectionRenderer;
                if (!section || !Array.isArray(section.items)) continue;
                section.originalItems = section.items.slice();
                for (let j = 0; j < section.items.length; j++) {
                    const item = section.items[j].guideEntryRenderer;
                    if (!item) continue;
                    if ((disabledSidebarContents?.length &&
                        disabledSidebarContents.includes(item.navigationEndpoint?.browseEndpoint ?
                            item.navigationEndpoint.browseEndpoint.browseId :
                            'search'))
                        || (disableChannelsOnSidebar && item?.thumbnail)) {
                        section.items.splice(j, 1);
                        j--;
                    }
                }
            }
        }
    } catch (e) {
        console.error('TizenTubeX guide parse error:', e);
    }

    return r;
};

configChangeEmitter.addEventListener('configChange', (e) => {
    if (
        e.detail.key === 'disabledSidebarContents' ||
        e.detail.key === 'disableChannelsOnSidebar' ||
        e.detail.key === 'sidebarContentsOrder' ||
        e.detail.key === 'enableSidebarRefreshButton'
    ) {
        const commandExecutor = getCommandExecutor();
        if (commandExecutor) {
            commandExecutor.executeFunction(new commandExecutor.commandFunction('reloadGuideAction'));
        }
    }
});
