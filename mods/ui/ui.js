import css from './ui.css';
import { configRead, configWrite, configChangeEmitter } from '../config.js';
import updateStyle from './theme.js';
import { showToast } from './ytUI.js';
import modernUI from './settings.js';
import resolveCommand, { patchResolveCommand } from '../resolveCommand.js';
import { patchYttvJson } from '../features/adblock.js';
import { pipToFullscreen } from '../features/pictureInPicture.js';
import getCommandExecutor from './customCommandExecution.js';
import { t } from 'i18next';
import { canUseNumberKeySeek, numberKeySeekRatio, isSearchUiFocused } from './numberKeySeek.js';

const interval = setInterval(() => {
  const videoElement = document.querySelector('video');
  if (videoElement && document.body) {
    execute_once_dom_loaded();
    patchResolveCommand();
    patchYttvJson();
    clearInterval(interval);
  }
}, 250);

// Re-apply patches after profile switches or client reinitialization (#786)
if (typeof window !== 'undefined' && !window.__ttxHashListenerAdded) {
  window.__ttxHashListenerAdded = true;
  let repatchTimer = null;
  window.addEventListener('hashchange', () => {
    clearTimeout(repatchTimer);
    repatchTimer = setTimeout(() => {
      patchResolveCommand();
      patchYttvJson();
    }, 400);
  });
}

let keyTimeout = null;

function execute_once_dom_loaded() {
  if (typeof window !== 'undefined') {
    if (window.__ttxUiDomInitialized) return;
    window.__ttxUiDomInitialized = true;
  }
  // Inject CSS safely into a dedicated style tag
  const existingStyle = document.getElementById('ttx-base-style');
  if (!existingStyle) {
    const style = document.createElement('style');
    style.id = 'ttx-base-style';
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }

  // Fix UI issues.
  const ui = configRead('enableFixedUI');
  if (ui) {
    try {
      window.tectonicConfig.featureSwitches.isLimitedMemory = false;
      window.tectonicConfig.clientData.legacyApplicationQuality = 'full-animation';
      window.tectonicConfig.featureSwitches.enableAnimations = true;
      window.tectonicConfig.featureSwitches.enableOnScrollLinearAnimation = true;
      window.tectonicConfig.featureSwitches.enableListAnimations = true;
      window.tectonicConfig.featureSwitches.supportsLongPress = true;
      window.tectonicConfig.featureSwitches.enableCaptionsPersistence = true;
    } catch (e) { }
  }

  function moveThemePanelFocus(dir) {
    const focusables = [uiContainer.querySelector('#__barColor'), uiContainer.querySelector('#__routeColor')].filter(Boolean);
    if (!focusables.length) return;
    const active = document.activeElement;
    const idx = focusables.indexOf(active);
    const nextIdx = (idx === -1)
      ? 0
      : (idx + (dir === 'down' || dir === 'right' ? 1 : -1) + focusables.length) % focusables.length;
    focusables[nextIdx].focus();
  }

  var ARROW_KEY_CODE = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' };

  var uiContainer = document.createElement('div');
  uiContainer.classList.add('ytaf-ui-container');
  uiContainer.style['display'] = 'none';
  uiContainer.setAttribute('tabindex', 0);

  uiContainer.addEventListener(
    'keydown',
    (evt) => {
      if (evt.keyCode !== 404 && evt.keyCode !== 172) {
        const focusedElement = document.querySelector(':focus');
        const focusedType = focusedElement?.type;

        if (evt.keyCode in ARROW_KEY_CODE) {
          evt.preventDefault();
          evt.stopPropagation();
          moveThemePanelFocus(ARROW_KEY_CODE[evt.keyCode]);
        } else if (evt.keyCode === 13) {
          if (focusedElement && focusedType === 'checkbox') {
            focusedElement.checked = !focusedElement.checked;
            focusedElement.dispatchEvent(new Event('change'));
            evt.preventDefault();
            evt.stopPropagation();
          } else if (focusedElement && focusedType === 'text') {
            focusedElement.dispatchEvent(new Event('change'));
            evt.stopPropagation();
          }
          return;
        } else if (evt.keyCode === 32) {
          if (focusedElement && focusedType === 'checkbox') {
            focusedElement.checked = !focusedElement.checked;
            focusedElement.dispatchEvent(new Event('change'));
            evt.preventDefault();
            evt.stopPropagation();
          }
          return;
        } else if (evt.keyCode === 10009) {
          evt.preventDefault();
          evt.stopPropagation();
          uiContainer.style.display = 'none';
          uiContainer.blur();
          return;
        } else if (evt.keyCode === 27 && focusedType !== 'text') {
          evt.preventDefault();
          evt.stopPropagation();
          uiContainer.style.display = 'none';
          uiContainer.blur();
          return;
        } else if (focusedElement && focusedType === 'text' && evt.keyCode === 27) {
          evt.preventDefault();
          evt.stopPropagation();
          focusedElement.value = focusedElement.value.slice(0, -1);
          return;
        }
      }
    },
    true
  );

  try {
    uiContainer.innerHTML = `
<h1>TizenTubeX Theme Configuration</h1>
<label for="__barColor">Navigation Bar Color: <input type="text" id="__barColor"/></label>
<label for="__routeColor">Main Content Color: <input type="text" id="__routeColor"/></label>
<div><small>Sponsor segments skipping - https://sponsor.ajay.app</small></div>
`;
    document.body.appendChild(uiContainer);

    uiContainer.querySelector('#__barColor').value = configRead('focusContainerColor');
    uiContainer.querySelector('#__barColor').addEventListener('change', (evt) => {
      configWrite('focusContainerColor', evt.target.value);
      updateStyle();
    });

    uiContainer.querySelector('#__routeColor').value = configRead('routeColor');
    uiContainer.querySelector('#__routeColor').addEventListener('change', (evt) => {
      configWrite('routeColor', evt.target.value);
      updateStyle();
    });
  } catch (e) { }

  let lastDimResetAt = 0;
  let isScreenDimmed = false;

  configChangeEmitter.addEventListener('configChange', (e) => {
    if (e.detail?.key === 'enableScreenDimming' && !e.detail?.value) {
      if (keyTimeout) {
        clearTimeout(keyTimeout);
        keyTimeout = null;
      }
      isScreenDimmed = false;
      const container = document.getElementById('container');
      if (container) container.style.setProperty('opacity', '1', 'important');
    }
  });

  var eventHandler = (evt) => {
    const seekRatio = numberKeySeekRatio(evt.keyCode);
    if (seekRatio !== null) {
      const video = document.querySelector('video');
      const themeOpen = uiContainer.style.display !== 'none';
      if (canUseNumberKeySeek({
        hash: location.hash,
        duration: video?.duration,
        activeTag: document.activeElement?.tagName,
        searchFocused: isSearchUiFocused(document),
        overlayOpen: Boolean(document.querySelector('ytlr-overlay-section-renderer')),
        themeOpen
      })) {
        evt.preventDefault();
        evt.stopImmediatePropagation();
        video.currentTime = seekRatio * video.duration;
      }
    }

    if (window.screenTurnedOffAt && Date.now() - window.screenTurnedOffAt > 1000) {
      const hiddenList = Array.isArray(window.__ttxHiddenByScreenOff) ? window.__ttxHiddenByScreenOff : [];
      for (const entry of hiddenList) {
        if (!entry || !entry.el || entry.el.classList?.contains('ytaf-ui-container')) continue;
        if (entry.prevDisplay) {
          entry.el.style.setProperty('display', entry.prevDisplay, entry.prevPriority || '');
        } else {
          entry.el.style.removeProperty('display');
        }
      }
      window.__ttxHiddenByScreenOff = null;
      window.screenTurnedOffAt = null;
    }

    if (configRead('enableScreenDimming')) {
      const now = Date.now();
      if (isScreenDimmed || now - lastDimResetAt > 500) {
        lastDimResetAt = now;
        const container = document.getElementById('container');
        if (container) {
          if (isScreenDimmed) {
            container.style.setProperty('opacity', '1', 'important');
            isScreenDimmed = false;
          }
          if (keyTimeout) {
            clearTimeout(keyTimeout);
          }
          keyTimeout = setTimeout(() => {
            if (!configRead('enableScreenDimming')) return;
            const videoPlayer = document.querySelector('.html5-video-player');
            const playerStateObject = videoPlayer?.getPlayerStateObject?.();
            if (playerStateObject?.isPlaying) return;
            container.style.setProperty('opacity', (1 - configRead('dimmingOpacity')).toString(), 'important');
            isScreenDimmed = true;
          }, configRead('dimmingTimeout') * 1000);
        }
      }
    }

    if (evt.keyCode == 403) {
      evt.preventDefault();
      evt.stopPropagation();
      try {
        if (uiContainer.style.display === 'none') {
          uiContainer.style.display = 'block';
          uiContainer.focus();
        } else {
          uiContainer.style.display = 'none';
          uiContainer.blur();
        }
      } catch (e) { }
      return false;
    } else if (evt.keyCode == 404) {
      modernUI();
    } else if (evt.keyCode == 39) {
      // Right key, for PiP
      if (window.isPipPlaying && document.querySelector('ytlr-search-text-box > .zylon-focus')) {
        const ytlrPlayer = document.querySelector('ytlr-player');
        if (ytlrPlayer) ytlrPlayer.style.setProperty('background-color', 'rgb(0, 0, 0)');
        pipToFullscreen();
      }
    }
    return true;
  };

  document.addEventListener('keydown', eventHandler, true);

  if (configRead('showWelcomeToast')) {
    setTimeout(() => {
      showToast(t('welcomeMsg.title'), t('welcomeMsg.subtitle'));
    }, 2000);
  }

  if (configRead('reloadHomeOnStartup')) {
    if (configRead('launchToOnStartup')) {
      try {
        resolveCommand(JSON.parse(configRead('launchToOnStartup')));
      } catch (_) {
        resolveCommand({
          signalAction: {
            signal: 'SOFT_RELOAD_PAGE'
          }
        });
      }
    } else {
      resolveCommand({
        signalAction: {
          signal: 'SOFT_RELOAD_PAGE'
        }
      });
    }
  }

  const commandExecutor = getCommandExecutor();
  if (commandExecutor) {
    commandExecutor.executeFunction(new commandExecutor.commandFunction('reloadGuideAction'));
  }

  if (configRead('enableFixedUI')) {
    try {
      const observer = new MutationObserver(() => {
        const body = document.body;
        if (body.classList.contains('app-quality-root')) {
          body.classList.remove('app-quality-root');
        }
      });
      observer.observe(document.body, { attributes: true, childList: false, subtree: false });
    } catch (e) { }
  }
}
