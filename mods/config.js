const CONFIG_KEY = 'ytaf-configuration';
const defaultConfig = {
  enableAdBlock: true,
  enableBlockPremiumUpsells: true,
  enableSponsorBlock: true,
  enableSponsorBlockToasts: true,
  sponsorBlockManualSkips: ['intro', 'outro', 'filler'],
  enableSponsorBlockSponsor: true,
  enableSponsorBlockIntro: true,
  enableSponsorBlockOutro: true,
  enableSponsorBlockInteraction: true,
  enableSponsorBlockSelfPromo: true,
  enableSponsorBlockPreview: true,
  enableSponsorBlockMusicOfftopic: true,
  enableSponsorBlockFiller: false,
  enableSponsorBlockHighlight: true,
  videoSpeed: 1,
  preferredVideoQuality: 'best',
  preferredVideoCodec: 'any',
  videoPreferredCodec: 'any',
  videoQualityPriority: 'resolution',
  preferSurroundAudio: false,
  enableHdr: true,
  enableResumeFix: true,
  hideSubscriptionsMostRelevant: false,
  hideMembersOnlyVideos: false,
  holdToSpeed: 2,
  resetSpeedPerVideo: false,
  seekInterval: 10,
  enableSidebarRefreshButton: true,
  showVideoEndTime: false,
  enableDeArrow: true,
  enableDeArrowThumbnails: false,
  enableMonokaiTheme: false,
  focusContainerColor: '#0f0f0f',
  routeColor: '#0f0f0f',
  enableFixedUI: (typeof window !== 'undefined' && window.h5vcc) ? false : true,
  enableHqThumbnails: true,
  enableChapters: true,
  enableLongPress: true,
  enableShorts: true,
  dontCheckUpdateUntil: 0,
  enableWhoIsWatchingMenu: true,
  permanentlyEnableWhoIsWatchingMenu: false,
  enableWhosWatchingMenuOnAppExit: false,
  enableShowUserLanguage: true,
  enableShowOtherLanguages: false,
  enableCaptionStylePersistence: true,
  captionStyleSettings: null,
  captionRawKeyBackups: {},
  showWelcomeToast: true,
  enablePreviousNextButtons: true,
  enableSuperThanksButton: false,
  enableAIAskButton: false,
  enableSpeedControlsButton: true,
  enablePatchingVideoPlayer: true,
  enableMPButton: true,
  enableSwapMPWithPIP: false,
  enablePreviews: false,
  enableTurboScrollMode: false,
  enableHideWatchedVideos: false,
  hideWatchedVideosThreshold: 80,
  hideWatchedVideosPages: [],
  enableHideEndScreenCards: false,
  enableYouThereRenderer: false,
  lastAnnouncementCheck: 0,
  enableScreenDimming: false,
  dimmingTimeout: 60,
  dimmingOpacity: 0.5,
  enablePaidPromotionOverlay: true,
  speedSettingsIncrement: 0.25,
  launchToOnStartup: null,
  reloadHomeOnStartup: true,
  disabledSidebarContents: [],
  sidebarContentsOrder: [],
  disableChannelsOnSidebar: false,
  enableUpdater: true,
  autoFrameRate: false,
  autoFrameRatePauseVideoFor: 0,
  enableSigninReminder: false,
  sortSubscriptionsByAlphabet: false,
  enableClock: false,
  isClock12HourFormat: false,
  clockShowSeconds: false,
  clockHideWhenVideoPlaying: false,
  disableEnlargingThumbnails: false,
  enableShrinkingThumbnails: false,
  hideRelatedVideosPlayer: false,
  enablePlaybackInfoHud: true,
  enableReturnYouTubeDislike: true,
  enableScreensaverSuppression: true,
  enableDebugLogs: false,
  // v2 Roadmap: Xtreme Playback Engine, Performance HUD, Ultimate Feed Control, UI Theme Studio
  enableXtremePlayback: true,
  xtremeAdaptiveDowngrade: true,
  xtremeAvoidDroppingCodecs: true,
  performanceHudMode: 'toast',
  subscriptionsFirst: false,
  hideShoppingAndPromos: true,
  hideAiRecommendations: false,
  blockedChannels: [],
  subscriptionsSortOrder: 'default',
  customContentFilters: [],
  themePreset: 'youtube',
  themeAccentColor: 'default',
  layoutDensity: 'default',
  enableReducedMotion: false
};

let localConfig;

try {
  const raw = typeof window !== 'undefined' && window.localStorage ? window.localStorage[CONFIG_KEY] : null;
  localConfig = raw ? JSON.parse(raw) : Object.assign({}, defaultConfig);
  if (!localConfig || typeof localConfig !== 'object') {
    localConfig = Object.assign({}, defaultConfig);
  }
} catch (err) {
  console.warn('Config read failed:', err);
  localConfig = Object.assign({}, defaultConfig);
}

// Migrate legacy videoPreferredCodec -> preferredVideoCodec
if (localConfig.preferredVideoCodec === undefined && localConfig.videoPreferredCodec !== undefined) {
  localConfig.preferredVideoCodec = localConfig.videoPreferredCodec;
}
if (localConfig.themePreset === undefined && localConfig.enableMonokaiTheme === true) {
  localConfig.themePreset = 'monokai';
}
if (localConfig.subscriptionsSortOrder === undefined && localConfig.sortSubscriptionsByAlphabet === true) {
  localConfig.subscriptionsSortOrder = 'alphabetical';
}

export function configRead(key) {
  if (localConfig[key] === undefined) {
    localConfig[key] = defaultConfig[key];
  }

  return localConfig[key];
}

export function configWrite(key, value) {
  if (localConfig.enableDebugLogs) {
    console.info('Setting key', key, 'to', value);
  }
  localConfig[key] = value;
  if (key === 'preferredVideoCodec') {
    localConfig.videoPreferredCodec = value;
  } else if (key === 'themePreset') {
    localConfig.enableMonokaiTheme = value === 'monokai';
  } else if (key === 'enableMonokaiTheme') {
    localConfig.themePreset = value ? 'monokai' : (localConfig.themePreset === 'monokai' ? 'youtube' : localConfig.themePreset || 'youtube');
  } else if (key === 'subscriptionsSortOrder') {
    localConfig.sortSubscriptionsByAlphabet = value === 'alphabetical';
  } else if (key === 'sortSubscriptionsByAlphabet') {
    localConfig.subscriptionsSortOrder = value ? 'alphabetical' : (localConfig.subscriptionsSortOrder === 'alphabetical' ? 'default' : localConfig.subscriptionsSortOrder || 'default');
  }
  window.localStorage[CONFIG_KEY] = JSON.stringify(localConfig);
  configChangeEmitter.dispatchEvent(new CustomEvent('configChange', { detail: { key, value } }));
}

export const configChangeEmitter = {
  listeners: {},
  addEventListener(type, callback) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(callback);
  },
  removeEventListener(type, callback) {
    if (!this.listeners[type]) return;
    this.listeners[type] = this.listeners[type].filter(cb => cb !== callback);
  },
  dispatchEvent(event) {
    const type = event.type;
    if (!this.listeners[type]) return;
    this.listeners[type].forEach(cb => {
      try {
        cb.call(this, event);
      } catch (_) {};
    });
  }
};
