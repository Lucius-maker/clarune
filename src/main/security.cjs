'use strict';
const path = require('node:path');

const UI_URL = 'clarune-ui://app/index.html';
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: http:; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'";

function trustedSender(event, contents) {
  try {
    return !!contents && !contents.isDestroyed() && event.sender === contents &&
      event.senderFrame === contents.mainFrame && new URL(event.senderFrame.url).href === UI_URL;
  } catch { return false; }
}

function layoutBounds(value, width, height) {
  if (!value || typeof value !== 'object') return null;
  const keys = ['x', 'y', 'width', 'height'];
  if (keys.some(k => typeof value[k] !== 'number' || !Number.isFinite(value[k]))) return null;
  const x = Math.min(width, Math.max(0, Math.round(value.x)));
  const y = Math.min(height, Math.max(0, Math.round(value.y)));
  return { x, y, width: Math.min(width - x, Math.max(0, Math.round(value.width))),
    height: Math.min(height - y, Math.max(0, Math.round(value.height))), hidden: value.hidden !== false };
}

function settingsPatch(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('设置格式不正确');
  const patch = {};
  const choices = {theme: ['system','light','dark'], searchEngine: ['duckduckgo','bing','google','baidu'], tabLayout: ['sidebar','top','icons'], translateTarget: ['zh-CN','zh-TW','en','ja','ko','fr','de','es','ru']};
  for (const [key, values] of Object.entries(choices)) {
    if (Object.hasOwn(p, key)) {
      if (!values.includes(p[key])) throw new Error('无效的设置值：' + key);
      patch[key] = p[key];
    }
  }
  for (const key of ['restoreSession','blockTrackers','httpsFirst']) {
    if (Object.hasOwn(p, key)) {
      if (typeof p[key] !== 'boolean') throw new Error('无效的设置值：' + key);
      patch[key] = p[key];
    }
  }
  if (Object.hasOwn(p, 'sleepMinutes')) {
    if (!Number.isInteger(p.sleepMinutes) || p.sleepMinutes < 0 || p.sleepMinutes > 240) throw new Error('休眠时间须为 0 至 240 分钟');
    patch.sleepMinutes = p.sleepMinutes;
  }
  return patch;
}

function uiAsset(url, rendererRoot, assetsRoot) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'clarune-ui:' || u.host !== 'app' || u.username || u.password) return null;
    const pathname = decodeURIComponent(u.pathname);
    if (pathname.includes('\0') || pathname.includes('\\') || pathname.split('/').includes('..')) return null;
    const root = pathname.startsWith('/assets/') ? assetsRoot : rendererRoot;
    const rel = pathname.startsWith('/assets/') ? pathname.slice(8) : pathname.slice(1);
    const target = path.resolve(root, rel || 'index.html');
    if (!target.startsWith(path.resolve(root) + path.sep)) return null;
    if (!['.html','.js','.css','.svg','.png','.woff2','.ttf'].includes(path.extname(target))) return null;
    return target;
  } catch { return null; }
}

function safeFilename(value, fallback = 'download') {
  const name = path.basename(String(value || '').replaceAll('\\','/')).replace(/[\x00-\x1f\x7f<>:"|?*]/g, '_').trim();
  return (!name || name === '.' || name === '..' ? fallback : name).slice(0, 180);
}

module.exports = { UI_URL, CSP, trustedSender, layoutBounds, settingsPatch, uiAsset, safeFilename };
