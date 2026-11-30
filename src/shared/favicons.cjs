'use strict';
const MAX_DATA_ICON_LENGTH = 196608;
function safeFavicon(value) {
  if (typeof value !== 'string') return '';
  if (/^data:image\/(?:png|jpeg|webp|gif|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=]+$/i.test(value)) return value.length <= MAX_DATA_ICON_LENGTH ? value : '';
  if (value.length > 8192) return '';
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : ''; } catch { return ''; }
}
module.exports = {safeFavicon};
