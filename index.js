// obsidian-note-standard-editor — 宿主侧：内置并部署 obsidian-note-standard 技能，
// 同时提供读写该技能四份规范文件的本机 HTTP 路由（供设置页编辑器使用）。
//
// 三件事：
//   1. 部署技能：插件启用时，把包内 skill/ 的四份文件复制到 <DSH_HOME>/skills/obsidian-note-standard/。
//      只在目标目录不存在时部署（不覆盖用户已有或已改过的技能）。
//      部署后写一个 .installed-by-editor.json 台账，记录每个文件的 sha256。
//   2. 卸载清理：插件被卸载/停用时，如果台账存在且文件内容仍与部署时一致（用户没改过），
//      删除整个技能目录；用户改过则保留，绝不销毁用户数据。
//   3. 编辑器路由：GET/POST /obsidian-note-standard-editor/files，读写的都是「已部署的那份」。
//
// 路由只在本机回环地址服务，且只操作固定的技能目录，不接受任意路径参数（防路径穿越）。

import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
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
 * 首次安装时把包内技能复制到 DSH 技能目录。
 * 目标已存在则不部署（保护用户已有 / 已改过的技能），只在控制台留一行说明。
 * @returns {{deployed: boolean, reason: string, dir: string}}
 */
function deploySkill() {
  const dir = skillDir()
  if (!existsSync(BUNDLED_DIR)) {
    return { deployed: false, reason: 'bundle-missing', dir }
  }
  if (existsSync(join(dir, 'SKILL.md'))) {
    // 目录已存在：只有当它逐字节等于包内副本、且尚无台账时才「认领」。
    // 认领后卸载即可删除（满足「卸载插件自动删除技能」）；内容不同则完全不碰（保护用户数据）。
    if (existsSync(join(dir, MARKER))) {
      return { deployed: false, reason: 'already-present', dir }
    }
    const hashes = {}
    let identical = true
    for (const f of FILES) {
      const src = join(BUNDLED_DIR, f.rel)
      const dest = join(dir, f.rel)
      if (!existsSync(src) || !existsSync(dest)) { identical = false; break }
      const srcHash = sha256(readFileSync(src))
      if (sha256(readFileSync(dest)) !== srcHash) { identical = false; break }
      hashes[f.rel] = srcHash
    }
    if (!identical) {
      return { deployed: false, reason: 'exists-different', dir }
    }
    writeFileSync(
      join(dir, MARKER),
      JSON.stringify({ version: 1, installedAt: new Date().toISOString(), adopted: true, files: hashes }, null, 2) + '\n',
      'utf8',
    )
    return { deployed: false, reason: 'adopted', dir }
  }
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
 * 卸载插件时清理技能：仅当台账存在、且每个文件仍与部署时逐字节一致才删除。
 * 用户改过任何一份 → 整份保留（不销毁用户数据），并在控制台说明。
 * @returns {{removed: boolean, reason: string, dir: string}}
 */
function removeSkill() {
  const dir = skillDir()
  const markerPath = join(dir, MARKER)
  if (!existsSync(markerPath)) {
    return { removed: false, reason: 'not-ours', dir }
  }
  let ledger
  try {
    ledger = JSON.parse(readFileSync(markerPath, 'utf8'))
  } catch {
    return { removed: false, reason: 'ledger-unreadable', dir }
  }
  const files = ledger && typeof ledger.files === 'object' && ledger.files !== null ? ledger.files : {}
  for (const [rel, expected] of Object.entries(files)) {
    const abs = join(dir, rel)
    if (!existsSync(abs)) continue
    let actual
    try {
      actual = sha256(readFileSync(abs))
    } catch {
      return { removed: false, reason: 'unreadable', dir }
    }
    if (actual !== expected) {
      return { removed: false, reason: 'modified-by-user', dir }
    }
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

/** 写单文件：.md 写无 BOM，.ps1 写带 BOM。 */
function writeFileText(rel, content) {
  const abs = safeJoin(rel)
  mkdirSync(dirname(abs), { recursive: true })
  const meta = FILES.find((f) => f.rel === rel)
  const body = meta && meta.bom ? '\uFEFF' + content : content
  writeFileSync(abs, body, 'utf8')
}

function readJsonBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('payload too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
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
        if (!r.removed && r.reason === 'modified-by-user') {
          ctx.logger?.info?.(`[obsidian-note-standard-editor] 技能已被用户修改，卸载时保留：${r.dir}`)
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
            const payload = await readJsonBody(req, MAX_FILE_BYTES * 8)
            if (!payload || !Array.isArray(payload.files)) {
              sendJson(res, 400, { ok: false, error: 'body 必须是 { files: [{path, content}] }' })
              return
            }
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
