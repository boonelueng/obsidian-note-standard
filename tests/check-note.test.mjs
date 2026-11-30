#!/usr/bin/env node
// check-note.ps1 回归测试：P1-4 / P1-5 / S1 / S2 / S4
// 用法：node tests/check-note.test.mjs
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'

const here = dirname(fileURLToPath(import.meta.url))
const REPO = join(here, '..')
const SCRIPT = join(REPO, 'skill', 'scripts', 'check-note.ps1')

let failures = 0
function ok(label, cond, detail) {
  if (cond) console.log(`PASS  ${label}`)
  else { console.log(`FAIL  ${label}${detail ? '  -> ' + detail : ''}`); failures++ }
}

/** 用 Windows PowerShell 5.1 跑校验脚本，返回 { code, out }。 */
function run(vault, extraArgs = []) {
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-VaultPath', vault, ...extraArgs]
  const r = spawnSync('powershell.exe', args, { encoding: 'utf8' })
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') }
}

const countOf = (out, needle) => out.split(needle).length - 1

// ── P1-4：表格后隔空行的孤行必须报 ERROR ────────────────────────────
{
  const dir = mkdtempSync(join(tmpdir(), 'note-p14-'))
  writeFileSync(join(dir, '分类说明.md'), [
    '# 分类说明', '',
    '| 目录 | 收录标准 | 日期 |',
    '|---|---|---|',
    '| `10-AI 基础` | AI 概念 | 2026-11-12 |',
    '',                       // ← 空行终止表格
    '| `40-电商` | 电商运营 | 2026-11-12 |',   // ← 孤行，必须报
    '',
  ].join('\n'), 'utf8')
  // 笔记放子目录，避免「根目录零散文件」这条无关错误把退出码抬高
  mkdirSync(join(dir, '10-AI 基础'), { recursive: true })
  writeFileSync(join(dir, '10-AI 基础', '随手笔记.md'), [
    '---', 'title: 随手笔记', 'created: 2026-11-29', 'tags: [测试]', '---', '', '# 随手笔记', '',
  ].join('\n'), 'utf8')
  const { code, out } = run(dir)
  ok('P1-4: 表格后隔空行的孤行报 1 条 ERROR', countOf(out, '表格行脱离表格') === 1, out.trim())
  ok('P1-4: 退出码 1（只有孤行这一条错误）', code === 1, `exit=${code}\n${out.trim()}`)
  rmSync(dir, { recursive: true, force: true })
}

// ── P1-5：一处死链只报 1 条 ERROR ────────────────────────────────────
{
  const dir = mkdtempSync(join(tmpdir(), 'note-p15-'))
  writeFileSync(join(dir, '合规笔记.md'), [
    '---', 'title: 合规笔记', 'created: 2026-11-29', 'tags: [测试]', '---', '', '# 合规笔记', '',
  ].join('\n'), 'utf8')
  writeFileSync(join(dir, '死链笔记.md'), [
    '---', 'title: 死链笔记', 'created: 2026-11-29', 'tags: [测试]', '---', '',
    '# 死链笔记', '',
    '表格里写 [[合规笔记\\|显示]] 应当被判死链写法。', '',
  ].join('\n'), 'utf8')
  const { code, out } = run(dir, ['-Note', '死链笔记.md'])
  ok('P1-5: 单篇严格模式只报 1 条 ERROR', /FAIL\s+1 篇 · 1 错误/.test(out), out.trim())
  ok('P1-5: 退出码 1（不再虚高到 2）', code === 1, `exit=${code}`)
  ok('P1-5: 不再出现「[[合规笔记\\]] 找不到」重复报', !out.includes('链接 [[合规笔记\\]]'), out.trim())
  rmSync(dir, { recursive: true, force: true })
}

// ── S1：分类说明.md 不再报「缺 frontmatter」 ─────────────────────────
{
  const dir = mkdtempSync(join(tmpdir(), 'note-s1-'))
  writeFileSync(join(dir, '分类说明.md'), [
    '# 分类说明', '',
    '| 目录 | 收录标准 | 日期 |',
    '|---|---|---|',
    '| `10-AI 基础` | AI 概念 | 2026-11-12 |',
    '',
  ].join('\n'), 'utf8')
  writeFileSync(join(dir, '随手笔记.md'), [
    '---', 'title: 随手笔记', 'created: 2026-11-29', 'tags: [测试]', '---', '', '# 随手笔记', '',
  ].join('\n'), 'utf8')
  const { out } = run(dir)
  ok('S1: 分类说明.md 不再报缺 frontmatter', !/分类说明\.md : 缺 frontmatter/.test(out), out.trim())
  rmSync(dir, { recursive: true, force: true })
}

// ── S2：块状 tags（>5 个）不再报 inline 数组误报 ─────────────────────
{
  const dir = mkdtempSync(join(tmpdir(), 'note-s2-'))
  mkdirSync(join(dir, '10-AI 基础'), { recursive: true })
  writeFileSync(join(dir, '分类说明.md'), [
    '# 分类说明', '',
    '| 目录 | 收录标准 | 日期 |',
    '|---|---|---|',
    '| `10-AI 基础` | AI 概念 | 2026-11-12 |',
    '',
  ].join('\n'), 'utf8')
  writeFileSync(join(dir, '10-AI 基础', '块状tags.md'), [
    '---', 'title: 块状tags', 'created: 2026-11-29', 'tags:',
    '  - a', '  - b', '  - c', '  - d', '  - e', '  - f',
    '---', '', '# 块状tags', '', '规范允许超过 5 个 tag 用块状列表。', '',
  ].join('\n'), 'utf8')
  const { out } = run(dir)
  ok('S2: 块状 tags 不再报 inline 数组警告', !/tags 应为 inline 数组/.test(out), out.trim())
  rmSync(dir, { recursive: true, force: true })
}

// ── S4：库路径不可达时输出 FAIL 并退出 1（而不是抛堆栈） ─────────────
{
  const missing = join(tmpdir(), 'note-s4-does-not-exist-' + Date.now())
  const { code, out } = run(missing)
  ok('S4: 库不存在时输出 FAIL', /FAIL 库不存在/.test(out), out.trim())
  ok('S4: 退出码 1', code === 1, `exit=${code}`)
}

// ── 基线：仓库自带 fixtures 的关键结论 ───────────────────────────────
{
  const { code, out } = run(join(REPO, 'tests', 'fixtures', 'vault2'))
  ok('fixtures/vault2: 孤行报 1 条 ERROR', countOf(out, '表格行脱离表格') === 1, out.trim())
  ok('fixtures/vault2: 退出码 1', code === 1, `exit=${code}`)
  ok('fixtures/vault2: 0 警告（S1+S2 已修）', /FAIL\s+2 篇 · 1 错误 · 0 警告/.test(out), out.trim())
}

console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILURE(S)'}`)
process.exit(failures === 0 ? 0 : 1)
