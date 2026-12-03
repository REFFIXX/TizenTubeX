import i18n from 'i18next';
import resources from './i18nResources.js';

const initialLang = window?.yt?.config_?.HL || (navigator?.language ? navigator.language.replace(/(\-.*)/g, '') : 'en');
InitI18next(initialLang);

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => {
    const ytLang = window?.yt?.config_?.HL;
    if (ytLang && ytLang !== i18n.language) {
      i18n.changeLanguage(ytLang);
    }
  });
}

function InitI18next(lng) {
  i18n
    .init({
      lng,
      fallbackLng: 'en',
      resources,
      debug: false,
      interpolation: {
        escapeValue: false,
      }
    });
}
export default i18n;
