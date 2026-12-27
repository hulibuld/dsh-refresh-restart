# 已知问题与修复记录

本表只收**能追溯到提交的修复**。按时间倒序。

| 修复版本 | 修复日期 | 现象 | 原因 | 修复方式 | 提交 |
| --- | --- | --- | --- | --- | --- |
| 0.4.0 | 2026-12-27 | 打字、悬停过渡、点击时频繁触发左上角布局探测；Windows 重启交接期间宿主事件循环卡顿 8–14 秒；临时目录堆积 `.cjs`/`.lnk`/`.log`；缺少双击直接重启 | `client.js` 在捕获阶段挂了全局 `keydown`/`click`/`transitionend` 与 `elementFromPoint` 循环；`lib/win.js` 用 `Atomics.wait` 同步阻塞；助手脚本与临时文件未自清理 | 极致轻量化重构：移除全局事件风暴与 `elementFromPoint`，改用精准 `ResizeObserver`+`MutationObserver` 与纯 CSS hover/tooltip；新增 400ms 双击直接重启与同步 `busyRef` 锁；Windows `waitBoot`/`handOff` 全异步化 + `commit`/`cancel` 两阶段握手 + `finally` 全量清理；POSIX 助手 `realpathSync` 守卫自删 + 2 份日志轮转 | 本次提交 |
| 0.3.3 | 2026-11-12 | 重启确认框里「重启」按钮在深色主题下白底白字，看不清 | 主按钮背景取品牌色、文字写死白色；深色主题的品牌色本身接近白色 | 背景与文字改用成对语义色 `label-primary` / `bg-base`，随主题反转 | fa6dc6e |
| 0.3.3 | 2026-11-12 | 确认框里 11px 的提示文字在浅色主题下发灰、难读 | 用了三级文字色，白底上约 3.6:1 | 提示文字改用次要文字色，约 5.4:1 | 056e84c |
| 0.3.2 | 2026-11-10 | 点「重启」后窗口关掉却不回来；助手日志写「应用没有退出」 | Chrome 的浏览器桥宿主借 DSH 的二进制启动，命令行同样带 `.app/Contents/`，DSH 退出后它不退出，助手等满超时判成取消 | 助手改为只认应用主进程和它的子孙，排除借道启动的进程；僵尸进程不再算存活 | f831edb |
| 0.3.3 | 2026-11-06 | Windows 上打开 `forceKill` 后，重启仍要空等 `quitTimeoutMs`（默认 20 秒）才强杀 | DSH 的 close 处理只把窗口藏进托盘，`CloseMainWindow` 不会让进程退出，这段等待必然跑满 | `forceKill` 时跳过礼貌关闭与等待，直接强杀 | f78d68d |
| 未记录 | 2026-10-30 | fix(position): macOS 插进标题栏 flex 行，Windows 让位系统菜单；新增摆位回归测试 (0.3.1) | 未记录 | fix(position): macOS 插进标题栏 flex 行，Windows 让位系统菜单；新增摆位回归测试 (0.3.1) | 0e3541d6 |
| 未记录 | 2026-10-24 | fix(windows): 借 Explorer 交接 PowerShell 助手，修「只关不开」 | 未记录 | fix(windows): 借 Explorer 交接 PowerShell 助手，修「只关不开」 | 546f677f |
| 未记录 | 2026-10-24 | fix(restart): 取消关闭时放弃重启，不强杀不重开；forceKill 显式开关；新增 /state 进度路由 | 未记录 | fix(restart): 取消关闭时放弃重启，不强杀不重开；forceKill 显式开关；新增 /state 进度路由 | bdbaeb06 |
| 未记录 | 2026-10-24 | fix(client): Windows 上避开系统「应用/编辑」菜单按钮，被占用时整组右移让位 | 未记录 | Windows 上避开系统「应用/编辑」菜单按钮，被占用时整组右移让位 | eac1255c |
| 未记录 | 2026-10-23 | fix(ci): Windows 上跳过需要 /bin/sh 替身的端到端用例 | 未记录 | fix(ci): Windows 上跳过需要 /bin/sh 替身的端到端用例 | 62fe184e |
| 未记录 | 2026-10-23 | fix(ci): 用 node --test 自动发现用例 | 未记录 | fix(ci): 用 node --test 自动发现用例 | ac3d07e6 |

## 以后怎么加一行

修完一次就加一行，别攒着：修复版本、修复日期、现象、原因、修复方式、短 SHA。
