import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { assetFor } from '../src/proxy.mjs'
import {
  DEFAULT_MODELS,
  configureDsh,
  configureKimi,
  dshBlock,
  kimiBlock,
  pickModels,
  removeDshBlocks,
  removeKimiBlock,
} from '../src/configs.mjs'
import { detectAgents, selectedAgents } from '../src/detect.mjs'
import { parseJsonc, replaceMarkedBlock, stripJsonc } from '../src/util.mjs'

test('asset mapping covers the release matrix', () => {
  assert.match(assetFor('8.2.0', 'linux', 'x64').name, /linux_amd64\.tar\.gz$/)
  assert.match(assetFor('8.2.0', 'linux', 'arm64').name, /linux_aarch64\.tar\.gz$/)
  assert.match(assetFor('8.2.0', 'darwin', 'arm64').name, /darwin_aarch64\.tar\.gz$/)
  assert.match(assetFor('8.2.0', 'darwin', 'x64').name, /darwin_amd64\.tar\.gz$/)
  assert.match(assetFor('8.2.0', 'win32', 'x64').name, /windows_amd64\.zip$/)
  assert.throws(() => assetFor('8.2.0', 'freebsd', 'x64'))
})

test('jsonc stripping keeps strings and drops comments and trailing commas', () => {
  const source = `{
    // comment
    "a": "http://x//y",
    /* block */
    "b": [1, 2,],
  }`
  assert.deepEqual(parseJsonc(source), { a: 'http://x//y', b: [1, 2] })
  assert.match(stripJsonc(source), /http:\/\/x\/\/y/)
})

test('marked blocks replace instead of appending twice', () => {
  const start = '# >>> test'
  const end = '# <<< test'
  const first = replaceMarkedBlock('base\n', start, end, `${start}\none\n${end}`)
  const second = replaceMarkedBlock(first, start, end, `${start}\ntwo\n${end}`)
  assert.equal(second.match(/# >>> test/g).length, 1)
  assert.match(second, /two/)
  assert.doesNotMatch(second, /one/)
})

test('model picking filters and falls back', () => {
  const picked = pickModels(['gemini-3.8-flash-high', 'gpt-4o', 'claude-opus-4-6-thinking'])
  assert.deepEqual(picked.map((model) => model.id), [
    'gemini-3.8-flash-high',
    'claude-opus-4-6-thinking',
  ])
  assert.equal(pickModels(['unrelated']).length, DEFAULT_MODELS.length)
})

test('kimi and dsh blocks carry provider, port and models', () => {
  const kimi = kimiBlock({ port: 8317, apiKey: 'abc', models: DEFAULT_MODELS.slice(0, 1) })
  assert.match(kimi, /\[providers\.antigravity\]/)
  assert.match(kimi, /base_url = "http:\/\/127\.0\.0\.1:8317\/v1"/)
  assert.match(kimi, /\[models\."antigravity\/gemini-helium"\]/)

  const dsh = dshBlock({ port: 8317, models: DEFAULT_MODELS.slice(0, 1) })
  assert.match(dsh, /name: '@deepseek-ai\/dsh-llm-pi-ai\/provider'/)
  assert.match(dsh, /baseURL: http:\/\/127\.0\.0\.1:8317\/v1/)
  assert.match(dsh, new RegExp(`- id: ${DEFAULT_MODELS[0].id}`))
  assert.match(dsh, /includeHarnessIdentity: false/)
  assert.match(dsh, /personaPrefix:/)
})

test('configureKimi is idempotent and removable', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-kimi-'))
  const file = path.join(dir, 'config.toml')
  fs.writeFileSync(file, '[providers.hive]\nbase_url = "x"\n')
  configureKimi({ configPath: file, port: 8317, apiKey: 'k', models: DEFAULT_MODELS.slice(0, 1) })
  configureKimi({ configPath: file, port: 8317, apiKey: 'k', models: DEFAULT_MODELS.slice(0, 1) })
  const text = fs.readFileSync(file, 'utf8')
  assert.equal(text.match(/\[providers\.antigravity\]/g).length, 1)
  assert.ok(removeKimiBlock(file))
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /providers\.antigravity/)
})

test('configureDsh writes both profiles and removes cleanly', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-dsh-'))
  for (const profile of ['web', 'headless']) {
    fs.mkdirSync(path.join(dir, profile), { recursive: true })
    fs.writeFileSync(path.join(dir, profile, 'cordis.patch.yml'), '# base\n')
  }
  const results = configureDsh({ profileDir: dir, port: 8317, models: DEFAULT_MODELS.slice(0, 1) })
  assert.equal(results.filter((row) => row.changed).length, 2)
  const web = fs.readFileSync(path.join(dir, 'web', 'cordis.patch.yml'), 'utf8')
  assert.match(web, /llm-pi-ai-antigravity/)
  assert.ok(removeDshBlocks(dir))
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'web', 'cordis.patch.yml'), 'utf8'), /llm-pi-ai-antigravity/)
})

test('agent detection respects PATH', { skip: process.platform === 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-bin-'))
  const fake = path.join(dir, 'opencode')
  fs.writeFileSync(fake, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  const env = {
    ...process.env,
    AG_INSTALLER_HOME: dir,
    PATH: `${dir}:/usr/bin:/bin`,
  }
  const agents = detectAgents(env)
  assert.equal(agents.opencode.installed, true)
  assert.equal(agents.dsh.installed, false)
  assert.equal(agents.kimi.installed, false)
  assert.deepEqual(selectedAgents(agents, 'opencode,dsh'), ['opencode'])
})
