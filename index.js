// obsidian-note-standard-editor — 宿主侧：内置并部署 obsidian-note-standard 技能，
// 同时提供读写该技能四份规范文件的本机 HTTP 路由（供设置页编辑器使用）。
//
// 三件事：
//   1. 部署技能：插件启用时，把包内 skill/ 的四份文件复制到 <DSH_HOME>/skills/obsidian-note-standard/。
//      只在目标目录不存在时部署（不覆盖用户已有或已改过的技能）。
//      部署后写一个 .installed-by-editor.json 台账，记录每个文件的 sha256。
//   2. 卸载清理：插件被卸载/停用时，只要台账存在就删除整个技能目录，用户改过也删。
//   3. 编辑器路由：GET/POST /obsidian-note-standard-editor/files，读写的都是「已部署的那份」。
//
// 路由只在本机回环地址服务，且只操作固定的技能目录，不接受任意路径参数（防路径穿越）。

import {
  readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, statSync,
  readdirSync, renameSync, unlinkSync,
} from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

export const name = 'obsidian-note-standard-editor'

// ── 路径 ────────────────────────────────────────────────────────────────
const PKG_DIR = dirname(fileURLToPath(import.meta.url))
const BUNDLED_DIR = join(PKG_DIR, 'skill')

/** DSH 家目录：优先环境变量，其次 ~/.dsh。 */
function dshHome() {
  const fromEnv = process.env.DSH_HOME
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
  return join(homedir(), '.dsh')
}

/** 技能落地目录。 */
function skillDir() {
  return join(dshHome(), 'skills', 'obsidian-note-standard')
}

/** 部署台账：只由本插件写，用来判断「这份技能是我们装的、且用户没改过」。 */
const MARKER = '.installed-by-editor.json'

// 四份规范文件（相对技能目录），以及各自是否需要 UTF-8 BOM。
// label 是给设置页看的友好名；「笔记模板」「归档速查」即内置的两块速查内容。
const FILES = [
  { rel: 'SKILL.md', bom: false, label: '规范主文件' },
  { rel: 'references/笔记模板.md', bom: false, label: '笔记模板' },
  { rel: 'references/归档速查.md', bom: false, label: '归档速查' },
  { rel: 'scripts/check-note.ps1', bom: true, label: '校验脚本' },
]

const MAX_FILE_BYTES = 2 * 1024 * 1024 // 单文件上限 2 MiB

// ── 技能部署 / 清理 ──────────────────────────────────────────────────────

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

/** 把相对路径规整到技能目录内，杜绝 ../ 穿越。 */
function safeJoin(rel) {
  const root = skillDir()
  const abs = normalize(join(root, rel))
  if (abs !== root && !abs.startsWith(root + sep)) throw new Error(`invalid path: ${rel}`)
  return abs
}

/**
 * 列出技能目录里所有普通文件（相对路径，正斜杠），用于判断「有没有台账未登记的文件」。
 * 目录不存在时返回空数组。
 */
function listDeployedFiles(dir) {
  if (!existsSync(dir)) return []
  const out = []
  const walk = (abs, rel) => {
    let entries
    try {
      entries = readdirSync(abs, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const childAbs = join(abs, e.name)
      const childRel = rel === '' ? e.name : `${rel}/${e.name}`
      if (e.isDirectory()) walk(childAbs, childRel)
      else if (e.isFile()) out.push(childRel)
    }
  }
  walk(dir, '')
  return out
}

/**
 * 首次安装时把包内技能复制到 DSH 技能目录。
 *
 * 判据顺序（台账优先，避免「用户误删 SKILL.md 就整份覆盖」）：
 *   1. 台账在 → already-present，一个字节都不碰。
 *   2. 无台账、目录有内容 → 四份文件逐字节一致、且目录里没有台账未登记的文件 → 认领（只补写台账）。
 *   3. 其余 → 全新部署（写入四份文件 + 台账）。
 * @returns {{deployed: boolean, reason: string, dir: string}}
 */
function deploySkill() {
  const dir = skillDir()
  if (!existsSync(BUNDLED_DIR)) {
    return { deployed: false, reason: 'bundle-missing', dir }
  }

  // 1) 台账存在即视为「本插件装的」，直接返回，绝不覆盖用户改动。
  if (existsSync(join(dir, MARKER))) {
    return { deployed: false, reason: 'already-present', dir }
  }

  // 2) 目录里有内容但无台账：只有完全等同包内副本、且没有多余文件时才认领。
  if (existsSync(dir) && listDeployedFiles(dir).length > 0) {
    const hashes = {}
    let claimable = true
    for (const f of FILES) {
      const src = join(BUNDLED_DIR, f.rel)
      const dest = join(dir, f.rel)
      if (!existsSync(src) || !existsSync(dest)) { claimable = false; break }
      const srcHash = sha256(readFileSync(src))
      if (sha256(readFileSync(dest)) !== srcHash) { claimable = false; break }
      hashes[f.rel] = srcHash
    }
    if (claimable) {
      // 目录里不能有台账未登记的文件，否则说明这不是纯粹的一份副本。
      const expected = new Set(FILES.map((f) => f.rel))
      for (const rel of listDeployedFiles(dir)) {
        if (!expected.has(rel)) { claimable = false; break }
      }
    }
    if (claimable) {
      writeFileSync(
        join(dir, MARKER),
        JSON.stringify({ version: 1, installedAt: new Date().toISOString(), adopted: true, files: hashes }, null, 2) + '\n',
        'utf8',
      )
      return { deployed: false, reason: 'adopted', dir }
    }
  }

  // 3) 全新部署。
  const hashes = {}
  for (const f of FILES) {
    const src = join(BUNDLED_DIR, f.rel)
    if (!existsSync(src)) throw new Error(`bundle incomplete, missing: ${f.rel}`)
    const raw = readFileSync(src)
    const dest = join(dir, f.rel)
    mkdirSync(dirname(dest), { recursive: true })
    // 原样搬运（包内 check-note.ps1 已带 BOM），不二次加工。
    writeFileSync(dest, raw)
    hashes[f.rel] = sha256(raw)
  }
  writeFileSync(
    join(dir, MARKER),
    JSON.stringify({ version: 1, installedAt: new Date().toISOString(), files: hashes }, null, 2) + '\n',
    'utf8',
  )
  return { deployed: true, reason: 'installed', dir }
}

/**
 * 卸载插件时清理技能：只要台账存在就删除整个技能目录（用户改过也删）。
 * 台账不存在 → 视为用户自己的技能，完全不碰。
 * @returns {{removed: boolean, reason: string, dir: string}}
 */
function removeSkill() {
  const dir = skillDir()
  const markerPath = join(dir, MARKER)
  if (!existsSync(markerPath)) {
    return { removed: false, reason: 'not-ours', dir }
  }
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch (err) {
    return { removed: false, reason: `rm-failed: ${err instanceof Error ? err.message : String(err)}`, dir }
  }
  return { removed: true, reason: 'removed', dir }
}

// ── 文件读写（供设置页） ──────────────────────────────────────────────────

/** 读单文件：返回去掉 BOM 的文本，供编辑框显示。 */
async function readFileText(rel) {
  const abs = safeJoin(rel)
  if (!existsSync(abs)) return { exists: false, content: '' }
  const raw = await readFile(abs)
  let text = raw.toString('utf8')
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  return { exists: true, content: text }
}

/**
 * 写单文件：.md 写无 BOM，.ps1 写带 BOM。
 * 先写同目录临时文件再 rename 原子替换，避免进程崩溃留下截断的目标文件。
 */
function writeFileText(rel, content) {
  const abs = safeJoin(rel)
  mkdirSync(dirname(abs), { recursive: true })
  const meta = FILES.find((f) => f.rel === rel)
  const body = meta && meta.bom ? '\uFEFF' + content : content
  const tmp = `${abs}.tmp-${process.pid}-${Date.now()}`
  try {
    writeFileSync(tmp, body, 'utf8')
    renameSync(tmp, abs)
  } catch (err) {
    // 任何一步失败都不能留下临时文件，否则技能目录会混进 .tmp 垃圾。
    try { if (existsSync(tmp)) unlinkSync(tmp) } catch {}
    throw err
  }
}

function readJsonBody(req, limit, onTooLarge) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    req.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > limit) {
        settled = true
        // 先让调用方把 413 写回响应，再断开连接；反过来客户端可能收不到响应而挂起。
        try { onTooLarge?.() } catch {}
        try { req.destroy() } catch {}
        reject(new Error('payload too large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', (err) => {
      if (settled) return
      settled = true
      reject(err)
    })
  })
}

/**
 * 判断请求是否来自本机回环地址。
 * IPv4 映射地址（::ffff:127.0.0.1）先剥离前缀再比较。
 */
function isLoopback(req) {
  const raw = req?.socket?.remoteAddress
  if (typeof raw !== 'string' || raw === '') return false
  const addr = raw.startsWith('::ffff:') ? raw.slice('::ffff:'.length) : raw
  return addr === '127.0.0.1' || addr === '::1'
}

/** 取请求头（兼容 Node 的 req.headers 与 fetch 风格的 Headers.get）。 */
function headerOf(req, name) {
  const h = req?.headers
  if (!h) return ''
  if (typeof h.get === 'function') return h.get(name) ?? ''
  const v = h[name] ?? h[name.toLowerCase()]
  return typeof v === 'string' ? v : Array.isArray(v) ? v.join(',') : ''
}

function sendJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

// ── 插件入口 ────────────────────────────────────────────────────────────

export function apply(ctx) {
  if (!ctx || typeof ctx.effect !== 'function') return

  // 部署技能，并把清理挂成 effect 的 cleanup：插件停用 / 卸载时自动执行。
  ctx.effect(() => {
    let result
    try {
      result = deploySkill()
    } catch (err) {
      try { ctx.logger?.warn?.(`[obsidian-note-standard-editor] 技能部署失败: ${err instanceof Error ? err.message : String(err)}`) } catch {}
      return () => {}
    }
    if (result.deployed) {
      try { ctx.logger?.info?.(`[obsidian-note-standard-editor] 已部署技能 → ${result.dir}`) } catch {}
    }
    return () => {
      try {
        const r = removeSkill()
        if (!r.removed && r.reason !== 'not-ours') {
          ctx.logger?.warn?.(`[obsidian-note-standard-editor] 技能清理失败: ${r.reason} ${r.dir}`)
        }
      } catch {}
    }
  }, 'obsidian-note-standard-editor: skill lifecycle')

  if (typeof ctx.inject !== 'function') return

  ctx.inject(['webServer'], (webCtx) => {
    const server = webCtx.webServer
    if (!server || typeof server.register !== 'function') return

    webCtx.effect(() => server.register({
      kind: 'exact',
      path: '/obsidian-note-standard-editor/files',
      handler: async (req, res) => {
        try {
          // P1-2：只接受本机回环请求，杜绝局域网内其它主机直接改写技能文件。
          if (!isLoopback(req)) {
            sendJson(res, 403, { ok: false, error: 'forbidden: 只允许本机回环地址访问' })
            return
          }

          if (req.method === 'GET' || req.method === 'HEAD') {
            const files = []
            for (const f of FILES) {
              const r = await readFileText(f.rel)
              files.push({ path: f.rel, label: f.label, ...r })
            }
            const body = { skillDir: skillDir(), files }
            if (req.method === 'HEAD') {
              res.statusCode = 200
              res.setHeader('content-type', 'application/json; charset=utf-8')
              res.end()
              return
            }
            sendJson(res, 200, body)
            return
          }

          if (req.method === 'POST') {
            // P1-1：拒绝非 application/json，堵掉 text/plain 的跨站简单请求（CSRF）。
            const ct = headerOf(req, 'content-type').split(';')[0].trim().toLowerCase()
            if (ct !== 'application/json') {
              sendJson(res, 415, { ok: false, error: 'unsupported media type: 需要 application/json' })
              return
            }

            let tooLarge = false
            let payload
            try {
              payload = await readJsonBody(req, MAX_FILE_BYTES * 8, () => {
                tooLarge = true
                sendJson(res, 413, { ok: false, error: 'payload 过大' })
              })
            } catch (err) {
              // 超限时响应已经发出，这里不再重复写。
              if (tooLarge) return
              throw err
            }

            if (!payload || !Array.isArray(payload.files)) {
              sendJson(res, 400, { ok: false, error: 'body 必须是 { files: [{path, content}] }' })
              return
            }
            // S3：限制条数与去重，避免同一路径重复提交放大写盘。
            if (payload.files.length > FILES.length) {
              sendJson(res, 400, { ok: false, error: `files 最多 ${FILES.length} 项` })
              return
            }
            const seen = new Set()
            const allowed = new Set(FILES.map((f) => f.rel))
            const written = []
            for (const item of payload.files) {
              if (typeof item.path !== 'string' || typeof item.content !== 'string') {
                sendJson(res, 400, { ok: false, error: '每个 file 需要 path 与 content 字符串' })
                return
              }
              if (!allowed.has(item.path)) {
                sendJson(res, 400, { ok: false, error: `不允许的路径: ${item.path}` })
                return
              }
              if (seen.has(item.path)) {
                sendJson(res, 400, { ok: false, error: `重复的路径: ${item.path}` })
                return
              }
              seen.add(item.path)
              if (Buffer.byteLength(item.content, 'utf8') > MAX_FILE_BYTES) {
                sendJson(res, 413, { ok: false, error: `文件过大: ${item.path}` })
                return
              }
            }
            for (const item of payload.files) {
              writeFileText(item.path, item.content)
              written.push(item.path)
            }
            sendJson(res, 200, { ok: true, written })
            return
          }

          sendJson(res, 405, { ok: false, error: 'method not allowed' })
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
        }
      },
    }), 'obsidian-note-standard-editor: routes')
  })
}
