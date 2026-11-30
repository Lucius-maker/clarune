'use strict';

// A small, auditable built-in denylist for third-party telemetry and advertising
// endpoints. This is not a full filter-list engine or a promise of complete
// tracking prevention. Rules never download or execute third-party code.
const TRACKER_DOMAINS = Object.freeze([
  'doubleclick.net',
  'google-analytics.com',
  'googletagservices.com',
  'googlesyndication.com',
  'googleadservices.com',
  'analytics.google.com',
  'adservice.google.com',
  'scorecardresearch.com',
  'quantserve.com',
  'quantcount.com',
  'adsrvr.org',
  'adnxs.com',
  'criteo.com',
  'criteo.net',
  'hotjar.com',
  'hotjar.io',
  'mouseflow.com',
  'clarity.ms',
  'bat.bing.com',
  'connect.facebook.net',
  'pixel.facebook.com',
  'analytics.tiktok.com',
  'analytics.twitter.com',
  'static.ads-twitter.com',
  'snap.licdn.com',
  'px.ads.linkedin.com',
  'outbrain.com',
  'taboola.com',
]);

function hostname(value) {
  try {
    const parsed = new URL(value);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.hostname.toLowerCase().replace(/\.$/, '') : null;
  } catch { return null; }
}

function belongsTo(host, domain) {
  return host === domain || host.endsWith(`.${domain}`);
}

function shouldBlock(url, firstPartyUrl, enabled = true) {
  if (!enabled) return false;
  const host = hostname(url);
  const firstParty = hostname(firstPartyUrl);
  // Do not block top-level navigation or requests without a known document.
  if (!host || !firstParty) return false;
  const rule = TRACKER_DOMAINS.find(domain => belongsTo(host, domain));
  if (!rule) return false;
  // Site ownership is tested against this exact tracked domain, not a naive
  // last-two-label split (which breaks public suffixes such as co.uk).
  return !belongsTo(firstParty, rule);
}

function stripTrackingParams(value) {
  try {
    const parsed = new URL(value);
    if (!['https:', 'http:'].includes(parsed.protocol)) return value;
    for (const name of [...parsed.searchParams.keys()]) {
      if (/^utm_/i.test(name) || /^(?:fbclid|gclid|dclid|msclkid|mc_cid|mc_eid)$/i.test(name)) parsed.searchParams.delete(name);
    }
    return parsed.href;
  } catch { return value; }
}

module.exports = { TRACKER_DOMAINS, shouldBlock, stripTrackingParams };
