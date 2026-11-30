'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { UI_URL, CSP, trustedSender, layoutBounds, settingsPatch, uiAsset, safeFilename } = require('../src/main/security.cjs');

test('IPC accepts only the exact trusted main-frame WebContents identity', () => {
  const frame = { url: UI_URL };
  const contents = { isDestroyed: () => false, mainFrame: frame };
  const event = { sender: contents, senderFrame: frame };
  assert.equal(trustedSender(event, contents), true);
  assert.equal(trustedSender({ sender: { ...contents }, senderFrame: frame }, contents), false);
  assert.equal(trustedSender({ sender: contents, senderFrame: { url: UI_URL } }, contents), false);
  assert.equal(trustedSender({ sender: contents, senderFrame: null }, contents), false);
  assert.equal(trustedSender(event, { ...contents, isDestroyed: () => true }), false);
  for (const url of ['https://evil.example/', 'clarune-ui://evil/index.html', 'clarune-ui://app/index.html?untrusted=1', 'clarune-ui://app/index.html#other', 'file:///index.html', 'about:blank']) {
    frame.url = url;
    assert.equal(trustedSender(event, contents), false, url);
  }
  assert.equal(trustedSender(null, contents), false);
});

test('layout messages cannot place native web surfaces outside the window', () => {
  assert.deepEqual(layoutBounds({ x: -20, y: 100.7, width: 10000, height: 10000, hidden: false }, 1200, 800),
    { x: 0, y: 101, width: 1200, height: 699, hidden: false });
  assert.deepEqual(layoutBounds({ x: 1300, y: 900, width: 300, height: 400 }, 1200, 800),
    { x: 1200, y: 800, width: 0, height: 0, hidden: true });
  assert.equal(layoutBounds({ x: 0, y: 0, width: Infinity, height: 200 }, 1200, 800), null);
  assert.equal(layoutBounds({ x: '0', y: 0, width: 100, height: 100 }, 1200, 800), null);
  assert.equal(layoutBounds({ x: 0, y: NaN, width: 100, height: 100 }, 1200, 800), null);
  assert.equal(layoutBounds(null, 1200, 800), null);
  assert.equal(layoutBounds({ x: 0, y: 0, width: 100, height: 100, hidden: 0 }, 1200, 800).hidden, true);
});

test('settings IPC rejects type confusion and excludes prototype/unknown properties', () => {
  assert.deepEqual(settingsPatch({ theme: 'dark', searchEngine: 'bing', restoreSession: false, sleepMinutes: 0 }),
    { theme: 'dark', searchEngine: 'bing', restoreSession: false, sleepMinutes: 0 });
  for (const invalid of [null, [], 'light', { theme: 'unknown' }, { searchEngine: 'javascript' }, { blockTrackers: 'false' }, { httpsFirst: 1 }, { sleepMinutes: -1 }, { sleepMinutes: 241 }, { sleepMinutes: 1.5 }]) {
    assert.throws(() => settingsPatch(invalid));
  }
  const hostile = JSON.parse('{"__proto__":{"polluted":true},"constructor":{},"preload":"/evil.js","nodeIntegration":true,"theme":"light"}');
  assert.deepEqual(settingsPatch(hostile), { theme: 'light' });
  assert.equal({}.polluted, undefined);
  assert.deepEqual(settingsPatch(Object.create({ theme: 'dark', sleepMinutes: 60 })), {});
});

test('v0.2 layout and translation settings accept only supported values', () => {
  assert.deepEqual(settingsPatch({ tabLayout: 'top', translateTarget: 'ja' }), { tabLayout: 'top', translateTarget: 'ja' });
  for (const invalid of [{ tabLayout: 'bottom' }, { translateTarget: 'xx-evil' }]) assert.throws(() => settingsPatch(invalid));
});

test('custom UI protocol resolves only approved asset types below its roots', () => {
  const renderer = '/opt/clarune/src/renderer';
  const assets = '/opt/clarune/assets';
  assert.equal(uiAsset(UI_URL, renderer, assets), path.join(renderer, 'index.html'));
  assert.equal(uiAsset('clarune-ui://app/assets/icon.svg', renderer, assets), path.join(assets, 'icon.svg'));
  assert.equal(uiAsset('clarune-ui://app/styles/theme.css', renderer, assets), path.join(renderer, 'styles/theme.css'));
  for (const url of [
    'https://app/index.html', 'clarune-ui://evil/index.html', 'clarune-ui://user:secret@app/index.html',
    'clarune-ui://app:42/index.html', 'clarune-ui://app/assets/%2e%2e%2fsecret.js',
    'clarune-ui://app/%2fetc/passwd', 'clarune-ui://app/assets/%2foutside.js',
    'clarune-ui://app/assets/%5c..%5csecret.js', 'clarune-ui://app/%00.html',
    'clarune-ui://app/%E0%A4%A', 'clarune-ui://app/main.cjs', 'clarune-ui://app/profile.json',
    'clarune-ui://app/private.sqlite',
  ]) assert.equal(uiAsset(url, renderer, assets), null, url);
  // WHATWG normalization can collapse a literal dot-segment before inspection;
  // the result still stays in the renderer root and never accesses main code.
  const normalized = uiAsset('clarune-ui://app/assets/../index.html', renderer, assets);
  assert.equal(normalized, path.join(renderer, 'index.html'));
  assert.match(CSP, /default-src 'none'/);
  assert.match(CSP, /script-src 'self'/);
  assert.match(CSP, /frame-src 'none'/);
  assert.doesNotMatch(CSP, /unsafe-eval/);
});

test('download filenames are plain basenames with bounded length', () => {
  assert.equal(safeFilename('../../etc/passwd'), 'passwd');
  assert.equal(safeFilename('C:\\Users\\name\\report.pdf'), 'report.pdf');
  assert.equal(safeFilename('x\0y\nz?.txt'), 'x_y_z_.txt');
  assert.equal(safeFilename(''), 'download');
  assert.equal(safeFilename('..'), 'download');
  assert.equal(safeFilename('a'.repeat(1000)).length, 180);
  assert.equal(safeFilename('论 文.pdf'), '论 文.pdf');
});
