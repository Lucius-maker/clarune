'use strict';
// Real Electron integration checks for the chrome/layout changes. Never uses --no-sandbox.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const {_electron:electron}=require('playwright-core');
if(process.getuid?.()===0)throw new Error('Run GUI tests as a non-root desktop user.');
const root=path.resolve(__dirname,'..');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'clarune-chrome-'));
const out=process.env.CLARUNE_CAPTURE_DIR||tmp;fs.mkdirSync(out,{recursive:true});
const checks=[];let application,ui,server;const errors=[];
const report=(name,details={})=>{checks.push({name,pass:true,...details});console.log('PASS',name);};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let n=0;n<100;n++){const r=await fn();if(r)return r;await wait(50);}throw new Error('Timed out waiting for UI state');}
async function state(){return ui.evaluate(()=>window.clarune.getState());}
async function act(type,payload={}){const r=await ui.evaluate(({type,payload})=>window.clarune.act(type,payload),{type,payload});assert.equal(r.ok,true,`${type}: ${r.error||''}`);await wait(80);return r;}
async function rects(){return ui.evaluate(()=>{const box=s=>{const r=document.querySelector(s).getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom,right:r.right};};return {strip:box('#tab-strip'),tabs:box('#top-tabs'),bar:box('.topbar'),view:box('#viewport'),side:box('.sidebar'),plus:box('#top-new-tab'),controls:box('.window-controls'),address:box('#address'),width:innerWidth};});}
async function launch(){application=await electron.launch({executablePath:require('electron'),chromiumSandbox:true,args:[root,...(!process.env.DISPLAY?['--ozone-platform=headless','--disable-gpu']:['--disable-gpu']),`--user-data-dir=${tmp}/profile`],env:{...process.env,XDG_CACHE_HOME:tmp+'/cache',XDG_DATA_HOME:tmp+'/data'},timeout:30000});ui=await application.firstWindow();ui.on('pageerror',e=>errors.push(String(e)));await ui.waitForFunction(()=>!!window.clarune);await until(async()=>((await state()).tabs.length>0));ui.setDefaultTimeout(6000);await wait(250);}
async function assertTop(){const r=await rects();assert.equal(r.strip.y,0);assert.equal(r.strip.bottom,r.bar.y);assert.equal(r.bar.bottom,r.view.y);assert.equal(r.view.x,0);assert.equal(r.side.width,0);assert.ok(r.tabs.bottom<=r.bar.y);assert.ok(r.address.width>400);return r;}
(async()=>{
  server=http.createServer((req,res)=>{if(req.url==='/brand.svg'){res.writeHead(200,{'Content-Type':'image/svg+xml','Cache-Control':'max-age=3600'});res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#1254aa"/><path d="M7 16 13 22 25 9" fill="none" stroke="white" stroke-width="4"/></svg>');return;}res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><html><head><title>本地网页测试</title><link rel="icon" type="image/svg+xml" href="/brand.svg"></head><body><h1>Clarune layout fixture</h1><p>A real webpage beneath the browser toolbar.</p></body></html>');});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
  await launch();assert.equal((await state()).settings.tabLayout,'top');
  const initial=await assertTop();report('top tabs above address bar, no leftover sidebar, full-width content',initial);
  const img=ui.locator('.clarune-symbol');await until(()=>img.evaluate(n=>n.complete&&n.naturalWidth===512));
  assert.equal(await img.getAttribute('src'),'/assets/icon.svg');
  const homeText=await ui.locator('#home').innerText();assert.ok(homeText.includes('Clarune'));assert.ok(!homeText.includes('让浏览回归专注'));
  assert.equal(await ui.locator('#top-tabs .tab-brand-icon').count(),1);report('new blue icon is loaded in home and new-tab favicons from the same asset');
  await ui.locator('#top-new-tab').click();await until(async()=>((await state()).tabs.length===2));
  await ui.locator('#top-new-tab').click();await until(async()=>((await state()).tabs.length===3));
  const three=(await state()).tabs.map(t=>t.id);
  await ui.locator('#top-tabs .tab-item').first().click();await until(async()=>((await state()).activeTabId===three[0]));
  await ui.locator('#top-tabs .tab-item').first().press('ArrowRight');await until(async()=>((await state()).activeTabId===three[1]));
  await ui.locator('#top-tabs .tab-item.active .tab-close').click();await until(async()=>((await state()).tabs.length===2));
  await ui.keyboard.press('Control+t');await until(async()=>((await state()).tabs.length===3));
  report('top-row plus, tab activation, horizontal keyboard selection, close and Ctrl+T work');
  await ui.screenshot({path:path.join(out,'Clarune-beta2-top-home.png')});
  await ui.screenshot({path:path.join(out,'Clarune-beta2-topbar.png'),clip:{x:0,y:0,width:initial.width,height:110}});
  // Use the actual visible layout picker rather than only calling settings IPC.
  await ui.locator('#layout-toggle').click();await ui.getByRole('menuitem',{name:'侧边标签栏',exact:true}).click();
  await until(async()=>((await state()).settings.tabLayout==='sidebar'));let r=await rects();assert.ok(r.side.width>=180);assert.ok(r.view.x>=r.side.width);assert.equal(await ui.locator('#top-tabs').isVisible(),false);
  assert.equal(await ui.locator('#tabs .tab-item').count(),3);await ui.screenshot({path:path.join(out,'Clarune-beta2-sidebar.png')});
  await ui.locator('#layout-toggle').click();await ui.getByRole('menuitem',{name:'顶部 · 仅图标',exact:true}).click();await until(async()=>((await state()).settings.tabLayout==='icons'));await assertTop();assert.equal(await ui.locator('#top-tabs .tab-label').first().isVisible(),false);
  await ui.locator('#layout-toggle').click();await ui.getByRole('menuitem',{name:'顶部标签栏',exact:true}).click();await until(async()=>((await state()).settings.tabLayout==='top'));await assertTop();
  report('the layout picker switches sidebar / icon-only / top without losing tabs');
  await ui.locator('#tab-search').click();await ui.locator('.tab-picker-search').fill('新标签页');assert.equal(await ui.locator('.tab-picker-item').count(),3);await ui.locator('.tab-picker-item').first().click();assert.equal(await ui.locator('.tab-picker').count(),0);report('top-left tab search lists and activates real tabs');
  // The icon declared by a webpage wins over a guessed /favicon.ico.
  await act('navigate',{input:base+'/document'});await until(async()=>{const s=await state(),t=s.tabs.find(t=>t.id===s.activeTabId);return t.favicon===base+'/brand.svg'&&!t.loading;});
  const favicon=ui.locator('#top-tabs .tab-item.active .favicon-img');await until(()=>favicon.evaluate(n=>n.complete&&n.naturalWidth>0));assert.equal(await favicon.getAttribute('src'),base+'/brand.svg');
  r=await rects();const native=await application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].contentView.children.filter(v=>v.getVisible()).map(v=>v.getBounds()));assert.equal(native.length,1);assert.equal(native[0].y,Math.round(r.view.y+1));assert.equal(native[0].x,1);
  report('real webpage-declared favicon is displayed; native webpage starts below the toolbar',{favicon:base+'/brand.svg',nativeBounds:native[0]});
  await act('home');
  // Drag a real tab onto another real tab; do not simulate success by only calling IPC.
  let ids=(await state()).tabs.map(t=>t.id);const source=ui.locator(`[data-tab-id="${ids[2]}"]`);const target=ui.locator(`[data-tab-id="${ids[0]}"]`);
  await source.dragTo(target,{targetPosition:{x:8,y:16}});await until(async()=>((await state()).tabs[0].id===ids[2]));report('horizontal drag-and-drop changes the persisted tab order');
  const pinned=(await state()).tabs[0].id;await act('tab:pin',{id:pinned});assert.equal(await ui.locator(`[data-tab-id="${pinned}"]`).getAttribute('class').then(c=>c.includes('pinned')),true);assert.ok((await ui.locator(`[data-tab-id="${pinned}"]`).boundingBox()).width<=42);await act('tab:pin',{id:pinned});report('pinned top tabs collapse to favicon width');
  for(let n=0;n<20;n++)await act('tab:new');r=await assertTop();assert.ok(r.plus.right<=r.controls.x);assert.ok(r.controls.right<=r.width);assert.ok(r.tabs.right<=r.plus.x);
  const last=await ui.locator('#top-tabs .tab-item.active').boundingBox();assert.ok(last.x>=r.tabs.x-1&&last.x+last.width<=r.tabs.right+1);report('overflow tabs scroll; the selected tab, plus and window controls remain reachable');
  // Smaller window must not hide the close / maximize / minimize buttons.
  await application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].unmaximize());await wait(250);await application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(900,620));await wait(250);r=await assertTop();assert.equal(await ui.locator('[data-action="window:close"]').isVisible(),true);assert.equal(r.width,900);assert.ok(r.controls.right<=900);report('900-pixel window retains full window controls and usable address bar');
  await application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1380,900));await wait(200);
  if(process.env.DISPLAY){await ui.locator('[data-action="window:maximize"]').click();await until(async()=>((await state()).maximized));assert.equal(await ui.locator('[data-action="window:maximize"] use').getAttribute('href'),'#i-restore');await ui.locator('[data-action="window:maximize"]').click();await until(async()=>!(await state()).maximized);report('real window-manager maximize and restore update the control glyph');}
  const all=(await state()).tabs;for(const t of all.slice(3))await act('tab:close',{id:t.id});await act('settings:update',{theme:'dark'});await ui.screenshot({path:path.join(out,'Clarune-beta2-dark.png')});await act('settings:update',{theme:'light'});
  await act('settings:update',{tabLayout:'sidebar'});await application.close();application=null;await launch();assert.equal((await state()).settings.tabLayout,'sidebar');assert.equal((await state()).tabs.length,3);await act('settings:update',{tabLayout:'top'});await assertTop();report('explicit layout selection and tab count survive restarting the application');
  assert.deepEqual(errors,[]);report('no renderer JavaScript exceptions during the tested interactions');
  await application.close();application=null;
  const result={date:new Date().toISOString(),version:'0.2.0-beta.2',sandbox:true,softwareRendering:true,windowManager:process.env.DISPLAY?'X11':'headless',passed:checks.length,failed:0,checks,errors};fs.writeFileSync(path.join(out,'chrome-ui-results.json'),JSON.stringify(result,null,2));console.log('RESULT_FILE',path.join(out,'chrome-ui-results.json'));
})().catch(async err=>{console.error(err.stack);if(ui){try{await ui.screenshot({path:path.join(out,'chrome-ui-failure.png')});console.error('STATE',JSON.stringify(await state()));}catch{}}if(application){try{await application.evaluate(({app})=>app.exit(1));}catch{}}process.exitCode=1;}).finally(()=>server?.close());
