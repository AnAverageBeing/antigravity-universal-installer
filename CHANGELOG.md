# Changelog

## [0.2.0] - 2027-01-02

### Added

- Linux systemd service (system or user unit) with `Restart=always` and
  boot enablement; `start`/`stop`/`status` delegate to systemd.
- `--no-service` opt-out.
- dsh profiles now set `includeHarnessIdentity: false`, working around the
  Antigravity 429 caused by the "DeepSeek Harness" system-prompt line.

## [0.1.2] - 2027-01-02

### Added

- `verify-link [--open]`: fetch and open Google's account-verification URL
  directly from the stored token, bypassing proxy redaction.

## [0.1.0] - 2027-01-02

### Added

- Detection for opencode, Kimi Code and dsh.
- opencode integration through `opencode-antigravity-auth`.
- CLIProxyAPI bridge with pinned, checksum-verified release download.
- Kimi provider/models block and dsh pi-ai provider row (web + headless).
- Credential env files and a `dsh-antigravity` wrapper.
- OAuth login, model discovery/refresh, start/stop/status, uninstall.
- Dry-run mode, config backups and marked-block edits.
- Unit tests and 3-OS CI.
