'use strict';

// Exercise main-process permission and lifecycle boundaries without requiring a
// graphical session. The Electron API is replaced only at the module boundary.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');
const mainFile = path.resolve(__dirname, '../src/main/main.cjs');
const mainRequire = createRequire(mainFile);

function harness() {
  const dialogs = [];
  const electron = {
    app: { setName() {}, setDesktopName() {}, setPath() {}, enableSandbox() {}, getPath: () => '/tmp/clarune-test',
      commandLine: { getSwitchValue: () => '' }, requestSingleInstanceLock: () => false, quit() {} },
    protocol: { registerSchemesAsPrivileged() {} },
    ipcMain: { handle() {}, on() {} },
    dialog: { showMessageBox: async (_window, options) => { dialogs.push(options); return { response: 1 }; } },
    nativeTheme: {},
  };
  const localRequire = name => name === 'electron' ? electron : mainRequire(name);
  localRequire.resolve = mainRequire.resolve;
  const context = { require: localRequire, __dirname: path.dirname(mainFile), console, process, setTimeout, clearTimeout, setInterval, clearInterval, URL };
  vm.runInNewContext(fs.readFileSync(mainFile, 'utf8') + '\nglobalThis.exposed={BrowserController,configureSession,webOwners,controllers};', context, { filename: mainFile });
  return { ...context.exposed, electron, dialogs };
}

function fakeContents(url = 'https://original.example/') {
  const wc = new EventEmitter();
  wc.id = 1; wc.url = url; wc.destroyed = false;
  wc.isDestroyed = () => wc.destroyed;
  wc.getURL = () => wc.url;
  wc.isCurrentlyAudible = () => false;
  wc.isLoading = () => false;
  wc.executeJavaScriptInIsolatedWorld = async () => false;
  wc.close = options => { wc.closeOptions = options; wc.destroyed = true; wc.emit('destroyed'); };
  wc.loadURL = async value => { wc.requestedUrl = value; };
  return wc;
}

function controller(h, wc = fakeContents()) {
  const c = Object.create(h.BrowserController.prototype);
  const tab = { id: 'tab-one', view: { webContents: wc }, url: wc.getURL(), title: 'Original', workspaceId: 'personal', navigationEpoch: 0, pinned: false, error: null };
  Object.assign(c, { tabs: [tab], closedTabs: [], activeTabId: tab.id, activeWorkspaceId: 'personal', splitTabId: null, closed: false, privateMode: false, closeInProgress: false,
    store: { data: { settings: {}, permissions: Object.create(null), workspaces: [{ id: 'personal' }, { id: 'work' }] } },
    win: { contentView: { removeChildView() {} }, isDestroyed: () => false },
    arrange() {}, emit() {}, persist() {}, command() {}, resetFind() {},
  });
  return { c, tab, wc };
}

test('permission checks never reuse a generic media grant for camera or microphone', async () => {
  const h = harness();
  const { c, tab, wc } = controller(h);
  c.store.data.permissions['https://original.example'] = { media: true, notifications: true };
  h.webOwners.set(wc.id, { controller: c, tab });
  const ses = new EventEmitter();
  Object.assign(ses, { getUserAgent: () => 'Electron/45.0.0', setUserAgent() {}, setSpellCheckerLanguages() {}, setDevicePermissionHandler() {}, setDisplayMediaRequestHandler() {},
    setPermissionCheckHandler(fn) { this.check = fn; }, setPermissionRequestHandler(fn) { this.request = fn; }, webRequest: { onBeforeRequest() {} } });
  h.configureSession(ses);
  assert.equal(ses.check(wc, 'media', 'https://original.example', { mediaType: 'audio' }), false);
  assert.equal(ses.check(wc, 'media', 'https://original.example', { mediaType: 'video' }), false);
  assert.equal(ses.check(wc, 'notifications', 'https://original.example', {}), true);
  assert.equal(ses.check(wc, 'notifications', 'https://other.example', {}), false);
  assert.equal(ses.check(wc, 'notifications', 'https://original.example', { embeddingOrigin: 'https://other.example' }), false);
  delete c.store.data.permissions['https://original.example'].media;
  const grants = [];
  await ses.request(wc, 'media', value => grants.push(value), { requestingUrl: wc.url, mediaTypes: ['audio'] });
  await ses.request(wc, 'media', value => grants.push(value), { requestingUrl: wc.url, mediaTypes: ['video'] });
  assert.deepEqual(grants, [true, true]);
  assert.equal(h.dialogs.length, 2);
  assert.match(h.dialogs[0].message, /麦克风/);
  assert.match(h.dialogs[1].message, /摄像头/);
  assert.equal(c.store.data.permissions['https://original.example'].media, undefined);
});

test('media permission reply is rejected if the document navigated while dialog was open', async () => {
  const h = harness();
  const { c, tab, wc } = controller(h);
  h.webOwners.set(wc.id, { controller: c, tab });
  let answer;
  h.electron.dialog.showMessageBox = () => new Promise(resolve => { answer = resolve; });
  const ses = new EventEmitter();
  Object.assign(ses, { getUserAgent: () => '', setUserAgent() {}, setSpellCheckerLanguages() {}, setDevicePermissionHandler() {}, setDisplayMediaRequestHandler() {},
    setPermissionCheckHandler() {}, setPermissionRequestHandler(fn) { this.request = fn; }, webRequest: { onBeforeRequest() {} } });
  h.configureSession(ses);
  let grant;
  const pending = ses.request(wc, 'media', value => { grant = value; }, { requestingUrl: wc.url, mediaTypes: ['audio'] });
  tab.navigationEpoch += 1; // A reload at the same URL is still a different document.
  answer({ response: 1 });
  await pending;
  assert.equal(grant, false);
});

test('requested navigation does not overwrite committed address before the document changes', async () => {
  const h = harness();
  const { c, tab, wc } = controller(h);
  await c.navigate('https://destination.example/');
  assert.equal(wc.requestedUrl, 'https://destination.example/');
  assert.equal(tab.pendingUrl, 'https://destination.example/');
  assert.equal(tab.url, 'https://original.example/');
});

test('tab close honors native beforeunload and retains a tab when close is refused', async () => {
  const h = harness();
  const { c, tab, wc } = controller(h);
  wc.close = options => { wc.closeOptions = options; queueMicrotask(() => tab.closeAttempt.finish(false)); };
  await c.closeTab(tab.id);
  assert.equal(wc.closeOptions.waitForBeforeUnload, true);
  assert.equal(c.tabs.length, 1);
  assert.equal(tab.view.webContents, wc);
  assert.equal(c.closedTabs.length, 0);
});

test('sleep rechecks focus after asynchronous document inspection', async () => {
  const h = harness();
  const { c, tab, wc } = controller(h);
  c.activeTabId = 'other-tab';
  let inspect;
  wc.executeJavaScriptInIsolatedWorld = () => new Promise(resolve => { inspect = resolve; });
  const pending = c.suspend(tab.id, true);
  c.activeTabId = tab.id;
  inspect(false);
  assert.equal(await pending, false);
  assert.equal(wc.destroyed, false);
});

test('dirty-form approval is discarded after a navigation race', async () => {
  const h = harness();
  const { c, tab, wc } = controller(h);
  wc.executeJavaScriptInIsolatedWorld = async () => true;
  let answer;
  h.electron.dialog.showMessageBox = () => new Promise(resolve => { answer = resolve; });
  const pending = c.confirmDiscard(tab);
  await new Promise(resolve => setImmediate(resolve));
  wc.url = 'https://different.example/'; tab.navigationEpoch += 1;
  answer({ response: 1 });
  assert.equal(await pending, false);
  assert.equal(tab.discardApproval, null);
});

test('workspace deletion migrates all windows sharing the normal store', async () => {
  const h = harness();
  const { c } = controller(h);
  c.tabs[0].workspaceId = 'work'; c.activeWorkspaceId = 'work';
  const { c: second } = controller(h, fakeContents('https://second.example/'));
  second.store = c.store; second.tabs[0].workspaceId = 'work'; second.activeWorkspaceId = 'work';
  second.closedTabs = [{ url: 'https://closed.example/', workspaceId: 'work' }];
  const { c: privateWindow } = controller(h);
  privateWindow.privateMode = true; privateWindow.tabs[0].workspaceId = 'work';
  h.controllers.set(1, c); h.controllers.set(2, second); h.controllers.set(3, privateWindow);
  await c.action('workspace:delete', { id: 'work' });
  assert.equal(c.tabs[0].workspaceId, 'personal');
  assert.equal(second.tabs[0].workspaceId, 'personal');
  assert.equal(second.closedTabs[0].workspaceId, 'personal');
  assert.equal(second.activeWorkspaceId, 'personal');
  assert.equal(privateWindow.tabs[0].workspaceId, 'work');
});
