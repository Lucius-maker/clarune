'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { normalizeInput, isWebUrl, isAllowedNavigation, displayHost, NEW_TAB_URL } = require('../src/shared/urls.cjs');
const { Store, MAX_HISTORY } = require('../src/main/store.cjs');
const { shouldBlock, stripTrackingParams } = require('../src/main/privacy.cjs');

function temporaryProfile(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clarune-core-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('omnibox distinguishes searches, domains, IDN, and explicit HTTP', () => {
  assert.equal(normalizeInput('  '), NEW_TAB_URL);
  assert.equal(normalizeInput('example.org/path?q=你好'), 'https://example.org/path?q=%E4%BD%A0%E5%A5%BD');
  assert.equal(normalizeInput('https://example.org/a b'), 'https://example.org/a%20b');
  assert.equal(normalizeInput('http://example.org', { httpsFirst: true }), 'http://example.org/');
  assert.equal(normalizeInput('example.org', { httpsFirst: false }), 'http://example.org/');
  assert.equal(normalizeInput('例子.测试'), 'https://xn--fsqu00a.xn--0zwm56d/');
  assert.equal(displayHost('https://例子.测试/path'), 'xn--fsqu00a.xn--0zwm56d');
  assert.equal(normalizeInput('how & why? #你好', { searchEngine: 'bing' }), 'https://www.bing.com/search?q=how%20%26%20why%3F%20%23%E4%BD%A0%E5%A5%BD');
  assert.equal(normalizeInput('123'), 'https://duckduckgo.com/?q=123');
  assert.equal(normalizeInput('hello', { searchEngine: '__proto__' }), 'https://duckduckgo.com/?q=hello');
});

test('local development URLs, ports and IPv6 survive normalization', () => {
  assert.equal(normalizeInput('localhost:8080/test'), 'http://localhost:8080/test');
  assert.equal(normalizeInput('app.localhost:3000'), 'http://app.localhost:3000/');
  assert.equal(normalizeInput('127.0.0.1:8000'), 'http://127.0.0.1:8000/');
  assert.equal(normalizeInput('[::1]:8787'), 'http://[::1]:8787/');
  assert.equal(normalizeInput('::1'), 'http://[::1]/');
  assert.equal(normalizeInput('fd00::1'), 'https://[fd00::1]/');
  assert.equal(normalizeInput('example.org:8443/a'), 'https://example.org:8443/a');
});

test('navigation rejects executable, local, credential and deceptive URLs', () => {
  for (const value of [
    'javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,test',
    'file:///etc/passwd', 'shell:open', 'mailto:user@example.org', 'devtools://devtools',
    'clarune://settings', 'https://user:password@example.org/', 'https://example.org\\@evil.test/',
    'https://exam\nple.org/', 'https://safe.test/\u202eevil', 'https:example.org',
  ]) {
    assert.equal(isWebUrl(value), false, value);
    assert.throws(() => normalizeInput(value), undefined, value);
    assert.equal(isAllowedNavigation(value), false, value);
  }
  assert.equal(isAllowedNavigation('about:blank'), true);
  assert.equal(isAllowedNavigation('https://example.org/path'), true);
  assert.equal(isAllowedNavigation(NEW_TAB_URL), false);
  assert.equal(isWebUrl('https://example.org.evil.test'), true); // Still a valid web host, never a privileged origin.
  assert.throws(() => normalizeInput({ toString: () => 'https://example.org' }));
  assert.throws(() => normalizeInput('a'.repeat(32769)));
});

test('profile writes are atomic, private, and load canonical validated records', t => {
  const directory = temporaryProfile(t);
  const store = new Store(directory);
  store.toggleBookmark('https://EXAMPLE.org', '<b>Study</b>');
  store.addHistory('https://example.org/a', 'Old');
  store.addHistory('https://example.org/a', 'New');
  store.data.settings.sleepMinutes = 0;
  store.data.session = {
    activeWorkspaceId: 'work', activeTabId: 'tab1',
    tabs: [{ id: 'tab1', title: 'Example', url: 'https://example.org/', workspaceId: 'work', pinned: true, muted: false }],
  };
  assert.equal(store.save(), true);
  assert.equal(fs.statSync(store.file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(directory), ['clarune-state.json']);
  const restored = new Store(directory);
  assert.equal(restored.data.bookmarks[0].url, 'https://example.org/');
  assert.equal(restored.data.bookmarks[0].title, '<b>Study</b>');
  assert.equal(restored.data.history.length, 1);
  assert.equal(restored.data.history[0].title, 'New');
  assert.equal(restored.data.settings.sleepMinutes, 0);
  assert.equal(restored.data.session.activeTabId, 'tab1');
  assert.equal(restored.data.session.tabs[0].pinned, true);
});

test('off-the-record store never reads or writes profile bytes or history', t => {
  const directory = temporaryProfile(t);
  const ordinary = new Store(directory);
  ordinary.toggleBookmark('https://example.org/', 'Normal');
  ordinary.save();
  const originalBytes = fs.readFileSync(ordinary.file);
  const incognito = new Store(directory, { privateMode: true });
  assert.equal(incognito.data.bookmarks.length, 0);
  assert.equal(incognito.addHistory('https://secret.example/', 'Secret'), null);
  incognito.toggleBookmark('https://secret.example/', 'Secret');
  assert.equal(incognito.save(), false);
  assert.equal(incognito.close(), false);
  assert.equal(incognito.data.history.length, 0);
  assert.equal(incognito.data.bookmarks.length, 0);
  assert.deepEqual(fs.readFileSync(ordinary.file), originalBytes);
  const nonexistent = path.join(directory, 'private-only');
  new Store(nonexistent, { privateMode: true }).close();
  assert.equal(fs.existsSync(nonexistent), false);
});

test('corrupt profile is preserved byte-for-byte before default recovery', t => {
  const directory = temporaryProfile(t);
  const corrupt = '{"bookmarks": [ unfinished';
  fs.writeFileSync(path.join(directory, 'clarune-state.json'), corrupt);
  const store = new Store(directory);
  assert.ok(store.recoveredFrom);
  assert.equal(fs.readFileSync(store.recoveredFrom, 'utf8'), corrupt);
  assert.equal(store.warnings.length, 1);
  assert.equal(store.data.bookmarks.length, 0);
  store.save();
  assert.equal(JSON.parse(fs.readFileSync(store.file, 'utf8')).settings.theme, 'system');
  assert.equal(fs.readFileSync(store.recoveredFrom, 'utf8'), corrupt);
});

test('untrusted saved profile cannot inject prototypes, privileged URLs or invalid settings', t => {
  const directory = temporaryProfile(t);
  const raw = JSON.parse('{"__proto__":{"polluted":true},"settings":{"theme":"injected","sleepMinutes":-50,"__proto__":{"polluted":true}},"bookmarks":[{"id":"__proto__","url":"javascript:alert(1)"},{"id":"safe","url":"https://example.org/","title":"Safe"}],"session":{"activeTabId":"bad","tabs":[{"id":"bad","url":"file:///etc/passwd"},{"id":"good","url":"https://example.org/","workspaceId":"missing"}]},"permissions":{"__proto__":{"polluted":true},"https://example.org":{"notifications":true,"__proto__":true,"constructor":true}}}');
  fs.writeFileSync(path.join(directory, 'clarune-state.json'), JSON.stringify(raw));
  const store = new Store(directory);
  assert.equal({}.polluted, undefined);
  assert.equal(store.data.settings.theme, 'system');
  assert.equal(store.data.settings.sleepMinutes, 15);
  assert.equal(Object.hasOwn(store.data, '__proto__'), false);
  assert.equal(store.data.bookmarks.length, 1);
  assert.equal(store.data.session.tabs.length, 1);
  assert.equal(store.data.session.activeTabId, 'good');
  assert.equal(store.data.session.tabs[0].workspaceId, 'personal');
  assert.equal(store.data.permissions['https://example.org'].notifications, true);
  assert.equal(Object.hasOwn(store.data.permissions, '__proto__'), false);
  assert.equal(Object.hasOwn(store.data.permissions['https://example.org'], 'constructor'), false);
});

test('Netscape import decodes inert text, rejects unsafe hrefs, and deduplicates', t => {
  const store = new Store(temporaryProfile(t));
  const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
  <!-- <A HREF="https://ignored.test/">Ignore</A> -->
  <DL><p>
  <DT><A HREF="https://example.org/a?q=1&amp;x=2" ADD_DATE="1700000000">Research &amp; <B>reading</B></A>
  <DT><a href='https://example.org/a?q=1&amp;x=2'>Duplicate</a>
  <DT><A HREF="java&#x73;cript:alert(1)">Bad script</A>
  <DT><A HREF="file:///etc/passwd">Bad file</A>
  <DT><A HREF="https://example.org/b?x=>">&lt;img src=x onerror=alert(1)&gt;</A>
  <DT><A HREF=https://other.example/>Unquoted</A>
  </DL><p>`;
  assert.equal(store.importBookmarks(html, 'html'), 3);
  assert.equal(store.data.bookmarks[0].title, 'Research & reading');
  assert.equal(store.data.bookmarks[0].url, 'https://example.org/a?q=1&x=2');
  assert.equal(store.data.bookmarks[0].createdAt, 1700000000000);
  assert.equal(store.data.bookmarks[1].title, '<img src=x onerror=alert(1)>');
  assert.equal(store.importBookmarks(html, 'html'), 0);
  const exported = store.exportBookmarks();
  assert.match(exported, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(exported, /<img/);
  assert.match(exported, /q=1&amp;x=2/);
  const other = new Store(path.join(temporaryProfile(t), 'roundtrip'));
  assert.equal(other.importBookmarks(exported, 'html'), 3);
  assert.deepEqual(other.data.bookmarks.map(({ url, title }) => ({ url, title })), store.data.bookmarks.map(({ url, title }) => ({ url, title })));
});

test('JSON bookmark imports reject malformed structure and protect record identities', t => {
  const store = new Store(temporaryProfile(t));
  store.toggleBookmark('https://first.example/', 'First');
  const id = store.data.bookmarks[0].id;
  assert.equal(store.importBookmarks(JSON.stringify({ bookmarks: [
    { id, url: 'https://second.example/', title: 'Second' },
    { id: '__proto__', url: 'javascript:alert(1)', title: 'Bad' },
    { url: 'https://second.example/', title: 'Duplicate' },
  ] }), 'json'), 1);
  assert.equal(new Set(store.data.bookmarks.map(item => item.id)).size, 2);
  assert.throws(() => store.importBookmarks('not json', 'json'));
  assert.throws(() => store.importBookmarks('{}', 'json'));
  assert.throws(() => store.importBookmarks('a'.repeat(8 * 1024 * 1024 + 1), 'html'));
  assert.throws(() => store.toggleBookmark('data:text/html,x', 'Bad'));
  assert.equal(store.addHistory('clarune://newtab', 'New tab'), null);
});

test('history is bounded and repeated visits retain one stable record', t => {
  const store = new Store(temporaryProfile(t));
  store.data.history = Array.from({ length: MAX_HISTORY }, (_, index) => ({ id: `h${index}`, url: `https://example.org/${index}`, title: `Page ${index}`, visitedAt: index + 1 }));
  store.addHistory('https://example.org/new', 'New');
  assert.equal(store.data.history.length, MAX_HISTORY);
  const first = store.addHistory('https://example.org/10', 'Again');
  const second = store.addHistory('https://example.org/10', 'Again twice');
  assert.equal(first.id, 'h10');
  assert.equal(second.id, first.id);
  assert.equal(store.data.history.filter(item => item.url === 'https://example.org/10').length, 1);
});

test('tracker boundaries do not confuse lookalike suffixes with tracked domains', () => {
  assert.equal(shouldBlock('https://stats.google-analytics.com/g/collect', 'https://example.org/'), true);
  assert.equal(shouldBlock('https://stats.google-analytics.com/g/collect', 'https://google-analytics.com/'), false);
  assert.equal(shouldBlock('https://google-analytics.com.evil.test/', 'https://example.org/'), false);
  assert.equal(shouldBlock('https://notgoogle-analytics.com/', 'https://example.org/'), false);
  assert.equal(shouldBlock('https://google-analytics.com/', 'https://example.org/', false), false);
  assert.equal(shouldBlock('https://google-analytics.com/', ''), false);
  assert.equal(shouldBlock('data:text/html,a', 'https://example.org/'), false);
  assert.equal(shouldBlock('https://example.org/ordinary.js', 'https://example.org/'), false);
  assert.equal(shouldBlock('https://doubleclick.net/x', 'https://doubleclick.net.evil.test'), true);
});

test('optional URL cleanup only removes known tracking parameters and retains fragments', () => {
  assert.equal(stripTrackingParams('https://example.org/a?q=one&utm_source=x&fbclid=y#section'), 'https://example.org/a?q=one#section');
  assert.equal(stripTrackingParams('https://example.org/?token=keep&ref=keep'), 'https://example.org/?token=keep&ref=keep');
  assert.equal(stripTrackingParams('about:blank'), 'about:blank');
});


test("repeat visits increase a site's frequency without duplicating its history row", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clarune-frequency-'));
  try {
    const store = new Store(directory);
    store.addHistory('https://example.com/', 'Example');
    const first = store.data.history[0];
    store.addHistory('https://example.com/', 'Example updated', { bump: false });
    assert.equal(store.data.history[0].visitCount, 1);
    assert.equal(store.data.history[0].title, 'Example updated');
    store.addHistory('https://example.com/', 'Example');
    assert.equal(store.data.history.length, 1);
    assert.equal(store.data.history[0].visitCount, 2);
    assert.equal(store.data.history[0].id, first.id);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
