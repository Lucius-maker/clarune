'use strict';
// Verify the shipped binary, not npm start. The normal launcher never enables remote debugging.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),crypto=require('node:crypto'),http=require('node:http');
const {spawn,spawnSync}=require('node:child_process');
const {chromium}=require('playwright-core');
if(process.getuid?.()===0)throw new Error('Use a non-root user; the sandbox must remain enabled.');
const pkg=path.resolve(process.argv[2]||'');if(!fs.existsSync(path.join(pkg,'clarune')))throw new Error('Usage: node test/package-smoke.cjs EXTRACTED_PACKAGE_DIRECTORY [REPORT_DIRECTORY]');const expectedVersion=JSON.parse(fs.readFileSync(path.join(pkg,'resources/app/package.json'))).version;
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'clarune-package-'));
const output=path.resolve(process.argv[3]||tmp);fs.mkdirSync(output,{recursive:true});
const profile=path.join(tmp,'profile');const env={...process.env,HOME:tmp,XDG_DATA_HOME:tmp+'/data',XDG_CONFIG_HOME:tmp+'/config',XDG_CACHE_HOME:tmp+'/cache'};
let child,browser,ui,server;const checks=[];const errors=[];
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const report=(name)=>{checks.push({name,pass:true});console.log('PASS',name);};
async function until(fn){for(let n=0;n<150;n++){const r=await fn();if(r)return r;await delay(40);}throw new Error('Package test timed out');}
async function state(){return ui.evaluate(()=>window.clarune.getState());}
async function act(type,payload={}){const result=await ui.evaluate(({type,payload})=>window.clarune.act(type,payload),{type,payload});assert.equal(result.ok,true,JSON.stringify(result));await delay(100);}
async function launch(){
  fs.rmSync(path.join(profile,'DevToolsActivePort'),{force:true});
  child=spawn(path.join(pkg,'clarune'),[...(!process.env.DISPLAY||process.env.CLARUNE_PACKAGE_HEADLESS==='1'?['--ozone-platform=headless']:[]),'--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{env,stdio:['ignore','ignore','pipe']});let stderr='';child.stderr.on('data',data=>stderr+=data);
  await until(()=>{if(child.exitCode!==null)throw new Error('Package exited '+child.exitCode+'\n'+stderr);return fs.existsSync(path.join(profile,'DevToolsActivePort'));});
  const port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0];browser=await chromium.connectOverCDP('http://127.0.0.1:'+port);
  ui=await until(()=>browser.contexts().flatMap(c=>c.pages()).find(p=>p.url()==='clarune-ui://app/index.html'));
  ui.on('pageerror',e=>errors.push(String(e)));await ui.waitForFunction(()=>!!window.clarune);await until(async()=>((await state()).tabs.length>0));ui.setDefaultTimeout(12000);await delay(150);
}
async function close(){try{await act('window:close');}catch(e){if(!/closed|destroyed|Target/i.test(String(e)))throw e;}await until(()=>child.exitCode!==null);browser=null;child=null;}
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
(async()=>{
  const info=JSON.parse(fs.readFileSync(path.join(pkg,'BUILD-INFO.json')));assert.equal(info.version,expectedVersion);assert.equal(hash(path.join(pkg,'clarune-bin')),info.engineSHA256);
  const bytes=fs.readFileSync(path.join(pkg,'clarune-bin'));const i=bytes.indexOf(Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'));assert.ok(i>0);for(const n of [0,2,3,6])assert.equal(bytes[i+34+n],48);assert.equal(info.sandboxDisabled,false);report('release engine hash matches; production Node/inspector/file-privilege fuses remain disabled');
  await launch();assert.equal((await state()).version,expectedVersion);
  const geometry=await ui.evaluate(()=>{const box=s=>document.querySelector(s).getBoundingClientRect();return{tabs:box('#top-tabs').bottom,toolbar:box('.topbar').y,viewport:box('#viewport').x,sidebar:box('.sidebar').width};});assert.equal(geometry.tabs,geometry.toolbar);assert.equal(geometry.viewport,0);assert.equal(geometry.sidebar,0);report('final executable starts with the actual two-row horizontal layout');
  await ui.locator('#top-new-tab').click();await ui.locator('#top-new-tab').click();await until(async()=>((await state()).tabs.length===3));
  await until(()=>ui.locator('.clarune-symbol').evaluate(n=>n.complete&&n.naturalWidth===512));
  await ui.screenshot({path:path.join(output,'Clarune-beta6-home.png')});
  const size=await ui.evaluate(()=>({width:innerWidth,height:110}));await ui.screenshot({path:path.join(output,'Clarune-beta6-topbar.png'),clip:{x:0,y:0,...size}});
  await ui.locator('#top-tabs .tab-item.active .tab-close').click();await until(async()=>((await state()).tabs.length===2));assert.equal(hash(path.join(pkg,'clarune.png')),hash(path.join(pkg,'resources/app/assets/icon.png')));report('packaged new logo loads; plus and close controls work in the shipped binary');
  server=http.createServer((req,res)=>{if(req.url==='/actual-icon.svg'){res.setHeader('Content-Type','image/svg+xml');res.end('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#155cd1"/></svg>');}else{res.setHeader('Content-Type','text/html');res.end('<title>Package fixture</title><link rel="icon" href="/actual-icon.svg"><h1>Packaged browser</h1>');}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
  await act('navigate',{input:base+'/page'});await until(async()=>{const s=await state();const t=s.tabs.find(t=>t.id===s.activeTabId);return t.favicon===base+'/actual-icon.svg'&&!t.loading&&!t.error;});
  await until(()=>ui.locator('#top-tabs .tab-item.active .site-favicon').evaluate(n=>n.classList.contains('loaded')));
  const guest=await until(()=>browser.contexts().flatMap(c=>c.pages()).find(p=>p.url()===base+'/page'));
  assert.deepEqual(await guest.evaluate(()=>({require:typeof require,process:typeof process,bridge:typeof window.clarune})),{require:'undefined',process:'undefined',bridge:'undefined'});report('packaged browser renders a real web document and its favicon without exposing privileged APIs');
  await act('settings:update',{tabLayout:'sidebar'});assert.ok((await ui.locator('.sidebar').boundingBox()).width>0);await act('settings:update',{tabLayout:'top',theme:'dark'});assert.equal(await ui.locator('.sidebar').isVisible(),false);await act('home');await close();await launch();assert.equal((await state()).settings.tabLayout,'top');assert.equal((await state()).settings.theme,'dark');assert.equal((await state()).tabs.length,2);report('layout and profile survive restarting the packaged executable');
  const install=spawnSync('bash',[path.join(pkg,'install-user.sh')],{env,encoding:'utf8'});assert.equal(install.status,0,install.stderr);
  const desktop=fs.readFileSync(path.join(env.XDG_DATA_HOME,'applications/clarune.desktop'),'utf8');assert.match(desktop,/Icon=clarune-v02/);assert.ok(desktop.includes(pkg));
  assert.equal(hash(path.join(env.XDG_DATA_HOME,'icons/hicolor/scalable/apps/clarune-v02.svg')),hash(path.join(pkg,'clarune.svg')));
  for(const n of [16,24,32,48,64,128,256,512])assert.equal(hash(path.join(env.XDG_DATA_HOME,`icons/hicolor/${n}x${n}/apps/clarune-v02.png`)),hash(path.join(pkg,`resources/app/assets/icons/${n}x${n}/clarune.png`)));
  const uninstall=spawnSync('bash',[path.join(pkg,'uninstall-user.sh')],{env,encoding:'utf8'});assert.equal(uninstall.status,0);assert.equal(fs.existsSync(path.join(env.XDG_DATA_HOME,'applications/clarune.desktop')),false);assert.ok(fs.existsSync(path.join(profile,'clarune-state.json')));report('installer updates desktop icon cache key and all raster sizes; uninstall preserves browsing profile');
  assert.deepEqual(errors,[]);await close();report('no renderer exceptions in packaged-app checks');
  fs.writeFileSync(path.join(output,'package-smoke-results.json'),JSON.stringify({date:new Date().toISOString(),packagePath:pkg,version:info.version,engineSHA256:info.engineSHA256,sandbox:true,softwareRendering:true,passed:checks.length,failed:0,checks,errors},null,2));
  console.log('RESULT_FILE',path.join(output,'package-smoke-results.json'));
})().catch(async error=>{console.error(error.stack);if(ui)try{await ui.screenshot({path:path.join(output,'package-failure.png')});}catch{}process.exitCode=1;}).finally(()=>{server?.close();if(child)child.kill('SIGTERM');});
