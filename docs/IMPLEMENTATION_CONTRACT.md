# Clarune implementation contract

Version: 0.2.0-beta.2. Electron 45.0.0. Desktop application; Linux x86_64 is the release target. Do not claim Firefox parity or production readiness.

Renderer is vanilla JS, CSS, HTML in `src/renderer`. Main process uses sandboxed WebContentsView for actual web content. No webview or iframe for browsing. UI only local and has narrow preload bridge. Website contents never get the bridge. All UI strings primarily simplified Chinese; use polished original Clarune visual design.

## Bridge

`window.clarune.getState(): Promise<State>`

`window.clarune.act(type, payload = {}): Promise<any>`

`window.clarune.layout({x,y,width,height,hidden}): void`: full browser content viewport in window content CSS pixels. Hide native views whenever modal, drawer, or internal page overlays the viewport. Root main process handles split geometry (50/50).

`window.clarune.onState(callback): unsubscribe` and `onCommand(callback): unsubscribe`. Commands are `{type,payload}`. UI commands: `focus-address`, `palette`, `find`, `panel` with `{name:'bookmarks'|'history'|'downloads'|'settings'|'help'}`, `toast` with `{message}`, `permission` (native dialog is handled in main; optional UI info).

## State

`{version,platform,private,maximized,activeWorkspaceId,activeTabId,splitTabId,tabs,workspaces,bookmarks,history,downloads,settings,stats,find,reader}`

Tab: `{id,title,url,workspaceId,pinned,muted,audible,favicon,loading,suspended,canGoBack,canGoForward,zoom,blockedCount,error}`. New tab URL is `clarune://newtab`. Favicons come from the page-favicon-updated event, validated HTTP(S) or bounded raster-image data URLs. The UI loads them as inert images, with no-referrer, and falls back to /favicon.ico and a neutral globe; it never fetches executable/local/privileged URLs. `error` null or `{code,description,url}`.

Workspace: `{id,name,color}`; initial `personal` 工作区. The duplicate historical defaults are merged while preserving their tabs.

Bookmark: `{id,title,url,createdAt}`.

History: `{id,title,url,visitedAt}` milliseconds.

Download: `{id,filename,receivedBytes,totalBytes,state,savePath,startedAt}`; states `progressing`, `paused`, `completed`, `cancelled`, `interrupted`.

Settings: `{theme:'system'|'light'|'dark',searchEngine:'duckduckgo'|'bing'|'google'|'baidu',restoreSession:true,blockTrackers:true,httpsFirst:true,sleepMinutes:15,language:'zh-CN',tabLayout:'top'|'sidebar'|'icons',translateTarget:'zh-CN'|'zh-TW'|'en'|'ja'|'ko'|'fr'|'de'|'es'|'ru'}`.

Stats: `{blockedTotal,tabsSleeping}`.

Find: `{active,query,matches,activeMatch}`. Reader null or `{tabId,title,byline,textContent,wordCount,url}`; textContent rendered using textContent, NEVER unsanitized HTML.

## Actions and payloads

- `tab:new` `{url?,private?}`; private opens separate private BrowserWindow
- `tab:activate` `{id}`; `tab:close` `{id}`; `tab:pin` `{id}`; `tab:mute` `{id}`; `tab:suspend` `{id}`; `tab:duplicate` `{id}`; `tab:move` `{id,workspaceId}`; `tab:reopen` `{}`; `tab:reorder` `{id,beforeId,after?}` (same workspace and pinned state)
- `translate:page` `{}`; translates visible text nodes in the active page in place using online providers; a second invocation restores saved original text nodes. No offline model is included.
- `navigate` `{input,tabId?}`; `back`, `forward`, `reload`, `stop`, `home` `{}`
- `split:toggle` `{id?}`; `split:close` `{}`
- `workspace:activate` `{id}`; `workspace:create` `{name,color?}`; `workspace:rename` `{id,name}`; `workspace:delete` `{id}`
- `bookmark:toggle` `{}` (current tab); `bookmark:remove` `{id}`; `bookmark:open` `{id}`; `bookmark:import` `{}` (native file picker, Firefox/Chrome Netscape HTML or Clarune JSON); `bookmark:export` `{}` (native save dialog)
- `history:clear` `{}`; `history:remove` `{id}`
- `downloads:pause`, `downloads:resume`, `downloads:cancel`, `downloads:show` `{id}`; `downloads:clear` `{}`; `downloads:folder` `{}`
- `settings:update` `{theme?,searchEngine?,restoreSession?,blockTrackers?,httpsFirst?,sleepMinutes?,tabLayout?,translateTarget?}`
- `privacy:clear` `{}` native confirmation for normal cookies, cache, history and session. Private data never persists; private session disposed after closing window.
- `find` `{query,forward?,findNext?}`; `find:close` `{}`
- `zoom` `{delta}` or `{reset:true}`
- `reader:toggle` `{}`; `reader:close` `{}`
- `page:print`, `page:pdf`, `page:save`, `page:devtools`, `page:copy-url` `{}`
- `window:minimize`, `window:maximize`, `window:close`, `window:fullscreen`, `window:new`, `window:private` `{}`
- `app:default` `{}`; `app:about` `{}`; `permissions:clear` `{}`

Actions return `{ok:true,...}` or `{ok:false,error:string}`. Renderer shows meaningful error toast.

## Core shared modules agent contract

Create CommonJS `src/shared/urls.cjs`: exports `normalizeInput(input, settings={})` -> URL string or throws; `isWebUrl(url)` boolean for http(s); `isAllowedNavigation(url)` same plus about:blank; `displayHost(url)` string. Explicit unsafe schemes blocked, search engine encoded, localhost http accepted; ambiguous domain HTTPS default; httpsFirst=true never upgrades loopback or explicit http.

Create CommonJS `src/main/store.cjs`: exports `Store` class; constructor `(directory,{privateMode=false}={})`; `.data` contains `{settings,bookmarks,history,workspaces,session,permissions}`; `.save()` atomic sync write, private no-op; `.addHistory(url,title)` dedupe normalized URL and cap 5000; `.toggleBookmark(url,title)`; `.removeBookmark(id)`; `.importBookmarks(content,format)` return count; `.exportBookmarks()` Netscape HTML string; `.close()`. Sanitize imported URLs to HTTP(S), never persist private history; corrupt JSON backs up safely; file permissions 0600.

Create `src/main/privacy.cjs`: `shouldBlock(url,firstPartyUrl,enabled=true)` boolean; conservative third-party tracker domain rules; no fake complete adblock claims. `stripTrackingParams(url)` optional helper but don't automatically mutate arbitrary site URLs.


The first-row tab strip is outside the sidebar/content flex container. Native page bounds are derived from #viewport rather than hard-coded toolbar heights. All application logo surfaces reference assets/icon.svg or PNGs rendered from that SVG.
