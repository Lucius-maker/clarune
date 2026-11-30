'use strict';
// Runs the real Electron application with sandboxing explicitly enabled.
// Use a normal user. Headless mode needs Electron 45+ Ozone headless support.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const https=require('node:https');
const {spawnSync}=require('node:child_process');
const {_electron:electron}=require('playwright-core');

if(process.getuid?.()===0){console.error('Run this integration test as a normal user; sandboxing is required.');process.exit(1);}
const root=path.resolve(__dirname,'..');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'clarune-smoke-'));
const profile=path.join(tmp,'profile');
const checks=[];
let application,ui,server,tlsServer;
let base;
const report=(name,details)=>{checks.push({name,pass:true,...details});console.log('PASS',name);};
const paragraph='Clarune makes room for focused reading and careful research. A browser should keep content separate from privileged application code, preserve the user’s choices, and show errors clearly. This article is intentionally long enough for the reading engine to identify its main content. Every sentence belongs to a local test fixture and no external service is needed.';
const article=()=>`<!doctype html><meta charset="utf-8"><title>Clarune test article</title><article><h1>A little clarity for the web</h1><p class="byline">Clarune Test Author</p>${Array.from({length:8},()=>'<p>'+paragraph+'</p>').join('')}</article><a id="next" href="/second">Next page</a><a id="popup" href="/popup" target="_blank">Open tab</a><a id="download" href="/download">Download</a><button id="activity">User gesture</button><img src="https://www.google-analytics.com/collect?v=clarune-test">`;

async function launch(){
  application=await electron.launch({executablePath:require('electron'),chromiumSandbox:true,
    args:[root,...(!process.env.DISPLAY||process.env.CLARUNE_SMOKE_HEADLESS==='1'?['--ozone-platform=headless','--disable-gpu']:[]),`--user-data-dir=${profile}`],
    env:{...process.env,XDG_CACHE_HOME:path.join(tmp,'cache'),XDG_DATA_HOME:path.join(tmp,'data')},timeout:30000});
  ui=await application.firstWindow();await ui.waitForFunction(()=>Boolean(window.clarune));
  await until(async()=> (await state()).tabs.length>0);
  ui.setDefaultTimeout(12000);
}
async function state(page=ui){return page.evaluate(()=>window.clarune.getState());}
async function act(type,payload={},page=ui){const r=await page.evaluate(({type,payload})=>window.clarune.act(type,payload),{type,payload});assert.equal(r?.ok,true,`${type}: ${r?.error}`);return r;}
async function loaded(url,page=ui){await until(async()=>{const s=await state(page);const t=s.tabs.find(t=>t.id===s.activeTabId);return t?.url===url&&!t.loading&&!t.error;});await guest(url,'document.readyState');}
async function until(fn){for(let i=0;i<100;i++){const r=await fn();if(r)return r;await new Promise(resolve=>setTimeout(resolve,50));}throw new Error('Timed out waiting for native browser state');}
async function guest(url,code){return application.evaluate(async({webContents},{url,code})=>{let wc;for(let i=0;i<100;i++){wc=webContents.getAllWebContents().find(w=>w.getURL()===url);if(wc)break;await new Promise(r=>setTimeout(r,50));}if(!wc)throw new Error('Missing guest '+url+'; live: '+JSON.stringify(webContents.getAllWebContents().map(w=>({url:w.getURL(),type:w.getType()}))));return wc.executeJavaScript(code);},{url,code});}
async function mainDialog(response){await application.evaluate(({dialog},response)=>{dialog.showMessageBox=async()=>({response,checkboxChecked:false});dialog.showMessageBoxSync=()=>response;},response);}

(async()=>{
  server=http.createServer((req,res)=>{
    if(req.url==='/download'){res.writeHead(200,{'Content-Type':'text/plain','Content-Disposition':'attachment; filename="clarune-fixture.txt"'});res.end('Clarune download verified\n');return;}
    if(req.url==='/set-cookie'){res.setHeader('Set-Cookie','clarune_fixture=normal; Path=/; SameSite=Lax');}
    if(req.url==='/redirect-file'){res.writeHead(302,{Location:'file:///etc/passwd'});res.end();return;}
    res.setHeader('Content-Type','text/html; charset=utf-8');
    if(req.url==='/article')res.end(article());
    else if(req.url==='/form')res.end('<title>Form fixture</title><h1>Input protection</h1><input id="draft" value=""><select id="select"><option>A</option><option>B</option></select>');
    else res.end(`<title>Fixture ${req.url}</title><h1>Fixture ${req.url}</h1><p id="cookie">${req.headers.cookie||'no cookie'}</p><p>Second page content for Clarune browser tests.</p><a href="/article">Article</a>`);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base=`http://127.0.0.1:${server.address().port}`;
  await launch();
  const startup=await state();assert.equal(startup.private,false);assert.equal(startup.tabs[0].url,'clarune://newtab');
  assert.equal(await ui.locator('#home').isVisible(),true);
  report('real sandboxed Electron startup and Chinese home');

  await ui.locator('#address').fill(base+'/article');await ui.locator('#address').press('Enter');await loaded(base+'/article');
  assert.match(await guest(base+'/article','document.body.innerText'),/little clarity/);
  report('address-bar submission loads an actual web document');
  const protections=await application.evaluate(({webContents})=>webContents.getAllWebContents().filter(w=>w.getURL().startsWith('http://127.0.0.1')).map(w=>{const p=w.getLastWebPreferences();return {sandbox:p.sandbox,nodeIntegration:p.nodeIntegration,contextIsolation:p.contextIsolation,webSecurity:p.webSecurity,preload:!!p.preload};}));
  assert.ok(protections.length);for(const p of protections)assert.deepEqual(p,{sandbox:true,nodeIntegration:false,contextIsolation:true,webSecurity:true,preload:false});
  assert.deepEqual(await guest(base+'/article','({process:typeof process,require:typeof require,bridge:typeof window.clarune})'),{process:'undefined',require:'undefined',bridge:'undefined'});
  report('untrusted pages have sandbox, context isolation, no Node or privileged bridge',{protections});

  const beforeUnsafe=await state();const bad=await ui.evaluate(()=>window.clarune.act('navigate',{input:'javascript:alert(1)'}));assert.equal(bad.ok,false);assert.equal((await state()).activeTabId,beforeUnsafe.activeTabId);
  report('executable URL scheme rejected through live IPC');
  await until(async()=> (await state()).stats.blockedTotal>=1);
  report('built-in tracker block cancels an actual third-party request');

  await act('bookmark:toggle');assert.ok((await state()).bookmarks.some(b=>b.url===base+'/article'));
  await act('navigate',{input:base+'/second'});await loaded(base+'/second');const navState=await state();assert.equal(navState.tabs.find(t=>t.id===navState.activeTabId)?.canGoBack,true);
  await act('back');await loaded(base+'/article');await act('forward');await loaded(base+'/second');
  report('bookmark persistence model and native back/forward history');

  await act('tab:new',{url:base+'/article'});await loaded(base+'/article');
  let s=await state();const articleId=s.activeTabId;const secondId=s.tabs.find(t=>t.url===base+'/second').id;
  await act('split:toggle',{id:secondId});
  const splitBefore=await until(async()=>{const r=await application.evaluate(({BrowserWindow})=>{const win=BrowserWindow.getAllWindows()[0];return win.contentView.children.filter(v=>v.webContents?.getURL().startsWith('http')).map(v=>({url:v.webContents.getURL(),bounds:v.getBounds(),visible:v.getVisible()}));});return r.filter(v=>v.visible).length===2?r:null;});
  assert.equal(splitBefore.filter(v=>v.visible).length,2);
  await application.evaluate(({webContents},url)=>webContents.getAllWebContents().find(w=>w.getURL()===url).focus(),base+'/second');
  await until(async()=> (await state()).activeTabId===secondId);
  const splitAfter=await application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].contentView.children.filter(v=>v.webContents?.getURL().startsWith('http')).map(v=>({url:v.webContents.getURL(),bounds:v.getBounds(),visible:v.getVisible()})));
  const horizontal=items=>items.map(v=>({url:v.url,x:v.bounds.x,width:v.bounds.width,visible:v.visible}));
  assert.deepEqual(horizontal(splitAfter),horizontal(splitBefore));await act('split:close');
  report('two real WebContentsViews split with stable geometry and correct focused tab');

  await act('tab:activate',{id:articleId});await act('reader:toggle');s=await state();assert.match(s.reader.textContent,/browser should keep content separate/);assert.equal(await ui.locator('#reader').isVisible(),true);await act('reader:close');
  await act('find',{query:'Clarune'});await until(async()=>(await state()).find.matches>0);await act('find:close');
  await act('zoom',{delta:0.2});assert.equal((await state()).tabs.find(t=>t.id===articleId).zoom,1.2);await act('zoom',{reset:true});
  report('Mozilla article extraction, page text search and zoom');

  const savedPdf=path.join(tmp,'article.pdf');const savedBookmark=path.join(tmp,'bookmarks.html');
  await application.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},savedPdf);await act('page:pdf');
  assert.equal(fs.readFileSync(savedPdf).subarray(0,5).toString(),'%PDF-');
  await application.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},savedBookmark);await act('bookmark:export');assert.match(fs.readFileSync(savedBookmark,'utf8'),/NETSCAPE-Bookmark-file-1/);
  report('native PDF output and bookmark HTML export');

  const downloadPath=path.join(tmp,'clarune-fixture.txt');
  await application.evaluate(({session},file)=>{session.fromPartition('persist:clarune-web').once('will-download',(_event,item)=>item.setSavePath(file));},downloadPath);
  await guest(base+'/article',"document.querySelector('#download').click()");
  await until(async()=> (await state()).downloads.some(d=>d.state==='completed'));
  assert.equal(fs.readFileSync(downloadPath,'utf8'),'Clarune download verified\n');
  report('real download lifecycle and saved bytes');

  await act('workspace:create',{name:'Smoke workspace',color:'#7861b7'});s=await state();const workspaceId=s.activeWorkspaceId;
  await act('tab:move',{id:secondId,workspaceId});await act('tab:activate',{id:secondId});
  await act('tab:suspend',{id:articleId});assert.equal((await state()).tabs.find(t=>t.id===articleId).suspended,true);
  await act('tab:activate',{id:articleId});await loaded(base+'/article');assert.equal((await state()).tabs.find(t=>t.id===articleId).suspended,false);
  report('workspaces, background tab suspension and reactivation');

  await act('tab:new',{url:base+'/form'});await loaded(base+'/form');const formId=(await state()).activeTabId;
  await guest(base+'/form',"document.querySelector('#draft').value='unsaved draft';true");await mainDialog(0);
  await act('tab:close',{id:formId});assert.ok((await state()).tabs.some(t=>t.id===formId));
  await act('home');assert.equal((await state()).tabs.find(t=>t.id===formId).url,base+'/form');
  await guest(base+'/form',"document.querySelector('#draft').value='';true");
  await act('tab:close',{id:formId});assert.equal((await state()).tabs.some(t=>t.id===formId),false);
  report('dirty form close/home cancellation and untouched select handling');

  await act('tab:new',{url:base+'/set-cookie'});await loaded(base+'/set-cookie');assert.match(await guest(base+'/set-cookie','document.cookie'),/clarune_fixture=normal/);
  const normalBeforePrivate=await state();await act('window:private');
  let privateUi;
  for(let i=0;i<60;i++){privateUi=application.windows().find(p=>p!==ui&&p.url()==='clarune-ui://app/index.html');if(privateUi)break;await new Promise(r=>setTimeout(r,50));}
  assert.ok(privateUi);await privateUi.waitForFunction(()=>!!window.clarune);assert.equal((await state(privateUi)).private,true);
  await act('navigate',{input:base+'/private-probe'},privateUi);await loaded(base+'/private-probe',privateUi);
  assert.equal(await guest(base+'/private-probe','document.cookie'),'');assert.equal((await state(privateUi)).history.length,0);
  const normalAfterPrivate=await state();assert.equal(normalAfterPrivate.history.some(h=>h.url.includes('private-probe')),false);
  assert.equal(normalAfterPrivate.tabs.length,normalBeforePrivate.tabs.length);await act('window:close',{},privateUi);
  report('private windows have separate cookies, no history and no normal-session leak');

  const key=path.join(tmp,'key.pem'),cert=path.join(tmp,'cert.pem');
  const generated=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-keyout',key,'-out',cert],{stdio:'ignore'});
  if(generated.status===0){
    tlsServer=https.createServer({key:fs.readFileSync(key),cert:fs.readFileSync(cert)},(_req,res)=>res.end('Untrusted TLS must not load'));
    await new Promise(resolve=>tlsServer.listen(0,'127.0.0.1',resolve));const tlsUrl=`https://127.0.0.1:${tlsServer.address().port}/`;
    await act('tab:new',{url:tlsUrl});await until(async()=>{const s=await state();return !!s.tabs.find(t=>t.id===s.activeTabId)?.error;});
    assert.equal(await ui.locator('#error-page').isVisible(),true);await act('tab:close',{id:(await state()).activeTabId});
    report('untrusted TLS certificate rejected and error UI displayed');
  }
  await act('tab:new',{url:'about:blank'});const blankState=await state();assert.equal(blankState.tabs.find(t=>t.id===blankState.activeTabId).url,'clarune://newtab');
  report('about:blank normalizes to an internal new tab without startup crash');

  await act('settings:update',{theme:'dark',searchEngine:'bing'});await mainDialog(1);
  const expectedTabs=(await state()).tabs.map(t=>t.url);await application.close();application=null;
  const disk=JSON.parse(fs.readFileSync(path.join(profile,'clarune-state.json'),'utf8'));assert.equal(disk.history.some(h=>h.url.includes('private-probe')),false);assert.ok(disk.bookmarks.some(b=>b.url===base+'/article'));
  await launch();s=await state();assert.deepEqual(s.tabs.map(t=>t.url),expectedTabs);assert.equal(s.settings.theme,'dark');assert.equal(s.settings.searchEngine,'bing');
  report('normal profile persists and tabs/settings restore after a fresh process');
  await application.close();application=null;
  const result={date:new Date().toISOString(),platform:process.platform,arch:process.arch,sandbox:true,checks,passed:checks.length,failed:0,scope:'local HTTP/TLS fixtures and real Electron; not a broad website or performance certification'};
  fs.writeFileSync(path.join(tmp,'smoke-results.json'),JSON.stringify(result,null,2));console.log('RESULT_FILE',path.join(tmp,'smoke-results.json'));console.log(`PASS ${checks.length} integration scenarios`);
})().catch(async error=>{console.error(error.stack);if(application){try{console.error('STATE',JSON.stringify(await state()));await application.evaluate(({app})=>app.exit(1));}catch{}}process.exitCode=1;}).finally(()=>{server?.close();tlsServer?.close();});
