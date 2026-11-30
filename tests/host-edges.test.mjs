import { EventEmitter } from 'node:events'
import { mkdtempSync, existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const REPO = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]+$/, '')
const ok = (label, cond) => console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`)

function makeCtx() {
  const cleanups = []
  let handler = null
  const ctx = {
    effect(fn) { cleanups.push(fn()); return () => {} },
    logger: { info() {}, warn() {} },
    inject(names, fn) {
      if (Array.isArray(names) && names.includes('webServer')) {
        fn({
          webServer: { register(route) { handler = route.handler; return () => {} } },
          effect(f) { f(); return () => {} },
        })
      }
    },
  }
  return { ctx, cleanups, handler: () => handler }
}

function callRaw(handler, method, bodyString, headers = {}) {
  return new Promise((resolve) => {
    const req = new EventEmitter()
    req.method = method
    // 路由要求回环来源，mock 请求默认满足；headers 由调用方指定（默认 application/json）。
    req.socket = { remoteAddress: headers.remoteAddress ?? '127.0.0.1' }
    req.headers = { 'content-type': headers['content-type'] ?? 'application/json' }
    const res = {
      statusCode: 200,
      setHeader(k, v) { if (k.toLowerCase() === 'content-type') headers["_ct"] = v },
      end(chunk) {
        let parsed = null
        try { parsed = chunk ? JSON.parse(String(chunk)) : null } catch { parsed = String(chunk) }
        resolve({ status: res.statusCode, body: parsed })
      },
    }
    handler(req, res)
    process.nextTick(() => {
      if (bodyString !== undefined) req.emit('data', Buffer.from(bodyString))
      req.emit('end')
    })
  })
}

const load = () => import(pathToFileURL(join(REPO, 'index.js')).href + `?x=${Date.now()}`)

console.log('=== E: 用户新增的文件，卸载随整目录一起删除 ===')
{
  const home = mkdtempSync(join(tmpdir(), 'dsh-audit-'))
  process.env.DSH_HOME = home
  const { ctx, cleanups } = makeCtx()
  const { apply } = await load()
  apply(ctx)
  const dir = join(home, 'skills', 'obsidian-note-standard')
  writeFileSync(join(dir, 'references', '我的补充.md'), '用户自己加的内容\n')
  ok('E: 新增文件存在（卸载前）', existsSync(join(dir, 'references', '我的补充.md')))
  for (const fn of cleanups) fn()
  ok('E: 卸载后整目录（含新增文件）被删除', !existsSync(dir))
}

console.log('=== F: SKILL.md 被删后重启，已改过的其它文件是否被覆盖 ===')
{
  const home = mkdtempSync(join(tmpdir(), 'dsh-audit-'))
  process.env.DSH_HOME = home
  const first = makeCtx()
  const { apply } = await load()
  apply(first.ctx)
  const dir = join(home, 'skills', 'obsidian-note-standard')
  writeFileSync(join(dir, 'references', '笔记模板.md'), 'USER CUSTOM TEMPLATE\n')
  unlinkSync(join(dir, 'SKILL.md'))
  ok('F: 修改已生效', readFileSync(join(dir, 'references', '笔记模板.md'), 'utf8').includes('USER CUSTOM'))

  const second = makeCtx()
  const { apply: apply2 } = await load()
  apply2(second.ctx)
  const after = readFileSync(join(dir, 'references', '笔记模板.md'), 'utf8')
  ok('F: 重启后用户改动仍在', after.includes('USER CUSTOM'))
  if (!after.includes('USER CUSTOM')) console.log('F: 实际结果 = 用户改动被包内副本覆盖')
}

console.log('=== G: 非 application/json 的 POST（CSRF 场景） ===')
{
  const home = mkdtempSync(join(tmpdir(), 'dsh-audit-'))
  process.env.DSH_HOME = home
  const { ctx, handler } = makeCtx()
  const { apply } = await load()
  apply(ctx)
  const dir = join(home, 'skills', 'obsidian-note-standard')
  const before = readFileSync(join(dir, 'SKILL.md'), 'utf8')
  const body = JSON.stringify({ files: [{ path: 'SKILL.md', content: 'CSRF WRITE\n' }] })
  const r = await callRaw(handler(), 'POST', body, { 'content-type': 'text/plain' })
  ok('G: text/plain 被拒 415（P1-1）', r.status === 415)
  ok('G: 415 时文件未被改写（P1-1）', readFileSync(join(dir, 'SKILL.md'), 'utf8') === before)
  const h = await callRaw(handler(), 'HEAD')
  ok('G: HEAD 返回 200 且无 body', h.status === 200 && h.body === null)
  const bad = await callRaw(handler(), 'POST', '{bad json')
  ok('G: 非法 JSON 返回 500', bad.status === 500)
  // 回归：P1-2 非回环来源
  const lan = await callRaw(handler(), 'POST', body, { remoteAddress: '192.168.1.1' })
  ok('G: 非回环来源被拒 403（P1-2）', lan.status === 403)
}
