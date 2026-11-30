'use strict';

const { app, BrowserWindow, WebContentsView, ipcMain, session, protocol, Menu, dialog, shell, clipboard, nativeTheme, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Store } = require('./store.cjs');
const { safeFavicon } = require('../shared/favicons.cjs');
const { normalizeInput, isWebUrl, isAllowedNavigation, displayHost } = require('../shared/urls.cjs');
const { shouldBlock } = require('./privacy.cjs');
const { UI_URL, CSP, trustedSender, layoutBounds, settingsPatch, uiAsset, safeFilename } = require('./security.cjs');

app.setName('Clarune');
app.setDesktopName('clarune.desktop');
const profileArg = app.commandLine.getSwitchValue('user-data-dir');
app.setPath('userData', profileArg ? path.resolve(profileArg) : path.join(app.getPath('appData'), 'Clarune'));
// All production renderers run with Chromium's OS sandbox. Never disable it to make a release start.
app.enableSandbox();
protocol.registerSchemesAsPrivileged([{ scheme: 'clarune-ui', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } }]);

const NEWTAB = 'clarune://newtab';
const controllers = new Map();
const webOwners = new Map();
const configuredSessions = new WeakSet();
const activeDownloads = new Map();
const normalDownloads = [];
const MAX_TABS = 100;
let normalStore;
let quitting = false;
let readableCode;
const id = () => crypto.randomUUID();
const short = (s, n = 500) => String(s ?? '').slice(0, n);
const webOrigin = url => { try { return isWebUrl(url) ? new URL(url).origin : ''; } catch { return ''; } };
const getFocusedController = () => controllers.get(BrowserWindow.getFocusedWindow()?.id) || [...controllers.values()][0];
const errorText = e => short(e?.message || e || '操作未完成', 500);
const translationCache = new Map();
const TRANSLATE_LANGS = new Set(['zh-CN','zh-TW','en','ja','ko','fr','de','es','ru']);
async function translateText(text, target) {
  const input = short(text, 4200);
  if (!input.trim()) return input;
  const key = `${target}\n${input}`;
  if (translationCache.has(key)) return translationCache.get(key);
  const url = new URL('https://translate.googleapis.com/translate_a/single');
  url.searchParams.set('client','gtx'); url.searchParams.set('sl','auto');
  url.searchParams.set('tl',target); url.searchParams.set('dt','t');
  const body = new URLSearchParams({q:input}).toString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  let primaryError;
  try {
    const response = await fetch(url, { method:'POST', body, signal:controller.signal, headers:{'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8','User-Agent':'Mozilla/5.0 Clarune/0.4'} });
    if (!response.ok) throw new Error(`Google 翻译返回 HTTP ${response.status}`);
    const data = await response.json();
    const translated = Array.isArray(data?.[0]) ? data[0].map(part => Array.isArray(part) ? part[0] || '' : '').join('') : '';
    if (!translated.trim()) throw new Error('Google 翻译没有返回译文');
    if (translationCache.size > 1800) translationCache.clear(); translationCache.set(key, translated); return translated;
  } catch (e) { primaryError = e; } finally { clearTimeout(timer); }
  // Fallback provider: smaller requests avoid Google endpoint stalls on some networks.
  const fallback = new AbortController(); const fallbackTimer = setTimeout(() => fallback.abort(), 7000);
  try {
    if (input.length > 480) throw new Error('文本过长，需拆分后翻译');
    const pair = `autodetect|${target}`; const fallbackUrl = new URL('https://api.mymemory.translated.net/get');
    fallbackUrl.searchParams.set('q', input); fallbackUrl.searchParams.set('langpair', pair);
    const response = await fetch(fallbackUrl, {signal:fallback.signal, headers:{'Accept':'application/json','User-Agent':'Clarune/0.4'}});
    if (!response.ok) throw new Error(`备用翻译服务返回 HTTP ${response.status}`);
    const data = await response.json(); const translated = String(data?.responseData?.translatedText || '');
    if (!translated.trim() || data?.responseStatus >= 400) throw new Error('备用翻译服务没有返回译文');
    translationCache.set(key, translated); return translated;
  } catch (e) {
    if (e?.name === 'AbortError') throw new Error('翻译服务超时：主服务与备用服务均未及时响应');
    if (String(e?.message||'').includes('fetch failed')) throw new Error('无法连接翻译服务。请检查网络或代理；也可稍后重试。');
    throw new Error(`${primaryError?.name === 'AbortError' ? '主翻译服务超时' : '主翻译服务不可用'}；备用服务失败：${errorText(e)}`);
  } finally { clearTimeout(fallbackTimer); }
}
async function translateBatch(texts, target) {
  const marker = 'QZXCLARUNESEGMENTQXZ';
  if (texts.length === 1) return [await translateText(texts[0], target)];
  const combined = texts.join(`\n${marker}\n`);
  try {
    const translated = await translateText(combined, target);
    const parts = translated.split(marker).map(v => v.replace(/^\s*\n|\n\s*$/g, '').trim());
    if (parts.length === texts.length && parts.every((v,i) => v && (texts[i].length < 24 || v.length > 1))) return parts;
  } catch {}
  // Some providers rewrite separators; fall back to individual strings only for that batch.
  return Promise.all(texts.map(t => translateText(t, target)));
}
async function translatePage(webContents, target) {
  const extracted = await webContents.executeJavaScript(`(() => {
    if (window.__claruneTranslationNodes) {
      for (const item of window.__claruneTranslationNodes) if (item.node?.isConnected) item.node.nodeValue = item.original;
      const count = window.__claruneTranslationNodes.length; delete window.__claruneTranslationNodes;
      return { restore:true, count };
    }
    const skip = 'SCRIPT,STYLE,NOSCRIPT,SVG,CANVAS,TEXTAREA,INPUT,SELECT,OPTION,CODE,PRE,KBD,SAMP,IFRAME,VIDEO,AUDIO';
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    const nodes=[]; let node,total=0;
    while ((node=walker.nextNode()) && nodes.length < 420 && total < 48000) {
      const parent=node.parentElement, raw=node.nodeValue || '', text=raw.trim();
      if (!parent || parent.closest(skip) || parent.isContentEditable || text.length < 2 || /^[\\d\\W_]+$/.test(text)) continue;
      const style=getComputedStyle(parent);
      if(style.display==='none'||style.visibility==='hidden'||Number(style.opacity)===0) continue;
      nodes.push({node,original:raw,text}); total+=text.length;
    }
    if (!nodes.length) return {restore:false,nodes:[]};
    window.__claruneTranslationNodes=nodes;
    return {restore:false,nodes:nodes.map((item,index)=>({index,text:item.text}))};
  })()`);
  if (extracted?.restore) return {restored:true,count:extracted.count};
  const nodes=extracted?.nodes||[];
  if(!nodes.length) throw new Error('当前网页没有找到可翻译的正文文字');
  const groups=[]; let group=[],chars=0;
  for(const node of nodes){const cost=node.text.length+16;if(group.length&&(group.length>=6||chars+cost>1400)){groups.push(group);group=[];chars=0;}group.push(node);chars+=cost;}
  if(group.length)groups.push(group);
  const results=new Array(nodes.length);let cursor=0,completed=0,firstError=null;
  async function worker(){while(true){const index=cursor++;if(index>=groups.length)return;const batch=groups[index];try{const values=await translateBatch(batch.map(x=>x.text),target);values.forEach((value,j)=>{if(typeof value==='string'&&value.trim()){results[batch[j].index]=value;completed++;}});}catch(error){firstError ||= error;}}}
  await Promise.all(Array.from({length:4},worker));
  const payload=JSON.stringify(results);
  const applied=await webContents.executeJavaScript(`(() => { const saved=window.__claruneTranslationNodes||[]; const values=${payload}; let count=0; for(let i=0;i<saved.length;i++){const item=saved[i],value=values[i];if(item.node?.isConnected&&typeof value==='string'&&value.trim()){item.node.nodeValue=item.original.replace(item.original.trim(),value);count++;}} return count; })()`);
  if(!applied) { delete window.__claruneTranslationNodes; throw firstError || new Error('翻译服务没有返回可用译文'); }
  return {restored:false,count:applied,partial:applied<nodes.length,failed:nodes.length-applied};
}

const vaultPath = () => path.join(app.getPath('userData'), 'password-vault.bin');
function readPasswordVault() {
  try { if (!safeStorage.isEncryptionAvailable()) return []; const bytes=fs.readFileSync(vaultPath()); return JSON.parse(safeStorage.decryptString(bytes)).filter(x=>x&&typeof x.origin==='string'&&typeof x.username==='string'&&typeof x.password==='string').slice(0,1000); } catch { return []; }
}
function writePasswordVault(items) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('系统密钥环不可用，Clarune 不会以明文保存密码。');
  const file=vaultPath(), temp=file+'.tmp'; fs.writeFileSync(temp,safeStorage.encryptString(JSON.stringify(items.slice(0,1000))),{mode:0o600}); fs.renameSync(temp,file);
}
async function maybeOfferAutofill(controller, tab, wc) {
  if (controller.privateMode || !safeStorage.isEncryptionAvailable() || !isWebUrl(wc.getURL())) return;
  const origin=webOrigin(wc.getURL()); if(new URL(wc.getURL()).protocol!=='https:') return; const saved=readPasswordVault().filter(x=>x.origin===origin);
  if (!saved.length || wc.isDestroyed()) return;
  const choice=await dialog.showMessageBox(controller.win,{type:'question',title:'Clarune 密码管理器',message:`已保存 ${origin} 的登录信息。要填入用户名和密码吗？`,buttons:['填入','暂不'],defaultId:0,cancelId:1,noLink:true});
  if(choice.response!==0||wc.isDestroyed()||webOrigin(wc.getURL())!==origin)return;
  wc.send('clarune:fill-credentials',saved.map(({username,password})=>({username,password})));
}
ipcMain.on('clarune:login-form-detected', async event => {
  const owner = webOwners.get(event.sender.id);
  if (!owner || owner.controller.closed || owner.controller.privateMode || event.sender.isDestroyed()) return;
  const wc = event.sender;
  await maybeOfferAutofill(owner.controller, owner.tab, wc);
});

ipcMain.on('clarune:credential-submit', async (event, data) => {
  const owner=webOwners.get(event.sender.id); if(!owner||owner.controller.closed||owner.controller.privateMode||event.sender.isDestroyed())return;
  const wc=event.sender; const origin=webOrigin(wc.getURL()); if(!origin||new URL(wc.getURL()).protocol!=='https:'||!safeStorage.isEncryptionAvailable())return;
  const username=short(data?.username,320), password=short(data?.password,2048); if(!password)return;
  const answer=await dialog.showMessageBox(owner.controller.win,{type:'question',title:'保存密码？',message:`是否在 Clarune 密码管理器中保存 ${origin} 的登录信息？`,detail:username?`用户名：${username}`:'检测到登录密码',buttons:['保存','不保存'],defaultId:0,cancelId:1,noLink:true});
  if(answer.response!==0||wc.isDestroyed()||webOrigin(wc.getURL())!==origin)return;
  try { const items=readPasswordVault().filter(x=>!(x.origin===origin&&x.username===username));items.unshift({origin,username,password,savedAt:Date.now()});writePasswordVault(items);owner.controller.command('toast',{message:'密码已加密保存。'}); }
  catch(e){owner.controller.command('toast',{message:errorText(e),error:true});}
});

function bounded(promise, milliseconds = 2500) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('网页暂时没有响应')), milliseconds); })]).finally(() => clearTimeout(timer));
}

function normalBroadcast() {
  for (const c of controllers.values()) if (!c.privateMode) c.emit();
}

function configureSession(ses) {
  if (configuredSessions.has(ses)) return;
  configuredSessions.add(ses);
  ses.setUserAgent(ses.getUserAgent().replace(/Electron\/[^ ]+\s?/g, '').replace(/clarune\/[^ ]+\s?/gi, ''));
  ses.setSpellCheckerLanguages(['en-US']);
  ses.setDevicePermissionHandler(() => false);
  ses.setDisplayMediaRequestHandler((_request, callback) => callback({}));

  ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details = {}) => {
    const owner = wc && webOwners.get(wc.id);
    if (!owner || owner.controller.closed || wc.isDestroyed() || !isWebUrl(requestingOrigin) || webOrigin(requestingOrigin) !== webOrigin(wc.getURL())) return false;
    const origin = webOrigin(requestingOrigin);
    if (details.securityOrigin && webOrigin(details.securityOrigin) !== origin) return false;
    if (details.embeddingOrigin && webOrigin(details.embeddingOrigin) !== origin) return false;
    // getUserMedia permissions are per request. An audio grant must never turn
    // into a camera grant through a generic persisted "media" flag.
    if (permission === 'media') return false;
    if (permission === 'fullscreen') return origin === webOrigin(wc.getURL());
    return owner.controller.store.data.permissions?.[origin]?.[permission] === true;
  });
  ses.setPermissionRequestHandler(async (wc, permission, callback, details = {}) => {
    const owned = wc && webOwners.get(wc.id);
    const allowedTypes = new Set(['media','geolocation','notifications','clipboard-read','clipboard-sanitized-write','fullscreen']);
    if (!owned || !allowedTypes.has(permission)) return callback(false);
    const c = owned.controller;
    const origin = webOrigin(details.requestingUrl || wc.getURL());
    if (!origin || c.closed || c.closeInProgress || origin !== webOrigin(wc.getURL())) return callback(false);
    if (permission === 'fullscreen') return callback(true);
    if (permission !== 'media' && c.store.data.permissions?.[origin]?.[permission] === true) return callback(true);
    if (c.permissionPending) return callback(false);
    c.permissionPending = true;
    const mediaTypes = Array.isArray(details.mediaTypes) ? details.mediaTypes : [];
    const mediaName = mediaTypes.includes('video') && mediaTypes.includes('audio') ? '使用摄像头和麦克风' : mediaTypes.includes('video') ? '使用摄像头' : mediaTypes.includes('audio') ? '使用麦克风' : '使用摄像头或麦克风';
    const names = { media:mediaName, geolocation:'访问您的位置', notifications:'发送通知', 'clipboard-read':'读取剪贴板', 'clipboard-sanitized-write':'写入剪贴板' };
    const permissionDocument = wc.getURL();
    const permissionEpoch = owned.tab.navigationEpoch;
    try {
      const result = await dialog.showMessageBox(c.win, { type:'question', title:'Clarune · 网站权限',
        message: `${origin}\n请求${names[permission] || permission}`, detail:permission === 'media' ? '仅允许这一次媒体请求。以后请求摄像头或麦克风时会再次询问。' : '仅应向您信任的网站授权。授权在本次浏览器运行期间有效；可在设置中撤销。',
        buttons:['拒绝','允许'], defaultId:0, cancelId:0, noLink:true });
      const grant = result.response === 1 && !c.closed && !c.closeInProgress && !wc.isDestroyed() && webOwners.get(wc.id) === owned && wc.getURL() === permissionDocument && owned.tab.navigationEpoch === permissionEpoch;
      if (grant && permission !== 'media') {
        c.store.data.permissions[origin] ||= Object.create(null);
        c.store.data.permissions[origin][permission] = true;
      }
      callback(grant);
    } catch { callback(false); }
    finally { c.permissionPending = false; }
  });

  ses.webRequest.onBeforeRequest((details, callback) => {
    const owner = webOwners.get(details.webContentsId);
    if (!owner) return callback({ cancel: false });
    const { controller:c, tab } = owner;
    const blocked = details.resourceType !== 'mainFrame' && shouldBlock(details.url, tab.url, c.store.data.settings.blockTrackers);
    if (blocked) { tab.blockedCount++; c.blockedTotal++; c.queueEmit(); }
    callback({ cancel: blocked });
  });

  ses.on('will-download', (event, item, wc) => {
    const owner = wc && webOwners.get(wc.id);
    if (!owner || owner.controller.closed || owner.controller.closeInProgress) { event.preventDefault(); return; }
    const c = owner.controller;
    const record = { id:id(), filename:safeFilename(item.getFilename()), receivedBytes:0,
      totalBytes:item.getTotalBytes(), state:'progressing', savePath:'', startedAt:Date.now() };
    item.setSaveDialogOptions({ title:'Clarune · 保存下载', defaultPath:path.join(app.getPath('downloads'), record.filename) });
    c.downloads.unshift(record);
    activeDownloads.set(record.id, {item,record,controller:c});
    c.command('toast', {message:`开始下载：${record.filename}`});
    item.on('updated', (_ev, state) => {
      record.state = item.isPaused() ? 'paused' : state;
      record.receivedBytes = item.getReceivedBytes(); record.totalBytes = item.getTotalBytes(); record.savePath = item.getSavePath();
      if (!c.closed) c.queueEmit();
    });
    item.once('done', (_ev, state) => {
      record.state = state; record.savePath = item.getSavePath(); record.receivedBytes = item.getReceivedBytes();
      activeDownloads.delete(record.id);
      if (!c.closed) { c.emit(); if (state === 'completed') c.command('toast',{message:`已下载：${record.filename}`}); }
    });
    c.emit();
  });
}

class BrowserController {
  constructor({privateMode = false, urls = [], restore = false} = {}) {
    this.privateMode = privateMode;
    this.store = privateMode ? new Store(app.getPath('userData'), {privateMode:true}) : normalStore;
    if (privateMode) this.store.data.settings = {...normalStore.data.settings};
    this.store.data.permissions ||= Object.create(null);
    this.ses = session.fromPartition(privateMode ? `private-${id()}` : 'persist:clarune-web', {cache:!privateMode});
    configureSession(this.ses);
    this.tabs = []; this.closedTabs = []; this.splitTabId = null; this.splitLeftId = null; this.activeTabId = null;
    this.activeWorkspaceId = this.store.data.workspaces[0].id;
    this.blockedTotal = 0; this.reader = null; this.find = {active:false,query:'',matches:0,activeMatch:0};
    this.downloads = privateMode ? [] : normalDownloads;
    this.layout = {x:248,y:88,width:1020,height:720,hidden:true};
    this.closed = false; this.permissionPending = false; this.closingConfirmed = false; this.closeInProgress = false;
    this.windowId = id();
    const uiSession = session.fromPartition(`clarune-ui-${this.windowId}`, {cache:true});
    this.uiSession = uiSession;
    uiSession.setPermissionRequestHandler((_wc,_p,cb) => cb(false));
    uiSession.setPermissionCheckHandler(() => false);
    uiSession.protocol.handle('clarune-ui', request => {
      const file = uiAsset(request.url, path.join(__dirname,'../renderer'), path.join(__dirname,'../../assets'));
      if (!file || !fs.existsSync(file)) return new Response('Not found',{status:404});
      const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.ttf':'font/ttf'};
      return new Response(fs.readFileSync(file), {headers:{'Content-Type':types[path.extname(file)],'Content-Security-Policy':CSP,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'}});
    });
    this.win = new BrowserWindow({ width:1380,height:900,minWidth:900,minHeight:620,
      title:privateMode ? 'Clarune · 隐私窗口' : 'Clarune', frame:false, backgroundColor:'#f4f3ed',
      show:false, icon:path.join(__dirname,'../../assets/icon.png'),
      webPreferences:{ session:uiSession, preload:path.join(__dirname,'preload.cjs'), sandbox:true,
        contextIsolation:true, nodeIntegration:false, nodeIntegrationInSubFrames:false, webSecurity:true, webviewTag:false, spellcheck:false }
    });
    controllers.set(this.win.id, this);
    this.win.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    this.win.webContents.on('will-navigate', event => event.preventDefault());
    this.win.webContents.on('will-attach-webview', event => event.preventDefault());
    this.win.webContents.on('before-input-event',(event,input)=>this.handleKey(event,input));
    this.win.webContents.on('did-finish-load',()=>this.emit());
    this.win.on('resize',()=>this.arrange());
    this.win.on('maximize',()=>this.emit()); this.win.on('unmaximize',()=>this.emit());
    this.win.on('close', event => this.onClose(event));
    this.win.on('closed',()=>this.dispose());
    this.win.once('ready-to-show',()=>{this.win.show();this.win.focus();});
    this.win.loadURL(UI_URL).catch(e=>console.error('Clarune UI:',e.message));
    if (restore && this.store.data.settings.restoreSession && this.store.data.session?.tabs?.length) {
      const saved = this.store.data.session;
      this.activeWorkspaceId = this.store.data.workspaces.some(w=>w.id===saved.activeWorkspaceId) ? saved.activeWorkspaceId : this.activeWorkspaceId;
      for (const t of saved.tabs.slice(0,MAX_TABS)) this.createTab(t.url,{...t,activate:false,lazy:true});
      this.activeTabId = this.tabs.find(t=>t.id===saved.activeTabId)?.id || this.tabs.find(t=>t.workspaceId===this.activeWorkspaceId)?.id || this.tabs[0]?.id;
      const selected = this.getTab();
      if (selected) { this.activeWorkspaceId=selected.workspaceId; this.ensureView(selected); }
    }
    if (!this.tabs.length) this.createTab(NEWTAB);
    for (const url of urls.filter(isWebUrl)) this.createTab(url);
    this.idleTimer = setInterval(()=>this.sleepIdleTabs(),60000); this.idleTimer.unref();
  }

  getTab(tabId = this.activeTabId) { return this.tabs.find(t=>t.id===tabId); }
  getContents() { const t=this.getTab(); return t?.view?.webContents; }
  command(type,payload={}) { if(!this.closed&&!this.win.webContents.isDestroyed()) this.win.webContents.send('clarune:command',{type,payload}); }
  queueEmit() { if (!this.emitTimer) this.emitTimer=setTimeout(()=>{this.emitTimer=null;this.emit();},150); }
  emit() { if(!this.closed&&!this.win.webContents.isDestroyed()) this.win.webContents.send('clarune:state',this.state()); }
  state() {
    return {version:app.getVersion(),platform:process.platform,private:this.privateMode,maximized:this.win.isMaximized(),activeWorkspaceId:this.activeWorkspaceId,
      activeTabId:this.activeTabId,splitTabId:this.splitTabId,tabs:this.tabs.map(t=>{
        const wc=t.view?.webContents;
        return {id:t.id,title:t.title,url:t.url,workspaceId:t.workspaceId,pinned:t.pinned,muted:t.muted,audible:wc&&!wc.isDestroyed()?wc.isCurrentlyAudible():false,
          favicon:t.favicon || '',loading:t.loading,suspended:t.suspended,canGoBack:wc&&!wc.isDestroyed()?wc.navigationHistory.canGoBack():false,
          canGoForward:wc&&!wc.isDestroyed()?wc.navigationHistory.canGoForward():false,zoom:t.zoom,blockedCount:t.blockedCount,error:t.error};
      }),workspaces:this.store.data.workspaces,bookmarks:this.store.data.bookmarks,history:this.store.data.history.slice(0,1000),
      downloads:this.downloads,settings:{...this.store.data.settings,resolvedTheme:nativeTheme.shouldUseDarkColors?'dark':'light'},
      stats:{blockedTotal:this.blockedTotal,tabsSleeping:this.tabs.filter(t=>t.suspended).length},find:this.find,reader:this.reader};
  }
  persist() {
    if(this.privateMode||this.closed) return;
    clearTimeout(this.saveTimer);
    this.saveTimer=setTimeout(()=>{this.saveTimer=null;this.saveSession();},400);
  }
  saveSession() {
    if(this.privateMode) return;
    this.store.data.session={tabs:this.tabs.map(t=>({id:t.id,title:t.title,url:t.url,workspaceId:t.workspaceId,pinned:t.pinned,muted:t.muted})),activeTabId:this.activeTabId,activeWorkspaceId:this.activeWorkspaceId};
    // Grants intentionally last only for this process. Store no web permission grants on disk.
    const permissions=this.store.data.permissions; this.store.data.permissions=Object.create(null);
    try { this.store.save(); return true; }
    catch (error) { console.error('Clarune profile save:', errorText(error)); this.command('toast',{message:'浏览数据暂未保存：'+errorText(error)}); return false; }
    finally { this.store.data.permissions=permissions; }
  }

  createTab(url=NEWTAB, options={}) {
    if(url==='about:blank')url=NEWTAB;
    if(this.tabs.length>=MAX_TABS) throw new Error('标签页已达到 100 个，请先关闭一些标签。');
    if(url!==NEWTAB&&!isWebUrl(url)) throw new Error('仅支持 HTTP、HTTPS 网页。');
    const tab={id:options.id||id(),title:short(options.title||'新标签页'),url,workspaceId:options.workspaceId||this.activeWorkspaceId,
      pinned:!!options.pinned,muted:!!options.muted,zoom:1,loading:false,suspended:!!options.lazy&&url!==NEWTAB,
      favicon:'',blockedCount:0,error:null,view:null,lastActive:Date.now(),popupTimes:[],navigationEpoch:0,pendingUrl:null};
    if(this.tabs.some(t=>t.id===tab.id)) tab.id=id();
    if(!this.store.data.workspaces.some(w=>w.id===tab.workspaceId)) tab.workspaceId=this.activeWorkspaceId;
    this.tabs.push(tab);
    if(options.activate!==false) {this.resetFind();this.activeTabId=tab.id;this.activeWorkspaceId=tab.workspaceId;this.reader=null;this.splitTabId=null;this.splitLeftId=null;}
    if(!options.lazy) this.ensureView(tab);
    this.arrange();this.emit();this.persist();return tab;
  }

  ensureView(tab) {
    if(tab.view||tab.url===NEWTAB||this.closed) return;
    const view=new WebContentsView({webPreferences:{session:this.ses,sandbox:true,nodeIntegration:false,contextIsolation:true,
      nodeIntegrationInSubFrames:false,nodeIntegrationInWorker:false,webSecurity:true,allowRunningInsecureContent:false,webviewTag:false,
      preload:path.join(__dirname,'web-preload.cjs'),spellcheck:true,plugins:false,autoplayPolicy:'document-user-activation-required',safeDialogs:true,safeDialogsMessage:'此网页反复请求显示对话框。'}});
    tab.view=view;tab.suspended=false;tab.loading=true;const wc=view.webContents;
    const current=()=>!this.closed&&tab.view===view&&this.tabs.includes(tab)&&!wc.isDestroyed();
    // Autofill is offered only after the isolated page preload identifies a visible login form.
    const committed=()=>{
      if(!current())return;
      const url=wc.getURL();
      if(isAllowedNavigation(url)){tab.url=url;tab.title=short(wc.getTitle()||(url==='about:blank'?'空白页':displayHost(url)));}
      tab.pendingUrl=null;
    };
    webOwners.set(wc.id,{controller:this,tab});
    this.win.contentView.addChildView(view); view.setVisible(false);view.setBackgroundColor('#ffffff');wc.setAudioMuted(tab.muted);
    wc.on('will-attach-webview',event=>event.preventDefault());
    wc.on('will-navigate',(event,url)=>{if(!isAllowedNavigation(url)) event.preventDefault();});
    wc.on('will-redirect',(event,url)=>{if(!isAllowedNavigation(url)) event.preventDefault();});
    wc.setWindowOpenHandler(details=>{
      if(current()&&!this.closeInProgress&&isWebUrl(details.url)) {
        const now=Date.now(); tab.popupTimes=tab.popupTimes.filter(t=>now-t<10000);
        if(tab.popupTimes.length<6 && this.tabs.length<MAX_TABS){tab.popupTimes.push(now);this.createTab(details.url,{activate:details.disposition!=='background-tab'});}
      }
      return {action:'deny'};
    });
    wc.on('did-start-loading',()=>{if(current()){tab.loading=true;this.queueEmit();}});
    wc.on('did-stop-loading',()=>{if(current()){tab.loading=false;if(!tab.error)committed();this.updateTab(tab);}});
    wc.on('did-start-navigation',(_event,url,_inPlace,isMainFrame)=>{
      if(current()&&isMainFrame&&isAllowedNavigation(url)){if(! _inPlace) tab.favicon='';tab.navigationEpoch++;tab.discardApproval=null;tab.pendingUrl=url;tab.error=null;if(this.reader?.tabId===tab.id)this.reader=null;this.queueEmit();}
    });
    wc.on('did-navigate',(_event,url)=>{
      if(!current())return;
      if(isAllowedNavigation(url)){tab.url=url;tab.pendingUrl=null;tab.error=null;tab.title=short(wc.getTitle()||(url==='about:blank'?'空白页':displayHost(url)));this.addHistory(tab);}
      this.updateTab(tab);
    });
    wc.on('did-navigate-in-page',(_event,url,isMainFrame)=>{if(current()&&isMainFrame&&isWebUrl(url)){tab.url=url;tab.pendingUrl=null;this.addHistory(tab);this.updateTab(tab);}});
    wc.on('page-favicon-updated', (_event, favicons) => {
      if (!current()) return;
      const favicon = (Array.isArray(favicons) ? favicons : []).map(safeFavicon).find(Boolean) || '';
      if (favicon && tab.favicon !== favicon) { tab.favicon = favicon; this.queueEmit(); }
    });
    wc.on('page-title-updated',(_event,title)=>{if(current()){tab.title=short(title||displayHost(tab.url));this.addHistory(tab);this.updateTab(tab);}});
    wc.on('did-fail-load',(_event,code,description,url,isMainFrame)=>{
      if(!current()||!isMainFrame)return;
      if(code===-3){committed();this.queueEmit();return;}
      tab.loading=false;tab.pendingUrl=null;if(isWebUrl(url))tab.url=url;tab.error={code,description:short(description),url:short(url,4096)};this.arrange();this.emit();
    });
    wc.on('render-process-gone',(_event,details)=>{if(current()){tab.loading=false;tab.error={code:'renderer',description:`网页进程已结束（${details.reason}），请重新加载。`,url:tab.url};this.arrange();this.emit();}});
    wc.on('found-in-page',(_event,result)=>{if(current()&&this.activeTabId===tab.id){this.find={...this.find,matches:result.matches,activeMatch:result.activeMatchOrdinal};this.emit();}});
    wc.on('before-input-event',(event,input)=>this.handleKey(event,input));
    wc.on('context-menu',(_event,params)=>this.contextMenu(tab,params));
    wc.on('media-started-playing',()=>this.emit()); wc.on('media-paused',()=>this.emit());
    wc.on('enter-html-full-screen',()=>{this.htmlFullscreen=tab.id;this.arrange();});
    wc.on('leave-html-full-screen',()=>{this.htmlFullscreen=null;this.arrange();});
    wc.on('will-prevent-unload',event=>{
      if(!current())return;
      const attempt=tab.closeAttempt;
      if(attempt?.automatic){attempt.finish(false);return;}
      if(attempt?.approved&&this.sameDocument(tab,attempt.token)){event.preventDefault();return;}
      const response=dialog.showMessageBoxSync(this.win,{type:'warning',buttons:['留在页面','离开页面'],defaultId:0,cancelId:0,message:'此页面可能有尚未保存的内容。'});
      if(response===1)event.preventDefault();else{attempt?.finish(false);committed();this.queueEmit();}
    });
    wc.on('focus',()=>{
      if(!current())return;
      this.focusedTabId=tab.id;
      tab.lastActive=Date.now();
      if(this.splitTabId===tab.id){const previous=this.activeTabId;this.resetFind();this.activeTabId=tab.id;this.splitTabId=previous;this.updateTab(tab);this.emit();this.persist();}
    });
    wc.on('destroyed',()=>{
      webOwners.delete(wc.id);
      if(tab.view===view){tab.view=null;tab.loading=false;tab.suspended=tab.url!==NEWTAB;try{if(!this.win.isDestroyed())this.win.contentView.removeChildView(view);}catch{}this.queueEmit();}
    });
    wc.loadURL(tab.url).catch(()=>{});
  }

  updateTab(tab){if(this.closed||!this.tabs.includes(tab))return; if(tab.id===this.activeTabId)this.win.setTitle(`${tab.title} — Clarune${this.privateMode?' · 隐私':''}`);this.arrange();this.queueEmit();this.persist();}
  addHistory(tab){if(this.privateMode||tab.error||!isWebUrl(tab.url))return;const changed=tab.lastHistoryUrl!==tab.url;tab.lastHistoryUrl=tab.url;this.store.addHistory(tab.url,tab.title,{bump:changed});}
  activate(tabId){const tab=this.getTab(tabId);if(!tab)throw new Error('标签页不存在');this.resetFind();if(tab.id!==this.activeTabId){this.splitTabId=null;this.splitLeftId=null;}this.activeTabId=tab.id;this.activeWorkspaceId=tab.workspaceId;this.reader=null;tab.lastActive=Date.now();this.ensureView(tab);this.arrange();this.emit();this.persist();}

  arrange(){
    if(this.closed||this.win.isDestroyed())return;
    const [w,h]=this.win.getContentSize();const b=layoutBounds(this.layout,w,h)||{x:0,y:0,width:0,height:0,hidden:true};
    const a=this.getTab();const other=this.getTab(this.splitTabId);
    const canSplit=other&&a&&isWebUrl(a.url)&&isWebUrl(other.url)&&!a.error&&!other.error;
    const leftId=canSplit&&[a.id,other.id].includes(this.splitLeftId)?this.splitLeftId:a?.id;
    for(const t of this.tabs){
      if(!t.view)continue;
      if(this.htmlFullscreen){const visible=t.id===this.htmlFullscreen;t.view.setVisible(visible);if(visible)t.view.setBounds({x:0,y:0,width:w,height:h});continue;}
      const visible=!b.hidden&&!this.reader&&!t.error&&b.width>0&&b.height>0&&(t.id===this.activeTabId||(canSplit&&t.id===this.splitTabId));
      t.view.setVisible(!!visible);
      if(visible){const half=Math.max(0,Math.floor((b.width-8)/2));t.view.setBounds(canSplit?{x:t.id===leftId?b.x:b.x+half+8,y:b.y,width:t.id===leftId?half:Math.max(0,b.width-half-8),height:b.height}:{x:b.x,y:b.y,width:b.width,height:b.height});}
    }
  }

  async navigate(input,tabId=this.activeTabId){
    const tab=this.getTab(tabId);if(!tab)throw new Error('标签页不存在');
    let url=normalizeInput(input,this.store.data.settings);
    if(url==='about:blank')url=NEWTAB;
    const token=this.documentToken(tab);
    if(url===NEWTAB){if(!await this.confirmDiscard(tab)||!this.sameDocument(tab,token)||!await this.closeView(tab))return;}
    if(this.closed||!this.tabs.includes(tab))return;
    this.reader=null;this.resetFind();tab.error=null;tab.blockedCount=0;
    if(url===NEWTAB){tab.url=NEWTAB;tab.pendingUrl=null;tab.title='新标签页';tab.loading=false;tab.suspended=false;}
    else if(tab.view){tab.pendingUrl=url;tab.loading=true;tab.view.webContents.loadURL(url).catch(()=>{});}
    else{tab.url=url;this.ensureView(tab);}
    this.arrange();this.emit();this.persist();
  }

  releaseView(tab){
    if(!tab.view)return;const view=tab.view;const wc=view.webContents;tab.view=null;
    tab.closeAttempt?.finish(false);tab.discardApproval=null;
    webOwners.delete(wc.id);try{this.win.contentView.removeChildView(view);}catch{}
    if(!wc.isDestroyed())wc.close({waitForBeforeUnload:false});
  }

  documentToken(tab){
    const view=tab?.view;
    return {view,url:view&&!view.webContents.isDestroyed()?view.webContents.getURL():tab?.url,epoch:tab?.navigationEpoch};
  }
  sameDocument(tab,token){
    if(this.closed||!this.tabs.includes(tab)||tab.view!==token.view||tab.navigationEpoch!==token.epoch)return false;
    return token.view?!token.view.webContents.isDestroyed()&&token.view.webContents.getURL()===token.url:tab.url===token.url;
  }

  async confirmDiscard(tab){
    if(!tab?.view||tab.error)return true;
    const token=this.documentToken(tab);tab.discardApproval=null;
    let dirty=false,unresponsive=false;
    try{
      dirty=await bounded(token.view.webContents.executeJavaScriptInIsolatedWorld(1002,[{code:`Array.from(document.querySelectorAll('input,textarea,select')).some(e=>{if(['hidden','button','submit','reset','image'].includes(e.type))return false;if(e.type==='file')return e.files.length>0;if(e.type==='checkbox'||e.type==='radio')return e.checked!==e.defaultChecked;if(e.tagName==='SELECT'){const clone=e.cloneNode(true),form=document.createElement('form');form.append(clone);HTMLFormElement.prototype.reset.call(form);return Array.from(e.options).some((o,i)=>o.selected!==clone.options[i].selected);}return e.value!==e.defaultValue;})||Array.from(document.querySelectorAll('[contenteditable]:not([contenteditable="false"])')).some(e=>e.textContent.trim().length>0)`}]));
    }catch{unresponsive=true;}
    if(!this.sameDocument(tab,token))return false;
    if(!dirty&&!unresponsive)return true;
    try{
      const r=await dialog.showMessageBox(this.win,{type:'question',message:unresponsive?'网页暂时没有响应，仍要关闭吗？':'此标签可能有尚未保存的输入，仍要关闭或休眠吗？',detail:short(tab.title,120),buttons:['保留页面','继续'],defaultId:0,cancelId:0});
      if(r.response!==1||!this.sameDocument(tab,token))return false;
      tab.discardApproval={...token,force:unresponsive};return true;
    }catch{return false;}
  }

  closeView(tab,{automatic=false}={}){
    if(!tab.view)return Promise.resolve(true);
    if(tab.closeAttempt)return tab.closeAttempt.promise;
    const token=this.documentToken(tab),view=tab.view,wc=view.webContents;
    const approval=tab.discardApproval;
    const approved=!!approval&&this.sameDocument(tab,approval);
    if(wc.isDestroyed()||tab.error||(approved&&approval.force)){this.releaseView(tab);tab.suspended=tab.url!==NEWTAB;return Promise.resolve(true);}
    const attempt={token,automatic,approved,promise:null,finish:null};
    attempt.promise=new Promise(resolve=>{
      let done=false,timer;
      const destroyed=()=>attempt.finish(true);
      attempt.finish=success=>{
        if(done)return;done=true;clearTimeout(timer);wc.removeListener('destroyed',destroyed);
        if(tab.closeAttempt===attempt)tab.closeAttempt=null;
        tab.discardApproval=null;
        if(success&&tab.view===view){tab.view=null;tab.loading=false;tab.suspended=tab.url!==NEWTAB;webOwners.delete(wc.id);try{this.win.contentView.removeChildView(view);}catch{}}
        resolve(success);
      };
      tab.closeAttempt=attempt;
      wc.once('destroyed',destroyed);
      timer=setTimeout(()=>{attempt.finish(false);if(!automatic)this.command('toast',{message:'网页尚未响应关闭请求，请稍后重试。'});},3000);
      try{wc.close({waitForBeforeUnload:true});}catch{attempt.finish(false);}
    });
    return attempt.promise;
  }

  async closeTab(tabId){
    const tab=this.getTab(tabId);if(!tab)return;const token=this.documentToken(tab);
    if(!await this.confirmDiscard(tab)||!this.sameDocument(tab,token)||!await this.closeView(tab)||this.closed||!this.tabs.includes(tab))return;
    if(!this.privateMode)this.closedTabs.unshift({url:tab.url,title:tab.title,workspaceId:tab.workspaceId});this.closedTabs=this.closedTabs.slice(0,20);
    this.tabs=this.tabs.filter(t=>t.id!==tabId);
    if(this.splitTabId===tabId){this.splitTabId=null;this.splitLeftId=null;}
    if(this.activeTabId===tabId){const next=this.tabs.find(t=>t.workspaceId===this.activeWorkspaceId);if(next)this.activate(next.id);else this.createTab(NEWTAB);}
    this.arrange();this.emit();this.persist();
  }
  async suspend(tabId,automatic=false){
    const t=this.getTab(tabId);if(!t||!t.view||t.id===this.activeTabId||t.id===this.splitTabId||t.pinned||t.view.webContents.isCurrentlyAudible())return false;
    if(t.view.webContents.isLoading())return false;
    const token=this.documentToken(t);
    if(automatic){
      try{const hasForm=await bounded(t.view.webContents.executeJavaScriptInIsolatedWorld(1002,[{code:`!!document.querySelector('input:not([type=hidden]),textarea,select,[contenteditable],video,audio')`}]));if(hasForm)return false;}catch{return false;}
    }else if(!await this.confirmDiscard(t))return false;
    if(!this.sameDocument(t,token)||t.id===this.activeTabId||t.id===this.splitTabId||t.pinned||t.view.webContents.isCurrentlyAudible()||t.view.webContents.isLoading())return false;
    if(!await this.closeView(t,{automatic})||this.closed||!this.tabs.includes(t))return false;
    t.suspended=true;t.loading=false;this.emit();return true;
  }
  sleepIdleTabs(){const min=this.store.data.settings.sleepMinutes;if(!min)return;for(const t of this.tabs)if(Date.now()-t.lastActive>min*60000)this.suspend(t.id,true).catch(()=>{});}
  resetFind(){const wc=this.getContents();if(wc&&!wc.isDestroyed())wc.stopFindInPage('clearSelection');this.find={active:false,query:'',matches:0,activeMatch:0};}

  async readerToggle(){
    if(this.reader){this.reader=null;this.arrange();this.emit();return;}
    const t=this.getTab();if(!t?.view||!isWebUrl(t.url))throw new Error('请先打开一篇文章');
    const token=this.documentToken(t);
    readableCode ||= fs.readFileSync(require.resolve('@mozilla/readability/Readability.js'),'utf8');
    const article=await bounded(t.view.webContents.executeJavaScriptInIsolatedWorld(1003,[{code:`(()=>{${readableCode}\nconst doc=document.cloneNode(true);const r=new Readability(doc,{charThreshold:100}).parse();if(!r)return null;const holder=document.createElement('div');holder.innerHTML=r.content;const blocks=Array.from(holder.querySelectorAll('h1,h2,h3,h4,p,li,blockquote,pre')).map(e=>e.textContent.trim()).filter(Boolean);return {title:r.title,byline:r.byline,textContent:blocks.length?blocks.join('\\n\\n'):r.textContent};})()`}]),8000);
    if(!article||!article.textContent?.trim())throw new Error('这页没有可提取的文章正文');
    if(!this.sameDocument(t,token)||this.activeTabId!==t.id)return;
    this.reader={tabId:t.id,title:short(article.title),byline:short(article.byline||''),textContent:short(article.textContent,1000000),wordCount:article.textContent.trim().split(/\s+/u).length,url:t.url};
    this.arrange();this.emit();
  }

  handleKey(event,input){
    if(input.type!=='keyDown')return;const mod=input.control||input.meta;const key=input.key.toLowerCase();
    const invoke=(type,p={})=>{event.preventDefault();this.action(type,p).catch(e=>this.command('toast',{message:errorText(e)}));};
    const ui=(type,p={})=>{event.preventDefault();this.win.webContents.focus();this.command(type,p);};
    if(mod&&key==='l')return ui('focus-address');
    if(mod&&key==='k')return ui('palette');
    if(mod&&key==='t')return input.shift?invoke('tab:reopen'):invoke('tab:new');
    if(mod&&key==='w')return invoke('tab:close',{id:this.activeTabId});
    if(mod&&key==='n')return invoke(input.shift?'window:private':'window:new');
    if(mod&&key==='f')return ui('find');
    if(mod&&key==='d')return invoke('bookmark:toggle');
    if(mod&&key==='j')return ui('panel',{name:'downloads'});
    if(mod&&key==='h')return ui('panel',{name:'history'});
    if(mod&&key==='b')return ui('panel',{name:'bookmarks'});
    if(mod&&key===',')return ui('panel',{name:'settings'});
    if(mod&&key==='r')return invoke('reload');
    if(mod&&key==='p')return invoke('page:print');
    if(mod&&key==='s')return invoke('page:save');
    if(mod&&['=','+','-','0'].includes(key))return invoke('zoom',key==='0'?{reset:true}:{delta:key==='-'?-0.1:0.1});
    if(mod&&key==='tab'){const tabs=this.tabs.filter(t=>t.workspaceId===this.activeWorkspaceId);const i=tabs.findIndex(t=>t.id===this.activeTabId);const next=tabs[(i+(input.shift?-1:1)+tabs.length)%tabs.length];if(next)return invoke('tab:activate',{id:next.id});}
    if(mod&&/^[1-9]$/.test(key)){const tabs=this.tabs.filter(t=>t.workspaceId===this.activeWorkspaceId);const t=key==='9'?tabs.at(-1):tabs[Number(key)-1];if(t)return invoke('tab:activate',{id:t.id});}
    if(input.alt&&key==='arrowleft')return invoke('back');
    if(input.alt&&key==='arrowright')return invoke('forward');
    if(key==='f5')return invoke('reload');
    if(key==='f11')return invoke('window:fullscreen');
    if(key==='f12')return invoke('page:devtools');
    if(key==='escape'&&this.htmlFullscreen){this.htmlFullscreen=null;this.win.setFullScreen(false);this.arrange();return;}
    if(key==='escape'&&this.find.active)return invoke('find:close');
  }

  contextMenu(tab,p){
    const run=(type,payload={})=>()=>{this.activate(tab.id);this.action(type,payload).catch(e=>this.command('toast',{message:errorText(e)}));};
    const items=[];
    if(isWebUrl(p.linkURL))items.push({label:'在新标签页打开链接',click:()=>this.createTab(p.linkURL)},{label:'复制链接',click:()=>clipboard.writeText(p.linkURL)},{type:'separator'});
    if(p.selectionText)items.push({label:'复制',role:'copy'},{label:'翻译所选文字',click:async()=>{try{const target=this.store.data.settings.translateTarget||'zh-CN';const translated=await translateText(short(p.selectionText,1200),target);await dialog.showMessageBox(this.win,{type:'info',title:'Clarune 翻译',message:translated,detail:`目标语言：${target}`,buttons:['关闭'],noLink:true});}catch(e){this.command('toast',{message:errorText(e)});}}},{label:'搜索所选文字',click:()=>this.createTab(normalizeInput(short(p.selectionText,2000),this.store.data.settings))},{type:'separator'});
    if(p.isEditable)items.push({role:'cut',label:'剪切'},{role:'paste',label:'粘贴'},{role:'selectAll',label:'全选'},{type:'separator'});
    items.push({label:'后退',enabled:tab.view.webContents.navigationHistory.canGoBack(),click:run('back')},{label:'重新加载',click:run('reload')},{label:'收藏本页',click:run('bookmark:toggle')},{label:'阅读模式',click:run('reader:toggle')},{label:'保存为 PDF…',click:run('page:pdf')},{type:'separator'},{label:'检查元素',click:()=>{tab.view.webContents.inspectElement(p.x,p.y);}});
    Menu.buildFromTemplate(items).popup({window:this.win});
  }

  async action(type,p={}){
    if(this.closed)throw new Error('窗口已关闭');
    if(this.closeInProgress&&!['window:close','window:minimize'].includes(type))throw new Error('正在确认是否关闭窗口，请先完成当前对话框。');
    const tab=this.getTab();let wc=tab?.view?.webContents;
    switch(type){
      case 'tab:new': if(p.private){new BrowserController({privateMode:true});break;}this.createTab(p.url?normalizeInput(p.url,this.store.data.settings):NEWTAB);break;
      case 'tab:activate':this.activate(p.id);break;
      case 'tab:close':await this.closeTab(p.id||this.activeTabId);break;
      case 'tab:pin':{const t=this.getTab(p.id);if(t)t.pinned=!t.pinned;break;}
      case 'tab:mute':{const t=this.getTab(p.id);if(t){t.muted=!t.muted;t.view?.webContents.setAudioMuted(t.muted);}break;}
      case 'tab:suspend':if(!await this.suspend(p.id))this.command('toast',{message:'当前、固定、播放媒体或有未保存输入的标签不会休眠。'});break;
      case 'tab:duplicate':{const t=this.getTab(p.id);if(t)this.createTab(t.url,{workspaceId:t.workspaceId});break;}
      case 'tab:reorder': {
        const moved = this.getTab(p.id), target = this.getTab(p.beforeId);
        if (!moved || !target || moved === target || moved.workspaceId !== target.workspaceId || moved.pinned !== target.pinned) break;
        this.tabs.splice(this.tabs.indexOf(moved), 1);
        const index = this.tabs.indexOf(target) + (p.after === true ? 1 : 0);
        this.tabs.splice(index, 0, moved); this.persist(); this.emit(); break;
      }
      case 'tab:move':{const t=this.getTab(p.id);if(t&&this.store.data.workspaces.some(w=>w.id===p.workspaceId)){t.workspaceId=p.workspaceId;if(t.id===this.activeTabId)this.activeWorkspaceId=p.workspaceId;}break;}
      case 'tab:reopen':{const t=this.closedTabs.shift();if(t)this.createTab(t.url,{workspaceId:t.workspaceId});else this.command('toast',{message:'没有最近关闭的标签页'});break;}
      case 'navigate':await this.navigate(short(p.input,8192),p.tabId||this.activeTabId);break;
      case 'translate:page': {
        if(!tab||!wc||!isWebUrl(tab.url)) throw new Error('请先打开要翻译的网页');
        const target=this.store.data.settings.translateTarget||'zh-CN';
        if(!TRANSLATE_LANGS.has(target)) throw new Error('不支持这个目标语言');
        this.command('toast',{message:'正在翻译网页…'});
        const result=await translatePage(wc,target);
        if(result.restored) this.command('toast',{message:`已恢复原文（${result.count} 处）`});
        else this.command('toast',{message:result.partial?`已翻译 ${result.count} 处，${result.failed} 处未能翻译`:`翻译完成 · ${result.count} 处文字`});
        break;
      }
      case 'home':await this.navigate(NEWTAB);break;
      case 'back':if(wc?.navigationHistory.canGoBack()){this.reader=null;tab.error=null;wc.navigationHistory.goBack();}break;
      case 'forward':if(wc?.navigationHistory.canGoForward()){this.reader=null;tab.error=null;wc.navigationHistory.goForward();}break;
      case 'reload':if(tab&&isWebUrl(tab.url)){tab.error=null;this.reader=null;if(wc)wc.reload();else this.ensureView(tab);}break;
      case 'stop':wc?.stop();if(tab)tab.loading=false;break;
      case 'split:toggle':{
        if(this.splitTabId&&!p.id){this.splitTabId=null;this.splitLeftId=null;break;}
        if(!tab||!isWebUrl(tab.url))throw new Error('先打开网页，再选择另一个网页分屏');
        const other=p.id?this.getTab(p.id):this.tabs.find(t=>t.id!==tab.id&&t.workspaceId===this.activeWorkspaceId&&isWebUrl(t.url));
        if(!other||other.id===tab.id||!isWebUrl(other.url))throw new Error('请在当前空间再打开一个网页后分屏');
        this.splitTabId=other.id;this.splitLeftId=tab.id;this.ensureView(other);this.reader=null;break;
      }
      case 'split:close':this.splitTabId=null;this.splitLeftId=null;break;
      case 'workspace:activate':if(this.store.data.workspaces.some(w=>w.id===p.id)){this.activeWorkspaceId=p.id;this.splitTabId=null;this.splitLeftId=null;const next=this.tabs.find(t=>t.workspaceId===p.id);if(next)this.activate(next.id);else this.createTab(NEWTAB);}break;
      case 'workspace:create':{const name=short(p.name,40).trim();if(!name)throw new Error('请输入空间名称');if(this.store.data.workspaces.length>=12)throw new Error('最多建立 12 个空间');const space={id:id(),name,color:/^#[a-f0-9]{6}$/i.test(p.color)?p.color:'#287c6b'};this.store.data.workspaces.push(space);this.activeWorkspaceId=space.id;this.splitTabId=null;this.createTab(NEWTAB);break;}
      case 'workspace:rename':{const w=this.store.data.workspaces.find(w=>w.id===p.id);const name=short(p.name,40).trim();if(w&&name)w.name=name;break;}
      case 'workspace:delete':{
        const spaces=this.store.data.workspaces;const w=spaces.find(w=>w.id===p.id);if(!w||spaces.length<2)throw new Error('至少保留一个空间');const target=spaces.find(w=>w.id!==p.id);
        this.store.data.workspaces=spaces.filter(w=>w.id!==p.id);
        for(const c of controllers.values())if(c.store===this.store){
          for(const t of [...c.tabs,...c.closedTabs])if(t.workspaceId===p.id)t.workspaceId=target.id;
          if(c.activeWorkspaceId===p.id)c.activeWorkspaceId=target.id;
          c.arrange();c.emit();c.persist();
        }
        break;
      }
      case 'bookmark:toggle':if(tab&&isWebUrl(tab.url)){const added=this.store.toggleBookmark(tab.url,tab.title);this.command('toast',{message:added?'已加入书签':'已移除书签'});}else throw new Error('请先打开要收藏的网页');break;
      case 'bookmark:remove':this.store.removeBookmark(p.id);break;
      case 'bookmark:open':{const b=this.store.data.bookmarks.find(b=>b.id===p.id);if(b)this.createTab(b.url);break;}
      case 'bookmark:import':{const r=await dialog.showOpenDialog(this.win,{title:'导入 Firefox / Chrome 书签',properties:['openFile'],filters:[{name:'书签',extensions:['html','htm','json']}]});if(!r.canceled&&r.filePaths[0]){const stat=fs.statSync(r.filePaths[0]);if(stat.size>20*1024*1024)throw new Error('书签文件不能超过 20 MB');const raw=fs.readFileSync(r.filePaths[0],'utf8');const n=this.store.importBookmarks(raw,path.extname(r.filePaths[0]).toLowerCase()==='.json'?'json':'html');this.command('toast',{message:`已导入 ${n} 条书签`});}break;}
      case 'bookmark:export':{const r=await dialog.showSaveDialog(this.win,{title:'导出书签',defaultPath:'Clarune-bookmarks.html',filters:[{name:'HTML',extensions:['html']}]});if(!r.canceled&&r.filePath)fs.writeFileSync(r.filePath,this.store.exportBookmarks(),{mode:0o600});break;}
      case 'history:clear':this.store.data.history=[];break;
      case 'history:remove':this.store.data.history=this.store.data.history.filter(h=>h.id!==p.id);break;
      case 'downloads:pause':case 'downloads:resume':case 'downloads:cancel':{const d=activeDownloads.get(p.id);if(d&&this.downloads.includes(d.record)){if(type==='downloads:pause')d.item.pause();if(type==='downloads:resume')d.item.resume();if(type==='downloads:cancel')d.item.cancel();}break;}
      case 'downloads:show':{const d=this.downloads.find(d=>d.id===p.id);if(d?.savePath)shell.showItemInFolder(d.savePath);break;}
      case 'downloads:clear':{for(let i=this.downloads.length-1;i>=0;i--)if(!activeDownloads.has(this.downloads[i].id))this.downloads.splice(i,1);break;}
      case 'downloads:folder':await shell.openPath(app.getPath('downloads'));break;
      case 'settings:update':Object.assign(this.store.data.settings,settingsPatch(p));if(!this.privateMode)nativeTheme.themeSource=this.store.data.settings.theme;break;
      case 'privacy:clear':{
        const r=await dialog.showMessageBox(this.win,{type:'warning',message:'清除浏览数据？',detail:'将关闭此模式的所有网页，清除 Cookie、网站存储、缓存、历史记录与最近关闭记录。书签保留。',buttons:['取消','清除'],defaultId:0,cancelId:0});
        if(r.response===1){for(const c of controllers.values())if(c.ses===this.ses){for(const t of c.tabs)c.releaseView(t);c.tabs=[];c.closedTabs=[];c.reader=null;c.splitTabId=null;c.splitLeftId=null;c.createTab(NEWTAB);}
          await this.ses.clearStorageData();await this.ses.clearCache();await this.ses.clearAuthCache();this.store.data.history=[];this.store.data.permissions=Object.create(null);this.command('toast',{message:'浏览数据已清除'});}break;
      }
      case 'permissions:clear':this.store.data.permissions=Object.create(null);this.command('toast',{message:'网站权限已撤销'});break;
      case 'find':{const query=short(p.query,500);this.find={...this.find,active:true,query};if(wc&&query)wc.findInPage(query,{forward:p.forward!==false,findNext:!!p.findNext,matchCase:false});else if(wc){wc.stopFindInPage('clearSelection');this.find.matches=0;this.find.activeMatch=0;}break;}
      case 'find:close':this.resetFind();break;
      case 'zoom':if(wc){const z=p.reset?1:Math.min(3,Math.max(0.25,Math.round((wc.getZoomFactor()+(Number(p.delta)||0))*100)/100));wc.setZoomFactor(z);tab.zoom=z;}break;
      case 'reader:toggle':await this.readerToggle();break;
      case 'reader:close':this.reader=null;break;
      case 'page:print':if(wc)wc.print({printBackground:true},(ok,reason)=>{if(!ok&&reason!=='cancelled')this.command('toast',{message:'打印未完成：'+reason});});else throw new Error('请先打开网页');break;
      case 'page:pdf':{if(!wc)throw new Error('请先打开网页');const r=await dialog.showSaveDialog(this.win,{title:'保存 PDF',defaultPath:safeFilename(tab.title,'page')+'.pdf',filters:[{name:'PDF',extensions:['pdf']}]});if(!r.canceled&&r.filePath){const data=await wc.printToPDF({printBackground:true});fs.writeFileSync(r.filePath,data);this.command('toast',{message:'PDF 已保存'});}break;}
      case 'page:save':{if(!wc)throw new Error('请先打开网页');const r=await dialog.showSaveDialog(this.win,{title:'保存网页',defaultPath:safeFilename(tab.title,'page')+'.html',filters:[{name:'HTML',extensions:['html']}]});if(!r.canceled&&r.filePath)await wc.savePage(r.filePath,'HTMLComplete');break;}
      case 'page:devtools':wc?.openDevTools({mode:'detach'});break;
      case 'page:copy-url':if(tab&&isWebUrl(tab.url))clipboard.writeText(tab.url);break;
      case 'window:minimize':this.win.minimize();break;
      case 'window:maximize':this.win.isMaximized()?this.win.unmaximize():this.win.maximize();break;
      case 'window:fullscreen':this.win.setFullScreen(!this.win.isFullScreen());break;
      case 'window:close':this.win.close();break;
      case 'window:new':new BrowserController();break;
      case 'window:private':new BrowserController({privateMode:true});break;
      case 'app:default':{if(!app.isPackaged)throw new Error('请使用安装后的 Clarune 设置默认浏览器');const ok=app.setAsDefaultProtocolClient('https')&&app.setAsDefaultProtocolClient('http');this.command('toast',{message:ok?'已请求设置默认浏览器，请在系统设置中确认。':'请先执行 install-user.sh，再在系统设置中选择 Clarune。'});break;}
      case 'app:about':await dialog.showMessageBox(this.win,{type:'info',title:'关于 Clarune',message:`Clarune ${app.getVersion()}`,detail:`Clarune 内测版\n\nChromium ${process.versions.chrome}\nElectron ${process.versions.electron}\n\n内测版 · 不包含自动更新、账号同步或完整扩展商店。\n阅读模式使用 Mozilla Readability。`,buttons:['关闭']});break;
      default:throw new Error('不支持的操作');
    }
    if(!this.closed){this.arrange();this.emit();this.persist();if(!this.privateMode&&/^(bookmark:|history:|settings:|workspace:|privacy:)/.test(type))normalBroadcast();}
    return {ok:true};
  }

  onClose(event){
    if(this.closingConfirmed)return;
    event.preventDefault();
    if(this.closeInProgress)return;
    this.closeInProgress=true;
    this.confirmWindowClose().catch(error=>this.command('toast',{message:errorText(error)})).finally(()=>{
      this.closeInProgress=false;
      if(!this.closed&&!this.closingConfirmed){const active=this.getTab(),other=this.getTab(this.splitTabId);if(active)this.ensureView(active);if(other)this.ensureView(other);this.arrange();this.emit();}
    });
  }
  async confirmWindowClose(){
    const busy=this.downloads.some(d=>activeDownloads.has(d.id)&&activeDownloads.get(d.id).controller===this);
    if(busy){const result=await dialog.showMessageBox(this.win,{type:'question',message:'仍有下载进行中。关闭窗口将取消这些下载。',buttons:['继续下载','关闭窗口'],defaultId:0,cancelId:0});if(result.response!==1||this.closed)return;}
    const snapshots=this.tabs.map(tab=>({tab,token:this.documentToken(tab)}));
    for(const {tab,token} of snapshots){if(!this.sameDocument(tab,token)||!await this.confirmDiscard(tab))return;}
    if(this.tabs.length!==snapshots.length||snapshots.some(({tab,token})=>!this.sameDocument(tab,token)))return;
    for(const {tab,token} of snapshots){if(!this.sameDocument(tab,token)||!await this.closeView(tab)||this.closed)return;}
    this.saveSession();this.closingConfirmed=true;this.win.close();
  }
  dispose(){
    if(this.closed)return;this.closed=true;controllers.delete(this.win.id);clearInterval(this.idleTimer);clearTimeout(this.saveTimer);clearTimeout(this.emitTimer);
    for(const t of this.tabs){if(t.view){const wc=t.view.webContents;webOwners.delete(wc.id);if(!wc.isDestroyed())wc.close({waitForBeforeUnload:false});}}
    for(const [key,d]of activeDownloads)if(d.controller===this){d.item.cancel();activeDownloads.delete(key);}
    if(this.privateMode){this.downloads.splice(0);this.store.data.history=[];this.store.data.bookmarks=[];this.store.data.permissions=Object.create(null);this.ses.clearStorageData().catch(()=>{});this.ses.clearCache().catch(()=>{});}
    this.uiSession.protocol.unhandle('clarune-ui');
  }
}

function ownerForEvent(event){for(const c of controllers.values())if(trustedSender(event,c.win.webContents))return c;throw new Error('不受信任的消息来源');}
ipcMain.handle('clarune:get-state',event=>ownerForEvent(event).state());
ipcMain.handle('clarune:action',async(event,message)=>{
  try{const c=ownerForEvent(event);if(!message||typeof message.type!=='string'||!message.payload||typeof message.payload!=='object'||Array.isArray(message.payload))throw new Error('无效的操作格式');return await c.action(message.type,message.payload);}
  catch(e){return {ok:false,error:errorText(e)};}
});
ipcMain.on('clarune:layout',(event,value)=>{try{const c=ownerForEvent(event);const [w,h]=c.win.getContentSize();const b=layoutBounds(value,w,h);if(b){c.layout=b;c.arrange();}}catch{}});

function urlsFromArgv(argv){return argv.filter(v=>typeof v==='string'&&/^https?:\/\//i.test(v)&&isWebUrl(v));}
const gotLock=app.requestSingleInstanceLock();
if(!gotLock)app.quit();
else{
  app.on('second-instance',(_event,argv)=>{
    if(argv.includes('--private')){new BrowserController({privateMode:true,urls:urlsFromArgv(argv)});return;}
    let c=[...controllers.values()].find(c=>!c.privateMode);if(!c)c=new BrowserController();if(c.win.isMinimized())c.win.restore();c.win.show();c.win.focus();
    for(const url of urlsFromArgv(argv)){try{c.createTab(url);}catch(error){c.command('toast',{message:errorText(error)});break;}}
  });
  app.on('open-url',(event,url)=>{event.preventDefault();if(!isWebUrl(url))return;const c=getFocusedController();if(c)c.createTab(url);else app.whenReady().then(()=>new BrowserController({urls:[url]}));});
  app.whenReady().then(()=>{
    normalStore=new Store(app.getPath('userData'));normalStore.data.permissions=Object.create(null);nativeTheme.themeSource=normalStore.data.settings.theme;
    Menu.setApplicationMenu(null);
    const privateLaunch=process.argv.includes('--private');
    new BrowserController({privateMode:privateLaunch,restore:!privateLaunch,urls:urlsFromArgv(process.argv)});
    nativeTheme.on('updated',()=>{for(const c of controllers.values())c.emit();});
    app.on('activate',()=>{if(!controllers.size)new BrowserController({restore:true});});
  }).catch(e=>{console.error(e);dialog.showErrorBox('Clarune 启动失败',errorText(e));app.exit(1);});
  app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});
  app.on('before-quit',()=>{quitting=true;const c=[...controllers.values()].find(c=>!c.privateMode);if(c)c.saveSession();});
}
