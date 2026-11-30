'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { isWebUrl, NEW_TAB_URL } = require('../shared/urls.cjs');

const MAX_BOOKMARKS = 10000;
const MAX_HISTORY = 5000;
const MAX_IMPORT_BYTES = 8 * 1024 * 1024;
const MAX_PROFILE_BYTES = 32 * 1024 * 1024;
const DEFAULT_SETTINGS = Object.freeze({
  theme: 'system',
  searchEngine: 'duckduckgo',
  restoreSession: true,
  blockTrackers: true,
  httpsFirst: true,
  sleepMinutes: 15,
  language: 'zh-CN',
  tabLayout: 'top',
  translateTarget: 'zh-CN',
});

const freshId = () => crypto.randomUUID();
const ownObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (object, key) => ownObject(object) && Object.hasOwn(object, key) ? object[key] : undefined;
const safeId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,96}$/.test(value) && !['__proto__', 'constructor', 'prototype'].includes(value);
const cleanText = (value, fallback = '', limit = 512) => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, limit) || fallback
  : fallback;

function canonicalUrl(value) {
  return isWebUrl(value) ? new URL(value).href : null;
}

function timestamp(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 && number <= Date.now() + 86400000 ? Math.floor(number) : Date.now();
}

function defaults() {
  return {
    settings: { ...DEFAULT_SETTINGS },
    bookmarks: [],
    history: [],
    workspaces: [{ id: 'personal', name: '工作区', color: '#287c6b' }],
    session: { tabs: [], activeTabId: null, activeWorkspaceId: 'personal' },
    permissions: Object.create(null),
  };
}

function sanitizeSettings(value) {
  const settings = { ...DEFAULT_SETTINGS };
  if (!ownObject(value)) return settings;
  if (['system', 'light', 'dark'].includes(own(value, 'theme'))) settings.theme = value.theme;
  if (['duckduckgo', 'bing', 'google', 'baidu'].includes(own(value, 'searchEngine'))) settings.searchEngine = value.searchEngine;
  if (['sidebar','top','icons'].includes(own(value, 'tabLayout'))) settings.tabLayout = value.tabLayout;
  if (['zh-CN','zh-TW','en','ja','ko','fr','de','es','ru'].includes(own(value, 'translateTarget'))) settings.translateTarget = value.translateTarget;
  for (const key of ['restoreSession', 'blockTrackers', 'httpsFirst']) {
    if (typeof own(value, key) === 'boolean') settings[key] = value[key];
  }
  if (Number.isFinite(own(value, 'sleepMinutes')) && value.sleepMinutes >= 0 && value.sleepMinutes <= 1440) settings.sleepMinutes = Math.floor(value.sleepMinutes);
  // This version ships a complete Chinese interface, not a partial language switch.
  settings.language = 'zh-CN';
  return settings;
}

function sanitizeBookmarks(entries) {
  if (!Array.isArray(entries)) return [];
  const seenUrls = new Set();
  const seenIds = new Set();
  const result = [];
  for (const item of entries) {
    const url = canonicalUrl(own(item, 'url'));
    if (!url || seenUrls.has(url)) continue;
    let id = own(item, 'id');
    if (!safeId(id) || seenIds.has(id)) id = freshId();
    seenIds.add(id);
    seenUrls.add(url);
    result.push({ id, title: cleanText(own(item, 'title'), new URL(url).host), url, createdAt: timestamp(own(item, 'createdAt')) });
    if (result.length >= MAX_BOOKMARKS) break;
  }
  return result;
}

function sanitizeHistory(entries) {
  if (!Array.isArray(entries)) return [];
  const result = [];
  const seenUrls = new Set();
  const seenIds = new Set();
  // Cap before sorting hostile or accidentally enormous user-provided profiles.
  const candidates = entries.slice(0, MAX_HISTORY * 2).filter(ownObject).sort((a, b) => (Number(b.visitedAt) || 0) - (Number(a.visitedAt) || 0));
  for (const item of candidates) {
    const url = canonicalUrl(own(item, 'url'));
    if (!url || seenUrls.has(url)) continue;
    let id = own(item, 'id');
    if (!safeId(id) || seenIds.has(id)) id = freshId();
    seenIds.add(id);
    seenUrls.add(url);
    result.push({ id, title: cleanText(own(item, 'title'), new URL(url).host), url, visitedAt: timestamp(own(item, 'visitedAt')), visitCount: Math.max(1, Math.min(100000, Math.floor(Number(own(item, 'visitCount')) || 1))) });
    if (result.length >= MAX_HISTORY) break;
  }
  return result;
}

function sanitizeData(value) {
  const data = defaults();
  if (!ownObject(value)) return data;
  data.settings = sanitizeSettings(own(value, 'settings'));
  data.bookmarks = sanitizeBookmarks(own(value, 'bookmarks'));
  data.history = sanitizeHistory(own(value, 'history'));
  const workspaceInput = own(value, 'workspaces');
  if (Array.isArray(workspaceInput)) {
    const seen = new Set();
    const workspaces = [];
    for (const item of workspaceInput.slice(0, 100)) {
      const id = own(item, 'id');
      if (!safeId(id) || seen.has(id)) continue;
      seen.add(id);
      const color = own(item, 'color');
      workspaces.push({ id, name: cleanText(own(item, 'name'), '未命名空间', 40), color: /^#[\da-f]{6}$/i.test(color) ? color : '#287c6b' });
    }
    if (workspaces.length) data.workspaces = workspaces;
    // Collapse the previous duplicate default spaces into one workspace, preserving all tabs.
    if (data.workspaces.length === 2 && data.workspaces.some(w => w.id === 'personal' && w.name === '我的空间') && data.workspaces.some(w => w.id === 'work' && w.name === '工作')) {
      data.workspaces = [{ id: 'personal', name: '工作区', color: '#287c6b' }];
      if (ownObject(own(value, 'session'))) { value.session.activeWorkspaceId = 'personal'; for (const t of (Array.isArray(value.session.tabs) ? value.session.tabs : [])) if (ownObject(t)) t.workspaceId = 'personal'; }
    }
  }
  const workspaceIds = new Set(data.workspaces.map(item => item.id));
  const firstWorkspace = data.workspaces[0].id;
  const session = own(value, 'session');
  const tabs = own(session, 'tabs');
  const seenTabIds = new Set();
  data.session.activeWorkspaceId = workspaceIds.has(own(session, 'activeWorkspaceId')) ? session.activeWorkspaceId : firstWorkspace;
  if (Array.isArray(tabs)) {
    for (const tab of tabs.slice(0, 1000)) {
      let url = own(tab, 'url');
      if (url !== NEW_TAB_URL && url !== 'about:blank') url = canonicalUrl(url);
      if (!url) continue;
      let id = own(tab, 'id');
      if (!safeId(id) || seenTabIds.has(id)) id = freshId();
      seenTabIds.add(id);
      data.session.tabs.push({
        id,
        url,
        title: cleanText(own(tab, 'title'), url === NEW_TAB_URL ? '新标签页' : url),
        workspaceId: workspaceIds.has(own(tab, 'workspaceId')) ? tab.workspaceId : firstWorkspace,
        pinned: own(tab, 'pinned') === true,
        muted: own(tab, 'muted') === true,
      });
    }
  }
  const activeTabId = own(session, 'activeTabId');
  data.session.activeTabId = seenTabIds.has(activeTabId) ? activeTabId : data.session.tabs.find(tab => tab.workspaceId === data.session.activeWorkspaceId)?.id || null;
  const permissions = own(value, 'permissions');
  if (ownObject(permissions)) {
    for (const origin of Object.keys(permissions).slice(0, 2000)) {
      const url = canonicalUrl(origin);
      const permissionMap = own(permissions, origin);
      if (!url || new URL(url).origin !== origin || !ownObject(permissionMap)) continue;
      const accepted = Object.create(null);
      for (const name of Object.keys(permissionMap).slice(0, 50)) {
        if (/^[a-z][a-zA-Z-]{0,63}$/.test(name) && !['constructor', 'prototype'].includes(name) && typeof permissionMap[name] === 'boolean') accepted[name] = permissionMap[name];
      }
      data.permissions[origin] = accepted;
    }
  }
  return data;
}

function decodeHtmlEntities(value) {
  return value.replace(/&(#(?:x[\da-f]+|\d+)|amp|quot|apos|lt|gt|nbsp);/gi, (match, name) => {
    if (name[0] === '#') {
      const hexadecimal = name[1].toLowerCase() === 'x';
      const codepoint = Number.parseInt(name.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10);
      return Number.isFinite(codepoint) && codepoint > 0 && codepoint <= 0x10ffff && !(codepoint >= 0xd800 && codepoint <= 0xdfff)
        ? String.fromCodePoint(codepoint) : '\ufffd';
    }
    return { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' }[name.toLowerCase()] || match;
  });
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function readAttributes(value) {
  const attributes = Object.create(null);
  let index = 0;
  while (index < value.length) {
    while (index < value.length && /[\s/]/.test(value[index])) index += 1;
    const start = index;
    while (index < value.length && !/[\s=<>"'/]/.test(value[index])) index += 1;
    if (index === start) { index += 1; continue; }
    const name = value.slice(start, index).toLowerCase();
    while (/\s/.test(value[index] || '') && index < value.length) index += 1;
    if (value[index] !== '=') continue;
    index += 1;
    while (/\s/.test(value[index] || '') && index < value.length) index += 1;
    const quote = ["'", '"'].includes(value[index]) ? value[index++] : null;
    const valueStart = index;
    if (quote) {
      while (index < value.length && value[index] !== quote) index += 1;
    } else {
      while (index < value.length && !/[\s<>]/.test(value[index])) index += 1;
    }
    if (!Object.hasOwn(attributes, name)) attributes[name] = decodeHtmlEntities(value.slice(valueStart, index));
    if (quote && value[index] === quote) index += 1;
  }
  return attributes;
}

// Parse an inert Netscape bookmark export without evaluating HTML or inserting
// any imported markup into the DOM. Quote-aware scanning is linear in input
// length and also handles '>' inside a quoted attribute.
function parseBookmarkHtml(content) {
  const entries = [];
  let anchor = null;
  let index = 0;
  const finish = () => {
    if (anchor) entries.push({ url: anchor.href, title: decodeHtmlEntities(anchor.title), createdAt: Number(anchor.add_date) * 1000 });
    anchor = null;
  };
  while (index < content.length && entries.length < MAX_BOOKMARKS * 2) {
    const open = content.indexOf('<', index);
    if (open === -1) {
      if (anchor) anchor.title += content.slice(index);
      break;
    }
    if (anchor) anchor.title += content.slice(index, open);
    if (content.startsWith('<!--', open)) {
      const end = content.indexOf('-->', open + 4);
      index = end === -1 ? content.length : end + 3;
      continue;
    }
    let quote = null;
    let end = open + 1;
    for (; end < content.length; end += 1) {
      const char = content[end];
      if (quote) { if (char === quote) quote = null; }
      else if (char === "'" || char === '"') quote = char;
      else if (char === '>') break;
    }
    if (end === content.length) break;
    const token = content.slice(open + 1, end);
    const match = /^\s*(\/?)\s*([a-z][\w:-]*)([\s\S]*)$/i.exec(token);
    if (match && match[2].toLowerCase() === 'a') {
      finish();
      if (!match[1]) {
        const attributes = readAttributes(match[3]);
        anchor = { href: attributes.href, add_date: attributes.add_date, title: '' };
      }
    }
    index = end + 1;
  }
  finish();
  return entries;
}

class Store {
  constructor(directory, { privateMode = false } = {}) {
    if (typeof directory !== 'string' || !directory) throw new TypeError('A profile directory is required.');
    this.directory = path.resolve(directory);
    this.file = path.join(this.directory, 'clarune-state.json');
    this.privateMode = privateMode === true;
    this.data = defaults();
    this.warnings = [];
    this.recoveredFrom = null;
    // An off-the-record profile never touches disk, even on construction.
    if (this.privateMode) return;
    fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    if (!fs.existsSync(this.file)) return;
    try {
      const stats = fs.statSync(this.file);
      if (!stats.isFile() || stats.size > MAX_PROFILE_BYTES) throw new Error('Profile is not a regular file or is too large.');
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!ownObject(raw)) throw new Error('Profile root must be an object.');
      this.data = sanitizeData(raw);
    } catch (error) {
      // Keep the original bytes for recovery instead of silently overwriting.
      const backup = path.join(this.directory, `clarune-state.corrupt-${Date.now()}-${freshId()}.json`);
      try { fs.renameSync(this.file, backup); this.recoveredFrom = backup; }
      catch (backupError) { throw new Error(`Cannot preserve corrupt Clarune profile: ${backupError.message}`, { cause: error }); }
      this.warnings.push('原配置文件损坏，已保留备份并启用默认设置。');
    }
  }

  save() {
    if (this.privateMode) return false;
    const serialized = `${JSON.stringify(this.data, null, 2)}\n`;
    if (Buffer.byteLength(serialized, 'utf8') > MAX_PROFILE_BYTES) throw new Error('Clarune profile exceeds the supported size.');
    const temporary = path.join(this.directory, `.clarune-state-${process.pid}-${freshId()}.tmp`);
    let fileDescriptor;
    try {
      fileDescriptor = fs.openSync(temporary, 'wx', 0o600);
      fs.writeFileSync(fileDescriptor, serialized, 'utf8');
      fs.fsyncSync(fileDescriptor);
      fs.closeSync(fileDescriptor);
      fileDescriptor = undefined;
      fs.renameSync(temporary, this.file);
      // The rename also needs to reach the filesystem journal for durability.
      let directoryDescriptor;
      try {
        directoryDescriptor = fs.openSync(this.directory, 'r');
        fs.fsyncSync(directoryDescriptor);
      } catch { /* Windows and some filesystems do not support directory fsync. */ }
      finally { if (directoryDescriptor !== undefined) fs.closeSync(directoryDescriptor); }
      return true;
    } catch (error) {
      if (fileDescriptor !== undefined) fs.closeSync(fileDescriptor);
      try { fs.unlinkSync(temporary); } catch { /* Nothing remained to clean. */ }
      throw error;
    }
  }

  addHistory(value, title, { bump = true } = {}) {
    if (this.privateMode) return null;
    const url = canonicalUrl(value);
    if (!url) return null;
    const existing = this.data.history.find(item => item.url === url);
    const entry = { id: existing?.id || freshId(), url, title: cleanText(title, new URL(url).host), visitedAt: bump ? Date.now() : (existing?.visitedAt || Date.now()), visitCount: Math.min(100000, (existing?.visitCount || 0) + (bump ? 1 : 0)) };
    this.data.history = [entry, ...this.data.history.filter(item => item.url !== url)].slice(0, MAX_HISTORY);
    return entry;
  }

  toggleBookmark(value, title) {
    const url = canonicalUrl(value);
    if (!url) throw new Error('只能收藏 HTTP 或 HTTPS 网页。');
    const existing = this.data.bookmarks.find(item => item.url === url);
    if (existing) { this.removeBookmark(existing.id); return false; }
    if (this.data.bookmarks.length >= MAX_BOOKMARKS) throw new Error('书签数量已达到上限。');
    this.data.bookmarks.unshift({ id: freshId(), url, title: cleanText(title, new URL(url).host), createdAt: Date.now() });
    return true;
  }

  removeBookmark(id) {
    const before = this.data.bookmarks.length;
    this.data.bookmarks = this.data.bookmarks.filter(item => item.id !== id);
    return this.data.bookmarks.length !== before;
  }

  importBookmarks(content, format) {
    if (typeof content !== 'string') throw new TypeError('书签文件必须是文本。');
    if (Buffer.byteLength(content, 'utf8') > MAX_IMPORT_BYTES) throw new Error('书签文件过大；最多支持 8 MiB。');
    const trimmed = content.replace(/^\uFEFF/, '').trimStart();
    const isJson = /json/i.test(String(format || '')) || (!format && /^[\[{]/.test(trimmed));
    let input;
    if (isJson) {
      try { input = JSON.parse(trimmed); } catch { throw new Error('书签 JSON 文件格式不正确。'); }
      input = Array.isArray(input) ? input : own(input, 'bookmarks');
      if (!Array.isArray(input)) throw new Error('JSON 文件应包含书签数组。');
    } else {
      input = parseBookmarkHtml(trimmed);
    }
    const entries = sanitizeBookmarks(input);
    const seen = new Set(this.data.bookmarks.map(item => item.url));
    let added = 0;
    for (const entry of entries) {
      if (seen.has(entry.url)) continue;
      if (this.data.bookmarks.length >= MAX_BOOKMARKS) break;
      // Imported identifiers cannot alias an existing UI record.
      this.data.bookmarks.push({ ...entry, id: freshId() });
      seen.add(entry.url);
      added += 1;
    }
    return added;
  }

  exportBookmarks() {
    const rows = this.data.bookmarks.filter(item => isWebUrl(item.url)).map(item =>
      `    <DT><A HREF="${escapeHtml(item.url)}" ADD_DATE="${Math.floor(timestamp(item.createdAt) / 1000)}">${escapeHtml(item.title)}</A>`);
    return [
      '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
      '<!-- Clarune bookmark export. Compatible with Firefox and Chromium browsers. -->',
      '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
      '<TITLE>Clarune 书签</TITLE>',
      '<H1>Clarune 书签</H1>',
      '<DL><p>',
      ...rows,
      '</DL><p>',
      '',
    ].join('\n');
  }

  close() {
    if (this.privateMode) {
      this.data = defaults();
      return false;
    }
    return this.save();
  }
}

module.exports = { Store, DEFAULT_SETTINGS, sanitizeSettings, MAX_BOOKMARKS, MAX_HISTORY };
