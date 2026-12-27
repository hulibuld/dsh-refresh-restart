# dsh-refresh-restart

[![npm](https://img.shields.io/npm/v/dsh-refresh-restart)](https://www.npmjs.com/package/dsh-refresh-restart)
[![月下载](https://img.shields.io/npm/dm/dsh-refresh-restart)](https://www.npmjs.com/package/dsh-refresh-restart)
[![DSH](https://img.shields.io/badge/DSH-0.2.x-blue)](https://github.com/hulibuld/dsh-refresh-restart)
[![License](https://img.shields.io/badge/license-MITNC--1.0-green)](LICENSE)

`dsh plugin --profile desktop add dsh-refresh-restart` · [遇到问题开 issue](https://github.com/hulibuld/dsh-refresh-restart/issues/new/choose)

给 DeepSeek Harness 桌面界面左上角加两个极致轻量快捷按钮：**刷新界面**、**重启应用**。位置跟着「收起侧边栏」走，展开收起、改窗口大小、切全屏都不跑偏，零额外依赖。

## 安装

```bash
dsh plugin --profile desktop add dsh-refresh-restart
```

装完重启一次 DSH，左上角即出现两个按钮；也可以在插件市场搜索 `dsh-refresh-restart` 安装。

本地克隆安装：将仓库软链到 `~/.dsh/profiles/desktop/node_modules/dsh-refresh-restart`，在 `~/.dsh/profiles/desktop/package.json` 的 `dependencies` 写入 `"dsh-refresh-restart": "link:<绝对路径>"`，在 `dsh.profile.bundles` 追加 `"dsh-refresh-restart"` 后重启 DSH（不要在仓库目录执行 `pnpm install`）。

## 两个按钮

- **刷新**：等同按 `⌘R` / `Ctrl+R`，仅重载界面层，宿主里正在生成的回答不会中断；会丢失输入框未发送的草稿与滚动位置。
- **重启**：
  - **单击**：弹出精简确认气泡，点击「重启」执行（慢速再次点击图标可关闭气泡）。
  - **双击（400ms 内连点两次）**：跳过点击弹窗按钮，**直接触发重启**。
  - 若关窗口时 DSH 弹出「中断当前任务」提示并点击取消，助手不强杀也不重开，界面自动复位提示已取消。

| 操作 | 后台生成 | 界面 |
| --- | --- | --- |
| 刷新 | 不受影响 | 重载，重新接上会话 |
| 重启 | 结束并重新启动 | 关闭再自动重新打开 |

## 兼容性

macOS、Windows、Linux 桌面版均支持刷新与重启；浏览器里运行 `dsh web` 仅支持刷新。识别不到应用路径时按钮会明确提示，不静默失败。

## 配置

可在 `cordis.patch.yml` 或 profile 插件配置中调整：

| 键 | 默认 | 含义 |
| --- | --- | --- |
| `quitTimeoutMs` | `20000` | 等应用自己退出的上限（毫秒），超时按取消处理，不强杀（`forceKill` 打开时不等待） |
| `openDelayMs` | `800` | 确认进程消失后隔多久重开（毫秒） |
| `appPath` | 空 | 留空自动推断；自定义安装路径或绿色版填绝对路径 |
| `forceKill` | `false` | 是否跳过礼貌等待直接强杀。默认关，仅确认卡死且可接受丢草稿时开启 |

## 排障

- **按钮未出现**：确认 `dsh.profile.bundles` 包含 `dsh-refresh-restart` 并重启一次 DSH。
- **窗口关了没回来**：查看系统临时目录下的 `dsh-refresh-restart.log`（上一轮保留在 `dsh-refresh-restart.prev.log`，2 份轮转不堆积）。日志停在 `helper start` 多为安全软件拦截，将 DSH 加入白名单即可。
- **提示未找到应用位置**：在 `appPath` 中配置绝对路径（macOS `.app`、Windows `.exe`、Linux AppImage）。

## 安全

- 仅绑定本机 loopback（`127.0.0.1` / `localhost` / `::1`），校验 `Host` 与跨站 `Origin` 防 DNS rebinding。
- `POST /restart` 必须携带启动期随机一次性 token（常数时间比对）；Windows 采用两阶段 `commit`/`cancel` 握手防超时误杀。
- 助手脚本与日志均存放在临时目录（`0700`/`0600`），跑完自动清理；不联网、不收集数据、不读会话内容。

## 开发与测试

```bash
node --test test/
```

累计修复记录见 [docs/FIXES.md](docs/FIXES.md)，交接与架构说明见 [HANDOVER.md](HANDOVER.md)。

## 许可

[MITNC-1.0](LICENSE)
