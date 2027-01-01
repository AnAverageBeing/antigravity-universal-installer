import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { paths } from './proxy.mjs'
import { dataDir, ensureDir, homeDir } from './util.mjs'

export const SERVICE_NAME = 'cliproxyapi'

export function systemdAvailable() {
  return process.platform === 'linux' && fs.existsSync('/run/systemd/system')
}

function isRoot() {
  return typeof process.getuid === 'function' && process.getuid() === 0
}

export function unitPath() {
  if (isRoot()) return `/etc/systemd/system/${SERVICE_NAME}.service`
  return path.join(homeDir(), '.config', 'systemd', 'user', `${SERVICE_NAME}.service`)
}

export function hasService() {
  return systemdAvailable() && fs.existsSync(unitPath())
}

function systemctl(args) {
  const prefix = isRoot() ? [] : ['--user']
  return spawnSync('systemctl', [...prefix, ...args], { stdio: 'inherit' })
}

export function installService({ dataDir: dir = dataDir() } = {}) {
  if (!systemdAvailable()) return false
  const unit = `[Unit]
Description=CLIProxyAPI - Antigravity bridge for Kimi Code and dsh
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
${isRoot() ? 'User=root\n' : ''}ExecStart=${paths(dir).binary} --config ${paths(dir).config}
Restart=always
RestartSec=3
StandardOutput=append:${paths(dir).logFile}
StandardError=append:${paths(dir).logFile}

[Install]
WantedBy=${isRoot() ? 'multi-user.target' : 'default.target'}
`
  ensureDir(path.dirname(unitPath()))
  fs.writeFileSync(unitPath(), unit, { mode: 0o644 })
  if (!isRoot()) {
    spawnSync('loginctl', ['enable-linger', process.env.USER || ''], { stdio: 'ignore' })
  }
  if (systemctl(['daemon-reload']).status !== 0) return false
  if (systemctl(['enable', '--now', SERVICE_NAME]).status !== 0) return false
  return true
}

export function serviceAction(action) {
  const result = systemctl([action, SERVICE_NAME])
  return result.status === 0
}

export function serviceActive() {
  if (!hasService()) return false
  const prefix = isRoot() ? [] : ['--user']
  const result = spawnSync('systemctl', [...prefix, 'is-active', SERVICE_NAME], {
    encoding: 'utf8',
  })
  return result.status === 0 && result.stdout.trim() === 'active'
}

export function removeService() {
  if (!hasService()) return false
  systemctl(['disable', '--now', SERVICE_NAME])
  try {
    fs.rmSync(unitPath(), { force: true })
  } catch {
    // best effort
  }
  systemctl(['daemon-reload'])
  return true
}
