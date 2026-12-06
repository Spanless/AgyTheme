# Security Policy

## Supported Versions

Only the latest published release receives security fixes.

## Reporting a Vulnerability

Please do not open a public GitHub issue for security vulnerabilities.

Report privately via [GitHub Security Advisories](https://github.com/Spanless/AgyTheme/security/advisories/new) with reproduction steps and affected versions.

## Security Model & Known Boundaries

- **Local CDP debugging port**: AgyTheme injects UI patches into Google Antigravity through Electron's `--remote-debugging-port` interface. Enabling a local CDP debugging port allows any process running under the same OS user account to attach to and debug Antigravity windows.
  - Platform launchers (optional macOS `.app` via Studio `launchMode: "launcher"` or `install --with-launcher`, Windows `.lnk`, Linux `.desktop`) pass an ephemeral port (`--remote-debugging-port=0`). On macOS only, when `launchMode` is `"auto-relaunch"` (default) and Antigravity cold-starts without `--remote-debugging-port` (process uptime ≤ 30s, or ≤ 45s with `--updated`), no active conversation WAL writes are detected, and the circuit breaker (`agytheme-relaunch-guard.json`) is clear, AgyTheme performs a single guarded graceful `SIGTERM` relaunch via a detached `agytheme relaunch-host` helper (never `SIGKILL`, never delayed mid-session kills); users can switch to `"launcher"` or `"off"` anytime in Studio Settings (`launchMode`) or via legacy `modules.cdpAutoRelaunch: false`.
  - `agytheme install` configures default loopback fallback ports in `~/.antigravity/argv.json` (`9222` for stable) and `~/.antigravity-insiders/argv.json` (`9223` for insiders).
  - `agytheme uninstall` removes AgyTheme-managed launchers and cleans up AgyTheme's default `9222` / `9223` `remote-debugging-port` entries from `argv.json` while preserving comments, other keys, and custom user-configured ports.
- **Local stdio MCP App Studio (`agytheme mcp`)**:
  - AgyTheme Studio is served strictly over newline-delimited JSON-RPC 2.0 on local stdin/stdout managed by Antigravity via `<plugin>/mcp_config.json` (key `"studio"` under `mcpServers`, qualified by Antigravity as `"agytheme_studio"`), opening no listening network socket.
  - The Studio UI resource (`ui://agytheme/studio.html`, MIME `text/html;profile=mcp-app`) executes inside an opaque-origin MCP App sandbox iframe without cookies or `localStorage`, invoking only structured MCP tools (`open_studio` plus 10 app-only `studio_*` tools).
- **Loopback-only Sidecar HTTP & local clients**:
  - The Sidecar HTTP server serves only the `/` usage telemetry `AUX_PANE` page and 3 read-only `GET` endpoints (`/api/metrics`, `/api/metrics/stream`, `/api/themes/css`), binding exclusively to `127.0.0.1` on the host-assigned ephemeral port (`ANTIGRAVITY_SIDECAR_WEB_PORT`, refused if unset or `0`) and requiring the host-issued `ANTIGRAVITY_SIDECAR_UI_TOKEN` (verified with constant-time comparison).
  - Cookie authentication sets an `HttpOnly; SameSite=Strict` cookie (`agy_pane_token`); although all current Sidecar HTTP routes are read-only `GET`/`HEAD` endpoints, the server retains the custom `X-AgyTheme-UI: 1` header check on non-`GET`/`HEAD` cookie-authenticated requests as defense-in-depth. Requests may also present the token via the `x-sidecar-token` header (bootstrapped from a `no-store` HTML `<meta name="ag-ui-token">` tag when `SameSite=Strict` cookies are withheld in cross-site `plugin://` iframes) or an initial `?token=` query parameter (stripped immediately on load via `history.replaceState`).
  - HTML responses enforce a strict `Content-Security-Policy`, `Cache-Control: no-store`, and `X-Content-Type-Options: nosniff`.
  - CDP target discovery (`127.0.0.1`), CDP WebSocket (`ws://`), and Language Server ConnectRPC clients strictly require loopback hosts and reject URL credentials or non-loopback redirects.
- **Private runtime state & OS advisory locks**: Single-instance daemon locks (`agytheme-daemon-*.pid`), the cross-process update/rollback lock (`agytheme-update.lock`), and the macOS cold-start relaunch circuit breaker (`agytheme-relaunch-guard.json`) use OS-level advisory file locks (`LockFileEx` at high sentinel byte offset `0x7FFFFFFF` on Windows; `flock` on Unix, auto-released by the OS on process exit) stored in a per-user private runtime directory (`$XDG_RUNTIME_DIR/agytheme`, falling back to `~/.gemini/antigravity/agytheme/run`) with `0700` directory and `0600` file permissions, alongside `0600` sidecar logs (`~/.gemini/antigravity/agytheme/logs/sidecar.log`). `agytheme uninstall --purge` removes `agytheme-*` runtime files and the empty runtime directory via `purgeRuntimeFiles()`.
- **Updates & outbound network policy**:
  - `autoUpdate` defaults to `false`; when disabled, AgyTheme performs no background outbound network checks. When enabled (`true`), the sidecar checks GitHub Releases every 2 hours and applies updates automatically.
  - Both automatic and manual updates (`agytheme update` / Studio) restrict API, download, and redirect URLs to official GitHub HTTPS hosts (`api.github.com`, `github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com`, `github-releases.githubusercontent.com`), enforce size limits, and verify the archive's SHA-256 digest against `SHA256SUMS` using constant-time comparison before replacing the binary and plugin metadata.
- **High-privilege user extension boundaries & safe mode**:
  - `user/custom.js`: Executed inside the Antigravity renderer process by design when `modules.customJs` is enabled and the file is non-empty. Treat `user/` files as trusted code and avoid pasting untrusted scripts.
  - `allowedOrigins` in `user/config.json`: Overrides the default CDP injection target origin allowlist (`http(s)://127.0.0.1`, `http(s)://localhost`, `vscode-file://`, `plugin://swarm--`). Broadening `allowedOrigins` allows AgyTheme to inject scripts and styles into additional origins exposed on the local CDP port; leave unset or restrict strictly to trusted local origins.
  - **Safe mode**: Use `agytheme verify --safe-mode` (or `agytheme daemon --safe-mode`) as an emergency escape hatch to bypass all files under `user/` (`config.json`, `custom.css`, `custom.js`, `i18n.override.json`) and restore clean default behavior.
