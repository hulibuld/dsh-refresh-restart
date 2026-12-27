/**
 * Windows 异步交付助手（.lnk + explorer.exe 单栈逃逸 Job Object + 两阶段握手）。
 *
 * - 全程异步（async waitBoot + execFile），绝不冻结 Node 主线程；
 * - 两阶段握手：助手先写 bootPath，等宿主写 commitPath 后才允许关应用；
 *   若宿主超时准备向前端报错，先写 cancelPath，彻底消除 TOCTOU 竞态。
 *
 * @module dsh-refresh-restart/lib/win
 */

import { execFile, spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
export const WIN_HELPER_PATH = join(here, 'win-helper.ps1')
export const POWERSHELL = 'powershell.exe'

export function powershellPath(env = process.env, exists = existsSync) {
  const root = typeof env.SystemRoot === 'string' && env.SystemRoot !== '' ? env.SystemRoot : 'C:\\Windows'
  const candidate = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return exists(candidate) ? candidate : POWERSHELL
}

export function winHelperSource() {
  return readFileSync(WIN_HELPER_PATH, 'utf8')
}

export function buildPayload(plan, { payloadPath, bootPath, commitPath = '', cancelPath = '', lnkPath = '', shortcutScriptPath = '' }) {
  return {
    exe: plan.appPath,
    imageName: plan.imageName,
    logPath: plan.logPath,
    statePath: plan.statePath,
    bootPath,
    commitPath,
    cancelPath,
    lnkPath,
    shortcutScriptPath,
    quitTimeoutMs: plan.quitTimeoutMs,
    openDelayMs: plan.openDelayMs,
    forceKill: plan.forceKill === true,
    payloadPath,
  }
}

export function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

/** ASCII-only PowerShell 5.1 快捷方式创建脚本。 */
export function shortcutScript() {
  return [
    'param(',
    '  [Parameter(Mandatory = $true)][string]$LnkPath,',
    '  [string]$TargetPath,',
    '  [string]$Arguments,',
    '  [string]$WorkingDirectory,',
    '  [int]$WindowStyle = 7',
    ')',
    "$ErrorActionPreference = 'Stop'",
    '$shell = New-Object -ComObject WScript.Shell',
    '$shortcut = $shell.CreateShortcut($LnkPath)',
    '$shortcut.TargetPath = $TargetPath',
    "if (-not [string]::IsNullOrEmpty($Arguments)) { $shortcut.Arguments = $Arguments }",
    "if (-not [string]::IsNullOrEmpty($WorkingDirectory)) { $shortcut.WorkingDirectory = $WorkingDirectory }",
    '$shortcut.WindowStyle = $WindowStyle',
    '$shortcut.Save()',
    '',
  ].join('\r\n')
}

export function helperArguments(helperPath, payloadPath) {
  return [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    `"${helperPath}"`,
    '-PayloadFile',
    `"${payloadPath}"`,
  ].join(' ')
}

function runExecFile(command, args, timeout = 8000) {
  return new Promise((resolve) => {
    execFile(command, args, { encoding: 'utf8', timeout, windowsHide: true }, (error, stdout, stderr) => {
      resolve({ status: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout: stdout || '', stderr: stderr || (error?.message ?? '') })
    })
  })
}

export async function handOff({ helperPath, payloadPath, lnkPath, scriptPath, workDir = tmpdir(), logger = () => {} }) {
  writeFileSync(scriptPath, shortcutScript(), 'utf8')
  const created = await runExecFile(POWERSHELL, [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath,
    '-LnkPath', lnkPath,
    '-TargetPath', powershellPath(),
    '-Arguments', helperArguments(helperPath, payloadPath),
    '-WorkingDirectory', workDir,
  ])
  if (created.status !== 0) {
    const detail = (created.stderr || created.stdout || '').trim() || `exit ${created.status}`
    logger(`建快捷方式失败：${detail}`)
    return { ok: false, mode: 'shortcut-failed', warning: detail }
  }

  const started = spawn('explorer.exe', [lnkPath], { detached: true, stdio: 'ignore', windowsHide: true })
  started.unref()
  return { ok: true, mode: 'explorer' }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 非阻塞等待助手写 bootPath 报到。 */
export async function waitBoot(bootPath, { timeoutMs = 8000, stepMs = 120 } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (existsSync(bootPath)) {
      try {
        const parsed = JSON.parse(readFileSync(bootPath, 'utf8'))
        if (parsed !== null && typeof parsed === 'object') return parsed
      } catch {
        // 文件刚创建尚未落盘，下一轮重读
      }
    }
    await delay(stepMs)
  }
  return null
}

function touchMarker(file) {
  try {
    writeFileSync(file, String(Date.now()), 'utf8')
  } catch {
    // best-effort
  }
}

export async function dispatchWin({ plan, stamp, logger = () => {} }) {
  const base = join(tmpdir(), `dsh-refresh-restart-${stamp}`)
  const payloadPath = `${base}.payload.json`
  const bootPath = `${base}.boot.json`
  const commitPath = `${base}.commit`
  const cancelPath = `${base}.cancel`
  const lnkPath = `${base}.lnk`
  const scriptPath = `${base}-shortcut.ps1`
  const payload = buildPayload(plan, { payloadPath, bootPath, commitPath, cancelPath, lnkPath, shortcutScriptPath: scriptPath })

  try {
    writeFileSync(payloadPath, JSON.stringify(payload, null, 2), 'utf8')
  } catch (error) {
    return { ok: false, error: `写载荷失败：${error.message}` }
  }

  const hand = await handOff({ helperPath: WIN_HELPER_PATH, payloadPath, lnkPath, scriptPath, logger })
  if (hand.ok) {
    const boot = await waitBoot(bootPath)
    if (boot !== null) {
      touchMarker(commitPath)
      logger(`助手已报到并确认提交：pid ${boot.pid}（经 explorer 交接）`)
      return { ok: true, mode: hand.mode, helperPid: Number(boot.pid) || 0, payloadPath, lnkPath, bootPath }
    }
    logger('助手没有在 8 秒内报到，退回直接 spawn')
  }

  try {
    const child = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', WIN_HELPER_PATH, '-PayloadFile', payloadPath], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    })
    child.unref()
    const boot = await waitBoot(bootPath, { timeoutMs: 6000 })
    logger(`兜底 spawn 已发出：pid ${child.pid}，报到=${boot === null ? '无' : '有'}`)
    if (boot === null) {
      // 两阶段取消：防止迟到的助手在前端报失败后关掉应用
      touchMarker(cancelPath)
      return {
        ok: false,
        mode: 'failed',
        error: hand.warning
          ? `交接失败（${hand.warning}），直接拉起也没能启动助手`
          : '助手没有启动：可能被安全软件拦下了',
      }
    }
    touchMarker(commitPath)
    return {
      ok: true,
      mode: 'direct-fallback',
      helperPid: Number(boot.pid) || 0,
      payloadPath,
      lnkPath,
      bootPath,
      warning: hand.warning || 'explorer 交接未确认，退回直接 spawn（可能随应用一起被 job 回收）',
    }
  } catch (error) {
    touchMarker(cancelPath)
    return { ok: false, error: `拉起助手失败：${error.message}` }
  }
}
