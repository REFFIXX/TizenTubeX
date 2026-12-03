import { SettingActionRenderer, SettingsCategory } from './ytUI.js';
import { t } from 'i18next';

function PatchSettings(settingsObject) {
    if (!Array.isArray(settingsObject?.items)) return;

    const alreadyPatched = settingsObject.items.some(item => {
        const catId = item?.settingCategoryCollectionRenderer?.categoryId;
        if (catId === 'tizentube_category') return true;
        const inner = item?.settingCategoryCollectionRenderer?.items;
        return Array.isArray(inner) && inner.some(sub => sub?.settingActionRenderer?.itemId === 'tizentube_open_action');
    });
    if (alreadyPatched) return;

    const tizentubeOpenAction = SettingActionRenderer(
        t('settings.ttSettings.title'),
        'tizentube_open_action',
        {
            customAction: {
                action: 'TT_SETTINGS_SHOW',
                parameters: []
            }
        },
        t('settings.ttSettings.summary'),
        'https://www.gstatic.com/ytlr/img/parent_code.png'
    )

    const tizenTubeCategory = SettingsCategory(
        'tizentube_category',
        [tizentubeOpenAction]
    );
    // Add it as the first item in the settings object
    settingsObject.items.unshift(tizenTubeCategory);

}

export {
    PatchSettings
}