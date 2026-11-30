# Clarune 0.2.0-beta.6 验证记录

## 已执行的源码与桌面检查

- `npm run check`：JavaScript 与 shell 语法检查通过。
- `npm test`：31 项 Node 测试通过。包含原有安全/生命周期测试，以及布局默认值、favicon URL 验证、两行结构、统一图标资源和安装脚本检查。部分检查为静态源码断言，不冒充真实交互验证。
- `test/smoke.cjs`：16 个真实 Electron 场景通过，使用本地 HTTP/TLS 测试网页。覆盖真实网页导航、沙箱与权限隔离、非法 URL 拒绝、书签/历史、双页分屏、阅读/查找/缩放、PDF 导出、下载、工作区/休眠、未保存表单保护、隐私 Cookie 隔离、TLS 证书拒绝和重启恢复。
- `test/chrome-ui.cjs`：13 组真实界面检查通过，Xvfb + Openbox。验证标签栏在地址栏上方且顶部模式没有侧栏、首页和新标签图标使用同一新资源、加号/切换/关闭/键盘操作、三种布局切换、标签搜索、网页真实声明的 favicon 与原生网页区域位置、真实鼠标拖动排序、固定标签、溢出滚动、900 像素窗口、最大化/还原以及重启保留设置。未出现测试范围内的 renderer JavaScript 异常。

详细机器记录见 `evidence/`。截图来自真实 Electron 运行窗口，不是绘制的概念图。截图中外部网站入口可能显示地球占位，因为此构建环境无法访问外网；本地测试站点声明的 favicon 已验证加载成功。

## 运行包验收

`test/package-smoke.cjs` 不启动 npm 开发入口，而是直接运行交付目录的 `./clarune`。验证原始引擎哈希和安全 fuses、实际二层顶部布局、新资源加载/新建/关闭标签、真实网页及 favicon、网页无 Node/管理桥接口、设置/会话重启恢复，以及安装脚本生成的 launcher 和 SVG/全部 PNG 图标。安装测试使用临时 XDG 目录，不改动测试用户的真实桌面设置。

包装后的测试结果见 `evidence/package-smoke-results.json`（若该文件不存在，则不能把此阶段视为通过）。tar.gz 使用确定性打包脚本，遍历条目并读取 gzip 校验尾；SHA-256 由实际最终文件计算。

## 环境和限制

所有应用运行测试使用非 root 用户，Chromium 沙箱保持开启。测试关闭 GPU，不能据此认证硬件加速。源码集成测试的临时引擎副本为自动化开启了主进程 inspector；交付包没有使用该副本。生产引擎复制自 beta.1，哈希保持不变，RunAsNode、NODE_OPTIONS、Node CLI inspector 和 file:// extra privileges fuses 保持禁用。交付包验收仅为测试显式启用 localhost CDP 端口，正常启动器不启用调试端口。

未完成：外部 ChatGPT/Google 等站点的联网验收、跨平台二进制、所有 Linux 桌面/Wayland/高 DPI 硬件组合、全量媒体/DRM/网站兼容回归、长期稳定性与浏览性能基准。此包是内测修正版，不是性能或安全认证。

## beta.6 源码增量

- `npm run check`：20 个 JavaScript 文件与 3 个 shell 脚本语法检查通过。
- `npm test`：36 项单元/源码测试通过，包含原位翻译相关配置、访问频次统计与离线小游戏入口的回归断言。
- beta.6 运行包使用 beta.5 的 Electron/Chromium 运行时字节级复用；此举不是引擎升级。
- 本次打包需在目标 Ubuntu 桌面进一步验证翻译网络可达性、GPU/Wayland 兼容性与真实常用网站。
