/**
 * dsh-refresh-restart — host half.
 * @module dsh-refresh-restart
 */

import { registerRoutes } from './lib/routes.js'
import { createRestartService } from './lib/restart.js'

let Schema = null
try {
  Schema = (await import('@deepseek-ai/schemastery')).default
} catch {
  Schema = null
}

export const Config = Schema === null
  ? undefined
  : Schema.object({
      quitTimeoutMs: Schema.number()
        .default(20000)
        .description('「重启」后等待应用自己退出的最长时间（毫秒）。超时按取消处理，不动进程。'),
      openDelayMs: Schema.number()
        .default(800)
        .description('确认退出后，隔多久重新打开应用（毫秒）。'),
      appPath: Schema.string()
        .default('')
        .description('应用位置；留空表示自动识别当前运行的桌面应用。'),
      forceKill: Schema.boolean()
        .default(false)
        .description('是否跳过礼貌等待直接强杀。默认关闭：用户点了「取消」就放弃本次重启。'),
    })

function makeLogger(ctx) {
  return (message) => {
    const text = String(message)
    try {
      const log = ctx.logger
      if (typeof log === 'function') {
        const scoped = log('dsh-refresh-restart')
        if (typeof scoped?.info === 'function') return scoped.info(text)
        if (typeof scoped === 'function') return scoped(text)
      }
      if (typeof log?.info === 'function') return log.info(text)
    } catch {
      // fallback to console
    }
    console.log(`[dsh-refresh-restart] ${text}`)
  }
}

export function apply(ctx, config) {
  const logger = makeLogger(ctx)
  const service = createRestartService({ config, logger })

  try {
    if (typeof ctx.set === 'function') ctx.set('refreshRestart', service)
  } catch (error) {
    logger(`无法注册 refreshRestart 服务：${error instanceof Error ? error.message : String(error)}`)
  }

  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (webCtx) => registerRoutes(webCtx, service, { logger }))
    } else {
      registerRoutes(ctx, service, { logger })
    }
  } catch (error) {
    logger(`注册快捷动作路由失败：${error instanceof Error ? error.message : String(error)}`)
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => service.dispose(), 'dsh-refresh-restart: dispose service')
  }

  const snap = service.snapshot()
  logger(
    `已就绪：${snap.canRestart ? `可重启（${snap.appPath}）` : '当前平台/启动方式不支持重启'}，路由前缀 ${snap.routePrefix}`,
  )
}
