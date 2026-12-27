# dsh-refresh-restart v0.4.0 交接文档

## 1. 当前版本与定位

- **仓库**：`https://github.com/hulibuld/dsh-refresh-restart`（分支 `main`，许可 `MITNC-1.0`）
- **版本**：`v0.4.0`（零运行时依赖、无构建步骤、Node `^22.19.0 || >=24.0.0`）
- **定位**：在 DeepSeek Harness 桌面端左上角「收起侧边栏」旁提供极致轻量的「刷新」「重启」双按钮，保留重启提醒弹窗并支持 **400ms 快速双击直接重启**。

## 2. 模块结构与体积（v0.4.0 vs v0.3.3）

| 文件 | v0.3.3 | v0.4.0 | 核心职责 |
| --- | --- | --- | --- |
| `client.js` | 33.9 KB | 21.5 KB | 左上角经济型挂载（`topStrip` Portal / Windows 固定定位）、纯 CSS hover/tooltip、400ms 双击三态机、提醒弹窗 |
| `lib/platform.js` | 23.2 KB | 13.3 KB | 平台检测、`pickAppMainPid`、`relaunchEnv` 与 POSIX 助手生成（已剔除 Windows 死分支，增加 `realpathSync` 守卫自删） |
| `lib/restart.js` | 10.8 KB | 7.9 KB | 同步 `running` 抢锁、2 份日志轮转（`.log` / `.prev.log`）、POSIX/Windows 调度 |
| `lib/win.js` | 8.5 KB | 7.2 KB | 全异步 `.lnk` + `explorer.exe` 逃逸 Job Object + `commit`/`cancel` 两阶段握手 |
| `lib/win-helper.ps1` | 7.9 KB | 7.0 KB | 纯 ASCII PowerShell 5.1 助手：`Wait-Commit`、`forceKill` 跳过等待、`finally` 全量清理临时文件 |
| `lib/routes.js` | 6.2 KB | 4.5 KB | loopback + Origin + `timingSafeEqual` token 校验，异步 `POST /restart` |
| `index.js` | 4.3 KB | 2.6 KB | Cordis 宿主入口与可选 Schemastery `Config` |
| **合计（含删 `INSTALL.md`）** | **99.2 KB** | **64.0 KB** | **整体瘦身 35.5%**，且彻底消除全局事件风暴、主线程阻塞与临时文件泄漏 |

> 已删除过期文档 `INSTALL.md`（手动软链步骤已并入 `README.md`）；`HANDOVER.md` 不打入 npm `files`，保持发布包最小化。

## 3. 核心设计不变量（后续迭代不可破坏）

1. **交互状态机**：未开弹窗 → 单击开弹窗；400ms 内再点重启图标 → 直接触发 `doRestart()`；超过 400ms 慢速再点 → 关闭弹窗；`busyRef.current` 同步锁防连击并发；侧栏收窄至 `< 132px` 隐藏按钮时同步 `setOpen(false)`。
2. **经济型定位**：严禁恢复全局 `keydown`/`click`/`transitionend` 捕获监听和 `elementFromPoint` 步进循环；`topStrip` 的 `MutationObserver` 必须保留 `attributes: true, attributeFilter: ['class', 'style']` 以适配 macOS 全屏 `flex-start` 切换。
3. **主题对比度**：主按钮成对使用 `var(--dsw-alias-label-primary)` / `var(--dsw-alias-bg-base)`，11px 提示文字使用 `var(--dsw-alias-label-secondary)`（严禁 `label-tertiary`）。
4. **跨平台重启防线**：
   - macOS：`relaunchEnv` 剔除 `ELECTRON_*`；`pickAppMainPid` + `FOREIGN_RUNNER_MARKERS` 排除 Chrome 浏览器桥；校验 `--type=renderer`；AppleScript `-128` 识别为用户取消。
   - Windows：`win-helper.ps1` 必须严格纯 ASCII；`forceKill=true` 必须跳过 `CloseMainWindow` 和 `quitTimeoutMs`；`waitBoot` / `handOff` 保持全异步；先写 `bootPath` 再等 `commitPath`，超时写 `cancelPath`。
5. **临时文件与日志**：POSIX 助手仅在 `realpathSync(dirname) === realpathSync(tmpdir)` 且文件名匹配 `^dsh-refresh-restart-[\w-]+\.cjs$` 时自删；日志保留 `dsh-refresh-restart.log` 与 `dsh-refresh-restart.prev.log` 两份轮转。

## 4. 验证与发布

- 本地测试：`node --test test/`（9 个测试文件，涵盖摆位、主题、路由、平台、进程匹配、环境变量、Windows 握手与 v0.4.0 轻量化防线）。
- CI：`.github/workflows/test.yml` 在 `ubuntu-latest`、`macos-latest`、`windows-latest` × Node 22/24 自动运行 `node --test`。
