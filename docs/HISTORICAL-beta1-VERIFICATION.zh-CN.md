# Clarune 0.1.0-preview.1 验证记录

日期：2026 年 10 月 24 日。

这是实际执行的验证记录，适用于本次 Linux x86_64 开发预览交付。它不是网页兼容认证、独立安全审计或对 Firefox 的性能比较。

## 环境

- 构建系统：Ubuntu 24.04.3 LTS，Linux x86_64，glibc 2.39。
- 构建 Node.js：24.22.1。
- 浏览器运行时：Electron 45.0.0，版本写入 lockfile。
- 阅读提取库：Mozilla Readability 0.6.0。
- 集成测试：Playwright Core 1.62.1，真实 Electron 进程，非 root 用户。
- 图形环境：Electron 的 Ozone headless；测试时关闭 GPU 加速，保留 Chromium 沙箱。没有添加 `--no-sandbox`，没有绕过 TLS 校验。
- 网页测试来源：本地 HTTP 文章、表单、Cookie、导航、下载测试服务器，以及使用临时自签名证书的 HTTPS 服务器。

## 单元与回归检查：24 项通过

`test/core.test.cjs`：12 项。覆盖网址与搜索识别、IDN/IPv4/IPv6/localhost、危险协议和凭据网址拒绝、原子文件写入与权限、隐私存储隔离、损坏配置备份、原型污染输入、恶意书签导入、HTML 转义、历史容量与去重、跟踪域名边界、可选跟踪参数清理。

`test/security.test.cjs`：5 项。覆盖可信 IPC 发送方的主框架身份、原生网页区域的坐标约束、设置值类型与键名、内部资源协议的路径边界、下载文件名处理。

`test/lifecycle.test.cjs`：7 项。覆盖相机/麦克风逐次授权、导航后拒绝过期授权、已提交网址显示、beforeunload 取消关闭、异步休眠期间焦点变化、过期表单关闭确认、跨窗口工作区迁移。

## 真实浏览器集成：16 个场景通过

| 场景 | 实际检查 |
| --- | --- |
| 启动与界面 | 真实 Electron 启动，中文新标签页可见 |
| 真实网页加载 | 通过地址栏提交网址，确认网页 DOM 正文 |
| 网页与界面隔离 | 网站没有 `process`、`require` 或 Clarune 桥接对象；检查 sandbox、contextIsolation、webSecurity 和 preload 配置 |
| 危险协议 | 通过实际 IPC 拒绝 `javascript:` 导航 |
| 跟踪保护 | 实际第三方跟踪请求被内置名单取消，拦截计数变化 |
| 书签与导航历史 | 收藏网页，使用原生前进/后退历史 |
| 双页分屏 | 两个真实 WebContentsView 同时可见；焦点切换后水平位置保持不变，操作目标切换 |
| 阅读、查找、缩放 | 提取文章正文、查找匹配、改变及恢复缩放 |
| PDF 与书签导出 | 实际生成 PDF 字节和 Netscape HTML 书签文件 |
| 下载 | 实际下载生命周期完成，保存文件内容与测试源一致 |
| 工作区与休眠 | 标签移动；后台视图释放；重新激活后重新加载 |
| 未保存输入 | 有输入时取消关闭/回到起始页；未改动 select 不触发错误脏状态 |
| 隐私窗口 | 普通窗口 Cookie 不出现在隐私窗口；隐私历史为空且不写入正常状态 |
| 证书错误 | 自签名 HTTPS 证书被拒绝，显示错误页面 |
| 空白页 | `about:blank` 正常转为内部新标签页 |
| 跨进程恢复 | 完全关闭后重新启动，书签、主题、搜索引擎、标签恢复；无隐私记录泄漏 |

集成测试为自动化保存/关闭操作替换了原生文件选择和确认对话框的返回值，随后检查真实输出、状态和文件字节；它没有模拟网页引擎、视图或下载实现。相应 JSON 记录保存在 `verification-results.json`。

## 界面与分发检查

真实运行中检查了设置、明暗主题、指令搜索、浏览器菜单、书签/历史/下载面板、工作区创建、侧栏收起和恢复，页面脚本错误为 0。最小窗口的横向溢出已修正。中文字体随程序离线提供。

安装器在临时普通用户下执行安装/卸载，并用系统 GIO 验证桌面菜单参数解析。带空格、美元符号、反引号、反斜杠及双引号的路径通过；菜单注册明确拒绝 GIO 不兼容的百分号、制表符和换行路径。

打包时读取验证以下 Electron fuse 已关闭：RunAsNode、EnableNodeOptionsEnvironmentVariable、EnableNodeCliInspectArguments、GrantFileProtocolExtraPrivileges。归档先写入临时文件，验证完整 tar 成员和 gzip CRC/结束标记，再原子替换最终文件。各归档生成 SHA-256 校验值。

## 如何复现

在源码目录，以普通用户安装依赖后运行：

```bash
npm ci --ignore-scripts=false
npm test
npm run check
npm run test:smoke
```

无显示器的 Linux 构建环境会使用 Ozone headless，也可显式设置 `CLARUNE_SMOKE_HEADLESS=1`。必须能建立 Chromium 沙箱；测试不会以关闭沙箱的方式绕过环境限制。测试会创建独立的临时配置目录，不使用用户日常的 Clarune 配置。自签名 TLS 子场景需要 `openssl` 可执行文件；本次环境已安装并实际执行通过。

## 尚未验证与完成的范围

- 没有完成大量真实网站、支付、视频会议、DRM 播放和各种企业登录的兼容回归；弹出窗口被转换为新标签，依赖 window.opener 的流程可能需要额外适配。
- 没有在实体桌面上全面验证 GPU、硬件视频、打印机、音视频设备、屏幕阅读器和各 Linux 窗口管理器。
- 没有提供 Windows、macOS 或 ARM64 可执行包。
- 没有测出相对于 Firefox 的启动、内存、渲染、能耗或安全优势。
- 没有签名自动更新、完整扩展生态、密码与通行密钥管理、云同步、恶意网站信誉服务或商业维护体系。

这些限制不会因为短期功能测试通过而消失。本次交付应按可运行、可继续开发的桌面浏览器预览版使用。
