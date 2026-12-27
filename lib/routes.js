/**
 * 快捷动作的 HTTP 接口（仅接受 loopback + 同源 Origin + 启动期随机 token）。
 *
 *   GET  /plugins/dsh-refresh-restart/status   → 状态快照（含 action token 与 state）
 *   GET  /plugins/dsh-refresh-restart/state    → 兼容旧前端的轻量进度查询
 *   POST /plugins/dsh-refresh-restart/restart  → 异步拉起脱离进程的重启助手
 *
 * @module dsh-refresh-restart/lib/routes
 */

import { timingSafeEqual } from 'node:crypto'
import { ROUTE_PREFIX } from './restart.js'

const STATUS_BY_CODE = { busy: 409, unsupported: 501, disposed: 503 }

export function hostIsLoopback(host) {
  if (typeof host !== 'string' || host.trim() === '') return false
  const value = host.trim().toLowerCase()
  const name = value.startsWith('[') ? value.slice(1, value.indexOf(']')) : value.split(':')[0]
  return name === '127.0.0.1' || name === 'localhost' || name === '::1'
}

export function loopbackRequest(req) {
  return hostIsLoopback(req.headers.host)
}

export function originIsLoopback(origin) {
  if (typeof origin !== 'string' || origin === '') return true
  try {
    return hostIsLoopback(new URL(origin).host)
  } catch {
    return false
  }
}

export function secretMatches(expected, provided) {
  if (typeof provided !== 'string' || provided === '') return false
  const a = Buffer.from(expected)
  const b = Buffer.from(provided)
  return a.length === b.length && timingSafeEqual(a, b)
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  })
  res.end(payload)
}

export function registerRoutes(ctx, service, { logger = () => {} } = {}) {
  const webServer = ctx.get('webServer')
  if (!webServer || typeof webServer.register !== 'function') {
    logger('[dsh-refresh-restart] the host has no webServer service; the buttons cannot be reached')
    return []
  }

  const disposers = []

  const route = (method, name, handler) => {
    const path = `${ROUTE_PREFIX}/${name}`
    const listener = async (req, res) => {
      try {
        if (req.method !== method) {
          return sendJson(res, 405, { ok: false, error: { code: 'method-not-allowed', message: `${method} only` } })
        }
        if (!loopbackRequest(req)) {
          return sendJson(res, 403, { ok: false, error: { code: 'request-not-trusted', message: 'loopback requests only' } })
        }
        if (method === 'POST') {
          if (!originIsLoopback(req.headers.origin)) {
            return sendJson(res, 403, { ok: false, error: { code: 'request-not-trusted', message: 'loopback origin only' } })
          }
          const provided = req.headers['x-dsh-refresh-restart-key']
          if (!secretMatches(service.token, Array.isArray(provided) ? provided[0] : provided)) {
            return sendJson(res, 403, { ok: false, error: { code: 'bad-token', message: 'stale action token' } })
          }
          if (typeof req.resume === 'function') req.resume()
        }
        const result = await handler(req)
        sendJson(res, result.status ?? 200, result.body ?? { ok: true })
      } catch (error) {
        const code = typeof error?.code === 'string' ? error.code : 'internal-error'
        const message = error instanceof Error ? error.message : String(error)
        logger(`[dsh-refresh-restart] ${path} failed: ${message}`)
        sendJson(res, STATUS_BY_CODE[code] ?? 500, { ok: false, error: { code, message } })
      }
    }

    const dispose = webServer.register({ kind: 'exact', path, handler: listener })
    let released = false
    const release = () => {
      if (released) return
      released = true
      if (typeof dispose === 'function') dispose()
    }
    disposers.push(release)
    logger(`[dsh-refresh-restart] route ${method} ${path}`)
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => release, `dsh-refresh-restart: ${method} ${path}`)
    }
    return release
  }

  route('GET', 'status', () => ({ body: service.snapshot() }))
  route('GET', 'state', () => {
    const state = service.snapshot().state
    return { body: { ok: true, state: state && typeof state.phase === 'string' ? state : { phase: 'idle' } } }
  })
  route('POST', 'restart', async () => ({
    status: 202,
    body: { ok: true, accepted: true, ...(await service.restart()) },
  }))

  return disposers
}
