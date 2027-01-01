import path from 'node:path'
import { commandPath, dshProfileDir, exists, homeDir, kimiConfigPath, opencodeConfigDir } from './util.mjs'

export function detectAgents(env = process.env) {
  const kimiBin = path.join(env.KIMI_CODE_HOME || path.join(homeDir(env), '.kimi-code'), 'bin', 'kimi')
  const kimiCommand = commandPath('kimi', env) || (exists(kimiBin) ? kimiBin : null)
  const opencodeCommand = commandPath('opencode', env)
  const dshCommand = commandPath('dsh', env)

  return {
    opencode: {
      installed: Boolean(opencodeCommand),
      command: opencodeCommand,
      configDir: opencodeConfigDir(env),
    },
    kimi: {
      installed: Boolean(kimiCommand),
      command: kimiCommand,
      configPath: kimiConfigPath(env),
    },
    dsh: {
      installed: Boolean(dshCommand),
      command: dshCommand,
      profilesDir: dshProfileDir(env),
    },
  }
}

export function selectedAgents(agents, only = null) {
  const names = only
    ? only.split(',').map((name) => name.trim()).filter(Boolean)
    : ['opencode', 'kimi', 'dsh']
  return names.filter((name) => agents[name]?.installed)
}
