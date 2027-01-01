import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

export const PLATFORM = process.platform
export const ARCH = process.arch

export function homeDir(env = process.env) {
  return env.AG_INSTALLER_HOME || os.homedir()
}

export function dataDir(env = process.env) {
  if (env.AG_INSTALLER_DATA) return env.AG_INSTALLER_DATA
  if (env.XDG_CONFIG_HOME) return path.join(env.XDG_CONFIG_HOME, 'antigravity-installer')
  if (PLATFORM === 'win32') {
    return path.join(env.APPDATA || path.join(homeDir(env), 'AppData', 'Roaming'), 'antigravity-installer')
  }
  if (PLATFORM === 'darwin') {
    return path.join(homeDir(env), 'Library', 'Application Support', 'antigravity-installer')
  }
  return path.join(homeDir(env), '.config', 'antigravity-installer')
}

export function opencodeConfigDir(env = process.env) {
  if (env.OPENCODE_CONFIG_DIR) return env.OPENCODE_CONFIG_DIR
  if (env.XDG_CONFIG_HOME) return path.join(env.XDG_CONFIG_HOME, 'opencode')
  if (PLATFORM === 'win32') {
    return path.join(env.APPDATA || path.join(homeDir(env), 'AppData', 'Roaming'), 'opencode')
  }
  return path.join(homeDir(env), '.config', 'opencode')
}

export function kimiConfigPath(env = process.env) {
  const base = env.KIMI_CODE_HOME || path.join(homeDir(env), '.kimi-code')
  return path.join(base, 'config.toml')
}

export function dshProfileDir(env = process.env) {
  const base = env.DSH_HOME || path.join(homeDir(env), '.dsh')
  return path.join(base, 'profiles')
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
}

export function exists(file) {
  try {
    fs.accessSync(file)
    return true
  } catch {
    return false
  }
}

export function readIfExists(file) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

export function atomicWrite(file, contents, mode = 0o600) {
  ensureDir(path.dirname(file))
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, contents, { mode })
  fs.renameSync(tmp, file)
}

export function backupFile(file) {
  if (!exists(file)) return null
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const target = `${file}.antigravity-backup-${stamp}`
  fs.copyFileSync(file, target)
  return target
}

export function commandPath(command, env = process.env) {
  const finder = PLATFORM === 'win32' ? 'where' : 'which'
  const result = spawnSync(finder, [command], { encoding: 'utf8', env })
  if (result.status !== 0) return null
  const first = (result.stdout || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean)
  return first || null
}

export function randomKey(bytes = 24) {
  return crypto.randomBytes(bytes).toString('hex')
}

export function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

export async function download(url, destination) {
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok) throw new Error(`download failed ${response.status}: ${url}`)
  const buffer = Buffer.from(await response.arrayBuffer())
  ensureDir(path.dirname(destination))
  fs.writeFileSync(destination, buffer)
  return buffer.length
}

export function run(command, args, options = {}) {
  return spawnSync(command, args, { stdio: 'inherit', ...options })
}

// Removes // and /* */ comments plus trailing commas, preserving string contents.
export function stripJsonc(text) {
  let out = ''
  let inString = false
  let quote = ''
  let inLineComment = false
  let inBlockComment = false
  let escaped = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    const next = text[i + 1]
    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false
        out += ch
      }
      continue
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false
        i += 1
      }
      continue
    }
    if (inString) {
      out += ch
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === quote) {
        inString = false
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      inString = true
      quote = ch
      out += ch
      continue
    }
    if (ch === '/' && next === '/') {
      inLineComment = true
      i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true
      i += 1
      continue
    }
    out += ch
  }
  return out.replace(/,(\s*[}\]])/g, '$1')
}

export function parseJsonc(text) {
  return JSON.parse(stripJsonc(text))
}

export function replaceMarkedBlock(text, startMarker, endMarker, block) {
  const start = text.indexOf(startMarker)
  const end = text.indexOf(endMarker)
  if (start !== -1 && end !== -1 && end > start) {
    return text.slice(0, start) + block + text.slice(end + endMarker.length)
  }
  const suffix = text.endsWith('\n') || text.length === 0 ? '' : '\n'
  return `${text}${suffix}\n${block}`
}

export function removeMarkedBlock(text, startMarker, endMarker) {
  const start = text.indexOf(startMarker)
  const end = text.indexOf(endMarker)
  if (start === -1 || end === -1 || end < start) return text
  return (text.slice(0, start) + text.slice(end + endMarker.length)).replace(/\n{3,}/g, '\n\n')
}

export function isPortFree(port, host = '127.0.0.1', timeoutMs = 400) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host })
    const done = (free) => {
      socket.destroy()
      resolve(free)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => done(false))
    socket.once('timeout', () => done(true))
    socket.once('error', () => done(true))
  })
}
