'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {safeFavicon}=require('../src/shared/favicons.cjs');
const {sanitizeSettings}=require('../src/main/store.cjs');
const root=path.resolve(__dirname,'..');

test('new profiles default to top tabs while explicit sidebar and icon layouts survive',()=>{
  assert.equal(sanitizeSettings({}).tabLayout,'top');
  for(const tabLayout of ['top','sidebar','icons'])assert.equal(sanitizeSettings({tabLayout}).tabLayout,tabLayout);
});
test('favicon URLs permit image data and web URLs but not privileged or credential-bearing URLs',()=>{
  for(const url of ['https://example.com/a.png','http://localhost:8023/icon.ico','data:image/png;base64,aGVsbG8='])assert.equal(safeFavicon(url),url);
  for(const url of ['javascript:alert(1)','file:///etc/passwd','clarune-ui://app/index.html','https://user:pass@example.com/logo.png','data:text/html;base64,YQ==','data:image/svg+xml;base64,YQ==',undefined,{},'https://example.com/'+ 'x'.repeat(9000),'data:image/png;base64,'+'a'.repeat(200000)])assert.equal(safeFavicon(url),'');
});
test('the actual tab strip precedes the navigation toolbar and contains window buttons',()=>{
  const html=fs.readFileSync(path.join(root,'src/renderer/index.html'),'utf8');
  const start=html.indexOf('id="tab-strip"'),end=html.indexOf('</header>',start);
  for(const id of ['id="top-tabs"','id="top-new-tab"','data-action="window:close"'])assert.ok(html.indexOf(id)>start && html.indexOf(id)<end,id);
  assert.ok(end<html.indexOf('id="address-form"'));
  assert.equal((html.match(/id="top-tabs"/g)||[]).length,1);
});
test('all application-brand surfaces use the actual SVG asset, not a second CSS logo',()=>{
  const html=fs.readFileSync(path.join(root,'src/renderer/index.html'),'utf8');
  assert.match(html, /class="clarune-symbol" src="\/assets\/icon.svg"/);
  assert.match(html, /class="brand-mark" src="\/assets\/icon.svg"/);
  assert.match(html, /class="profile-avatar" src="\/assets\/icon.svg"/);
  const css=fs.readFileSync(path.join(root,'src/renderer/styles.css'),'utf8')+fs.readFileSync(path.join(root,'src/renderer/chrome.css'),'utf8');
  assert.doesNotMatch(css,/\.(?:brand-mark|clarune-symbol):(?:before|after)/);
  const png=fs.readFileSync(path.join(root,'assets/icon.png'));
  const large=fs.readFileSync(path.join(root,'assets/icons/512x512/clarune.png'));
  assert.deepEqual(png,large);assert.equal(png.readUInt32BE(16),512);
  for(const size of [16,24,32,48,64,128,256,512])assert.equal(fs.readFileSync(path.join(root,`assets/icons/${size}x${size}/clarune.png`)).readUInt32BE(16),size);
});
test('favicon rendering no longer asks Google/third-party icon aggregators or generates letter badges',()=>{
  const source=fs.readFileSync(path.join(root,'src/renderer/app.js'),'utf8');
  assert.doesNotMatch(source,/google\.com\/s2|duckduckgo\.com\/ip3|initial\(/);
  assert.match(source,/faviconFallback/);assert.match(source,/tab\.favicon/);
  assert.match(fs.readFileSync(path.join(root,'src/main/main.cjs'),'utf8'),/page-favicon-updated/);
});
test('desktop integration switches the icon cache key and installs raster resolutions',()=>{
  const source=fs.readFileSync(path.join(root,'scripts/install-user.sh'),'utf8');
  assert.match(source,/Icon=clarune-v02/);assert.match(source,/gtk-update-icon-cache/);
  for(const n of ['16','24','32','48','64','128','256','512'])assert.ok(source.includes(n));
});


test('new tab includes a local games entry and three offline games', () => {
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
  assert.match(html, /id="home-games"/);
  assert.match(app, /\['2048','数字合成'/);
  assert.match(app, /\['memory','记忆翻牌'/);
  assert.match(app, /\['snake','贪吃蛇'/);
  assert.match(app, /function renderQuickLinks\(\)[\s\S]*state\.history/);
});
