import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const files = [
  'bin/antigravity-installer.mjs',
  ...fs
    .readdirSync('src')
    .filter((name) => name.endsWith('.mjs'))
    .map((name) => path.join('src', name)),
]

for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' })
  if (result.status !== 0) process.exit(result.status ?? 1)
}
console.log(`checked ${files.length} files`)
