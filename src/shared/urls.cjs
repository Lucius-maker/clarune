'use strict';

const { isIP } = require('node:net');

const NEW_TAB_URL = 'clarune://newtab';
const SEARCH_ENGINES = Object.freeze({
  duckduckgo: 'https://duckduckgo.com/?q=',
  bing: 'https://www.bing.com/search?q=',
  google: 'https://www.google.com/search?q=',
  baidu: 'https://www.baidu.com/s?wd=',
});
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;
const MAX_INPUT_LENGTH = 32768;

function parseWebUrl(value) {
  if (typeof value !== 'string' || value.length > MAX_INPUT_LENGTH || CONTROL.test(value) || value.includes('\\')) return null;
  if (!/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) return null;
    // URL.host canonicalizes IDNs to ASCII. Do not allow whitespace in a host.
    if (/\s/u.test(url.hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

function isWebUrl(value) {
  return parseWebUrl(value) !== null;
}

function isAllowedNavigation(value) {
  return value === 'about:blank' || isWebUrl(value);
}

function isLoopback(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^127\./.test(host);
}

function normalizeInput(input, settings = {}) {
  if (typeof input !== 'string') throw new TypeError('地址必须是文本。');
  if (input.length > MAX_INPUT_LENGTH) throw new Error('地址或搜索内容过长。');
  const value = input.trim();
  if (!value || value === NEW_TAB_URL || value === `${NEW_TAB_URL}/`) return NEW_TAB_URL;
  if (value === 'about:blank') return value;
  if (CONTROL.test(value)) throw new Error('地址中包含不可见的控制字符。');
  if (/^https?:/i.test(value)) {
    const parsed = parseWebUrl(value);
    if (!parsed) throw new Error('这个网址无效。请输入完整的 http:// 或 https:// 地址。');
    return parsed.href;
  }

  // A host:port input is not a URI scheme. Recognize it before rejecting
  // explicit non-web protocols such as javascript:, data:, file: and shell:.
  const hostPort = /^(?:localhost|[^\s/:?#]+\.[^\s/:?#]+|\[[0-9a-f:.]+\]):\d{1,5}(?:[/?#]|$)/i.test(value);
  const localHostPort = /^[^\s/:?#]+\.localhost:\d{1,5}(?:[/?#]|$)/i.test(value);
  const bareIpv6 = isIP(value) === 6;
  if (/^[a-z][a-z\d+.-]*:/i.test(value) && !hostPort && !localHostPort && !bareIpv6) {
    throw new Error('仅支持 HTTP 和 HTTPS 网页地址；已阻止其他协议。');
  }

  if (!/\s/u.test(value) && !value.includes('\\')) {
    const candidate = value.startsWith('//') ? value.slice(2) : value;
    let parsed = parseWebUrl(`https://${candidate}`);
    // Bare IPv6 without brackets is accepted only if it is an unambiguous IP.
    if (!parsed && isIP(candidate) === 6) parsed = parseWebUrl(`https://[${candidate}]`);
    if (parsed) {
      const host = parsed.hostname;
      const authority = candidate.split(/[/?#]/, 1)[0];
      // WHATWG URL accepts legacy numeric addresses ("123" -> 0.0.0.123),
      // but a plain number in the omnibox should remain a search query.
      const isHost = authority.includes('.') || host === 'localhost' || authority.startsWith('[') || bareIpv6;
      if (isHost && !candidate.includes('@')) {
        if (isLoopback(host) || settings.httpsFirst === false) parsed.protocol = 'http:';
        return parsed.href;
      }
    }
  }

  const engine = Object.hasOwn(SEARCH_ENGINES, settings.searchEngine) ? settings.searchEngine : 'duckduckgo';
  return SEARCH_ENGINES[engine] + encodeURIComponent(value);
}

function displayHost(value) {
  if (value === NEW_TAB_URL) return '新标签页';
  if (value === 'about:blank') return '空白页';
  const parsed = parseWebUrl(value);
  // Punycode deliberately remains visible, avoiding deceptive Unicode domains.
  return parsed ? parsed.host : '';
}

module.exports = {
  NEW_TAB_URL,
  SEARCH_ENGINES,
  normalizeInput,
  isWebUrl,
  isAllowedNavigation,
  displayHost,
};
