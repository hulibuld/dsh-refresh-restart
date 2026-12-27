/**
 * v0.4.0 极致轻量化与安全防线回归测试。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { rotateLog } from '../lib/restart.js'

const CLIENT = new URL('../client.js', import.meta.url)

test('client.js 无全局 keydown/click/transitionend 与 elementFromPoint，具备 400ms 双击与同步锁', () => {
  const src = readFileSync(CLIENT, 'utf8')
  assert.doesNotMatch(src, /elementFromPoint/, '不应再使用高开销的 elementFromPoint 步进探测')
  assert.doesNotMatch(src, /addEventListener\('transitionend'/, '不应再监听全局 transitionend')
  assert.doesNotMatch(src, /addEventListener\('click'/, '不应再监听全局 click')
  assert.match(src, /DOUBLE_CLICK_MS\s*=\s*400/, '应具备 400ms 双击窗口')
  assert.match(src, /busyRef\.current/, '应具备同步防重入锁')
  assert.match(src, /attributeFilter:\s*\['class',\s*'style'\]/, 'strip 观察器应覆盖全屏 class/style 切换')
})

test('rotateLog 保留最近两份日志且不堆积时间戳文件', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rr-log-'))
  try {
    const log = join(dir, 'dsh-refresh-restart.log')
    const prev = join(dir, 'dsh-refresh-restart.prev.log')
    writeFileSync(log, 'first run\n', 'utf8')
    rotateLog(log, prev)
    assert.equal(readFileSync(prev, 'utf8'), 'first run\n')
    assert.equal(readFileSync(log, 'utf8'), '')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
