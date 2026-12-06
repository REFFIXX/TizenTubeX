// Enable features that aren't enabled by default due to YT seeing the TV as a low-end device
import { configRead, configChangeEmitter } from '../config.js';

configChangeEmitter.addEventListener('configChange', (event) => {
    if (event.detail?.key === 'enablePreviews' || event.detail?.key === 'enableTurboScrollMode') {
        enableFeatures();
    }
});

let enableFeaturesRetries = 0;

function enableFeatures() {
    if (!window._yttv) {
        if (enableFeaturesRetries++ < 40) setTimeout(enableFeatures, 250);
        return;
    }
    const yttvValues = Object.values(window._yttv);
    const previewMap = yttvValues.find(a => a instanceof Map && a.has("ENABLE_PREVIEWS_WITH_SOUND"));
    if (!previewMap) {
        if (enableFeaturesRetries++ < 40) setTimeout(enableFeatures, 250);
        return;
    }

    // Enable preview mode only when previews are enabled and Turbo Scroll Mode is off
    previewMap.set("ENABLE_PREVIEWS_WITH_SOUND", Boolean(configRead('enablePreviews')) && !configRead('enableTurboScrollMode'));
}

if (document.readyState === 'complete') {
    enableFeatures();
} else window.addEventListener('load', enableFeatures);