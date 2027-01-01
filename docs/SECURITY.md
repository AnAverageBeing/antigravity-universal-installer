# Security

## What is stored

| Item | Location | Mode |
|---|---|---|
| Proxy API key | `<data>/api-key` | 0600 |
| Google OAuth credential | `<data>/auth/` (CLIProxyAPI managed) | 0700 directory |
| Kimi provider key | `~/.kimi-code/config.toml` managed block | file mode unchanged |
| dsh key | `<data>/env.sh|env.ps1|env.txt`, wrapper | 0600/0700 |
| opencode OAuth accounts | opencode's own store | owned by opencode |

The key is a local bearer token for `127.0.0.1` only. It is not a Google
credential and cannot be used against Google directly.

## Network exposure

CLIProxyAPI is configured with `host: 127.0.0.1`. It must not be exposed to a
LAN or the internet: anyone with the key can spend your Antigravity quota.

## Downloads

The installer pins CLIProxyAPI `8.2.0`, downloads the release archive and
`checksums.txt` from GitHub, and refuses to continue if the SHA-256 does not
match. The binary is placed under the installer data directory, not in a global
PATH.

## Config edits

Every file is backed up before modification. Edits are confined to marked
blocks:

- Kimi: `# >>> antigravity-universal-installer` … `# <<<`
- dsh: same markers in `profiles/{web,headless}/cordis.patch.yml`
- opencode: delegated to `opencode plugin`

`uninstall` removes only those blocks and the generated opencode entry.

## Risks you accept

- Antigravity is an unofficial API surface. Google may change it or restrict
  accounts using third-party clients.
- Model availability and quotas are controlled by your Google plan.
- Memory/agent prompts sent through the proxy leave the machine to Google, as
  they would with any cloud model.

## Reporting

Open a private security advisory on the repository. Do not include tokens,
OAuth files, or full proxy logs.
