'use strict';
(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const el = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = String(text); return n; };
  const icon = (name) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', `#i-${name}`); s.append(u); s.setAttribute('aria-hidden', 'true'); return s; };
  const api = window.clarune;
  const engineNames = { duckduckgo: 'DuckDuckGo', bing: 'Bing', google: 'Google', baidu: '百度' };
  const colors = ['#427d68', '#8a72a5', '#b17b58', '#5b83a3', '#b36d85', '#8d9461'];
  let state = { tabs: [], workspaces: [], bookmarks: [], history: [], downloads: [], settings: {}, stats: {}, find: {}, reader: null };
  let overlay = null, lastTabSignature = '', lastWorkspaceSignature = '', lastQuickSignature = '', previousTab = '', previousReader = '';
  let layoutFrame = 0, findTimer = 0, readerSize = 18, paletteIndex = 0, paletteItems = [];
  let lastFocus = null, lastPanelSignature = '';
  const activeTab = () => state.tabs.find(t => t.id === state.activeTabId);
  const webTab = (tab) => Boolean(tab && /^https?:\/\//i.test(tab.url || ''));
  const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
  const knownFavicons = new Map();
  const safeIcon = value => {
    if (typeof value !== 'string') return '';
    if (/^data:image\/(?:png|jpeg|webp|gif|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=]+$/i.test(value)) return value.length <= 196608 ? value : '';
    if (value.length > 8192) return '';
    try { const u = new URL(value); return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password ? u.href : ''; } catch { return ''; }
  };
  const faviconFallback = () => { const node = el('span','favicon-fallback'); node.append(icon('globe')); return node; };
  const brandIcon = (className='tab-brand-icon') => { const image=el('img',className); image.src='/assets/icon.svg'; image.alt=''; return image; };
  function faviconImage(url, title='', reported='') {
    try {
      const u=new URL(url); if (!['http:','https:'].includes(u.protocol)) return null;
      const fallback=u.origin+'/favicon.ico';
      const preferred=safeIcon(reported) || knownFavicons.get(u.origin) || fallback;
      const wrapper=el('span','site-favicon'); wrapper.append(faviconFallback());
      const img=el('img','favicon-img'); img.alt=''; img.referrerPolicy='no-referrer'; img.decoding='async'; img.src=preferred;
      img.addEventListener('load',()=>{wrapper.classList.add('loaded');});
      img.addEventListener('error',()=>{
        if (img.dataset.fallback!=='1' && img.src!==fallback) {img.dataset.fallback='1';img.src=fallback;}
        else {img.remove();wrapper.classList.remove('loaded');}
      });
      wrapper.append(img); return wrapper;
    } catch { return null; }
  }
  const keyLabel = (text) => state.platform === 'darwin' ? text.replaceAll('Ctrl', '⌘').replaceAll('Alt', '⌥') : text;
  function toast(message, error = false) {
    if (!message) return;
    const n = el('div', `toast${error ? ' error' : ''}`, message);
    $('#toast-root').append(n);
    setTimeout(() => n.remove(), error ? 6000 : 3500);
  }
  async function act(type, payload = {}) {
    if (!api) { toast('请通过 Clarune 桌面程序启动。', true); return { ok: false }; }
    try { const result = await api.act(type, payload); if (result && result.ok === false) toast(result.error || '操作未完成，请重试。', true); return result; }
    catch (err) { toast(err?.message || '操作未完成，请重试。', true); return { ok: false }; }
  }
  function actionButton(text, iconName, callback, className = 'text-button') {
    const b = el('button', className); b.type = 'button'; if (iconName) b.append(icon(iconName)); b.append(el('span', '', text)); b.addEventListener('click', callback); return b;
  }
  function smallButton(label, iconName, callback) {
    const b = el('button', 'icon-button'); b.type = 'button'; b.title = label; b.setAttribute('aria-label', label); b.append(icon(iconName)); b.addEventListener('click', callback); return b;
  }
  function scheduleLayout() {
    if (layoutFrame) return;
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = 0;
      const r = $('#viewport').getBoundingClientRect(); const tab = activeTab();
      const hidden = Boolean(overlay || !webTab(tab) || state.reader || tab?.error);
      api?.layout({ x: Math.round(r.x + 1), y: Math.round(r.y + 1), width: Math.max(1, Math.round(r.width - 2)), height: Math.max(1, Math.round(r.height - 2)), hidden });
    });
  }
  const themeQuery = window.matchMedia('(prefers-color-scheme: dark)');
  function applyTheme() { const setting = state.settings.theme || 'system'; document.documentElement.dataset.theme = setting === 'system' ? (themeQuery.matches ? 'dark' : 'light') : setting; }
  themeQuery.addEventListener('change', applyTheme);
  function syncState(next) {
    if (!next || !Array.isArray(next.tabs)) return;
    const tabChanged = state.activeTabId !== next.activeTabId;
    state = { ...state, ...next, settings: { ...state.settings, ...(next.settings || {}) }, stats: { ...state.stats, ...(next.stats || {}) } };
    applyTheme();
    document.body.classList.toggle('private-mode', Boolean(state.private));
    $('#private-banner').hidden = !state.private;
    $('#titlebar-private').hidden = !state.private;
    for(const tab of state.tabs) { const value=safeIcon(tab.favicon); if(value && webTab(tab)) knownFavicons.set(new URL(tab.url).origin,value); }
    document.documentElement.dataset.tabLayout = state.settings.tabLayout || 'top';
    $('#tabs').hidden = (state.settings.tabLayout || 'top') !== 'sidebar';
    $('#top-tabs').hidden = (state.settings.tabLayout || 'top') === 'sidebar';
    const maxButton=$('[data-action="window:maximize"]'); maxButton.title=state.maximized?'还原':'最大化'; maxButton.setAttribute('aria-label',maxButton.title); $('use',maxButton).setAttribute('href',state.maximized?'#i-restore':'#i-maximize');
    $('#layout-toggle use').setAttribute('href',(state.settings.tabLayout||'top')==='sidebar'?'#i-sidebar':'#i-tabs-top');
    $('#search-engine-label').textContent = engineNames[state.settings.searchEngine] || 'DuckDuckGo';
    const dl=$('#domain-suggestions'); if(dl){const rows=[...(state.bookmarks||[]),...(state.history||[])];const seen=new Set();const opts=[];for(const item of rows){try{const u=new URL(item.url);const host=u.hostname;if(!seen.has(host)){seen.add(host);opts.push(Object.assign(document.createElement('option'),{value:host,label:item.title||host}));}}catch{}}dl.replaceChildren(...opts.slice(0,80));}
    renderWorkspaces(); renderTabs(); renderToolbar(); renderContent(); renderQuickLinks();
    if (tabChanged && !$('#home').hidden) $('#home').scrollTop = 0;
    const activeDownloads = state.downloads.filter(d => d.state === 'progressing' || d.state === 'paused').length;
    $('#download-count').hidden = activeDownloads === 0; $('#download-count').textContent = activeDownloads;
    if (overlay?.kind === 'panel') refreshPanel();
    scheduleLayout();
  }
  function renderWorkspaces() {
    const signature = JSON.stringify([state.workspaces, state.activeWorkspaceId]);
    if (signature === lastWorkspaceSignature) return; lastWorkspaceSignature = signature;
    const nodes = state.workspaces.map(w => {
      const b = el('button', `workspace-button${w.id === state.activeWorkspaceId ? ' active' : ''}`);
      b.title = `${w.name} · 右键管理工作区`; b.setAttribute('aria-pressed', String(w.id === state.activeWorkspaceId));
      const dot = el('span', 'workspace-dot'); dot.style.backgroundColor = validColor(w.color);
      b.append(dot, el('span', 'workspace-label', w.name));
      b.addEventListener('click', () => { closeOverlay(); act('workspace:activate', { id: w.id }); });
      b.addEventListener('contextmenu', event => { event.preventDefault(); workspaceMenu(w, event.clientX, event.clientY); });
      b.addEventListener('dragover', event => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; });
      b.addEventListener('drop', event => { event.preventDefault(); const id = event.dataTransfer.getData('text/x-clarune-tab'); if (state.tabs.some(t => t.id === id)) act('tab:move', { id, workspaceId: w.id }); });
      return b;
    });
    $('#workspaces').replaceChildren(...nodes);
    $('#top-workspace').hidden = state.workspaces.length <= 1;
    $('#top-workspace span').textContent = state.workspaces.find(w=>w.id===state.activeWorkspaceId)?.name || '工作区';
  }
  function validColor(color) { return /^#[a-f\d]{6}$/i.test(color || '') ? color : colors[0]; }
  function renderTabs() {
    const layout = state.settings.tabLayout || 'top';
    const horizontal=layout!=='sidebar';
    const container=horizontal?$('#top-tabs'):$('#tabs');
    const visible=state.tabs.filter(t=>t.workspaceId===state.activeWorkspaceId).sort((a,b)=>Number(Boolean(b.pinned))-Number(Boolean(a.pinned)));
    const signature=JSON.stringify([layout,visible.map(t=>[t.id,t.title,t.url,t.favicon,t.loading,t.pinned,t.muted,t.audible,t.suspended]),state.activeTabId]);
    $('#tab-count').textContent=visible.length;
    if(signature===lastTabSignature)return;lastTabSignature=signature;
    const scroll=container.scrollLeft, focused=document.activeElement?.closest('.tab-item')?.dataset.tabId;
    const nodes=visible.map((tab,index)=>{
      const row=el('div',`tab-item${tab.id===state.activeTabId?' active':''}${tab.suspended?' suspended':''}${tab.pinned?' pinned':''}`);
      row.dataset.tabId=tab.id; row.setAttribute('role','tab');row.setAttribute('aria-selected',String(tab.id===state.activeTabId));row.tabIndex=tab.id===state.activeTabId?0:-1;
      row.title=`${tab.title||'新标签页'}${webTab(tab)?'\n'+tab.url:''}${tab.suspended?'\n已休眠 · 点击唤醒':''}`;
      row.draggable=true;
      const tile=el('span','tab-icon');
      tile.append(webTab(tab)?(faviconImage(tab.url,tab.title,tab.favicon)||faviconFallback()):brandIcon());
      if(tab.loading)tile.append(el('span','spinner'));
      row.append(tile,el('span','tab-label',tab.title||(webTab(tab)?host(tab.url):'新标签页')));
      if(tab.pinned){const pin=icon('pin');pin.classList.add('tab-pin');row.append(pin);}
      if(tab.audible||tab.muted){const mute=smallButton(tab.muted?'取消静音':'静音',tab.muted?'muted':'volume',event=>{event.stopPropagation();act('tab:mute',{id:tab.id});});mute.classList.add('tab-audio');row.append(mute);}
      const close=smallButton('关闭标签页','close',event=>{event.stopPropagation();act('tab:close',{id:tab.id});});close.classList.add('tab-close');close.tabIndex=-1;row.append(close);
      row.addEventListener('click',()=>{closeOverlay();act('tab:activate',{id:tab.id});});
      row.addEventListener('keydown',event=>{
        if(event.target!==row)return;
        if(event.key==='Enter'||event.key===' '){event.preventDefault();act('tab:activate',{id:tab.id});}
        if(event.key==='Delete'){event.preventDefault();act('tab:close',{id:tab.id});}
        const nextKey=horizontal?'ArrowRight':'ArrowDown',prevKey=horizontal?'ArrowLeft':'ArrowUp';
        let target;
        if(event.key===nextKey||event.key===prevKey)target=visible[(index+(event.key===nextKey?1:-1)+visible.length)%visible.length];
        if(event.key==='Home')target=visible[0];if(event.key==='End')target=visible.at(-1);
        if(target){event.preventDefault();act('tab:activate',{id:target.id});}
      });
      row.addEventListener('auxclick',event=>{if(event.button===1){event.preventDefault();act('tab:close',{id:tab.id});}});
      row.addEventListener('contextmenu',event=>{event.preventDefault();tabMenu(tab,event.clientX,event.clientY);});
      row.addEventListener('dragstart',event=>{event.dataTransfer.setData('text/x-clarune-tab',tab.id);event.dataTransfer.effectAllowed='move';});
      row.addEventListener('dragover',event=>{
        if(![...event.dataTransfer.types].includes('text/x-clarune-tab'))return;
        event.preventDefault();event.dataTransfer.dropEffect='move';
        const r=row.getBoundingClientRect(),after=horizontal?event.clientX>r.x+r.width/2:event.clientY>r.y+r.height/2;
        row.classList.toggle('drag-before',!after);row.classList.toggle('drag-after',after);
      });
      row.addEventListener('dragleave',()=>row.classList.remove('drag-before','drag-after'));
      row.addEventListener('drop',event=>{event.preventDefault();const id=event.dataTransfer.getData('text/x-clarune-tab');const after=row.classList.contains('drag-after');row.classList.remove('drag-before','drag-after');if(id)act('tab:reorder',{id,beforeId:tab.id,after});});
      row.addEventListener('dragend',()=>$$('.drag-before,.drag-after').forEach(n=>n.classList.remove('drag-before','drag-after')));
      return row;
    });
    container.replaceChildren(...nodes); (horizontal?$('#tabs'):$('#top-tabs')).replaceChildren();
    container.scrollLeft=scroll;
    const selected=$('.tab-item.active',container);
    if(focused)selected?.focus({preventScroll:true});
    selected?.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
  }
  function renderToolbar() {
    const tab = activeTab();
    $('#nav-back').disabled = !tab?.canGoBack; $('#nav-forward').disabled = !tab?.canGoForward;
    $('#nav-reload').disabled = !webTab(tab);
    $('#nav-reload').title = tab?.loading ? '停止加载' : keyLabel('刷新 · Ctrl R');
    $('#nav-reload').setAttribute('aria-label', tab?.loading ? '停止加载' : '刷新');
    $('#nav-reload use').setAttribute('href', tab?.loading ? '#i-close' : '#i-reload');
    $('#bookmark-page').disabled = !webTab(tab); $('#reader-toggle').disabled = !webTab(tab); $('#translate-toggle').disabled = !webTab(tab);
    $('#bookmark-page').classList.toggle('bookmarked', state.bookmarks.some(b => b.url === tab?.url));
    $('#reader-toggle').classList.toggle('active', Boolean(state.reader));
    $('#split-toggle').classList.toggle('active', Boolean(state.splitTabId));
    $('#site-info use').setAttribute('href', webTab(tab) ? (tab.error ? '#i-warning' : tab.loading ? '#i-globe' : tab.url.startsWith('https://') ? '#i-lock' : '#i-warning') : '#i-search');
    $('#site-info').title = tab?.error ? '页面加载失败 · 连接未确认' : tab?.loading ? '页面正在加载 · 连接待确认' : '网站与隐私信息';
    if (document.activeElement !== $('#address') || previousTab !== state.activeTabId) $('#address').value = webTab(tab) ? tab.url : '';
    previousTab = state.activeTabId;
    $('#loading-line').hidden = !tab?.loading;
    const zoomLabel = $('.menu-zoom-reset'); if (zoomLabel) zoomLabel.textContent = `${Math.round((tab?.zoom || 1) * 100)}%`;
    const find = state.find || {};
    $('#findbar').hidden = !find.active;
    if (document.activeElement !== $('#find-input')) $('#find-input').value = find.query || '';
    $('#find-count').textContent = `${find.activeMatch || 0} / ${find.matches || 0}`;
    $('#split-strip').hidden = !state.splitTabId;
    const second = state.tabs.find(t => t.id === state.splitTabId);
    $('#split-label').textContent = second ? `分屏 · ${second.title || host(second.url) || '第二页面'}` : '分屏浏览';
    document.title = `${tab?.title && webTab(tab) ? `${tab.title} — ` : ''}Clarune${state.private ? ' · 隐私窗口' : ''}`;
  }
  function renderContent() {
    const tab = activeTab(); const isReader = Boolean(state.reader); const isError = Boolean(tab?.error) && !isReader;
    $('#home').hidden = webTab(tab) || isReader || isError;
    $('#error-page').hidden = !isError; $('#reader').hidden = !isReader;
    $('#viewport').classList.toggle('web-active', webTab(tab) && !isReader && !isError);
    $('#page-loading').hidden = true;
    if (isError) {
      $('#error-description').textContent = tab.error.description || '暂时无法打开这个页面，请检查网络后重试。';
      $('#error-url').textContent = tab.error.url || tab.url; $('#error-code').textContent = `错误代码：${tab.error.code || 'UNKNOWN'}`;
    }
    if (isReader) {
      const r = state.reader; const signature = `${r.tabId}|${r.url}|${r.title}|${r.textContent?.length}`;
      if (signature !== previousReader) {
        previousReader = signature; $('#reader-title').textContent = r.title || '阅读模式';
        $('#reader-byline').textContent = r.byline || ''; $('#reader-source').textContent = host(r.url);
        $('#reader-body').textContent = r.textContent || ''; $('#reader').scrollTop = 0;
      }
      $('#reader-time').textContent = `约 ${Math.max(1, Math.ceil((r.wordCount || 500) / 250))} 分钟阅读`;
    } else previousReader = '';
  }
  function renderQuickLinks() {
    const defaults=[{title:'ChatGPT',url:'https://chatgpt.com/'},{title:'GitHub',url:'https://github.com/'},{title:'YouTube',url:'https://www.youtube.com/'},{title:'Gmail',url:'https://mail.google.com/'},{title:'哔哩哔哩',url:'https://www.bilibili.com/'},{title:'Google',url:'https://www.google.com/'}];
    const ranked=(state.history||[]).filter(x=>/^https?:\/\//i.test(x.url||'')).slice().sort((a,b)=>(b.visitCount||1)-(a.visitCount||1)||b.visitedAt-a.visitedAt);
    const links=[]; const seen=new Set();
    for(const item of ranked){const key=host(item.url);if(!key||seen.has(key))continue;seen.add(key);links.push(item);if(links.length===6)break;}
    for(const item of defaults){const key=host(item.url);if(!seen.has(key)&&links.length<6){seen.add(key);links.push(item);}}
    const signature=JSON.stringify(links.map(link=>[link.url,link.title,link.visitCount,knownFavicons.get(new URL(link.url).origin)]));if(signature===lastQuickSignature)return;lastQuickSignature=signature;
    $('#quick-links').replaceChildren(...links.map(link=>{const b=el('button','quick-link');b.title=link.title||link.url;const qicon=el('span','quick-icon');qicon.append(faviconImage(link.url,link.title)||faviconFallback());b.append(qicon,el('span','quick-link-name',link.title||host(link.url)));b.addEventListener('click',event=>{act(event.ctrlKey||event.metaKey?'tab:new':'navigate',event.ctrlKey||event.metaKey?{url:link.url}:{input:link.url});});b.addEventListener('auxclick',event=>{if(event.button===1){event.preventDefault();act('tab:new',{url:link.url});}});return b;}));
  }
  function openGames() {
    const backdrop=prepareOverlay('games','overlay-backdrop');
    const panel=el('section','drawer games-drawer');panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label','离线小游戏');backdrop.append(panel);
    const head=el('div','drawer-head');head.append(el('div','drawer-title','离线小游戏'),smallButton('关闭','close',()=>closeOverlay(true)));panel.append(head);
    const body=el('div','drawer-body games-body');panel.append(body);
    const grid=el('div','games-grid');body.append(grid);
    const games=[['2048','数字合成','合并数字，挑战 2048。'],['memory','记忆翻牌','找出所有相同的图案。'],['snake','贪吃蛇','收集食物，避开自己。']];
    for(const [id,title,desc] of games){const card=el('button','game-card');card.append(el('strong','',title),el('span','',desc));card.addEventListener('click',()=>launchGame(body,id,title));grid.append(card);}
  }
  function launchGame(body,id,title){
    body.replaceChildren();const bar=el('div','game-toolbar');bar.append(actionButton('全部游戏','back',openGames),el('strong','',title));body.append(bar);
    if(id==='2048'){
      const board=el('div','game-2048');body.append(board);let cells=Array(16).fill(0);const spawn=()=>{const free=cells.map((v,i)=>v? -1:i).filter(i=>i>=0);if(free.length)cells[free[Math.floor(Math.random()*free.length)]]=Math.random()<.9?2:4;};
      const draw=()=>{board.replaceChildren(...cells.map(v=>{const c=el('div',`tile tile-${v||0}`,v||'');return c;}));};
      const move=dir=>{const old=cells.join(',');for(let line=0;line<4;line++){let ids=Array.from({length:4},(_,i)=>dir==='left'?line*4+i:dir==='right'?line*4+3-i:dir==='up'?i*4+line:(3-i)*4+line);let vals=ids.map(i=>cells[i]).filter(Boolean),out=[];for(let i=0;i<vals.length;i++){if(vals[i]===vals[i+1]){out.push(vals[i]*2);i++;}else out.push(vals[i]);}while(out.length<4)out.push(0);ids.forEach((ix,i)=>cells[ix]=out[i]);}if(old!==cells.join(',')){spawn();draw();}};
      spawn();spawn();draw();const key=e=>{const map={ArrowLeft:'left',ArrowRight:'right',ArrowUp:'up',ArrowDown:'down'};if(map[e.key]){e.preventDefault();move(map[e.key]);}};window.addEventListener('keydown',key);overlay.gameCleanup=()=>window.removeEventListener('keydown',key);
      const controls=el('div','game-controls');for(const [label,dir] of [['←','left'],['↑','up'],['↓','down'],['→','right']]){const b=el('button','secondary-button',label);b.addEventListener('click',()=>move(dir));controls.append(b);}body.append(controls);
    } else if(id==='memory'){
      const board=el('div','memory-board');body.append(board);const faces=['◆','●','▲','★','♥','✦'];let deck=[...faces,...faces].sort(()=>Math.random()-.5),open=[],matched=new Set();
      const draw=()=>{board.replaceChildren(...deck.map((face,i)=>{const b=el('button','memory-card',matched.has(i)||open.includes(i)?face:'?');b.disabled=matched.has(i)||open.includes(i);b.addEventListener('click',()=>{if(open.length===2)return;open.push(i);draw();if(open.length===2){if(deck[open[0]]===deck[open[1]]){open.forEach(x=>matched.add(x));open=[];setTimeout(draw,180);}else setTimeout(()=>{open=[];draw();},650);}});return b;}));};draw();
    } else {
      const board=el('div','snake-board');body.append(board);let snake=[ [7,7],[6,7],[5,7] ],food=[10,7],dir=[1,0],timer=null,alive=true;
      const draw=()=>{board.replaceChildren(...Array.from({length:225},(_,i)=>{const x=i%15,y=Math.floor(i/15),c=el('span','snake-cell');if(snake.some(p=>p[0]===x&&p[1]===y))c.classList.add('snake-body');if(food[0]===x&&food[1]===y)c.classList.add('snake-food');return c;}));};
      const step=()=>{const h=[snake[0][0]+dir[0],snake[0][1]+dir[1]];if(h[0]<0||h[0]>=15||h[1]<0||h[1]>=15||snake.some(p=>p[0]===h[0]&&p[1]===h[1])){clearInterval(timer);alive=false;toast('游戏结束');return;}snake.unshift(h);if(h[0]===food[0]&&h[1]===food[1])food=[Math.floor(Math.random()*15),Math.floor(Math.random()*15)];else snake.pop();draw();};
      const key=e=>{const m={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]};const n=m[e.key];if(n&&n[0]!==-dir[0]&&n[1]!==-dir[1]){dir=n;e.preventDefault();}};window.addEventListener('keydown',key);overlay.gameCleanup=()=>{clearInterval(timer);window.removeEventListener('keydown',key);};timer=setInterval(step,150);draw();
    }
  }

  function closeOverlay(restoreFocus = false) {
    if (!overlay) return;
    if (overlay.gameCleanup) overlay.gameCleanup();
    overlay = null; $('#overlay-root').replaceChildren(); $('#app-menu').setAttribute('aria-expanded', 'false'); lastPanelSignature = ''; scheduleLayout();
    if (restoreFocus && lastFocus?.isConnected) lastFocus.focus();
  }
  function prepareOverlay(kind, className) {
    closeOverlay(); lastFocus = document.activeElement;
    const backdrop = el('div', className || 'overlay-backdrop');
    overlay = { kind, backdrop }; $('#overlay-root').append(backdrop);
    backdrop.addEventListener('mousedown', event => { if (event.target === backdrop) closeOverlay(true); });
    scheduleLayout(); return backdrop;
  }
  function panelHeader(drawer, name, title, subtitle) {
    const head = el('div', 'drawer-head'); const heading = el('div', 'drawer-title'); heading.append(el('span', 'eyebrow', name), el('h2', '', title)); if (subtitle) heading.append(el('p', '', subtitle));
    head.append(heading, smallButton('关闭面板', 'close', () => closeOverlay(true))); drawer.append(head);
  }
  function openPanel(name) {
    if (!['bookmarks', 'history', 'downloads', 'settings', 'help', 'privacy'].includes(name)) return;
    const backdrop = prepareOverlay('panel'); overlay.name = name; overlay.filter = '';
    const drawer = el('section', 'drawer'); drawer.setAttribute('role', 'dialog'); drawer.setAttribute('aria-modal', 'true'); drawer.setAttribute('aria-label', ({bookmarks:'书签',history:'历史记录',downloads:'下载',settings:'设置',help:'使用帮助',privacy:'网站与隐私信息'})[name]);
    backdrop.append(drawer); overlay.drawer = drawer;
    const titles = { bookmarks: ['COLLECT WHAT MATTERS', '值得留下的页面', '所有书签，保存在这台设备。'], history: ['A TRAIL OF DISCOVERY', '你的浏览足迹', state.private ? '隐私窗口不会记录浏览历史。' : '再次找到，曾经启发你的那一页。'], downloads: ['READY WHEN YOU ARE', '下载', '文件在本地，进度在这里。'], settings: ['MAKE IT YOURS', '你的浏览方式', '把 Clarune 调整成你喜欢的样子。'], help: ['A LITTLE GUIDANCE', '用起来，更顺手', '少一点点击，多一点专注。'], privacy: ['YOUR SPACE, YOUR CHOICE', '网站与隐私', '清楚地知道，每一次浏览发生了什么。'] };
    panelHeader(drawer, ...titles[name]);
    if (['bookmarks', 'history', 'downloads'].includes(name)) {
      const toolbar = el('div', 'drawer-toolbar');
      if (name !== 'downloads') {
        const search = el('div', 'panel-search'); const input = el('input'); input.placeholder = name === 'bookmarks' ? '搜索书签标题或网址' : '搜索历史记录'; input.setAttribute('aria-label', input.placeholder); search.append(icon('search'), input);
        input.addEventListener('input', () => { if (overlay) { overlay.filter = input.value; lastPanelSignature = ''; refreshPanel(); } }); toolbar.append(search);
      }
      if (name === 'bookmarks') toolbar.append(actionButton('导入书签', 'download', () => act('bookmark:import')), actionButton('导出书签', 'external', () => act('bookmark:export')), actionButton('收藏当前页', 'plus', () => act('bookmark:toggle')));
      if (name === 'history') toolbar.append(actionButton('清空历史记录', 'trash', () => confirmDialog('清空浏览历史？', '删除这台设备上 Clarune 保存的浏览记录。书签与下载的文件不受影响。', () => act('history:clear'), '清空历史记录')));
      if (name === 'downloads') toolbar.append(actionButton('打开下载文件夹', 'folder', () => act('downloads:folder')), actionButton('清除已结束记录', 'trash', () => act('downloads:clear')));
      drawer.append(toolbar);
    }
    const body = el('div', 'drawer-body'); drawer.append(body); overlay.body = body;
    const footer = el('div', 'drawer-footer'); drawer.append(footer); overlay.footer = footer;
    refreshPanel(true); setTimeout(() => $('input', drawer)?.focus() || $('button', drawer)?.focus(), 20);
  }
  function emptyState(body, iconName, title, description) {
    const box = el('div', 'empty-state'); const art = el('div', 'empty-icon'); art.append(icon(iconName)); box.append(art, el('h3', '', title), el('p', '', description)); body.append(box);
  }
  function matchesFilter(item) { const q = (overlay?.filter || '').trim().toLowerCase(); return !q || `${item.title || item.filename || ''} ${item.url || ''}`.toLowerCase().includes(q); }
  function refreshPanel(force = false) {
    if (overlay?.kind !== 'panel') return;
    const { name, body, footer } = overlay;
    const data = name === 'bookmarks' ? state.bookmarks : name === 'history' ? state.history : name === 'downloads' ? state.downloads : name === 'settings' ? [state.settings, state.version] : name === 'privacy' ? [activeTab()?.url, activeTab()?.blockedCount, activeTab()?.error, activeTab()?.loading, state.settings.blockTrackers, state.private] : null;
    const signature = JSON.stringify([name, data, overlay.filter]);
    if (!force && signature === lastPanelSignature) return; lastPanelSignature = signature;
    const scroll = body.scrollTop;
    if (name === 'settings' && !force && body.children.length) { syncSettings(); return; }
    body.replaceChildren(); footer.replaceChildren();
    if (name === 'bookmarks') {
      const entries = state.bookmarks.filter(matchesFilter);
      if (!entries.length) emptyState(body, 'star', overlay.filter ? '没有找到匹配的书签' : '把喜欢的页面留下来', overlay.filter ? '试试另一个关键词。' : keyLabel('点击地址栏星标，或按 Ctrl D 添加书签。也可以导入 Firefox / Chrome 的书签 HTML。'));
      const list = el('div', 'resource-list');
      entries.slice(0, 500).forEach(b => list.append(resourceRow(b, () => { closeOverlay(); act('bookmark:open', { id: b.id }); }, () => act('bookmark:remove', { id: b.id })))); body.append(list);
      footer.append(el('span', '', `${state.bookmarks.length} 个书签`), el('span', '', entries.length > 500 ? '已显示前 500 项，请搜索缩小范围' : '本地保存'));
    }
    if (name === 'history') {
      const entries = [...state.history].sort((a, b) => b.visitedAt - a.visitedAt).filter(matchesFilter);
      if (!entries.length) emptyState(body, 'clock', overlay.filter ? '没有找到匹配的记录' : '新的旅程，才刚刚开始', state.private ? '这个窗口中的访问不会写入浏览历史。' : '浏览过的页面会出现在这里。');
      const list = el('div', 'resource-list'); let lastDay = '';
      entries.slice(0, 350).forEach(h => {
        const day = new Date(h.visitedAt || 0).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
        if (day !== lastDay) { list.append(el('div', 'list-day', day)); lastDay = day; }
        const subtitle = `${new Date(h.visitedAt || 0).toLocaleTimeString('zh-CN', {hour:'2-digit',minute:'2-digit'})} · ${host(h.url)}`;
        list.append(resourceRow(h, () => { closeOverlay(); act('navigate', { input: h.url }); }, () => act('history:remove', { id: h.id }), subtitle));
      }); body.append(list);
      footer.append(el('span', '', `${state.history.length} 条浏览记录`), el('span', '', entries.length > 350 ? '已显示前 350 项，请搜索缩小范围' : '仅这台设备'));
    }
    if (name === 'downloads') {
      const items = [...state.downloads].sort((a, b) => b.startedAt - a.startedAt);
      if (!items.length) emptyState(body, 'download', '这里准备好了', '从网页下载的文件会显示在这里。隐私窗口下载的文件也会保存在磁盘上。');
      items.forEach(d => body.append(downloadRow(d)));
      footer.append(el('span', '', `${items.length} 条下载记录`), el('span', '', '清除记录不会删除文件'));
    }
    if (name === 'settings') { renderSettings(body); footer.append(el('span', '', '设置保存在这台设备'), el('span', '', 'Clarune')); }
    if (name === 'help') { renderHelp(body); footer.append(el('span', '', '内测版'), el('span', '', `v${state.version || '0.2.0-beta.2'}`)); }
    if (name === 'privacy') { renderPrivacy(body); footer.append(el('span', '', '权限由你决定'), el('span', '', state.private ? '隐私窗口' : '普通窗口')); }
    body.scrollTop = scroll;
  }
  function resourceRow(item, onOpen, onRemove, subtitle) {
    const row = el('div', 'resource-row'); const tile = el('span', 'tab-icon'); tile.append(faviconImage(item.url,item.title) || faviconFallback());
    const main = el('button', 'resource-main'); main.title = item.url; main.append(el('span', 'resource-title', item.title || host(item.url)), el('span', 'resource-subtitle', subtitle || item.url)); main.addEventListener('click', onOpen);
    row.append(tile, main, smallButton('在新标签页打开', 'external', () => { closeOverlay(); act('tab:new', { url: item.url }); }), smallButton('移除记录', 'close', onRemove)); return row;
  }
  function formatBytes(bytes) { if (!Number.isFinite(bytes) || bytes < 0) return '未知大小'; if (bytes < 1024) return `${bytes} B`; if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`; if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`; return `${(bytes / 1073741824).toFixed(2)} GB`; }
  function downloadRow(d) {
    const card = el('div', 'download-item'); const head = el('div', 'download-head'); const tile = el('span', 'tab-icon'); tile.append(icon(d.state === 'completed' ? 'check' : 'download'));
    const main = el('div', 'resource-main'); main.append(el('span', 'resource-title', d.filename), el('span', 'resource-subtitle', d.savePath || '等待保存位置…'));
    const actions = el('div', 'resource-actions');
    if (d.state === 'progressing') actions.append(smallButton('暂停下载', 'pause', () => act('downloads:pause', { id: d.id })));
    if (d.state === 'paused' || d.state === 'interrupted') actions.append(smallButton('继续下载', 'play', () => act('downloads:resume', { id: d.id })));
    if (d.state === 'progressing' || d.state === 'paused') actions.append(smallButton('取消下载', 'close', () => act('downloads:cancel', { id: d.id })));
    if (d.state === 'completed') actions.append(smallButton('在文件夹中显示', 'folder', () => act('downloads:show', { id: d.id })));
    head.append(tile, main, actions); card.append(head);
    if (d.state === 'progressing' || d.state === 'paused') { const bar = el('div', 'download-progress'); const fill = el('span'); fill.style.width = `${d.totalBytes > 0 ? Math.min(100, d.receivedBytes / d.totalBytes * 100) : 8}%`; bar.append(fill); card.append(bar); }
    const meta = el('div', 'download-meta'); const statuses = { progressing:'下载中',paused:'已暂停',completed:'已完成',cancelled:'已取消',interrupted:'已中断' };
    meta.append(el('span', '', statuses[d.state] || d.state), el('span', '', `${formatBytes(d.receivedBytes || 0)}${d.totalBytes > 0 ? ` / ${formatBytes(d.totalBytes)}` : ''}`)); card.append(meta); return card;
  }
  function settingsGroup(body, title) { const section = el('section', 'settings-group'); section.append(el('h3', '', title)); const card = el('div', 'setting-card'); section.append(card); body.append(section); return { section, card }; }
  function settingLabel(title, desc) { const box = el('div', 'setting-label'); box.append(el('strong', '', title)); if (desc) box.append(el('small', '', desc)); return box; }
  function toggleSetting(card, key, title, desc) {
    const row = el('div', 'setting-row'); const button = el('button', 'switch'); button.setAttribute('role', 'switch'); button.setAttribute('aria-label', title); button.setAttribute('aria-checked', String(Boolean(state.settings[key]))); button.dataset.setting = key;
    button.addEventListener('click', () => act('settings:update', { [key]: !state.settings[key] })); row.append(settingLabel(title, desc), button); card.append(row);
  }
  function selectSetting(card, key, title, desc, options) {
    const row = el('div', 'setting-row'); const select = el('select'); select.setAttribute('aria-label', title); select.dataset.setting = key;
    for (const [value, label] of options) { const option = el('option', '', label); option.value = String(value); select.append(option); }
    select.value = String(state.settings[key]); select.addEventListener('change', () => act('settings:update', { [key]: key === 'sleepMinutes' ? Number(select.value) : select.value })); row.append(settingLabel(title, desc), select); card.append(row);
  }
  function renderSettings(body) {
    const appearance = settingsGroup(body, '外观'); const themes = el('div', 'theme-options');
    [['light','sun','明亮'],['dark','moon','深色'],['system','monitor','跟随系统']].forEach(([value, image, label]) => { const b = el('button', `theme-option${state.settings.theme === value ? ' active' : ''}`); b.dataset.themeOption = value; b.append(icon(image), el('span','',label)); b.addEventListener('click', () => act('settings:update', { theme: value })); themes.append(b); }); appearance.card.append(themes);
    const browsing = settingsGroup(body, '外观与浏览');
    selectSetting(browsing.card, 'tabLayout', '标签栏位置', '顶部模式：标签页在最上方，地址栏在下一行。', [['top','顶部（标签在地址栏上方）'],['sidebar','侧边栏'],['icons','顶部 · 仅图标']]);
    selectSetting(browsing.card, 'translateTarget', '网页翻译目标语言', '翻译网页时使用的目标语言。', [['zh-CN','简体中文'],['zh-TW','繁體中文'],['en','English'],['ja','日本語'],['ko','한국어'],['fr','Français'],['de','Deutsch'],['es','Español'],['ru','Русский']]);
    selectSetting(browsing.card, 'searchEngine', '默认搜索引擎', '地址栏与新标签页使用同一个搜索引擎。', Object.entries(engineNames));
    toggleSetting(browsing.card, 'restoreSession', '继续上一次的浏览', '启动时恢复普通窗口中的标签页。隐私标签不恢复。');
    selectSetting(browsing.card, 'sleepMinutes', '后台标签休眠', '闲置标签释放内存；切回时会重新加载。正在播放音频的标签保持运行。', [[0,'关闭'],[5,'5 分钟'],[15,'15 分钟'],[30,'30 分钟'],[60,'60 分钟']]);
    const privacy = settingsGroup(body, '隐私与权限');
    toggleSetting(privacy.card, 'blockTrackers', '基础跟踪域名拦截', '拦截内置规则中的第三方跟踪请求，部分站点可能需要临时关闭。');
    toggleSetting(privacy.card, 'httpsFirst', '无协议网址优先 HTTPS', '输入 example.com 时优先使用加密连接，明确输入的 HTTP 网址保持不变。');
    privacy.section.append(el('p','setting-note','当前使用内置基础规则，不等同于完整广告过滤订阅。隐私窗口不提供匿名网络或 IP 隐藏。'));
    const actions = el('div','settings-actions'); actions.append(actionButton('清除网站授权','key',()=>confirmDialog('清除网站授权？','之后网站需要使用摄像头、麦克风等权限时会重新请求。',()=>act('permissions:clear'),'清除授权'),'secondary-button'),actionButton('清除浏览数据','trash',()=>act('privacy:clear'),'secondary-button')); privacy.section.append(actions);
    const system = settingsGroup(body,'系统'); const systemRow = el('div','setting-row'); systemRow.append(settingLabel('默认浏览器','允许系统在 Clarune 中打开网页链接。'),actionButton('设为默认',null,()=>act('app:default'),'text-button')); system.card.append(systemRow);
    const about = settingsGroup(body,'关于'); const mark = el('div','about-mark'); const image=brandIcon('brand-mark'); const copy=el('div'); copy.append(el('strong','','Clarune'),el('p','',`v${state.version||'0.2.0-beta.2'} · 内测版`)); mark.append(image,copy); about.card.append(mark); about.section.append(el('p','setting-note','基于 Chromium / Electron 的独立桌面浏览器。此版本尚未实现扩展商店、账户同步、密码管理器与自动安全更新；不声称与 Firefox 的完整能力等价。'));
    about.section.append(actionButton('快捷键与帮助','help',()=>openPanel('help'),'text-button'));
  }
  function syncSettings() {
    if (!overlay?.body) return;
    $$('[data-setting]',overlay.body).forEach(n=>{const key=n.dataset.setting;if(n.tagName==='SELECT'){if(document.activeElement!==n)n.value=String(state.settings[key]);}else n.setAttribute('aria-checked',String(Boolean(state.settings[key])));});
    $$('[data-theme-option]',overlay.body).forEach(n=>n.classList.toggle('active',n.dataset.themeOption===state.settings.theme));
  }
  function renderHelp(body) {
    const list=[['搜索 / 输入网址','Ctrl L'],['快捷指令','Ctrl K'],['新标签页','Ctrl T'],['关闭标签页','Ctrl W'],['恢复关闭的标签页','Ctrl Shift T'],['新建窗口','Ctrl N'],['隐私窗口','Ctrl Shift N'],['在页面中查找','Ctrl F'],['收藏当前页','Ctrl D'],['刷新页面','Ctrl R'],['后退 / 前进','Alt ← / →'],['放大 / 缩小','Ctrl + / −'],['恢复原始缩放','Ctrl 0'],['全屏','F11'],['打印','Ctrl P'],['下载管理','Ctrl J'],['历史记录','Ctrl H']];
    const grid=el('div','help-grid');list.forEach(([label,key])=>grid.append(el('span','',label),el('kbd','',keyLabel(key))));body.append(grid);
    body.append(el('p','help-section','右键点击标签页，可以固定、静音、复制、休眠或移动到其他工作区。把标签拖到工作区按钮上也可以移动。右键工作区，可以重命名或删除。'));
    body.append(el('p','help-section','双页分屏：先打开两个网页，再点击工具栏的分屏按钮。点击任一页面切换焦点。阅读模式适合正文较完整的文章；网页结构复杂时可能无法提取。'));
    body.append(el('p','help-section','隐私窗口中的网站数据保存在临时会话中，关闭窗口后清除。主动保存的文件仍在磁盘上。当前内测版的能力与限制，请参阅归档中的说明。'));
  }
  function renderPrivacy(body) {
    const tab=activeTab();body.append(el('div','privacy-origin',webTab(tab)?host(tab.url):'Clarune 新标签页'));
    const failed = Boolean(tab?.error);
    const certificateError = failed && /CERT|SSL|TLS/i.test(`${tab.error.description || ''} ${tab.error.code || ''}`);
    const pending = Boolean(tab?.loading) && !failed;
    const secure = webTab(tab) && tab.url.startsWith('https://') && !failed && !pending;
    const card=el('div',`privacy-summary${failed || (webTab(tab) && !secure && !pending) ? ' warning' : ''}`);card.append(icon(failed || (webTab(tab) && !secure && !pending) ? 'warning' : pending ? 'globe' : 'shield'));const copy=el('div');
    const heading = failed ? (certificateError ? '证书或加密连接未通过验证' : '页面加载失败，连接未确认') : pending ? '正在连接，尚未确认连接状态' : webTab(tab) ? (secure ? '此连接使用 HTTPS 加密' : '此连接使用未加密的 HTTP') : '这是保存在设备上的起始页';
    const description = failed ? '不能仅凭网址中的 https 判断连接安全。这个页面未成功加载，请检查错误信息。' : pending ? '页面完成加载前，不将网址中的 HTTPS 视为已建立的加密连接。' : webTab(tab) ? (secure ? '加密连接保护传输过程，不代表网站内容或经营者可信。' : 'HTTP 不提供传输加密；在此页面提交的数据可能被网络中的其他参与者读取。') : '新标签页会从快捷网站自身加载图标，不再向第三方图标服务查询。提交搜索或点击入口后才打开对应网页。';
    copy.append(el('strong','',heading),el('p','',description));card.append(copy);body.append(card);
    const group=settingsGroup(body,'当前防护');const row=el('div','setting-row');row.append(settingLabel('这个标签页已拦截','基础规则匹配的第三方跟踪请求。'),el('strong','',`${tab?.blockedCount||0} 次`));group.card.append(row);toggleSetting(group.card,'blockTrackers','跟踪域名拦截','这是全局设置，会同时影响其他标签页。');
    body.append(el('p','setting-note',state.private?'当前是隐私窗口。历史与网站数据不会在关闭后保留，下载文件仍在磁盘上。':'需要一段临时浏览？新建隐私窗口会使用独立的临时网站会话。'));
    body.append(actionButton('打开隐私窗口','private',()=>{closeOverlay();act('window:private');},'primary-button'));
  }
  function confirmDialog(title, description, callback, confirmText='确认') {
    const backdrop=prepareOverlay('dialog','overlay-backdrop dialog-backdrop');const box=el('section','dialog');box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-label',title);box.append(el('h2','',title),el('p','',description));const actions=el('div','dialog-actions');actions.append(actionButton('取消',null,()=>closeOverlay(true),'secondary-button'),actionButton(confirmText,null,()=>{closeOverlay();callback();},'primary-button'));box.append(actions);backdrop.append(box);setTimeout(()=>$('button',box)?.focus(),10);
  }
  function workspaceDialog(workspace=null) {
    const backdrop=prepareOverlay('dialog','overlay-backdrop dialog-backdrop');const box=el('form','dialog');box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-label',workspace?'重命名工作区':'新的工作区');box.append(el('h2','',workspace?'重命名工作区':'给另一种状态，留个空间。'),el('p','',workspace?'一个更容易辨认的名字。':'把工作、学习和日常的标签分开，让思路各就各位。'));const input=el('input');input.type='text';input.placeholder='例如：研究、写作、旅行';input.maxLength=32;input.required=true;input.setAttribute('aria-label','工作区名称');input.value=workspace?.name||'';box.append(input);
    let selected=workspace?.color||colors[state.workspaces.length%colors.length];
    if(!workspace){const options=el('div','color-options');colors.forEach((color,index)=>{const b=el('button',`color-option${color===selected?' selected':''}`);b.type='button';b.style.backgroundColor=color;b.setAttribute('aria-label',`工作区颜色 ${index+1}`);b.setAttribute('aria-pressed',String(color===selected));b.addEventListener('click',()=>{selected=color;$$('button',options).forEach(n=>{n.classList.toggle('selected',n===b);n.setAttribute('aria-pressed',String(n===b));});});options.append(b);});box.append(options);}
    const actions=el('div','dialog-actions');actions.append(actionButton('取消',null,()=>closeOverlay(true),'secondary-button'));const submit=el('button','primary-button',workspace?'保存名字':'创建工作区');submit.type='submit';actions.append(submit);box.append(actions);box.addEventListener('submit',event=>{event.preventDefault();const name=input.value.trim();if(!name)return;closeOverlay();act(workspace?'workspace:rename':'workspace:create',workspace?{id:workspace.id,name}:{name,color:selected});});backdrop.append(box);setTimeout(()=>{input.focus();input.select();},20);
  }
  function menuAt(x,y,items,extra) {
    const backdrop=prepareOverlay('menu','menu-backdrop');const menu=el('div','context-menu');menu.setAttribute('role','menu');
    items.forEach(item=>{if(item==='-'){menu.append(el('div','menu-separator'));return;}if(item.heading){menu.append(el('div','menu-heading',item.heading));return;}const b=el('button',`menu-item${item.danger?' danger':''}`);b.setAttribute('role','menuitem');if(item.icon)b.append(icon(item.icon));b.append(el('span','',item.label));if(item.key)b.append(el('kbd','',keyLabel(item.key)));b.disabled=Boolean(item.disabled);b.addEventListener('click',()=>{closeOverlay();item.run();});menu.append(b);});if(extra)extra(menu);backdrop.append(menu);const rect=menu.getBoundingClientRect();menu.style.left=`${Math.max(10,Math.min(x,window.innerWidth-rect.width-12))}px`;menu.style.top=`${Math.max(10,Math.min(y,window.innerHeight-rect.height-12))}px`;setTimeout(()=>$('button:not(:disabled)',menu)?.focus(),10);
  }
  function tabMenu(tab,x,y) {
    const items=[{label:tab.pinned?'取消固定':'固定标签页',icon:'pin',run:()=>act('tab:pin',{id:tab.id})},{label:tab.muted?'取消静音':'静音标签页',icon:tab.muted?'volume':'muted',run:()=>act('tab:mute',{id:tab.id})},{label:'复制标签页',icon:'copy',run:()=>act('tab:duplicate',{id:tab.id})},{label:'与当前页分屏',icon:'split',disabled:tab.id===state.activeTabId||!webTab(tab),run:()=>act('split:toggle',{id:tab.id})},{label:'休眠标签页',icon:'sleep',disabled:tab.id===state.activeTabId||!webTab(tab),run:()=>act('tab:suspend',{id:tab.id})},'-',{heading:'移动到工作区'}];
    state.workspaces.filter(w=>w.id!==tab.workspaceId).forEach(w=>items.push({label:w.name,icon:'folder',run:()=>act('tab:move',{id:tab.id,workspaceId:w.id})}));items.push('-',{label:'关闭标签页',icon:'close',key:'Ctrl W',run:()=>act('tab:close',{id:tab.id})},{label:'恢复关闭的标签',icon:'clock',key:'Ctrl Shift T',run:()=>act('tab:reopen')});menuAt(x,y,items);
  }
  function workspaceMenu(workspace,x,y) {
    menuAt(x,y,[{label:'重命名工作区',icon:'folder',run:()=>workspaceDialog(workspace)},{label:'新建工作区',icon:'plus',run:()=>workspaceDialog()},{label:'删除工作区',icon:'trash',danger:true,disabled:state.workspaces.length<=1,run:()=>confirmDialog('删除这个工作区？',`“${workspace.name}”中的标签将移动到其他工作区。`,()=>act('workspace:delete',{id:workspace.id}),'删除工作区')}]);
  }
  function appMenu() {
    const rect=$('#app-menu').getBoundingClientRect();const tab=activeTab();
    menuAt(rect.right-245,rect.bottom+9,[{label:'新建标签页',icon:'plus',key:'Ctrl T',run:()=>act('tab:new')},{label:'新建窗口',icon:'external',key:'Ctrl N',run:()=>act('window:new')},{label:'新建隐私窗口',icon:'private',key:'Ctrl Shift N',run:()=>act('window:private')},'-',{label:'快捷指令',icon:'search',key:'Ctrl K',run:openPalette},{label:'书签',icon:'star',run:()=>openPanel('bookmarks')},{label:'历史记录',icon:'clock',key:'Ctrl H',run:()=>openPanel('history')},{label:'下载',icon:'download',key:'Ctrl J',run:()=>openPanel('downloads')},'-',{label:'标签栏位置',icon:'tabs-top',run:layoutMenu},{label:'工作区',icon:'folder',run:workspacesMenu},{label:'阅读模式',icon:'book',disabled:!webTab(tab),run:()=>act('reader:toggle')},{label:state.splitTabId?'结束分屏':'双页分屏',icon:'split',disabled:!webTab(tab),run:()=>act(state.splitTabId?'split:close':'split:toggle')},'-',{label:'查找页面文字',icon:'search',key:'Ctrl F',disabled:!webTab(tab),run:openFind},{label:'保存为 PDF',icon:'save',disabled:!webTab(tab),run:()=>act('page:pdf')},{label:'保存网页',icon:'download',disabled:!webTab(tab),run:()=>act('page:save')},{label:'打印',icon:'print',key:'Ctrl P',disabled:!webTab(tab),run:()=>act('page:print')},{label:'复制页面链接',icon:'copy',disabled:!webTab(tab),run:()=>act('page:copy-url')},'-',{label:'全屏',icon:'maximize',key:'F11',run:()=>act('window:fullscreen')},{label:'开发者工具',icon:'code',disabled:!webTab(tab),run:()=>act('page:devtools')},{label:'设置',icon:'settings',run:()=>openPanel('settings')},{label:'快捷键与帮助',icon:'help',run:()=>openPanel('help')}],menu=>{const zoom=el('div','menu-zoom');zoom.append(el('span','','页面缩放'));const controls=el('div');const smaller=el('button','','−');smaller.setAttribute('aria-label','缩小页面');smaller.addEventListener('click',()=>act('zoom',{delta:-.1}));const reset=el('button','menu-zoom-reset',`${Math.round((tab?.zoom||1)*100)}%`);reset.title='恢复 100%';reset.addEventListener('click',()=>act('zoom',{reset:true}));const larger=el('button','','+');larger.setAttribute('aria-label','放大页面');larger.addEventListener('click',()=>act('zoom',{delta:.1}));controls.append(smaller,reset,larger);zoom.append(controls);menu.append(zoom);});$('#app-menu').setAttribute('aria-expanded','true');
  }
  function layoutMenu() {
    const r=$('#layout-toggle').getBoundingClientRect();
    menuAt(r.right-240,r.bottom+6,[['top','顶部标签栏','tabs-top'],['sidebar','侧边标签栏','sidebar'],['icons','顶部 · 仅图标','globe']].map(([value,label,glyph])=>({label,icon:state.settings.tabLayout===value?'check':glyph,run:()=>act('settings:update',{tabLayout:value})})));
  }
  function workspacesMenu() {
    const r=$('#top-workspace').hidden?$('#app-menu').getBoundingClientRect():$('#top-workspace').getBoundingClientRect();
    menuAt(r.x,r.bottom+5,[...state.workspaces.map(w=>({label:w.name,icon:w.id===state.activeWorkspaceId?'check':'folder',run:()=>act('workspace:activate',{id:w.id})})),'-',
      {label:'新建工作区',icon:'plus',run:()=>workspaceDialog()},
      {label:'管理当前工作区',icon:'settings',run:()=>{const w=state.workspaces.find(w=>w.id===state.activeWorkspaceId);if(w)workspaceMenu(w,r.x,r.bottom+5);}}]);
  }
  function openTabSearch() {
    const backdrop=prepareOverlay('tab-search','menu-backdrop');
    const box=el('section','context-menu tab-picker');box.setAttribute('role','dialog');box.setAttribute('aria-label','搜索标签页');
    box.style.left='8px';box.style.top='40px';
    const input=el('input','tab-picker-search');input.placeholder='搜索标签页';input.setAttribute('aria-label','搜索已打开的标签页');
    const list=el('div','tab-picker-list');box.append(input,list);backdrop.append(box);
    const render=()=>{const query=input.value.toLowerCase().trim();list.replaceChildren(...state.tabs.filter(t=>!query||`${t.title} ${t.url}`.toLowerCase().includes(query)).map(t=>{
      const b=el('button','tab-picker-item');b.setAttribute('aria-current',String(t.id===state.activeTabId));b.append(webTab(t)?(faviconImage(t.url,t.title,t.favicon)||faviconFallback()):brandIcon(),el('span','tab-label',t.title||'新标签页'));
      b.addEventListener('click',()=>{closeOverlay();act('tab:activate',{id:t.id});});return b;
    }));if(!list.children.length)list.append(el('p','setting-note','没有匹配的标签页'));};
    input.addEventListener('input',render);input.addEventListener('keydown',event=>{if(event.key==='Enter')$('button',list)?.click();if(event.key==='ArrowDown'){event.preventDefault();$('button',list)?.focus();}});render();input.focus();
  }
  function commandItems(query) {
    const commands=[
      {label:'新建标签页',icon:'plus',key:'Ctrl T',run:()=>act('tab:new')},{label:'新建隐私窗口',icon:'private',key:'Ctrl Shift N',run:()=>act('window:private')},
      {label:'双页分屏',icon:'split',run:()=>act('split:toggle')},{label:'阅读模式',icon:'book',run:()=>act('reader:toggle')},
      {label:'打开书签',icon:'star',run:()=>openPanel('bookmarks')},{label:'浏览历史记录',icon:'clock',run:()=>openPanel('history')},
      {label:'下载管理',icon:'download',key:'Ctrl J',run:()=>openPanel('downloads')},{label:'新建工作区',icon:'folder',run:()=>workspaceDialog()},
      {label:'在页面中查找',icon:'search',key:'Ctrl F',run:openFind},{label:'保存网页为 PDF',icon:'save',run:()=>act('page:pdf')},
      {label:'恢复关闭的标签',icon:'clock',key:'Ctrl Shift T',run:()=>act('tab:reopen')},{label:'设置与外观',icon:'settings',run:()=>openPanel('settings')},
      {label:'深色主题',icon:'moon',run:()=>act('settings:update',{theme:'dark'})},{label:'明亮主题',icon:'sun',run:()=>act('settings:update',{theme:'light'})},
      {label:'复制当前页面链接',icon:'copy',run:()=>act('page:copy-url')},{label:'全屏浏览',icon:'maximize',key:'F11',run:()=>act('window:fullscreen')}
    ];
    const q=query.trim().toLowerCase();const results=commands.filter(c=>!q||c.label.toLowerCase().includes(q));
    if(q){state.tabs.filter(t=>`${t.title} ${t.url}`.toLowerCase().includes(q)).slice(0,5).forEach(t=>results.push({label:`切换标签 · ${t.title||host(t.url)}`,sub:t.url,icon:'globe',run:()=>act('tab:activate',{id:t.id})}));state.bookmarks.filter(b=>`${b.title} ${b.url}`.toLowerCase().includes(q)).slice(0,4).forEach(b=>results.push({label:b.title||host(b.url),sub:b.url,icon:'star',run:()=>act('navigate',{input:b.url})}));state.history.filter(h=>`${h.title} ${h.url}`.toLowerCase().includes(q)).slice(0,4).forEach(h=>results.push({label:h.title||host(h.url),sub:h.url,icon:'clock',run:()=>act('navigate',{input:h.url})}));results.unshift({label:`搜索或打开：${query.trim()}`,icon:'search',key:'Enter',run:()=>act('navigate',{input:query.trim()})});}
    return results.slice(0,18);
  }
  function openPalette() {
    const backdrop=prepareOverlay('palette','overlay-backdrop palette-backdrop');const panel=el('section','palette');panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label','快捷指令');const row=el('div','palette-input-row');const input=el('input');input.placeholder='搜索标签、书签，或执行一个指令…';input.setAttribute('aria-label','搜索快捷指令');input.setAttribute('role','combobox');input.setAttribute('aria-expanded','true');input.setAttribute('aria-controls','palette-options');input.autocomplete='off';row.append(icon('search'),input,el('kbd','','Esc'));panel.append(row);const list=el('div','palette-list');list.id='palette-options';list.setAttribute('role','listbox');panel.append(list);const footer=el('div','palette-footer');[['↑ ↓','选择'],['Enter','打开'],['Esc','关闭']].forEach(([key,label])=>{const span=el('span');span.append(el('kbd','',key),document.createTextNode(label));footer.append(span);});panel.append(footer);backdrop.append(panel);
    const render=()=>{paletteItems=commandItems(input.value);paletteIndex=0;list.replaceChildren(...paletteItems.map((item,index)=>{const b=el('button',`palette-item${index===0?' selected':''}`);b.id=`palette-option-${index}`;b.setAttribute('role','option');b.setAttribute('aria-selected',String(index===0));b.append(icon(item.icon));const copy=el('span','palette-label',item.label);if(item.sub)copy.append(el('span','palette-sublabel',item.sub));b.append(copy);if(item.key)b.append(el('kbd','',keyLabel(item.key)));b.addEventListener('click',()=>{closeOverlay();item.run();});list.append(b);return b;}));input.setAttribute('aria-activedescendant','palette-option-0');};
    input.addEventListener('input',render);input.addEventListener('keydown',event=>{if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();if(!paletteItems.length)return;paletteIndex=(paletteIndex+(event.key==='ArrowDown'?1:-1)+paletteItems.length)%paletteItems.length;$$('.palette-item',list).forEach((n,i)=>{n.classList.toggle('selected',i===paletteIndex);n.setAttribute('aria-selected',String(i===paletteIndex));if(i===paletteIndex)n.scrollIntoView({block:'nearest'});});input.setAttribute('aria-activedescendant',`palette-option-${paletteIndex}`);}if(event.key==='Enter'){event.preventDefault();const item=paletteItems[paletteIndex];if(item){closeOverlay();item.run();}}});render();setTimeout(()=>input.focus(),20);
  }
  function openFind() { closeOverlay(); if(!webTab(activeTab())){toast('请先打开一个网页。');return;} act('find',{query:state.find?.query||''});$('#findbar').hidden=false;scheduleLayout();setTimeout(()=>{$('#find-input').focus();$('#find-input').select();},30); }
  function focusAddress() {closeOverlay();$('#address').focus();$('#address').select();}
  function submitAddress(event) {event.preventDefault();const input=$('#address').value.trim();if(!input)return;closeOverlay();$('#address').blur();act('navigate',{input});}
  $('#address-form').addEventListener('submit',submitAddress);
  $('#home-search-form').addEventListener('submit',event=>{event.preventDefault();const input=$('#home-search').value.trim();if(input){$('#home-search').value='';$('#home-search').blur();act('navigate',{input});}});
  $('#top-new-tab').addEventListener('click',()=>{closeOverlay();act('tab:new');});
  $('#tab-search').addEventListener('click',()=>overlay?.kind==='tab-search'?closeOverlay():openTabSearch());
  $('#layout-toggle').addEventListener('click',layoutMenu);
  $('#top-workspace').addEventListener('click',workspacesMenu);
  $('#nav-home').addEventListener('click',()=>act('home'));
  $('#top-tabs').addEventListener('wheel',event=>{if(Math.abs(event.deltaY)>Math.abs(event.deltaX)&&$('#top-tabs').scrollWidth>$('#top-tabs').clientWidth){event.preventDefault();$('#top-tabs').scrollLeft+=event.deltaY;}},{passive:false});
  $('#new-tab').addEventListener('click',()=>{closeOverlay();act('tab:new');});
  $('#nav-back').addEventListener('click',()=>act('back'));$('#nav-forward').addEventListener('click',()=>act('forward'));$('#nav-reload').addEventListener('click',()=>act(activeTab()?.loading?'stop':'reload'));
  $('#home-games').addEventListener('click',openGames);$('#bookmark-page').addEventListener('click',()=>act('bookmark:toggle'));$('#translate-toggle').addEventListener('click',()=>act('translate:page'));$('#reader-toggle').addEventListener('click',()=>act('reader:toggle'));$('#reader-close').addEventListener('click',()=>act('reader:close'));
  $('#split-toggle').addEventListener('click',()=>act(state.splitTabId?'split:close':'split:toggle'));$('#split-close').addEventListener('click',()=>act('split:close'));
  $('#site-info').addEventListener('click',()=>openPanel('privacy'));
  $('#private-window').addEventListener('click',()=>act('window:private'));$('#app-menu').addEventListener('click',()=>overlay?.kind==='menu'?closeOverlay():appMenu());
  $('#workspace-add').addEventListener('click',()=>workspaceDialog());
  const collapse=()=>{document.body.classList.toggle('collapsed');const collapsed=document.body.classList.contains('collapsed');$('#collapse-sidebar').title=collapsed?'展开侧栏':'收起侧栏';$('#collapse-sidebar').setAttribute('aria-label',collapsed?'展开侧栏':'收起侧栏');scheduleLayout();};
  $('#collapse-sidebar').addEventListener('click',collapse);$('.brand-mark').addEventListener('click',()=>{if(document.body.classList.contains('collapsed'))collapse();});
  $('#error-retry').addEventListener('click',()=>act('reload'));$('#error-home').addEventListener('click',()=>act('home'));
  $('#find-input').addEventListener('input',()=>{clearTimeout(findTimer);findTimer=setTimeout(()=>act('find',{query:$('#find-input').value}),120);});
  $('#find-input').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();act('find',{query:$('#find-input').value,forward:!event.shiftKey,findNext:true});}});
  $('#find-prev').addEventListener('click',()=>act('find',{query:$('#find-input').value,forward:false,findNext:true}));$('#find-next').addEventListener('click',()=>act('find',{query:$('#find-input').value,forward:true,findNext:true}));$('#find-close').addEventListener('click',()=>{clearTimeout(findTimer);act('find:close');});
  $('#reader-smaller').addEventListener('click',()=>{readerSize=Math.max(14,readerSize-1);$('.reader-content').style.setProperty('--reader-size',`${readerSize}px`);});$('#reader-larger').addEventListener('click',()=>{readerSize=Math.min(30,readerSize+1);$('.reader-content').style.setProperty('--reader-size',`${readerSize}px`);});
  $$('[data-panel]').forEach(b=>b.addEventListener('click',()=>openPanel(b.dataset.panel)));$$('[data-action]').forEach(b=>b.addEventListener('click',()=>act(b.dataset.action)));
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'){if(overlay){event.preventDefault();closeOverlay(true);return;}if(state.find?.active){event.preventDefault();act('find:close');return;}if(document.activeElement===$('#address')){$('#address').value=webTab(activeTab())?activeTab().url:'';$('#address').blur();}return;}
    if(overlay&&event.key==='Tab'){const focusable=$$('button:not(:disabled),input,select,[tabindex="0"]',overlay.backdrop).filter(n=>n.offsetParent!==null);const first=focusable[0],last=focusable.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}
    if(!(event.ctrlKey||event.metaKey)||event.altKey)return;const key=event.key.toLowerCase();
    const commands={l:focusAddress,k:openPalette,f:openFind,t:()=>act(event.shiftKey?'tab:reopen':'tab:new'),w:()=>act('tab:close',{id:state.activeTabId}),n:()=>act(event.shiftKey?'window:private':'window:new'),d:()=>act('bookmark:toggle'),r:()=>act('reload'),j:()=>openPanel('downloads'),h:()=>openPanel('history'),p:()=>act('page:print')};
    if(commands[key]){event.preventDefault();commands[key]();}
  });
  document.addEventListener('dragover',event=>event.preventDefault());
  document.addEventListener('drop',event=>event.preventDefault());
  function updateClock(){const target=$('#today');if(target){const now=new Date();target.textContent=now.toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'});}}
  updateClock();setInterval(updateClock,60000);
  new ResizeObserver(scheduleLayout).observe($('#viewport'));window.addEventListener('resize',scheduleLayout);
  if(api){api.onState(syncState);api.onCommand(command=>{const payload=command?.payload||{};switch(command?.type){case'focus-address':focusAddress();break;case'palette':openPalette();break;case'find':openFind();break;case'panel':openPanel(payload.name);break;case'toast':toast(payload.message,Boolean(payload.error));break;case'close-overlay':closeOverlay();break;}});api.getState().then(syncState).catch(error=>toast(error.message||'无法读取浏览器状态。',true));}
  else{toast('请通过 Clarune 桌面程序启动，此页面是浏览器界面文件。',true);renderQuickLinks();scheduleLayout();}
})();
