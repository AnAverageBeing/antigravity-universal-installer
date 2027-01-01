import fs from 'node:fs'
import path from 'node:path'
import {
  atomicWrite,
  backupFile,
  exists,
  readIfExists,
  replaceMarkedBlock,
  removeMarkedBlock,
  run,
} from './util.mjs'

const START = '# >>> antigravity-universal-installer'
const END = '# <<< antigravity-universal-installer'

export const DEFAULT_MODELS = [
  { id: 'gemini-helium', name: 'Gemini Helium', context: 1048576 },
  { id: 'gemini-helium-high', name: 'Gemini Helium High', context: 1048576 },
  { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', context: 1048576 },
  { id: 'gemini-4-neon', name: 'Gemini 4 Neon', context: 1048576 },
  { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', context: 1048576 },
  { id: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon planner)', context: 1048576 },
  { id: 'gemini-pro-orchestrator-g1-pro', name: 'Orchestrator (G1 Pro planner)', context: 1048576 },
  { id: 'gemini-3.8-flash-high', name: 'Gemini 3.8 Flash High', context: 1048576 },
  { id: 'claude-opus-5-5-high', name: 'Claude Opus 5.5 Thinking', context: 1000000 },
  { id: 'claude-sonnet-5-5-high', name: 'Claude Sonnet 5.5 Thinking', context: 1000000 },
  { id: 'claude-opus-4-6-thinking', name: 'Claude Opus 4.6 Thinking', context: 1000000 },
  { id: 'gpt-oss-120b-medium', name: 'GPT-OSS 120B Medium', context: 200000 },
]

export function pickModels(ids) {
  const seen = new Set()
  const chosen = []
  for (const id of ids) {
    if (seen.has(id)) continue
    if (!/^(gemini|claude|gpt-oss)/i.test(id)) continue
    if (/nano-banana|image|preview|^paper-|^tab_/i.test(id)) continue
    seen.add(id)
    chosen.push({ id, name: id, context: id.includes('gemini') ? 1048576 : 1000000 })
    if (chosen.length >= 40) break
  }
  return chosen.length ? chosen : DEFAULT_MODELS
}

function tomlString(value) {
  return `"${String(value).replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}

export function kimiBlock({ port, apiKey, models }) {
  const lines = [
    START,
    '# Managed by antigravity-universal-installer. Re-run the installer to update.',
    '[providers.antigravity]',
    `base_url = "http://127.0.0.1:${port}/v1"`,
    'type = "openai"',
    `api_key = ${tomlString(apiKey)}`,
  ]
  for (const model of models) {
    lines.push(
      '',
      `[models."antigravity/${model.id}"]`,
      'provider = "antigravity"',
      `model = ${tomlString(model.id)}`,
      `max_context_size = ${model.context || 1000000}`,
      'capabilities = ["tool_use", "thinking"]',
    )
  }
  lines.push(END)
  return lines.join('\n')
}

export function dshBlock({ port, models }) {
  const lines = [
    START,
    '# Managed by antigravity-universal-installer. Re-run the installer to update.',
    '- insert:',
    '    - id: llm-pi-ai-antigravity',
    "      name: '@deepseek-ai/dsh-llm-pi-ai/provider'",
    '      config:',
    '        provider: antigravity',
    '        displayName: Antigravity (Google OAuth)',
    '        apiKeyEnv: ANTIGRAVITY_API_KEY',
    '        api: openai-completions',
    `        baseURL: http://127.0.0.1:${port}/v1`,
    '        defaultContextWindow: 1048576',
    '        defaultMaxTokens: 32768',
    '        models:',
  ]
  for (const model of models) {
    lines.push(`          - id: ${model.id}`)
  }
  lines.push(
    '# Antigravity rejects system prompts that name a competing harness;',
    '# keep the persona but drop the fixed harness identity line.',
    '- id: system-prompt',
    '  config:',
    '    includeHarnessIdentity: false',
    '    personaPrefix: "You are a coding agent powered by the {{model}} model."',
  )
  lines.push(END)
  return lines.join('\n')
}

export function configureKimi({ configPath, port, apiKey, models, dryRun = false, log = () => {} }) {
  const original = readIfExists(configPath)
  if (original === null) return { changed: false, reason: 'config not found' }
  const updated = replaceMarkedBlock(original, START, END, kimiBlock({ port, apiKey, models }))
  if (updated === original) return { changed: false, path: configPath }
  if (!dryRun) {
    const backup = backupFile(configPath)
    atomicWrite(configPath, updated, 0o600)
    log(`updated Kimi config${backup ? ` (backup: ${backup})` : ''}`)
  }
  return { changed: true, path: configPath }
}

export function configureDsh({ profileDir, port, models, dryRun = false, log = () => {} }) {
  const results = []
  for (const profile of ['web', 'headless']) {
    const file = path.join(profileDir, profile, 'cordis.patch.yml')
    const original = readIfExists(file)
    if (original === null) continue
    const updated = replaceMarkedBlock(original, START, END, dshBlock({ port, models }))
    if (updated === original) {
      results.push({ profile, changed: false })
      continue
    }
    if (!dryRun) {
      const backup = backupFile(file)
      atomicWrite(file, updated, 0o600)
      log(`updated dsh ${profile} profile${backup ? ` (backup: ${backup})` : ''}`)
    }
    results.push({ profile, changed: true })
  }
  return results
}

export function configureEnv({ dataDir, apiKey, dryRun = false, log = () => {} }) {
  if (dryRun) return
  const sh = path.join(dataDir, 'env.sh')
  const ps1 = path.join(dataDir, 'env.ps1')
  const txt = path.join(dataDir, 'env.txt')
  atomicWrite(sh, `export ANTIGRAVITY_API_KEY='${apiKey}'\n`, 0o600)
  atomicWrite(ps1, `$env:ANTIGRAVITY_API_KEY = '${apiKey}'\n`, 0o600)
  atomicWrite(txt, `ANTIGRAVITY_API_KEY=${apiKey}\n`, 0o600)

  if (process.platform === 'win32') {
    const cmd = path.join(dataDir, 'dsh-antigravity.cmd')
    atomicWrite(
      cmd,
      `@echo off\r\nfor /f "usebackq tokens=1,* delims==" %%A in ("%APPDATA%\\antigravity-installer\\env.txt") do set "%%A=%%B"\r\ndsh %*\r\n`,
      0o700,
    )
  } else {
    const wrapper = path.join(dataDir, 'dsh-antigravity')
    atomicWrite(
      wrapper,
      `#!/usr/bin/env bash\nset -euo pipefail\n. "${sh}"\nexec dsh "$@"\n`,
      0o700,
    )
  }
  log(`wrote credential env files to ${dataDir}`)
}

export function configureOpencode({ dryRun = false, log = () => {} }) {
  if (dryRun) return { changed: false, dryRun: true }
  log('installing opencode plugin globally')
  const result = run('opencode', ['plugin', '-g', 'opencode-antigravity-auth@2.1.2'])
  if (result.status !== 0) {
    throw new Error('opencode plugin install failed; ensure opencode >= 1.18.29')
  }
  return { changed: true }
}

export function removeKimiBlock(configPath) {
  const original = readIfExists(configPath)
  if (original === null) return false
  const updated = removeMarkedBlock(original, START, END)
  if (updated === original) return false
  backupFile(configPath)
  atomicWrite(configPath, updated, 0o600)
  return true
}

export function removeDshBlocks(profileDir) {
  let changed = false
  for (const profile of ['web', 'headless']) {
    const file = path.join(profileDir, profile, 'cordis.patch.yml')
    const original = readIfExists(file)
    if (original === null) continue
    const updated = removeMarkedBlock(original, START, END)
    if (updated !== original) {
      backupFile(file)
      atomicWrite(file, updated, 0o600)
      changed = true
    }
  }
  return changed
}

export function existsAt(file) {
  return exists(file)
}

export function readText(file) {
  return fs.readFileSync(file, 'utf8')
}
