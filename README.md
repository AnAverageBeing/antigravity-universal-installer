# antigravity-universal-installer

Detect the coding agents installed on this machine and wire up **Antigravity
(Google OAuth)** access for each of them.

Supported agents:

| Agent | Integration | What you get |
|---|---|---|
| **opencode** | Official `opencode-antigravity-auth` plugin | `google/antigravity-*` models inside opencode |
| **Kimi Code** | Local CLIProxyAPI bridge + provider entries | `antigravity/*` models in Kimi |
| **dsh** (DeepSeek Harness) | Local CLIProxyAPI bridge + pi-ai provider row | `antigravity` route in dsh |

The installer is a single dependency-free Node script. It detects what is
installed, installs only what is needed, backs up every file it edits, and
verifies the proxy before finishing.

> **Unofficial.** Antigravity's API is not a public API. Google may restrict
> accounts that use third-party clients. Antigravity rate limits and model
> availability depend on your Google plan.

## Requirements

- Node.js **20+**
- At least one of: `opencode`, `kimi` (Kimi Code), `dsh`
- A Google account with Antigravity / Gemini CLI access
- Network access for the first run (downloads the CLIProxyAPI release)

## Quick start

```bash
npx -y github:AnAverageBeing/antigravity-universal-installer
```

Or clone it:

```bash
git clone https://github.com/AnAverageBeing/antigravity-universal-installer.git
cd antigravity-universal-installer
node bin/antigravity-installer.mjs install
```

Preview without changing anything:

```bash
node bin/antigravity-installer.mjs install --dry-run
```

Then authenticate (opens your browser):

```bash
node bin/antigravity-installer.mjs login
node bin/antigravity-installer.mjs refresh-models
```

## What the installer does

### opencode

Runs:

```bash
opencode plugin -g opencode-antigravity-auth@2.1.2
```

This installs the upstream plugin into opencode's global config. Afterwards run:

```bash
opencode auth login google
```

and choose **Google OAuth (Antigravity)**.

### Kimi Code

1. Installs **CLIProxyAPI** (pinned release, SHA-256 verified) into
   `…/antigravity-installer/bin/`.
2. Writes a local proxy config with a generated API key and port `8317`.
3. Adds a managed block to `~/.kimi-code/config.toml`:

```toml
[providers.antigravity]
base_url = "http://127.0.0.1:8317/v1"
type = "openai"
api_key = "…"

[models."antigravity/gemini-helium"]
provider = "antigravity"
model = "gemini-helium"
max_context_size = 1048576
capabilities = ["tool_use", "thinking"]
```

Start a new Kimi session and pick an `antigravity/*` model.

### dsh (DeepSeek Harness)

Adds a provider row to both `web` and `headless` profiles:

```yaml
- insert:
    - id: llm-pi-ai-antigravity
      name: '@deepseek-ai/dsh-llm-pi-ai/provider'
      config:
        provider: antigravity
        apiKeyEnv: ANTIGRAVITY_API_KEY
        api: openai-completions
        baseURL: http://127.0.0.1:8317/v1
        models: [...]
```

The API key is written to `…/antigravity-installer/env.sh|env.ps1|env.txt`,
and a `dsh-antigravity` wrapper is generated:

```bash
…/antigravity-installer/dsh-antigravity
```

Use that wrapper, or paste the key into **dsh → Models → Antigravity** (the
credential store takes precedence over the environment).

## Commands

| Command | Purpose |
|---|---|
| `install` | Detect, install, configure, start (default) |
| `install --dry-run` | Print the plan, write nothing |
| `install --only opencode,kimi` | Restrict to some agents |
| `install --no-start` | Configure without starting the proxy |
| `install --login` | Install, then run the OAuth flow |
| `status [--json]` | Proxy, provider and model status |
| `start` / `stop` | Control the local proxy |
| `login` | Google OAuth, then refresh model lists |
| `refresh-models` | Re-read `/v1/models` and rewrite provider blocks |
| `uninstall [--purge]` | Remove managed blocks/plugin and stop the proxy |
| `verify-link [--open]` | Open Google's account-verification link |

Options: `--port <n>` (default 8317), `--proxy-version <v>` (default 8.2.0),
`--only <list>`.

## Where things live

| Platform | Data directory |
|---|---|
| Linux | `~/.config/antigravity-installer/` |
| macOS | `~/Library/Application Support/antigravity-installer/` |
| Windows | `%APPDATA%\antigravity-installer\` |

Files: `bin/cli-proxy-api`, `config.yaml`, `api-key` (0600), `auth/`, `proxy.log`,
`proxy.pid`, `env.sh|env.ps1|env.txt`, `dsh-antigravity`.

## Login and models

`login` runs CLIProxyAPI's Antigravity OAuth flow: it opens
`accounts.google.com`, waits on a loopback callback, and stores the credential
under the data directory's `auth/`. After login:

```bash
antigravity-installer refresh-models
```

fetches `http://127.0.0.1:8317/v1/models` and rewrites the Kimi and dsh model
lists. Until an account is authorized the list is empty, so the installer writes
a default set of known backend IDs (Gemini 4 Helium/Hydrogen/Neon/Carbon/Argon,
Gemini Helium tiers, Gemini 4 Hydrogen/Neon/Carbon, both Orchestrator routes,
Gemini 3.8 Flash, Claude Opus/Sonnet 5.5 High, Claude Opus 4.6 Thinking,
GPT-OSS 120B). Google's catalog changes; `refresh-models` is authoritative and
replaces these with whatever your account actually offers. Marketing names such
as "Orchestrator" are product features, not API model IDs, so they are not
written unless the account catalog reports them.

## Always-on proxy

On Linux with systemd, `install` writes and enables
`/etc/systemd/system/cliproxyapi.service` (or a user unit when not root) with
`Restart=always`, so the proxy survives crashes and starts at boot. `start`,
`stop` and `status` then delegate to systemd. Use `--no-service` to skip this.

The installer also starts the proxy detached when systemd is unavailable. To do
it manually, or on other platforms:

**Linux (systemd user unit)**

```ini
# ~/.config/systemd/user/cliproxyapi.service
[Unit]
Description=CLIProxyAPI (Antigravity bridge)
After=network-online.target

[Service]
ExecStart=%h/.config/antigravity-installer/bin/cli-proxy-api --config %h/.config/antigravity-installer/config.yaml
Restart=on-failure

[Install]
WantedBy=default.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now cliproxyapi.service
```

**macOS (launchd)**

```xml
<!-- ~/Library/LaunchAgents/io.antigravity.cliproxyapi.plist -->
<plist version="1.0"><dict>
  <key>Label</key><string>io.antigravity.cliproxyapi</string>
  <key>ProgramArguments</key><array>
    <string>/Users/you/Library/Application Support/antigravity-installer/bin/cli-proxy-api</string>
    <string>--config</string>
    <string>/Users/you/Library/Application Support/antigravity-installer/config.yaml</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict></plist>
```

```bash
launchctl load ~/Library/LaunchAgents/io.antigravity.cliproxyapi.plist
```

**Windows**

Create a shortcut to `%APPDATA%\antigravity-installer\bin\cli-proxy-api.exe`
with arguments `--config "%APPDATA%\antigravity-installer\config.yaml"` in
`shell:startup`, or register it with Task Scheduler at logon.

## Security

- API keys and OAuth tokens are written with mode `0600` and never printed.
- Downloads are checked against the release's `checksums.txt`.
- The proxy binds to `127.0.0.1` only.
- The installer backs up every config it edits
  (`*.antigravity-backup-<timestamp>`).
- It does not modify files outside the agent config paths listed above.

See [docs/SECURITY.md](docs/SECURITY.md).

## Uninstall

```bash
antigravity-installer uninstall          # removes managed config blocks, stops proxy
antigravity-installer uninstall --purge  # also deletes binary, tokens and key
```

opencode's plugin is removed from its generated `tui.json`; if you installed the
plugin manually, remove it with opencode's own tooling.

## Google account verification

A Google account can be gated with `403 VALIDATION_REQUIRED`
("Verify your account to continue"). The proxy redacts the verification link and
marks the account unavailable after the first failure, so use:

```bash
antigravity-installer verify-link --open
```

It calls Google directly with the stored token and opens the unredacted
verification URL. Complete the check, then retry a completion. If the token is
stale, run `login` again.

## dsh and the harness identity

Antigravity returns `429 RESOURCE_EXHAUSTED` when a system prompt says
"powered by DeepSeek Harness". The installer therefore adds a managed
`system-prompt` override to the dsh profiles:

```yaml
- id: system-prompt
  config:
    includeHarnessIdentity: false
    personaPrefix: "You are a coding agent powered by the {{model}} model."
```

The persona stays; only the fixed harness-name line is dropped. Without this,
dsh reaches the proxy but every request is rejected upstream.

## Troubleshooting

- **Port busy** — pass `--port 8318` and re-run; the Kimi/dsh blocks are updated.
- **No models after login** — run `login` again, then `refresh-models`; check
  `proxy.log` for upstream errors.
- **Kimi rejects the provider** — confirm `type = "openai"` and that the proxy is
  running (`status`).
- **dsh says MISSING_CREDENTIAL** — use `dsh-antigravity`, or store the key in
  dsh's Models page.
- **opencode plugin install fails** — opencode must be 1.18.29+.

## Development

```bash
npm test     # unit tests
npm run check
```

CI runs tests on Ubuntu, Windows and macOS with Node 20 and 22.

## License

MIT. CLIProxyAPI (MIT) and opencode-antigravity-auth (MIT) are separate
projects; this installer downloads/invokes them and does not vendor their code.
