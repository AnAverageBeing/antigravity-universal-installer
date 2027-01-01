import fs from 'node:fs'
import path from 'node:path'
import { detectAgents, selectedAgents } from './detect.mjs'
import {
  DEFAULT_MODELS,
  configureDsh,
  configureEnv,
  configureKimi,
  configureOpencode,
  pickModels,
  removeDshBlocks,
  removeKimiBlock,
} from './configs.mjs'
import {
  DEFAULT_PORT,
  DEFAULT_VERSION,
  ensureApiKey,
  fetchModels,
  health,
  installProxy,
  loginProxy,
  paths,
  readApiKey,
  startProxy,
  verifyLink,
  waitForPort,
  stopProxy,
  writeProxyConfig,
} from './proxy.mjs'
import { atomicWrite, backupFile, dataDir, dshProfileDir, ensureDir, exists, kimiConfigPath, opencodeConfigDir, parseJsonc, readIfExists } from './util.mjs'
import { hasService, installService, removeService, serviceAction, serviceActive, systemdAvailable } from './service.mjs'

const HELP = `antigravity-universal-installer

Detect installed coding agents and wire up Antigravity (Google OAuth) access.

USAGE
  antigravity-installer [install] [options]
  antigravity-installer status
  antigravity-installer start | stop
  antigravity-installer login
  antigravity-installer refresh-models
  antigravity-installer verify-link [--open]
  antigravity-installer uninstall [--purge]

OPTIONS
  --dry-run              Print the plan without writing anything
  --only <list>          Comma-separated: opencode,kimi,dsh
  --port <n>             Proxy port (default ${DEFAULT_PORT})
  --proxy-version <v>    CLIProxyAPI release (default ${DEFAULT_VERSION})
  --no-start             Install and configure, do not start the proxy
  --no-service           Do not install the systemd service (Linux)
  --login                Run the Google OAuth login after install
  --json                 Machine-readable output for status
  -h, --help             Show this help

WHAT IT DOES
  opencode  installs the opencode-antigravity-auth plugin (global)
  kimi      adds an antigravity provider + models to config.toml
  dsh       adds a pi-ai provider row to the web and headless profiles
  all       installs and starts CLIProxyAPI as the local bridge

NOTES
  The OAuth login is interactive and must be completed in your browser.
  Credentials stay on this machine; the API key file is mode 0600.
`

export function parseArgs(argv) {
  const flags = { command: 'install' }
  const rest = [...argv]
  if (rest[0] && !rest[0].startsWith('-')) {
    flags.command = rest.shift()
  }
  while (rest.length) {
    const arg = rest.shift()
    if (arg === '--dry-run') flags.dryRun = true
    else if (arg === '--no-start') flags.noStart = true
    else if (arg === '--no-service') flags.noService = true
    else if (arg === '--login') flags.login = true
    else if (arg === '--json') flags.json = true
    else if (arg === '--purge') flags.purge = true
    else if (arg === '--open') flags.open = true
    else if (arg === '--only') flags.only = rest.shift()
    else if (arg.startsWith('--only=')) flags.only = arg.slice('--only='.length)
    else if (arg === '--port') flags.port = Number(rest.shift())
    else if (arg.startsWith('--port=')) flags.port = Number(arg.slice('--port='.length))
    else if (arg === '--proxy-version') flags.version = rest.shift()
    else if (arg.startsWith('--proxy-version=')) flags.version = arg.slice('--proxy-version='.length)
    else if (arg === '-h' || arg === '--help') flags.help = true
    else throw new Error(`unknown argument: ${arg}`)
  }
  flags.port = Number.isFinite(flags.port) && flags.port > 0 ? flags.port : DEFAULT_PORT
  flags.version = flags.version || DEFAULT_VERSION
  return flags
}

export async function main(argv) {
  const flags = parseArgs(argv)
  if (flags.help) {
    console.log(HELP)
    return
  }
  const log = (message) => console.log(message)
  switch (flags.command) {
    case 'install':
      return install(flags, log)
    case 'status':
      return status(flags, log)
    case 'start':
      return start(flags, log)
    case 'stop':
      return stop(flags, log)
    case 'login':
      return login(flags, log)
    case 'refresh-models':
      return refreshModels(flags, log)
    case 'verify-link':
      return showVerifyLink(flags, log)
    case 'uninstall':
      return uninstall(flags, log)
    default:
      throw new Error(`unknown command: ${flags.command}`)
  }
}

function summary(agents, selected) {
  const rows = []
  for (const name of ['opencode', 'kimi', 'dsh']) {
    const agent = agents[name]
    rows.push(
      `${agent.installed ? 'detected' : 'not found'}\t${name}` +
        (agent.command ? `\t${agent.command}` : '') +
        (selected.includes(name) ? '\t(will configure)' : ''),
    )
  }
  return rows.join('\n')
}

async function install(flags, log) {
  const agents = detectAgents()
  const selected = selectedAgents(agents, flags.only)
  log(summary(agents, selected))
  if (selected.length === 0) {
    throw new Error('no supported agent detected; install opencode, Kimi Code or dsh first')
  }

  const needsProxy = selected.includes('kimi') || selected.includes('dsh')
  const dir = dataDir()
  const port = flags.port
  let apiKey = readApiKey(dir)

  if (needsProxy) {
    ensureDir(dir)
    if (flags.dryRun) {
      log(`[dry-run] would install CLIProxyAPI ${flags.version} into ${paths(dir).binary}`)
    } else {
      await installProxy({ dataDir: dir, version: flags.version, log })
      apiKey = writeProxyConfig(dir, port)
      if (!flags.noStart) {
        if (flags.noService !== true && systemdAvailable()) {
          const installed = installService({ dataDir: dir })
          if (installed) {
            log('installed systemd service cliproxyapi (Restart=always, enabled at boot)')
            if (await waitForPort(port, 8000)) {
              log(`proxy running under systemd on ${port}`)
            } else if (await startProxy({ dataDir: dir, port, log }).then(() => true).catch(() => false)) {
              log('systemd did not start in time; started detached process instead')
            }
          } else if (!(await health({ port }))) {
            await startProxy({ dataDir: dir, port, log })
          }
        } else if (await health({ port })) {
          log(`proxy already listening on ${port}`)
        } else {
          await startProxy({ dataDir: dir, port, log })
        }
      }
    }
  }

  const models = await resolveModels({ flags, dir, port, log })

  if (selected.includes('kimi')) {
    const configPath = kimiConfigPath()
    if (exists(configPath)) {
      configureKimi({ configPath, port, apiKey, models, dryRun: flags.dryRun, log })
    } else {
      log(`Kimi config not found at ${configPath}; skipped`)
    }
  }

  if (selected.includes('dsh')) {
    configureDsh({ profileDir: dshProfileDir(), port, models, dryRun: flags.dryRun, log })
    if (!flags.dryRun) configureEnv({ dataDir: dir, apiKey, log })
  }

  if (selected.includes('opencode')) {
    configureOpencode({ dryRun: flags.dryRun, log })
  }

  log('\nNext steps:')
  if (needsProxy) {
    log(`  1. Authenticate:  antigravity-installer login`)
    log(`  2. Refresh models: antigravity-installer refresh-models`)
    log(`  3. Kimi: select an "antigravity/*" model in a new session`)
    log(`  4. dsh: use the dsh-antigravity wrapper (${path.join(dir, 'dsh-antigravity')})`)
    log(`     or paste the API key from ${paths(dir).apiKeyFile} into dsh Models → Antigravity`)
  }
  if (selected.includes('opencode')) {
    log(`  opencode: run "opencode auth login google" and choose Google OAuth (Antigravity)`)
  }
  if (flags.dryRun) log('\nDry run: no files were written.')

  if (flags.login && !flags.dryRun) {
    await loginAndRefresh(flags, log)
  }
}

async function resolveModels({ flags, dir, port, log }) {
  if (flags.dryRun) return DEFAULT_MODELS
  try {
    const ids = await fetchModels({ dataDir: dir, port })
    if (ids.length) {
      log(`discovered ${ids.length} Antigravity models`)
      return pickModels(ids)
    }
    log('no authenticated accounts yet; writing default model list')
  } catch (error) {
    log(`could not read model list (${error.message}); writing defaults`)
  }
  return DEFAULT_MODELS
}

async function loginAndRefresh(flags, log) {
  loginProxy({ dataDir: dataDir(), log })
  const models = await resolveModels({ flags, dir: dataDir(), port: flags.port, log })
  const apiKey = readApiKey(dataDir())
  const configPath = kimiConfigPath()
  if (exists(configPath)) configureKimi({ configPath, port: flags.port, apiKey, models, log })
  configureDsh({ profileDir: dshProfileDir(), port: flags.port, models, log })
  log('models refreshed')
}

async function status(flags, log) {
  const dir = dataDir()
  const up = await health({ port: flags.port })
  const info = {
    dataDir: dir,
    proxyInstalled: exists(paths(dir).binary),
    proxyRunning: up,
    service: hasService() ? (serviceActive() ? 'active' : 'inactive') : 'none',
    port: flags.port,
    apiKeyFile: paths(dir).apiKeyFile,
    kimiConfigured: (readIfExists(kimiConfigPath()) || '').includes('[providers.antigravity]'),
    dshConfigured: ['web', 'headless'].some((profile) => {
      const file = path.join(dshProfileDir(), profile, 'cordis.patch.yml')
      return (readIfExists(file) || '').includes('llm-pi-ai-antigravity')
    }),
  }
  if (flags.json) {
    console.log(JSON.stringify(info, null, 2))
    return
  }
  console.log(`data dir:       ${info.dataDir}`)
  console.log(`proxy installed:${info.proxyInstalled ? ' yes' : ' no'}`)
  console.log(`proxy running:  ${info.proxyRunning ? `yes (port ${info.port})` : 'no'}`)
  console.log(`service:        ${info.service}`)
  console.log(`Kimi configured:${info.kimiConfigured ? ' yes' : ' no'}`)
  console.log(`dsh configured: ${info.dshConfigured ? ' yes' : ' no'}`)
  if (info.proxyRunning) {
    try {
      const models = await fetchModels({ dataDir: dir, port: flags.port })
      console.log(`models visible: ${models.length}`)
    } catch (error) {
      console.log(`models visible: error (${error.message})`)
    }
  }
}

async function start(flags, log) {
  if (hasService() && serviceAction('start')) {
    log('started systemd service cliproxyapi')
    return
  }
  await startProxy({ dataDir: dataDir(), port: flags.port, log })
}

function stop(flags, log) {
  if (hasService()) {
    serviceAction('stop')
    log('stopped systemd service cliproxyapi')
    return
  }
  stopProxy({ dataDir: dataDir(), log })
}

async function login(flags, log) {
  await loginAndRefresh(flags, log)
}

async function refreshModels(flags, log) {
  const dir = dataDir()
  const models = await resolveModels({ flags, dir, port: flags.port, log })
  const apiKey = readApiKey(dir)
  if (exists(kimiConfigPath())) {
    configureKimi({ configPath: kimiConfigPath(), port: flags.port, apiKey, models, log })
  }
  configureDsh({ profileDir: dshProfileDir(), port: flags.port, models, log })
}

async function showVerifyLink(flags, log) {
  const result = await verifyLink({ dataDir: dataDir(), open: Boolean(flags.open) })
  if (result.verified) {
    log('account is verified; completions should work now')
    return
  }
  log(`account needs verification: ${result.message}`)
  log(result.url)
  log('open the link, complete verification, then retry a completion')
}

function uninstall(flags, log) {
  const dir = dataDir()
  if (removeService()) log('removed systemd service cliproxyapi')
  stopProxy({ dataDir: dir, log })
  removeKimiBlock(kimiConfigPath())
  removeDshBlocks(dshProfileDir())
  removeOpencodePlugin()
  if (flags.purge) {
    fs.rmSync(dir, { recursive: true, force: true })
    log(`removed ${dir}`)
  } else {
    log(`kept proxy binary and credentials in ${dir}; pass --purge to delete them`)
  }
}

function removeOpencodePlugin() {
  const dir = opencodeConfigDir()
  for (const name of ['tui.json', 'opencode.json']) {
    const file = path.join(dir, name)
    const text = readIfExists(file)
    if (!text) continue
    try {
      const parsed = parseJsonc(text)
      if (!Array.isArray(parsed.plugin)) continue
      const filtered = parsed.plugin.filter((entry) => {
        const value = Array.isArray(entry) ? entry[0] : entry
        return value !== 'opencode-antigravity-auth@2.1.2'
      })
      if (filtered.length === parsed.plugin.length) continue
      parsed.plugin = filtered
      backupFile(file)
      atomicWrite(file, `${JSON.stringify(parsed, null, 2)}\n`, 0o600)
    } catch {
      // leave unparseable config untouched
    }
  }
}
