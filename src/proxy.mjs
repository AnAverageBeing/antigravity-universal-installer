import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import {
  atomicWrite,
  download,
  ensureDir,
  exists,
  isPortFree,
  randomKey,
  readIfExists,
  run,
  sha256File,
} from './util.mjs'

export const DEFAULT_VERSION = '8.2.0'
export const DEFAULT_PORT = 8317

export function assetFor(version = DEFAULT_VERSION, platform = process.platform, arch = process.arch) {
  const os = { linux: 'linux', darwin: 'darwin', win32: 'windows' }[platform]
  const cpu = { x64: 'amd64', arm64: 'aarch64' }[arch]
  if (!os || !cpu) throw new Error(`unsupported platform ${platform}/${arch}`)
  const ext = os === 'windows' ? 'zip' : 'tar.gz'
  return {
    name: `CLIProxyAPI_${version}_${os}_${cpu}.${ext}`,
    ext,
    binaryName: os === 'windows' ? 'cli-proxy-api.exe' : 'cli-proxy-api',
    os,
  }
}

export function paths(dataDir) {
  return {
    binary: path.join(dataDir, 'bin', process.platform === 'win32' ? 'cli-proxy-api.exe' : 'cli-proxy-api'),
    config: path.join(dataDir, 'config.yaml'),
    authDir: path.join(dataDir, 'auth'),
    apiKeyFile: path.join(dataDir, 'api-key'),
    pidFile: path.join(dataDir, 'proxy.pid'),
    logFile: path.join(dataDir, 'proxy.log'),
    versionFile: path.join(dataDir, 'proxy.version'),
  }
}

export function readApiKey(dataDir) {
  return readIfExists(paths(dataDir).apiKeyFile)?.trim() || null
}

export function ensureApiKey(dataDir) {
  const file = paths(dataDir).apiKeyFile
  const existing = readIfExists(file)?.trim()
  if (existing) return existing
  const key = randomKey(24)
  atomicWrite(file, `${key}\n`, 0o600)
  return key
}

export function writeProxyConfig(dataDir, port) {
  ensureDir(paths(dataDir).authDir)
  const key = ensureApiKey(dataDir)
  const authDir = paths(dataDir).authDir.replaceAll('\\', '/')
  const yaml = `# managed by antigravity-universal-installer
config-version: 8
server:
  host: "127.0.0.1"
  port: ${port}
access:
  api-keys:
    - "${key}"
oauth:
  auth-dir: "${authDir}"
`
  atomicWrite(paths(dataDir).config, yaml, 0o600)
  return key
}

export async function installProxy({ dataDir, version = DEFAULT_VERSION, log = () => {} }) {
  const target = paths(dataDir)
  if (exists(target.binary)) {
    log(`proxy already installed: ${target.binary}`)
    return target.binary
  }
  const asset = assetFor(version)
  const tmp = path.join(dataDir, 'download')
  ensureDir(tmp)
  const archive = path.join(tmp, asset.name)
  const base = `https://github.com/router-for-me/CLIProxyAPI/releases/download/v${version}`
  log(`downloading ${asset.name}`)
  await download(`${base}/${asset.name}`, archive)

  log('verifying checksum')
  const checksumsFile = path.join(tmp, 'checksums.txt')
  await download(`${base}/checksums.txt`, checksumsFile)
  const line = fs
    .readFileSync(checksumsFile, 'utf8')
    .split(/\r?\n/)
    .find((entry) => entry.includes(asset.name))
  if (!line) throw new Error(`checksum missing for ${asset.name}`)
  const expected = line.split(/\s+/)[0].replace('sha256:', '')
  const actual = sha256File(archive)
  if (expected !== actual) throw new Error(`checksum mismatch for ${asset.name}`)

  const extractDir = path.join(tmp, 'extract')
  fs.rmSync(extractDir, { recursive: true, force: true })
  ensureDir(extractDir)
  if (asset.ext === 'zip') {
    const result =
      process.platform === 'win32'
        ? spawnSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -Force -LiteralPath '${archive}' -DestinationPath '${extractDir}'`], { stdio: 'inherit' })
        : spawnSync('unzip', ['-o', archive, '-d', extractDir], { stdio: 'inherit' })
    if (result.status !== 0) throw new Error('failed to extract zip archive')
  } else {
    const result = spawnSync('tar', ['-xzf', archive, '-C', extractDir], { stdio: 'inherit' })
    if (result.status !== 0) throw new Error('failed to extract tar archive')
  }

  const found = findFile(extractDir, asset.binaryName)
  if (!found) throw new Error(`binary ${asset.binaryName} not found in archive`)
  ensureDir(path.dirname(target.binary))
  fs.copyFileSync(found, target.binary)
  fs.chmodSync(target.binary, 0o755)
  atomicWrite(target.versionFile, `${version}\n`, 0o600)
  fs.rmSync(tmp, { recursive: true, force: true })
  log(`installed proxy: ${target.binary}`)
  return target.binary
}

function findFile(dir, name) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      const nested = findFile(full, name)
      if (nested) return nested
    } else if (entry.name === name) {
      return full
    }
  }
  return null
}

export async function waitForPort(port, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!(await isPortFree(port))) return true
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  return false
}

export async function startProxy({ dataDir, port, log = () => {} }) {
  const target = paths(dataDir)
  if (!exists(target.binary)) throw new Error('proxy is not installed; run install first')
  if (!(await isPortFree(port))) {
    log(`proxy already listening on ${port}`)
    return
  }
  writeProxyConfig(dataDir, port)
  ensureDir(target.authDir)
  const out = fs.openSync(target.logFile, 'a')
  const child = spawn(target.binary, ['--config', target.config], {
    detached: true,
    stdio: ['ignore', out, out],
    windowsHide: true,
  })
  child.unref()
  atomicWrite(target.pidFile, `${child.pid}\n`, 0o600)
  const ready = await waitForPort(port)
  if (!ready) throw new Error(`proxy did not start; see ${target.logFile}`)
  log(`proxy started (pid ${child.pid}, port ${port})`)
}

export function stopProxy({ dataDir, log = () => {} }) {
  const target = paths(dataDir)
  const pidText = readIfExists(target.pidFile)?.trim()
  if (!pidText) {
    log('no pid file; proxy may not be running')
    return false
  }
  const pid = Number(pidText)
  if (!Number.isFinite(pid)) return false
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/F'], { stdio: 'ignore' })
  } else {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      // already gone
    }
  }
  fs.rmSync(target.pidFile, { force: true })
  log(`stopped proxy (pid ${pid})`)
  return true
}

export async function fetchModels({ dataDir, port, timeoutMs = 5000 }) {
  const key = readApiKey(dataDir)
  if (!key) throw new Error('api key missing; run install first')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(`http://127.0.0.1:${port}/v1/models`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`models request failed: HTTP ${response.status}`)
    const payload = await response.json()
    const ids = (payload.data || []).map((entry) => entry.id).filter(Boolean)
    return ids.filter((id) => /^(gemini|claude|gpt-oss)/i.test(id))
  } finally {
    clearTimeout(timer)
  }
}

export function loginProxy({ dataDir, log = () => {} }) {
  const target = paths(dataDir)
  if (!exists(target.binary)) throw new Error('proxy is not installed; run install first')
  log('opening browser for Google OAuth')
  const result = run(target.binary, ['--config', target.config, '--antigravity-login'])
  if (result.status !== 0) throw new Error('login did not complete')
}

export async function verifyLink({ dataDir, open = false }) {
  const authDir = paths(dataDir).authDir
  if (!fs.existsSync(authDir)) throw new Error(`no auth directory at ${authDir}; run login first`)
  const candidates = fs
    .readdirSync(authDir)
    .filter((name) => name.startsWith('antigravity-') && name.endsWith('.json'))
    .map((name) => path.join(authDir, name))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
  if (!candidates.length) throw new Error('no Antigravity account file found; run login first')

  const account = JSON.parse(fs.readFileSync(candidates[0], 'utf8'))
  if (!account.access_token) throw new Error('account file has no access token; run login again')
  const endpoint = String(account.endpoint || 'https://daily-cloudcode-pa.googleapis.com').replace(/\/$/, '')
  const project = account.project_id || 'aicode-consumers'
  const body = {
    project,
    model: 'gemini-helium',
    request: {
      contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
      generationConfig: { maxOutputTokens: 8 },
    },
    userAgent: 'antigravity',
    requestType: 'agent',
  }
  const response = await fetch(`${endpoint}/v1internal:generateContent`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${account.access_token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'antigravity/hub/2.43.1',
    },
    body: JSON.stringify(body),
  })
  if (response.ok) return { verified: true }
  let payload = {}
  try {
    payload = await response.json()
  } catch {
    throw new Error(`upstream returned HTTP ${response.status}`)
  }
  const detail = (payload.error?.details || []).find((item) => item.metadata?.validation_url)
  const url = detail?.metadata?.validation_url
  if (!url) {
    throw new Error(payload.error?.message || `upstream returned HTTP ${response.status}`)
  }
  if (open) {
    const command =
      process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open'
    const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url]
    spawn(command, args, { detached: true, stdio: 'ignore' }).unref()
  }
  return { verified: false, url, message: payload.error?.message || 'verification required' }
}

export function health({ port }) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host: '127.0.0.1' })
    const done = (value) => {
      socket.destroy()
      resolve(value)
    }
    socket.setTimeout(800)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
  })
}
