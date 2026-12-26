import i18n from 'i18next';
import resources from './i18nResources.js';

function normalizeLang(raw) {
  if (!raw || typeof raw !== 'string') return 'en';
  const cleaned = raw.trim().replace(/_/g, '-');
  if (resources[cleaned]) return cleaned;
  const lower = cleaned.toLowerCase();
  if (lower.startsWith('da')) return 'da';
  if (lower.startsWith('pt-br')) return 'pt-BR';
  if (lower.startsWith('pt-pt')) return 'pt-PT';
  if (lower.startsWith('pt')) return 'pt-BR';
  if (lower.startsWith('es-419')) return 'es-419';
  if (lower === 'fi' || lower.startsWith('fi-')) return 'fi-FI';
  if (lower.startsWith('zh-tw') || lower.startsWith('zh-hant') || lower.startsWith('zh-hk')) return 'zh-TW';
  if (lower.startsWith('zh')) return 'zh-CN';
  if (lower.startsWith('sr-latn')) return 'sr-Latn';
  const base = lower.split('-')[0];
  return resources[base] ? base : 'en';
}

// The bundle ships each language as a JSON string, so only the ones in use are ever parsed.
function readBundle(lang) {
  const translation = resources[lang].translation;
  return typeof translation === 'string' ? JSON.parse(translation) : translation;
}

const initialLang = normalizeLang(
  (typeof window !== 'undefined' && window?.yt?.config_?.HL) ||
  (typeof navigator !== 'undefined' && navigator?.language) ||
  'en'
);
InitI18next(initialLang);

function syncYtLanguage() {
  if (typeof window === 'undefined') return false;
  const ytLang = window?.yt?.config_?.HL;
  if (!ytLang) return false;
  const targetLang = normalizeLang(ytLang);
  if (targetLang && targetLang !== i18n.language) {
    if (!i18n.hasResourceBundle(targetLang, 'translation')) {
      i18n.addResourceBundle(targetLang, 'translation', readBundle(targetLang));
    }
    i18n.changeLanguage(targetLang);
  }
  return true;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => {
    syncYtLanguage();
  });
  let attempts = 0;
  const langSyncTimer = setInterval(() => {
    attempts++;
    if (syncYtLanguage() || attempts >= 20) {
      clearInterval(langSyncTimer);
    }
  }, 250);
  if (langSyncTimer && typeof langSyncTimer.unref === 'function') {
    langSyncTimer.unref();
  }
}

function InitI18next(lng) {
  const initial = { en: { translation: readBundle('en') } };
  if (lng !== 'en') initial[lng] = { translation: readBundle(lng) };
  i18n
    .init({
      lng,
      fallbackLng: 'en',
      resources: initial,
      debug: false,
      interpolation: {
        escapeValue: false,
      }
    });
}
export default i18n;
