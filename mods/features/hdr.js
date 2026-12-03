import { configRead } from '../config.js';

const HDR_TYPE = /vp0?9\.0?2|smpte2084|arib-std-b67|bt2020|\.09\.1[68]\./i;

function hdrAllowed() {
  return configRead('enableHdr') !== false;
}

export function isHdrFormat(format) {
  if (!format || typeof format !== 'object') return false;
  if (HDR_TYPE.test(format.mimeType || '')) return true;
  if (/HDR/i.test(format.qualityLabel || '')) return true;
  const color = format.colorInfo;
  if (color) {
    const info = `${color.primaries || ''} ${color.transferCharacteristics || ''}`;
    if (/BT2020|SMPTEST2084|ARIB_STD_B67/i.test(info)) return true;
  }
  return false;
}

function hookIsTypeSupported(MS) {
  if (!MS || typeof MS.isTypeSupported !== 'function' || MS.isTypeSupported._ttxHdr) return;
  const orig = MS.isTypeSupported.bind(MS);
  const hooked = function (type) {
    if (!hdrAllowed() && typeof type === 'string' && HDR_TYPE.test(type)) {
      return false;
    }
    return orig(type);
  };
  hooked._ttxHdr = true;
  MS.isTypeSupported = hooked;
}

if (typeof window !== 'undefined') {
  hookIsTypeSupported(window.MediaSource);
}
