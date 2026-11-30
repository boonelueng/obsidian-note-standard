import { EventEmitter } from 'node:events'
import { mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const REPO = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]+$/, '')
const ok = (label, cond) => console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`)

function makeCtx() {
  const cleanups = []
  let handler = null
  const logs = []
  const ctx = {
    effect(fn, label) { cleanups.push(fn()); return () => {} },
    logger: { info: (m) => logs.push(m), warn: (m) => logs.push(m) },
    inject(names, fn) {
      if (Array.isArray(names) && names.includes('webServer')) {
        fn({
          webServer: { register(route) { handler = route.handler; return () => {} } },
          effect(f) { f(); return () => {} },
        })
      }
    },
  }
  return { ctx, cleanups, logs, handler: () => handler }
}

function call(handler, method, body, opts = {}) {
  return new Promise((resolve) => {
    const req = new EventEmitter()
    req.method = method
    // 路由要求回环来源 + JSON Content-Type，mock 请求默认满足；可用 opts 覆盖来测拒绝分支。
    req.socket = { remoteAddress: opts.remoteAddress ?? '127.0.0.1' }
    req.headers = { 'content-type': opts.contentType ?? 'application/json' }
    const res = {
      statusCode: 200,
      setHeader() {},
      end(chunk) {
        let parsed = null
        try { parsed = chunk ? JSON.parse(String(chunk)) : null } catch { parsed = String(chunk) }
        resolve({ status: res.statusCode, body: parsed })
      },
    }
    handler(req, res)
    if (body !== undefined) {
      process.nextTick(() => {
        req.emit('data', Buffer.from(JSON.stringify(body)))
        req.emit('end')
      })
    } else {
      process.nextTick(() => req.emit('end'))
    }
  })
}

async function scenario(label, mutate) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-audit-'))
  process.env.DSH_HOME = home
  const { ctx, cleanups, logs, handler } = makeCtx()
  const { apply } = await import(pathToFileURL(join(REPO, 'index.js')).href + `?v=${Date.now()}`)
  apply(ctx)
  const dir = join(home, 'skills', 'obsidian-note-standard')
  ok(`${label}: 目录已部署`, existsSync(join(dir, 'SKILL.md')))
  ok(`${label}: 台账已写入`, existsSync(join(dir, '.installed-by-editor.json')))
  ok(`${label}: 路由已注册`, typeof handler() === 'function')
  const r = await call(handler(), 'GET')
  ok(`${label}: GET 200 且 4 份文件`, r.status === 200 && r.body.files.length === 4)

  if (mutate) await mutate(handler(), dir)

  let i = 0
  for (const fn of cleanups) { try { fn() } catch (e) { console.log('cleanup threw', e.message) } i++ }
  return { dir, logs, cleanups: i }
}

console.log('=== A: 未改动的技能，卸载应删除 ===')
{
  const a = await scenario('A')
  ok('A: 卸载后目录被删除', !existsSync(a.dir))
}

console.log('=== B: 用户改过的技能，卸载应删除 ===')
{
  const b = await scenario('B', async (h, dir) => {
    writeFileSync(join(dir, 'SKILL.md'), readFileSync(join(dir, 'SKILL.md'), 'utf8') + '\nUSER EDIT\n')
  })
  ok('B: 卸载后目录被删除', !existsSync(b.dir))
}

console.log('=== C: 编辑器保存 + 安全边界 ===')
{
  const home = mkdtempSync(join(tmpdir(), 'dsh-audit-'))
  process.env.DSH_HOME = home
  const { ctx, handler } = makeCtx()
  const { apply } = await import(pathToFileURL(join(REPO, 'index.js')).href + `?t=${Date.now()}`)
  apply(ctx)
  const dir = join(home, 'skills', 'obsidian-note-standard')

  const p1 = await call(handler(), 'POST', { files: [{ path: 'SKILL.md', content: '# edited by editor\n' }] })
  ok('C: POST 合法路径 200', p1.status === 200 && p1.body.ok === true)
  ok('C: 内容确实写入', readFileSync(join(dir, 'SKILL.md'), 'utf8').includes('edited by editor'))

  const p2 = await call(handler(), 'POST', { files: [{ path: '../evil.md', content: 'x' }] })
  ok('C: POST 路径穿越被拒 400', p2.status === 400)

  const p3 = await call(handler(), 'POST', { files: [{ path: 'SKILL.md', content: 'x'.repeat(2 * 1024 * 1024 + 2) }] })
  ok('C: POST 超大文件被拒 413', p3.status === 413)

  const p4 = await call(handler(), 'POST', { files: [{ path: 'SKILL.md', content: 'x' }, { path: 'SKILL.md', content: 'y' }] })
  ok('C: 重复路径被拒 400（S3 去重）', p4.status === 400)

  // 回归：P1-3 原子写——保存后内容正确、目录里没有 .tmp 残留
  const { readdirSync } = await import('node:fs')
  const tmpLeft = readdirSync(join(dir, 'scripts')).filter((n) => n.includes('.tmp-'))
  ok('C: 保存后无 .tmp 残留（P1-3 原子写）', tmpLeft.length === 0)

  // 回归：P1-1 非 application/json 返回 415 且不写文件
  const before = readFileSync(join(dir, 'SKILL.md'), 'utf8')
  const p5 = await call(handler(), 'POST', { files: [{ path: 'SKILL.md', content: 'CSRF\n' }] }, { contentType: 'text/plain' })
  ok('C: text/plain 被拒 415（P1-1）', p5.status === 415)
  ok('C: 415 时文件未被改写（P1-1）', readFileSync(join(dir, 'SKILL.md'), 'utf8') === before)

  // 回归：P1-2 非回环来源返回 403
  const p6 = await call(handler(), 'POST', { files: [{ path: 'SKILL.md', content: 'LAN\n' }] }, { remoteAddress: '192.168.1.1' })
  ok('C: 非回环来源被拒 403（P1-2）', p6.status === 403)
  ok('C: 403 时文件未被改写（P1-2）', readFileSync(join(dir, 'SKILL.md'), 'utf8') === before)

  // 回归：::ffff:127.0.0.1 映射地址应视为回环
  const p7 = await call(handler(), 'POST', { files: [{ path: 'SKILL.md', content: '# v4-mapped\n' }] }, { remoteAddress: '::ffff:127.0.0.1' })
  ok('C: ::ffff:127.0.0.1 视为回环并放行（P1-2）', p7.status === 200)

  // 回归：S3 文件条数上限
  const tooMany = { files: [1, 2, 3, 4, 5].map((n) => ({ path: 'SKILL.md', content: 'x' + n })) }
  const p8 = await call(handler(), 'POST', tooMany)
  ok('C: files 超过 4 项被拒 400（S3）', p8.status === 400)
}

console.log('=== D: 预置相同技能 → 认领 → 卸载删除 ===')
{
  const home = mkdtempSync(join(tmpdir(), 'dsh-audit-'))
  process.env.DSH_HOME = home
  const dir = join(home, 'skills', 'obsidian-note-standard')
  const { mkdirSync, writeFileSync: wf } = await import('node:fs')
  const { dirname } = await import('node:path')
  const FILES = [
    ['SKILL.md', false], ['references/笔记模板.md', false],
    ['references/归档速查.md', false], ['scripts/check-note.ps1', true],
  ]
  for (const [rel] of FILES) {
    const src = join(REPO, 'skill', rel)
    const dst = join(dir, rel)
    mkdirSync(dirname(dst), { recursive: true })
    wf(dst, readFileSync(src))
  }
  const { ctx, cleanups } = makeCtx()
  const { apply } = await import(pathToFileURL(join(REPO, 'index.js')).href + `?d=${Date.now()}`)
  apply(ctx)
  ok('D: 认领后写入台账', existsSync(join(dir, '.installed-by-editor.json')))
  for (const fn of cleanups) fn()
  ok('D: 认领的技能卸载后被删除', !existsSync(dir))
}
