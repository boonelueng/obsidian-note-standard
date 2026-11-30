#!/usr/bin/env node
// 统一测试入口：跑 tests/ 下的全部 *.test.mjs，任一失败即非 0 退出。
// 用法：npm test
import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const tests = readdirSync(here).filter((f) => f.endsWith('.test.mjs')).sort()

if (tests.length === 0) {
  console.error('no *.test.mjs found in', here)
  process.exit(1)
}

let failed = 0
for (const t of tests) {
  console.log(`\n########## ${t} ##########`)
  const r = spawnSync(process.execPath, [join(here, t)], { stdio: 'inherit' })
  if (r.status !== 0) {
    failed++
    console.error(`\n>>> ${t} exited with ${r.status}`)
  }
}

console.log(`\n========== ${tests.length - failed}/${tests.length} test files passed ==========`)
process.exit(failed === 0 ? 0 : 1)
