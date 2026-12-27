/**
 * 重启服务（macOS / Windows / Linux 桌面版）。
 *
 * - 同步抢占 `running` 锁，杜绝异步交接期间并发 POST /restart 竞态；
 * - 日志采用 2 份轮转（dsh-refresh-restart.log / .prev.log），不堆积临时文件；
 * - POSIX 用脱离宿主的 Node 助手（跑完自删）；Windows 用异步 Explorer 交接 + 两阶段握手。
 *
 * @module dsh-refresh-restart/lib/restart
 */

import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

import { buildPlan, detectApp, helperSource, pickAppMainPid, unsupportedReason } from './platform.js'
import { WIN_HELPER_PATH, dispatchWin } from './win.js'

export const ROUTE_PREFIX = '/plugins/dsh-refresh-restart'

export const DEFAULTS = {
  quitTimeoutMs: 20000,
  openDelayMs: 800,
  appPath: '',
  forceKill: false,
}

export const STATE_FILE = join(tmpdir(), 'dsh-refresh-restart-state.json')
export const LOG_FILE = join(tmpdir(), 'dsh-refresh-restart.log')
export const PREV_LOG_FILE = join(tmpdir(), 'dsh-refresh-restart.prev.log')

export function readState(file = STATE_FILE) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return parsed !== null && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

export function busyHeld(running, state) {
  if (running !== true) return false
  if (state === null || typeof state !== 'object') return true
  return !(state.phase === 'cancelled' || state.phase === 'launch-failed')
}

export function normalizeConfig(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const clamp = (value, fallback, min, max) => {
    const n = typeof value === 'number' ? value : Number(value)
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback
  }
  return {
    quitTimeoutMs: clamp(source.quitTimeoutMs, DEFAULTS.quitTimeoutMs, 1000, 300000),
    openDelayMs: clamp(source.openDelayMs, DEFAULTS.openDelayMs, 0, 60000),
    appPath: typeof source.appPath === 'string' ? source.appPath.trim() : DEFAULTS.appPath,
    forceKill: source.forceKill === true,
  }
}

/** 2 份轮转日志：保留上一次现场，同时杜绝临时目录无限堆积。 */
export function rotateLog(logPath = LOG_FILE, prevPath = PREV_LOG_FILE) {
  try {
    if (existsSync(logPath)) renameSync(logPath, prevPath)
  } catch {
    // 轮转失败不影响重启
  }
  try {
    writeFileSync(logPath, '', { encoding: 'utf8', mode: 0o600 })
  } catch {
    // 同上
  }
}

function writeStateFile(payload, file = STATE_FILE) {
  try {
    writeFileSync(file, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 })
  } catch {
    // 写不进去不影响重启
  }
}

export function listProcesses({ platform = process.platform } = {}) {
  if (platform === 'win32') return []
  try {
    const result = spawnSync('ps', ['-Ao', 'pid=,ppid=,command='], {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
    })
    const entries = []
    for (const line of String(result.stdout || '').split('\n')) {
      const match = line.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/)
      if (match) entries.push({ pid: Number(match[1]), ppid: Number(match[2]), command: match[3] })
    }
    return entries
  } catch {
    return []
  }
}

export function resolveAppMainPid({
  platform = process.platform,
  hostPid = process.pid,
  execPath = process.execPath,
} = {}) {
  if (platform === 'win32' || typeof execPath !== 'string' || execPath === '') return 0
  return pickAppMainPid({ hostPid, execPath, entries: listProcesses({ platform }) })
}

function codedError(message, code) {
  const error = new Error(message)
  error.code = code
  return error
}

export function createRestartService({ config, logger = () => {} } = {}) {
  const settings = normalizeConfig(config)
  const token = randomBytes(16).toString('hex')
  const hostPid = typeof process.pid === 'number' ? process.pid : 0
  const execPath = typeof process.execPath === 'string' ? process.execPath : ''
  const app = detectApp({ platform: process.platform, execPath, appPath: settings.appPath, env: process.env })
  const canRestart = app.canRestart
  const mainPid = canRestart ? resolveAppMainPid({ platform: process.platform, hostPid, execPath }) : 0
  const version = typeof process.env?.DSH_CLIENT_VERSION === 'string' ? process.env.DSH_CLIENT_VERSION : ''
  let last = null
  let running = false
  let disposed = false

  return {
    token,
    routePrefix: ROUTE_PREFIX,

    snapshot() {
      const state = readState()
      running = busyHeld(running, state)
      return {
        ok: true,
        platform: process.platform,
        kind: app.kind,
        appPath: app.appPath,
        imageName: app.imageName,
        canRestart,
        reason: canRestart ? '' : unsupportedReason(process.platform),
        running,
        token,
        hostPid,
        mainPid,
        version,
        settings: { quitTimeoutMs: settings.quitTimeoutMs, openDelayMs: settings.openDelayMs },
        last,
        state,
      }
    },

    async restart() {
      if (disposed) throw codedError('插件已经被卸载了', 'disposed')
      if (running) throw codedError('已经在重启了', 'busy')
      if (!canRestart) throw codedError(unsupportedReason(process.platform), 'unsupported')
      if (execPath === '') throw codedError('拿不到当前进程的可执行文件路径，无法重启', 'unsupported')

      // 首个 await 前同步抢锁，防止并发 /restart 同时启动两个助手
      running = true
      try {
        const tag = `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
        const logPath = LOG_FILE
        rotateLog(logPath, PREV_LOG_FILE)
        const plan = buildPlan(app, {
          logPath,
          statePath: STATE_FILE,
          quitTimeoutMs: settings.quitTimeoutMs,
          openDelayMs: settings.openDelayMs,
          forceKill: settings.forceKill,
          mainPid,
        })
        writeStateFile({ phase: 'requested', detail: '', at: Date.now() })

        if (process.platform === 'win32') {
          const hand = await dispatchWin({ plan, stamp: tag, logger })
          if (!hand.ok) {
            running = false
            writeStateFile({ phase: 'launch-failed', detail: hand.error, at: Date.now() })
            throw codedError(`没能在 Windows 上拉起重启助手：${hand.error}`, 'spawn-failed')
          }
          last = {
            at: Date.now(),
            logPath,
            scriptPath: WIN_HELPER_PATH,
            helperPid: hand.helperPid,
            kind: app.kind,
            mainPid,
            strategy: hand.mode,
            warning: hand.warning || '',
          }
          logger(`重启中：Windows 助手 pid ${last.helperPid}（${hand.mode}），日志 ${logPath}`)
          return { ok: true, ...last }
        }

        const scriptPath = join(tmpdir(), `dsh-refresh-restart-${tag}.cjs`)
        writeFileSync(scriptPath, helperSource(plan), { mode: 0o700 })
        try {
          chmodSync(scriptPath, 0o700)
        } catch {
          // mode already set
        }

        const child = spawn(execPath, [scriptPath], {
          detached: true,
          stdio: 'ignore',
          env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        })
        child.unref()
        last = {
          at: Date.now(),
          logPath,
          scriptPath,
          helperPid: typeof child.pid === 'number' ? child.pid : 0,
          kind: app.kind,
          mainPid,
        }
        logger(`重启中：助手 pid ${last.helperPid}，日志 ${logPath}`)
        return { ok: true, ...last }
      } catch (error) {
        running = false
        throw error
      }
    },

    dispose() {
      disposed = true
    },
  }
}
