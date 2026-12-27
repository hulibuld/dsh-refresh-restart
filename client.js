/**
 * dsh-refresh-restart — client half (ultra-lightweight, zero build step).
 *
 * - 左上角「收起侧边栏」旁：macOS 经 createPortal 插进 topStrip（ResizeObserver +
 *   MutationObserver 监听 childList/class/style），Windows 退回固定定位并避开
 *   [data-windows-menu]；无全局键盘/点击/过渡捕获监听，无逐点命中探测。
 * - 重启交互：保留提醒弹窗 + 400ms 内快速双击重启图标直接重启（慢速再点关闭弹窗）。
 */

window.__ModuleLoader__.load({
  id: 'dsh-refresh-restart',
  factory(require) {
    const module = { exports: {} }
    const exports = module.exports

    const React = require('react')
    const { createElement: h, useState, useEffect, useRef } = React
    let createPortal = null
    try {
      const reactDom = require('react-dom')
      if (typeof reactDom?.createPortal === 'function') createPortal = reactDom.createPortal
    } catch {}

    const ROUTE = '/plugins/dsh-refresh-restart'
    const SIZE = 28
    const GAP = 4
    const ROW = SIZE * 2 + GAP
    const MIN_STRIP = 132
    const DOUBLE_CLICK_MS = 400

    const TEXT = {
      refreshTitle: '刷新界面（正在生成的回答不会中断）',
      restartTitle: '重启 DeepSeek Harness（双击直接重启）',
      confirmTitle: '重启 DeepSeek Harness？',
      confirmBody: '界面会先关闭，几秒后自动重新打开。未发送的输入会丢失。',
      confirmHint: '若 DSH 弹出中断任务提示，点「取消」即放弃重启；双击重启图标可直接重启。',
      restarting: '正在重启…窗口马上会关闭。',
      cancel: '取消',
      confirm: '重启',
    }

    const ERROR_TEXT = {
      'bad-token': '重启授权已过期，刷新页面后再点一次',
      unsupported: '当前启动方式不支持一键重启：浏览器 / 命令行模式请手动重启桌面应用',
      busy: '正在重启中，请稍等',
      disposed: '插件已被卸载',
    }

    const STATE_TEXT = {
      cancelled: '已取消重启：应用没有关闭，一切照常',
      'quit-failed': '退出请求被系统拒绝，本次没有重启',
      'launch-failed': '应用已关闭，但没能自动重新打开，请手动启动',
    }

    const STYLE_CSS = [
      '.dsh-rr-btn{position:relative;width:28px;height:28px;flex:none;padding:0;display:inline-flex;align-items:center;justify-content:center;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;-webkit-app-region:no-drag}',
      '.dsh-rr-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}',
      '.dsh-rr-btn:disabled{cursor:default;opacity:.5}',
      '.dsh-rr-btn[data-tip]::after{content:attr(data-tip);position:absolute;top:calc(100% + 6px);left:50%;transform:translateX(-50%);white-space:nowrap;padding:2px 7px;border-radius:4px;background:rgba(20,20,22,.88);color:#fff;font-size:11px;line-height:16px;opacity:0;transition:opacity 120ms ease;pointer-events:none;z-index:140}',
      '.dsh-rr-btn:not(:disabled):hover[data-tip]::after,.dsh-rr-btn:not(:disabled):focus-visible[data-tip]::after{opacity:1}',
    ].join('\n')

    function ensureStyle() {
      try {
        if (!document?.head || document.querySelector?.('style[data-dsh-rr]')) return
        const el = document.createElement('style')
        el.setAttribute('data-dsh-rr', '1')
        el.textContent = STYLE_CSS
        document.head.appendChild(el)
      } catch {}
    }

    const icon = (paths) =>
      h('svg', {
        width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', style: { display: 'block' },
      }, paths)

    const REFRESH_ICON = icon([
      h('path', { key: 'a', d: 'M21 12a9 9 0 1 1-2.64-6.36' }),
      h('path', { key: 'h', d: 'M21 3v5h-5' }),
    ])

    const RESTART_ICON = icon([
      h('path', { key: 's', d: 'M12 3v9' }),
      h('path', { key: 'a', d: 'M6.6 6.6a9 9 0 1 0 12.8 0' }),
    ])

    const POPOVER_STYLE = {
      position: 'absolute',
      left: '0px',
      top: `${SIZE + 8}px`,
      width: 260,
      maxWidth: 'calc(100vw - 16px)',
      boxSizing: 'border-box',
      padding: '12px 14px',
      borderRadius: '12px',
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-layer-1)',
      color: 'var(--dsw-alias-label-primary)',
      boxShadow: '0 16px 40px rgba(0,0,0,.28)',
      font: 'inherit',
      fontSize: 13,
      lineHeight: '20px',
      zIndex: 30,
      pointerEvents: 'auto',
    }

    function IconButton({ label, tip, disabled, onClick, children }) {
      return h('button', {
        type: 'button',
        className: 'dsh-rr-btn',
        'aria-label': label,
        'data-tip': tip || '',
        disabled: disabled === true,
        onClick,
      }, children)
    }

    function ActionButton(props) {
      const [hover, setHover] = useState(false)
      const primary = props.primary === true
      const disabled = props.disabled === true
      const background = primary
        ? 'var(--dsw-alias-label-primary)'
        : hover && !disabled
          ? 'var(--dsw-alias-bg-layer-2)'
          : 'transparent'
      return h('button', {
        type: 'button',
        disabled,
        onClick: props.onClick,
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        style: {
          height: 28,
          padding: '0 12px',
          borderRadius: 6,
          border: primary ? 'none' : '1px solid var(--dsw-alias-border-l1)',
          background,
          color: primary ? 'var(--dsw-alias-bg-base)' : 'var(--dsw-alias-label-primary)',
          cursor: disabled ? 'default' : 'pointer',
          opacity: disabled ? 0.55 : 1,
          font: 'inherit',
          fontSize: 13,
        },
      }, props.children)
    }

    /* ------------------------------------------------------------------ *
     * 主体
     * ------------------------------------------------------------------ */

    function Controls() {
      const [pos, setPos] = useState(null)
      const [host, setHost] = useState(null)
      const [open, setOpen] = useState(false)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')

      const anchorRef = useRef(null)
      const aliveRef = useRef(true)
      const busyRef = useRef(false)
      const lastClickRef = useRef(0)

      useEffect(() => {
        ensureStyle()
        aliveRef.current = true
        let frame = 0
        let mode = 'none'
        let stripNode = null
        let stripHost = null
        let stripResize = null
        let stripMut = null
        let toggleResize = null
        let bodyMut = null
        let bodyTimer = 0

        const isOurs = (node) => {
          for (let n = node; n && n !== document.documentElement; n = n.parentNode) {
            if (n.nodeType !== 1) break
            if (n.getAttribute?.('data-dsh-refresh-restart') !== null) return true
          }
          return false
        }

        const findToggle = () => {
          try {
            for (const sel of ['[class*="topStrip"] button', 'button[class*="toggle"]']) {
              for (const el of document.querySelectorAll(sel)) {
                if (!isOurs(el)) return el
              }
            }
          } catch {}
          return null
        }

        const stripOf = (toggle) => {
          try {
            const p = toggle.parentNode
            return p && p.nodeType === 1 && (p.getAttribute('class') || '').includes('topStrip') ? p : null
          } catch {
            return null
          }
        }

        const fitStrip = () => {
          if (!stripHost || !stripNode) return
          try {
            const visible = stripNode.clientWidth >= MIN_STRIP
            stripHost.style.display = visible ? 'inline-flex' : 'none'
            if (!visible && aliveRef.current) setOpen(false)
          } catch {}
        }

        const placeHost = (strip, toggle) => {
          if (!stripHost) return
          try {
            const justify = window.getComputedStyle?.(strip)?.justifyContent || ''
            const leftAligned = justify === 'flex-start' || justify === 'start' || justify === 'left'
            if (leftAligned) {
              if (stripHost.previousSibling !== toggle) strip.insertBefore(stripHost, toggle.nextSibling)
            } else if (stripHost.nextSibling !== toggle) {
              strip.insertBefore(stripHost, toggle)
            }
          } catch {}
        }

        const clearStrip = () => {
          try { stripResize?.disconnect() } catch {}
          try { stripMut?.disconnect() } catch {}
          try { stripHost?.parentNode?.removeChild(stripHost) } catch {}
          stripResize = stripMut = stripHost = stripNode = null
          if (mode === 'strip') {
            mode = 'none'
            if (aliveRef.current) setHost(null)
          }
        }

        const mountStrip = (strip, toggle) => {
          if (mode === 'strip' && stripNode === strip && stripHost) {
            placeHost(strip, toggle)
            fitStrip()
            return
          }
          clearStrip()
          stripHost = document.createElement('div')
          stripHost.setAttribute('data-dsh-refresh-restart', 'true')
          stripHost.style.cssText = `display:inline-flex;align-items:center;gap:${GAP}px;flex:none;margin:0 4px 0 0;pointer-events:auto`
          try { strip.insertBefore(stripHost, toggle) } catch { try { strip.appendChild(stripHost) } catch {} }
          placeHost(strip, toggle)
          stripNode = strip
          mode = 'strip'
          fitStrip()
          if (typeof ResizeObserver === 'function') {
            try { stripResize = new ResizeObserver(fitStrip); stripResize.observe(strip) } catch {}
          }
          if (typeof MutationObserver === 'function') {
            try {
              stripMut = new MutationObserver(() => {
                if (!stripHost || !stripNode) return
                const live = findToggle()
                if (stripHost.parentNode !== stripNode) {
                  try { live && live.parentNode === stripNode ? stripNode.insertBefore(stripHost, live) : stripNode.appendChild(stripHost) } catch {}
                }
                if (live && live.parentNode === stripNode) placeHost(stripNode, live)
                fitStrip()
              })
              stripMut.observe(strip, { childList: true, attributes: true, attributeFilter: ['class', 'style'] })
            } catch {}
          }
          if (aliveRef.current) {
            setPos(null)
            setHost(stripHost)
          }
        }

        const measureFixed = (toggle) => {
          try {
            const rect = toggle.getBoundingClientRect()
            if (!rect || rect.width === 0) return
            const top = Math.round(rect.top + (rect.height - SIZE) / 2)
            let left = Math.round(rect.left - 4 - ROW)
            if (left < 8) left = Math.round(rect.right + 4)

            const menu = document.querySelector('[data-windows-menu]')
            if (menu) {
              const mr = menu.getBoundingClientRect()
              if (mr && mr.width > 0 && left < mr.right + 4) left = Math.round(mr.right + 4)
            }

            const vw = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1280
            left = Math.min(left, Math.max(8, vw - ROW - 8))

            if (!aliveRef.current) return
            setPos((prev) => (prev && prev.left === left && prev.top === top ? prev : { left, top }))
          } catch {}
        }

        const sync = () => {
          frame = 0
          if (!aliveRef.current) return
          const toggle = findToggle()
          if (!toggle) {
            if (mode === 'strip') clearStrip()
            return
          }
          const strip = stripOf(toggle)
          if (strip && createPortal) {
            try { toggleResize?.disconnect() } catch {}
            toggleResize = null
            mountStrip(strip, toggle)
            return
          }
          if (mode === 'strip') clearStrip()
          mode = 'fixed'
          if (typeof ResizeObserver === 'function' && !toggleResize) {
            try { toggleResize = new ResizeObserver(schedule); toggleResize.observe(toggle) } catch {}
          }
          measureFixed(toggle)
        }

        const schedule = () => {
          if (!aliveRef.current || frame) return
          frame = window.requestAnimationFrame(sync)
        }

        schedule()
        window.addEventListener('resize', schedule)

        // 启动前 5 秒用 RAF 节流观察延迟挂载的 toggle / [data-windows-menu]，超时自动断开。
        if (typeof MutationObserver === 'function' && document.body) {
          try {
            bodyMut = new MutationObserver(schedule)
            bodyMut.observe(document.body, { childList: true, subtree: true })
            bodyTimer = window.setTimeout(() => {
              try { bodyMut?.disconnect() } catch {}
              bodyMut = null
            }, 5000)
          } catch {}
        }

        return () => {
          aliveRef.current = false
          if (frame) window.cancelAnimationFrame(frame)
          if (bodyTimer) window.clearTimeout(bodyTimer)
          window.removeEventListener('resize', schedule)
          try { toggleResize?.disconnect() } catch {}
          try { bodyMut?.disconnect() } catch {}
          clearStrip()
        }
      }, [])

      useEffect(() => {
        if (!open) return undefined
        const onDown = (e) => {
          try {
            for (let n = e.target; n; n = n.parentNode) {
              if (n.getAttribute?.('data-dsh-refresh-restart-popover') === 'true') return
            }
          } catch {}
          setOpen(false)
        }
        const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
        document.addEventListener('mousedown', onDown, true)
        document.addEventListener('keydown', onKey, true)
        return () => {
          document.removeEventListener('mousedown', onDown, true)
          document.removeEventListener('keydown', onKey, true)
        }
      }, [open])

      function doRefresh() {
        try { window.location.reload() } catch {}
      }

      function watchState() {
        const startedAt = Date.now()
        let misses = 0
        const finish = (text) => {
          if (!aliveRef.current) return
          busyRef.current = false
          setBusy(false)
          if (text) setError(text)
        }
        const tick = () => {
          if (!aliveRef.current) return
          if (Date.now() - startedAt > 60000) return finish('等不到重启结果，请刷新页面看看应用还在不在')
          fetch(`${ROUTE}/state`, { headers: { accept: 'application/json' } })
            .then((r) => { if (!r.ok) throw new Error(`state ${r.status}`); return r.json() })
            .then((body) => {
              if (!aliveRef.current) return
              misses = 0
              const phase = typeof body?.state?.phase === 'string' ? body.state.phase : 'idle'
              if (phase === 'cancelled' || phase === 'quit-failed' || phase === 'launch-failed') {
                return finish(STATE_TEXT[phase] || '重启已取消')
              }
              if (phase === 'relaunched') return
              window.setTimeout(tick, 700)
            })
            .catch(() => {
              misses += 1
              if (misses < 4 && aliveRef.current) window.setTimeout(tick, 700)
            })
        }
        window.setTimeout(tick, 800)
      }

      function doRestart() {
        if (busyRef.current) return
        busyRef.current = true
        setBusy(true)
        setError('')
        fetch(`${ROUTE}/status`, { headers: { accept: 'application/json' } })
          .then((r) => { if (!r.ok) throw new Error(`宿主没有响应（HTTP ${r.status}）`); return r.json() })
          .then((status) => {
            if (!status || typeof status.token !== 'string') throw new Error('拿不到重启授权，请先重启一次 DSH')
            if (status.canRestart === false) throw new Error(status.reason || ERROR_TEXT.unsupported)
            return fetch(`${ROUTE}/restart`, {
              method: 'POST',
              headers: { 'content-type': 'application/json', 'x-dsh-refresh-restart-key': status.token },
              body: '{}',
            })
          })
          .then((r) => r.json().then((body) => ({ r, body })))
          .then(({ r, body }) => {
            if (!r.ok || body?.ok !== true) {
              const fail = body?.error
              throw new Error((fail && (ERROR_TEXT[fail.code] || fail.message)) || `重启请求被拒绝（HTTP ${r.status}）`)
            }
            watchState()
          })
          .catch((e) => {
            busyRef.current = false
            if (!aliveRef.current) return
            setBusy(false)
            setError(e?.message || String(e))
          })
      }

      /** 400ms 双击三态机：未开→开弹窗；400ms 内再点→直接重启；慢速再点→关弹窗。 */
      function onRestartClick() {
        if (busyRef.current) return
        const now = Date.now()
        if (!open) {
          lastClickRef.current = now
          setError('')
          setOpen(true)
          return
        }
        if (now - lastClickRef.current <= DOUBLE_CLICK_MS) {
          lastClickRef.current = 0
          doRestart()
          return
        }
        setOpen(false)
      }

      function popoverStyle() {
        if (!host) return POPOVER_STYLE
        const rect = anchorRef.current?.getBoundingClientRect()
        if (!rect) return POPOVER_STYLE
        const vw = typeof window === 'undefined' ? 1280 : window.innerWidth
        const left = Math.min(Math.max(8, Math.round(rect.right - 260)), Math.max(8, vw - 268))
        return { ...POPOVER_STYLE, position: 'fixed', left, top: Math.round(rect.bottom + 8), zIndex: 140 }
      }

      const pair = [
        h(IconButton, { key: 'refresh', label: TEXT.refreshTitle, tip: '刷新', onClick: doRefresh }, REFRESH_ICON),
        h('div', { key: 'restart', ref: anchorRef, style: { position: 'relative', display: 'inline-flex' } },
          h(IconButton, { label: TEXT.restartTitle, tip: '重启', disabled: busy, onClick: onRestartClick }, RESTART_ICON),
          open
            ? h('div', {
                style: popoverStyle(),
                role: 'dialog',
                'aria-label': TEXT.confirmTitle,
                'data-dsh-refresh-restart-popover': 'true',
              },
                h('div', { style: { fontWeight: 600, marginBottom: 4, color: 'var(--dsw-alias-label-primary)' } }, TEXT.confirmTitle),
                h('div', { style: { color: 'var(--dsw-alias-label-secondary)', marginBottom: 8 } }, TEXT.confirmBody),
                h('div', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 11, marginBottom: 10 } }, TEXT.confirmHint),
                busy ? h('div', { style: { color: 'var(--dsw-alias-label-secondary)', marginBottom: 10 } }, TEXT.restarting) : null,
                error ? h('div', { style: { color: 'var(--dsw-alias-state-error-primary)', marginBottom: 10, wordBreak: 'break-word' } }, error) : null,
                h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
                  h(ActionButton, { disabled: busy, onClick: () => setOpen(false) }, TEXT.cancel),
                  h(ActionButton, { primary: true, disabled: busy, onClick: doRestart }, TEXT.confirm),
                ),
              )
            : null,
        ),
      ]

      if (host && createPortal) {
        return createPortal(
          h('div', { style: { display: 'inline-flex', alignItems: 'center', gap: GAP, pointerEvents: 'auto' } }, pair),
          host,
        )
      }
      if (!pos) return null

      return h('div', {
        'data-dsh-refresh-restart': 'true',
        style: { position: 'fixed', left: pos.left, top: pos.top, display: 'flex', alignItems: 'center', gap: GAP, pointerEvents: 'auto', zIndex: 100 },
      }, pair)
    }

    function resolveSlots(ctx) {
      try { if (typeof ctx?.slots?.register === 'function') return ctx.slots } catch {}
      try {
        const s = ctx?.get?.('slots')
        if (typeof s?.register === 'function') return s
      } catch {}
      return null
    }

    function apply(ctx) {
      const slots = resolveSlots(ctx)
      if (!slots) return console.warn('[dsh-refresh-restart] the client has no slots service; nothing to render')
      const register = () => slots.register({ name: 'shell.overlay', id: 'dsh-refresh-restart', order: 15, registrant: 'dsh-refresh-restart' }, Controls)
      const mount = () => {
        try { typeof slots.inject === 'function' ? slots.inject('shell.overlay', register) : register() }
        catch (e) { console.warn('[dsh-refresh-restart] failed to register quick actions overlay', e) }
      }
      try {
        if (typeof ctx.effect === 'function') {
          ctx.effect(() => () => { try { slots.remove?.('shell.overlay', 'dsh-refresh-restart') } catch {} }, 'dsh-refresh-restart: overlay')
          ctx.effect(mount, 'dsh-refresh-restart: overlay mount')
          return
        }
      } catch {}
      mount()
    }

    exports.apply = apply
    exports.inject = ['slots']
    return module.exports
  },
})
