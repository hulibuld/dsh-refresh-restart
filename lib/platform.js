/**
 * 平台识别、重启计划与 POSIX（macOS / Linux）脱离进程助手脚本生成。
 * Windows 重启由 lib/win.js + lib/win-helper.ps1 独立处理，不再混入死分支。
 *
 * @module dsh-refresh-restart/lib/platform
 */

export const BUNDLE_ID = 'com.deepseek.dsh'

export function macAppPath(execPath) {
  if (typeof execPath !== 'string' || execPath === '') return ''
  const index = execPath.indexOf('.app/Contents/MacOS/')
  return index === -1 ? '' : execPath.slice(0, index + 4)
}

function baseName(value) {
  const parts = String(value).split(/[\\/]/)
  return parts[parts.length - 1] || ''
}

/** 借应用二进制启动但不属于应用的进程标记（如 Chrome 浏览器桥宿主）。 */
export const FOREIGN_RUNNER_MARKERS = Object.freeze(['chrome-bridge/host/host.js'])

export function isForeignRunner(command) {
  if (typeof command !== 'string' || command === '') return false
  return FOREIGN_RUNNER_MARKERS.some((marker) => command.includes(marker))
}

/** 沿 ppid 链往上爬到桌面应用主进程 pid，排除借道启动的外来进程。 */
export function pickAppMainPid(input = {}) {
  const hostPid = Number(input.hostPid)
  const execPath = typeof input.execPath === 'string' ? input.execPath : ''
  const entries = Array.isArray(input.entries) ? input.entries : []
  if (!Number.isFinite(hostPid) || hostPid <= 0 || execPath === '') return 0

  const byPid = new Map()
  for (const entry of entries) {
    if (entry && typeof entry === 'object' && Number.isFinite(Number(entry.pid))) {
      byPid.set(Number(entry.pid), entry)
    }
  }
  const host = byPid.get(hostPid)
  if (!host) return 0

  let current = Number(host.ppid)
  let main = 0
  for (let depth = 0; depth < 16 && Number.isFinite(current) && current > 1; depth++) {
    const entry = byPid.get(current)
    if (!entry || typeof entry.command !== 'string' || !entry.command.startsWith(execPath)) break
    main = current
    current = Number(entry.ppid)
  }
  return main
}

export function detectApp(input = {}) {
  const platform = typeof input.platform === 'string' ? input.platform : process.platform
  const execPath = typeof input.execPath === 'string' ? input.execPath : process.execPath
  const env = input.env && typeof input.env === 'object' ? input.env : process.env
  const override = typeof input.appPath === 'string' ? input.appPath.trim() : ''

  if (platform === 'darwin') {
    const resolved = override || macAppPath(execPath)
    const isApp = resolved.endsWith('.app')
    return { platform, kind: isApp ? 'mac' : 'node', appPath: isApp ? resolved : '', execPath, imageName: baseName(execPath), canRestart: isApp }
  }

  if (platform === 'win32') {
    const resolved = override || execPath
    const name = baseName(resolved)
    const lower = name.toLowerCase()
    const isApp = lower.endsWith('.exe') && lower !== 'node.exe' && lower !== 'electron.exe'
    return { platform, kind: isApp ? 'win' : 'node', appPath: isApp ? resolved : '', execPath: resolved, imageName: name, canRestart: isApp }
  }

  const appImage = typeof env?.APPIMAGE === 'string' ? env.APPIMAGE.trim() : ''
  const resolved = override || appImage || execPath
  const lower = baseName(resolved).toLowerCase()
  const isApp = lower !== '' && lower !== 'node' && lower !== 'node.exe' && lower !== 'electron' && lower !== 'electron.exe'
  return { platform, kind: isApp ? 'linux' : 'node', appPath: isApp ? resolved : '', execPath: resolved, imageName: baseName(resolved), canRestart: isApp }
}

export function buildPlan(
  app,
  { logPath, statePath = '', quitTimeoutMs = 20000, openDelayMs = 800, forceKill = false, mainPid = 0 },
) {
  const plan = {
    platform: app.platform,
    kind: app.kind,
    logPath,
    appPath: app.appPath,
    execPath: app.execPath,
    imageName: app.imageName,
    quitTimeoutMs,
    openDelayMs,
    statePath,
    forceKill: forceKill === true,
    mainPid: Number.isFinite(Number(mainPid)) && Number(mainPid) > 0 ? Math.round(Number(mainPid)) : 0,
    quit: null,
    launch: null,
  }

  if (app.kind === 'mac') {
    plan.quit = { command: 'osascript', args: ['-e', `tell application id "${BUNDLE_ID}" to quit`] }
    plan.match = `${app.appPath}/Contents/`
    plan.appId = BUNDLE_ID
    plan.launch = { type: 'open-app', path: app.appPath }
  } else if (app.kind === 'win') {
    const processName = app.imageName.replace(/\.exe$/i, '')
    plan.quit = {
      command: 'powershell',
      args: ['-NoProfile', '-NonInteractive', '-Command', `Get-Process -Name '${processName}' -ErrorAction SilentlyContinue | ForEach-Object { $_.CloseMainWindow() | Out-Null }`],
    }
    plan.launch = { type: 'spawn-exe', path: app.appPath, cwd: app.appPath.replace(/[\\/][^\\/]+$/, '') }
  } else if (app.kind === 'linux') {
    plan.match = app.execPath
    plan.launch = { type: 'spawn-exe', path: app.execPath, cwd: app.execPath.replace(/[\\/][^\\/]+$/, '') }
  }
  return plan
}

export function unsupportedReason(platform) {
  if (platform === 'darwin') return '没找到 DSH 的 .app 位置，请用 appPath 配置填上应用路径'
  if (platform === 'win32') return '没找到 DSH 的可执行文件，请用 appPath 配置填上 exe 路径'
  if (platform === 'linux') return '没找到 DSH 的可执行文件，请用 appPath 配置填上程序路径'
  return '浏览器 / CLI 模式下没有可重启的桌面应用'
}

/** 摘掉 ELECTRON_* / NODE_OPTIONS 等开关，避免重开的 Electron 变成无窗口 Node 空壳。 */
export function relaunchEnv(env = process.env) {
  const cleaned = {}
  for (const key of Object.keys(env)) {
    if (key.startsWith('ELECTRON_') || key === 'NODE_OPTIONS' || key === 'NODE_PATH') continue
    cleaned[key] = env[key]
  }
  return cleaned
}

/** 生成 POSIX（macOS / Linux）脱离进程重启助手脚本，执行完毕后带守卫自删。 */
export function helperSource(plan) {
  return `'use strict'
const { spawn, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const plan = ${JSON.stringify(plan, null, 2)}

function stamp() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19)
}

function log(msg) {
  try { fs.appendFileSync(plan.logPath, '[' + stamp() + '] refresh-restart: ' + msg + '\\n') } catch {}
}

function writeState(phase, detail) {
  if (!plan.statePath) return
  try {
    fs.writeFileSync(plan.statePath, JSON.stringify({ phase, detail: detail || '', at: Date.now(), helper: process.pid, platform: plan.platform }), { encoding: 'utf8', mode: 0o600 })
  } catch (e) { log('写状态失败: ' + (e && e.message ? e.message : String(e))) }
}

const childEnv = {}
for (const key of Object.keys(process.env)) {
  if (key.startsWith('ELECTRON_') || key === 'NODE_OPTIONS' || key === 'NODE_PATH') continue
  childEnv[key] = process.env[key]
}

function run(command, args) {
  try { return spawnSync(command, args, { encoding: 'utf8', timeout: 20000, windowsHide: true, env: childEnv }) }
  catch (e) { log('spawn 失败 ' + command + ': ' + e.message); return { status: -1, stdout: '', stderr: '' } }
}

function sleep(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) }

const FOREIGN_MARKERS = ${JSON.stringify(FOREIGN_RUNNER_MARKERS)}
const isForeign = (cmd) => FOREIGN_MARKERS.some((m) => cmd.includes(m))
const isZombie = (e) => typeof e.stat === 'string' && e.stat.charAt(0) === 'Z'

function scanProcesses() {
  const out = []
  for (const line of (run('ps', ['-Ao', 'pid=,ppid=,stat=,command=']).stdout || '').split('\\n')) {
    const m = line.match(/^\\s*(\\d+)\\s+(\\d+)\\s+(\\S+)\\s+(.*)$/)
    if (m) out.push({ pid: Number(m[1]), ppid: Number(m[2]), stat: m[3], command: m[4] })
  }
  return out
}

const appMainPid = (() => {
  const rec = typeof plan.mainPid === 'number' ? plan.mainPid : 0
  if (rec <= 0) return 0
  try { process.kill(rec, 0); return rec } catch { return 0 }
})()

function isDescendantOf(pid, ancestor, byPid) {
  let cur = pid
  for (let d = 0; d < 32 && cur > 1; d++) {
    if (cur === ancestor) return true
    const e = byPid.get(cur)
    if (!e) return false
    cur = e.ppid
  }
  return false
}

function launchPids(entries = scanProcesses()) {
  const needle = plan.match || plan.execPath
  const pids = []
  for (const e of entries) {
    if (e.pid === process.pid || isZombie(e) || isForeign(e.command)) continue
    if (needle !== '' && !e.command.includes(needle)) continue
    pids.push(e.pid)
  }
  return pids
}

function appPids() {
  const entries = scanProcesses()
  if (appMainPid > 0) {
    const byPid = new Map(entries.map((e) => [e.pid, e]))
    return entries.filter((e) => e.pid !== process.pid && !isZombie(e) && (e.pid === appMainPid || isDescendantOf(e.pid, appMainPid, byPid))).map((e) => e.pid)
  }
  return launchPids(entries)
}

function alive(pid) { try { process.kill(pid, 0); return true } catch { return false } }

function signalAll(sig) {
  const pids = appPids()
  for (const pid of pids) { try { process.kill(pid, sig) } catch {} }
  return pids.length
}

function waitUntil(fn, ms) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) { if (fn()) return true; sleep(250) }
  return fn()
}

const waitGone = (ms) => waitUntil(() => appPids().filter(alive).length === 0, ms)
const waitUp = (ms) => waitUntil(() => launchPids().filter(alive).length > 0, ms)

function windowSeen(ms) {
  const needle = plan.match || plan.execPath
  return waitUntil(() => scanProcesses().some((e) => e.pid !== process.pid && !isZombie(e) && !isForeign(e.command) && e.command.includes('--type=renderer') && (needle === '' || e.command.includes(needle))), ms)
}

function openApp() {
  const first = run('open', ['-a', plan.launch.path])
  if (first.status === 0) return true
  log('open -a 失败: ' + (first.stderr || first.status))
  if (!plan.appId) return false
  const second = run('open', ['-b', plan.appId])
  if (second.status !== 0) { log('open -b 失败: ' + (second.stderr || second.status)); return false }
  return true
}

function launch() {
  if (!plan.launch) return false
  try {
    if (plan.launch.type === 'open-app') {
      if (!openApp()) return false
      if (!waitUp(20000)) {
        log('open 之后 20 秒没看到进程，按 bundle id 再试一次')
        return openApp() && waitUp(20000) && windowSeen(20000)
      }
      if (windowSeen(20000)) return true
      log('进程已启动但没有窗口（没看到 --type=renderer），按 bundle id 再 open 一次')
      if (plan.appId) run('open', ['-b', plan.appId])
      return windowSeen(15000)
    }
    const child = spawn(plan.launch.path, [], { detached: true, stdio: 'ignore', cwd: plan.launch.cwd || undefined, env: childEnv, windowsHide: false })
    child.unref()
    return waitUp(20000)
  } catch (e) { log('重新打开失败: ' + e.message); return false }
}

/** 仅当脚本位于系统临时目录且匹配专用命名时才自删，防止误删源码或测试夹具。 */
function cleanupSelf() {
  try {
    if (typeof __filename !== 'string' || !__filename) return
    const realFileDir = fs.realpathSync(path.dirname(__filename))
    const realTmpDir = fs.realpathSync(os.tmpdir())
    const base = path.basename(__filename)
    if (realFileDir === realTmpDir && /^dsh-refresh-restart-[\\w-]+\\.cjs$/.test(base)) {
      fs.unlinkSync(__filename)
    }
  } catch {}
}

function main() {
  log('helper start pid=' + process.pid + ' kind=' + plan.kind + ' platform=' + plan.platform + ' main=' + appMainPid)
  writeState('starting', '')
  sleep(1000)

  if (plan.quit) {
    const result = run(plan.quit.command, plan.quit.args)
    log('quit 请求: ' + plan.quit.command + ' status=' + result.status)
    if (result.status !== 0) {
      const reason = String(result.stderr || '')
      const canceled = /-128|user cancell?ed|用户取消/i.test(reason)
      log('退出请求没有成功（' + (canceled ? '用户取消' : '失败') + '），停止重启，不碰进程')
      writeState(canceled ? 'cancelled' : 'quit-failed', reason.trim() || 'status=' + result.status)
      return
    }
  }

  writeState('quitting', '')
  if (waitGone(plan.quitTimeoutMs)) {
    log('应用已退出')
  } else if (plan.forceKill) {
    log('应用没有自己退出，按配置强杀（forceKill=true）')
    writeState('force-kill', '')
    signalAll('SIGTERM')
    if (!waitGone(10000)) {
      log('SIGTERM 无效，强制结束')
      signalAll('SIGKILL')
      sleep(500)
    }
    if (!waitGone(5000)) {
      log('强杀也没能结束进程，放弃重开以免出现两个实例')
      writeState('cancelled', '应用没有退出')
      return
    }
  } else {
    log('应用没有退出（多半是取消了关闭提示），本次重启作废，不动进程')
    writeState('cancelled', '应用没有退出')
    return
  }

  sleep(Math.max(0, plan.openDelayMs))
  log('重新打开 ' + (plan.launch ? plan.launch.path : '(无)'))
  const ok = launch()
  writeState(ok ? 'relaunched' : 'launch-failed', '')
  log(ok ? '应用已重新打开' : ('重开失败：请手动打开 DSH' + (plan.launch ? '（' + plan.launch.path + '）' : '')))
  log('helper done, launched=' + ok)
}

try {
  main()
} catch (e) {
  log('helper 异常: ' + (e && e.stack ? e.stack : String(e)))
} finally {
  cleanupSelf()
}
`
}
