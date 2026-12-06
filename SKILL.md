---
name: agytheme
description: Install, update, verify, configure, customize (CSS/JS/i18n/themeVars), modify or author palette.json theme packs, troubleshoot, roll back, or uninstall AgyTheme (artistic light/dark theme packs with Worker OffscreenCanvas WebGL2 scenes, official MCP App AgyTheme Studio, Chinese UI, and live usage telemetry for Google Antigravity) on macOS, Windows, and Linux.
---

# AgyTheme

Single Go binary running as a Google Antigravity plugin sidecar (`sidecar.json`) and stdio MCP App server (`mcp_config.json`). Antigravity starts and stops both with the app; no external runtime or system autostart entry is required.

Let `AGY` denote the installed binary path:
- macOS / Linux: `~/.gemini/config/plugins/agytheme/bin/agytheme`
- Windows: `%USERPROFILE%\.gemini\config\plugins\agytheme\bin\agytheme.exe`

## Reference guides

Load the relevant guide when the user's request goes beyond standard installation, updates, or basic configuration:

| User intent | Guide |
| :--- | :--- |
| Customize `user/config.json`, `themeVars`, `custom.css`, `custom.js`, or `i18n.override.json` (zero-compile) | [references/customization.md](references/customization.md) |
| Modify built-in themes (`washi`, `eclipse`, `monolith`, `classic`) or author a new `palette.json` theme pack from source | [references/theme-authoring.md](references/theme-authoring.md) |
| Troubleshoot failures, inspect full cross-platform paths, env vars, MCP App / Sidecar / ConnectRPC APIs, or security boundaries | [references/troubleshooting.md](references/troubleshooting.md) |

## Rules

- **Standard operations (install, update, configure, user-layer customization)**: Use prebuilt release zips only. Do not install Go, Node.js, or Bun, and do not clone or build from source.
- **Source theme authoring exception**: Built-in themes are compiled into the binary (`//go:embed core`). Only when the user explicitly asks to modify built-in theme source or create a new theme pack, follow [references/theme-authoring.md](references/theme-authoring.md) to edit, test, rebuild, and reinstall.
- Do not copy binaries manually, modify `PATH`, or create aliases, shortcuts, login items, scheduled tasks, or system services.
- Do not manually edit Antigravity app files, `argv.json`, or settings; `install` patches `~/.antigravity*/argv.json` and platform CDP launchers automatically.
- Pass `--with-launcher` only if requested (macOS `~/Applications/Antigravity (AgyTheme).app`), `--sync-user` only to reset `<data>/user/` files to defaults, and `--only` / `--without` only for partial features.
- Extract release zips in a temporary directory and delete it after installation.
- Never kill Antigravity from inside an Antigravity session.

## 1. Install or upgrade

| Platform | Arch (`<arch>`) | Release zip | Binary inside `agytheme/` |
| :--- | :--- | :--- | :--- |
| macOS | `arm64` / `amd64` | `AgyTheme-<ver>-darwin-universal.zip` | `bin/agytheme-darwin-<arch>` |
| Windows | `amd64` / `arm64` | `AgyTheme-<ver>-windows-universal.zip` | `bin\agytheme-windows-<arch>.exe` |
| Linux | `amd64` / `arm64` | `AgyTheme-<ver>-linux-universal.zip` | `bin/agytheme-linux-<arch>` |
| All platforms | all above | `AgyTheme-<ver>-all-platforms.zip` | `bin/agytheme-<os>-<arch>[.exe]` |

1. **Detect OS and arch**: resolve `<os>` (`darwin` / `windows` / `linux`) and `<arch>` (`arm64` on Apple Silicon / aarch64, `amd64` on x86_64 / x64).
2. **Download and verify release zip** (skip to step 3 if the user supplied a local zip file; set `ZIP_PATH` on macOS/Linux or `$zipPath` on Windows to that file):
   - Query `https://api.github.com/repos/Spanless/AgyTheme/releases/latest` for `tag_name`.
   - Download `AgyTheme-<ver>-<os>-universal.zip` and `SHA256SUMS` into a temporary directory and **abort if SHA-256 is missing or mismatched**:
     - macOS / Linux:
       ```bash
       DIR="${TMPDIR:-/tmp}/agytheme-install"; rm -rf "$DIR" && mkdir -p "$DIR"
       TAG="$(curl -fsSL https://api.github.com/repos/Spanless/AgyTheme/releases/latest | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
       [ -n "$TAG" ] || { echo "Failed to resolve latest tag"; exit 1; }
       VER="${TAG#v}"; ZIP="AgyTheme-${VER}-<os>-universal.zip"; ZIP_PATH="$DIR/$ZIP"
       curl -fsSL "https://github.com/Spanless/AgyTheme/releases/download/${TAG}/${ZIP}" -o "$ZIP_PATH"
       curl -fsSL "https://github.com/Spanless/AgyTheme/releases/download/${TAG}/SHA256SUMS" -o "$DIR/SHA256SUMS"
       EXPECTED="$(awk -v f="$ZIP" '$2==f {print $1}' "$DIR/SHA256SUMS")"
       ACTUAL="$(if command -v sha256sum >/dev/null 2>&1; then sha256sum "$ZIP_PATH"; else shasum -a 256 "$ZIP_PATH"; fi | awk '{print $1}')"
       [ -n "$EXPECTED" ] && [ "$ACTUAL" = "$EXPECTED" ] || { echo "SHA256 mismatch"; exit 1; }
       ```
     - Windows (PowerShell):
       ```powershell
       $dir = Join-Path $env:TEMP 'agytheme-install'; Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue; New-Item -ItemType Directory -Path $dir | Out-Null
       $tag = (Invoke-RestMethod 'https://api.github.com/repos/Spanless/AgyTheme/releases/latest').tag_name
       $ver = $tag.TrimStart('v'); $zip = "AgyTheme-$ver-windows-universal.zip"; $zipPath = Join-Path $dir $zip
       Invoke-WebRequest "https://github.com/Spanless/AgyTheme/releases/download/$tag/$zip" -OutFile $zipPath
       Invoke-WebRequest "https://github.com/Spanless/AgyTheme/releases/download/$tag/SHA256SUMS" -OutFile "$dir\SHA256SUMS"
       $expected = ((Get-Content "$dir\SHA256SUMS") | Where-Object { $_ -match "\s+$([regex]::Escape($zip))$" } | Select-Object -First 1) -split '\s+' | Select-Object -First 1
       $actual = (Get-FileHash $zipPath -Algorithm SHA256).Hash.ToLower()
       if (-not $expected -or $actual -ne $expected.ToLower()) { throw 'SHA256 mismatch' }
       ```
3. **Extract into the temp directory**:
   - macOS / Linux: `DIR="${TMPDIR:-/tmp}/agytheme-install"; mkdir -p "$DIR" && unzip -oq "$ZIP_PATH" -d "$DIR"`
   - Windows: `$dir = Join-Path $env:TEMP 'agytheme-install'; New-Item -ItemType Directory -Force -Path $dir | Out-Null; Expand-Archive $zipPath $dir -Force`
4. **Run install**:
   - macOS: `xattr -dr com.apple.quarantine "$DIR/agytheme" 2>/dev/null || true; chmod +x "$DIR/agytheme/bin/agytheme-darwin-<arch>" && "$DIR/agytheme/bin/agytheme-darwin-<arch>" install`
   - Linux: `chmod +x "$DIR/agytheme/bin/agytheme-linux-<arch>" && "$DIR/agytheme/bin/agytheme-linux-<arch>" install`
   - Windows: `& "$dir\agytheme\bin\agytheme-windows-<arch>.exe" install`
5. **Relay and clean up**: inspect `[Install Complete]` JSON on stdout (`plugin.enabled`, `mcpFile`, `cdpStatus`, `liveWindow`), relay the final stderr summary line to the user, and delete the temporary directory (`rm -rf "$DIR"` / `Remove-Item -Recurse -Force $dir`).

## 2. In-place update

Re-running `install` with a newer zip upgrades in place, backs up the previous binary to `<binary>.prev`, rewrites `sidecar.json` + `mcp_config.json`, calls `RefreshMcpServers`, and preserves `<data>/user/`. Existing installations can also self-update over HTTPS with `SHA256SUMS` verification, updating plugin metadata (including `skills/agytheme/references/*.md`), `state.json`, `mcp_config.json`, calling `RefreshMcpServers`, and triggering a sidecar hot-swap:

```bash
AGY update --check
AGY update
```

- `update --check` prints JSON (`currentVersion`, `latestVersion`, `updateAvailable`, `status`: `up_to_date` | `update_available` | `no_release` | `error`, `releaseNote`, `releaseUrl`, `assetName`, `checkedAt`) and exits `1` on `error`.
- `update` prints status JSON (`phase`: `idle` | `done` | `error`, `percent`, `currentVersion`, `latestVersion`, `updateAvailable`, `message`, `error`); on failure, the JSON is written to **stderr** with exit code `1`.
- Updates can also be triggered manually in **AgyTheme Studio → 设置**. Background polling is controlled by `autoUpdate` in `<data>/user/config.json`: default `false` (no outbound GitHub requests); when `true`, the sidecar checks every 2 hours and hot-swaps automatically.

## 3. Activation

Inspect `cdpStatus` and `liveWindow.reachable` in `[Install Complete]`:

- `cdpStatus === "ready"` / `liveWindow.reachable === true`: active immediately.
- Otherwise: ask the user to manually quit and reopen Antigravity once so the debugging port activates (Windows/Linux launch via patched shortcuts; macOS supports three modes in **AgyTheme Studio → 设置 → 启动方式** via `launchMode`: `"auto-relaunch"` default guarded cold-start relaunch, `"launcher"` dedicated `Antigravity (AgyTheme).app` with Finder reveal, or `"off"` manual launch).
- If `plugin.enabled` is `false`, have the user enable AgyTheme in Antigravity plugin settings or run `agy plugin enable agytheme`.

## 4. Verify

Run `AGY doctor` and inspect the JSON report:

- `ok`: equals `binaryInstalled && sidecarConfigured && plugin.enabled`.
- `antigravity.cdpStatus`: `"ready"` when live CDP is reachable, `"stale_port_file"` if `DevToolsActivePort` exists without a live listener, or `"not_connected"` otherwise.
- `install`: `binaryInstalled === true`, `sidecarConfigured === true`, `mcpConfigured === true` (with `install.mcpFile` pointing to `<plugin>/mcp_config.json`), `plugin.enabled === true`, `sidecarPid` non-null while Antigravity is running, and `rollbackAvailable` indicates `<binary>.prev` exists.
- `liveWindow`: `reachable === true`, `state.hasStyle === true` (`window.__ag_style_ready === true` via `adoptedStyleSheets` or fallback `<style>`), `state.bodyReady === true`;
  - with `i18n`: `state.dictCount >= 2500` (ships 3,800+ UI strings);
  - with `metrics` in an active conversation: `state.pillMounted === true`.
- Full `liveWindow.state` fields: `version`, `bodyReady`, `hasStyle`, `hasUserStyle`, `theme`, `preset`, `themeMode`, `dynamicBackground`, `hookStatus` (`mounted` | `none` | `failed`), `hookError`, `sceneStatus`, `pageType`, `dictCount`, `protoSafe`, `modules`, `pillMounted`, `pillText`.

Run `AGY verify` for a one-shot injection check (exits `1` unless `ok === true`). Run `AGY verify --safe-mode` to bypass `<data>/user/` files and isolate user-config or custom CSS/JS regressions.

## 5. Features, Studio, and configuration

| Feature | `modules.*` keys | Scope |
| :--- | :--- | :--- |
| `theme` | `modules.theme` | 4 `palette.json` SSOT theme packs (`washi` default, `eclipse`, `monolith`, `classic` fallback), Token-First 5-surface styling, Worker `OffscreenCanvas` WebGL2 live scenes, dual-tone `mask-image` icons |
| `i18n` | `modules.i18n` | Chinese UI localization (3,800+ UI strings; model and effort names stay English) |
| `metrics` | `modules.metrics` | Composer status bar (hover waterfall, click to toggle/pin detail card) and native `用量统计` sidecar `AUX_PANE` (opened from Antigravity's native side-pane `+` / tab menu) |
| `fixes` | `modules.zoomShortcuts` | `Cmd/Ctrl + -/=/0` zoom shortcuts (grouped under `--only`/`--without fixes` at install) |

- **AgyTheme Studio** (official Antigravity MCP App `global` sidebar entry `AgyTheme`, registered in `mcp_config.json` and served by `agytheme mcp` at `ui://agytheme/studio.html`): works independently even without CDP or when `modules.theme` is toggled off; refreshed on `install` / `update` / `rollback` via Language Server ConnectRPC `RefreshMcpServers`. Switch themes live (**主题**) or manage telemetry layout (`compact` / `detailed`), cache hit mode (`session` = full session, default; `step` = single LLM call), `dynamicBackground` (`false` pauses the live WebGL2 home canvas while keeping static `--ag-scene-art` shell/sidebar artwork), all **6** module switches (`theme`, `i18n`, `metrics`, `zoomShortcuts`, `customCss`, `customJs`), `autoUpdate`, macOS `launchMode` (`auto-relaunch` / `launcher` + Finder reveal / `off`), manual update/rollback, CDP doctor check, and **配置目录 → 打开** (**设置**).
- **Hot reload**: native OS filesystem watcher on `<data>/user/` (~30 ms debounce) plus fallback polling (2.5 s detached / 12.5 s attached); Studio saves apply immediately. Four keys (`theme`, `telemetryLayout`, `telemetryCacheMode`, `dynamicBackground`) patch live without full bundle re-injection.
- **`themeVars` & user files**: in `<data>/user/config.json`, `themeVars` injects `--ag-dark-*` keys in dark mode only and all other `--*` keys globally across both light and dark modes (`--ag-chat-font-size` also toggles `data-ag-custom-font-size`; `--ag-icon-accent` tints all dual-tone mask icons). For per-mode/per-theme overrides, custom CSS/JS, or `i18n.override.json`, see [references/customization.md](references/customization.md).

## 6. CLI reference

Place `--plugins-dir <dir>` **after** the subcommand (`resolveSubcommand` treats a leading flag other than `--version`/`-v` as invalid).

| Subcommand | Flags | Purpose |
| :--- | :--- | :--- |
| `install` | `[--channel auto\|stable\|insiders]` `[--preset light\|dark]` `[--only <list>]` `[--without <list>]` `[--with-launcher]` `[--sync-user]` `[--target-dir <dir>]` `[--plugins-dir <dir>]` | Install or upgrade plugin, `sidecar.json`, `mcp_config.json` (+ `RefreshMcpServers`), user files, and CDP opt-in (`--features`/`--skip` alias `--only`/`--without`) |
| `doctor` | `[--channel auto\|stable\|insiders]` `[--target-dir <dir>]` `[--plugins-dir <dir>]` | Emit JSON diagnostic report (including `install.mcpConfigured` / `install.mcpFile`) |
| `verify` | `[--safe-mode]` `[--channel auto\|stable\|insiders]` `[--target-dir <dir>]` `[--plugins-dir <dir>]` | One-shot injection check (exits `1` if `ok !== true`) |
| `update` | `[--check]` `[--target-dir <dir>]` `[--plugins-dir <dir>]` | Check or apply latest GitHub Release (updates `mcp_config.json` and calls `RefreshMcpServers`) |
| `rollback` | `[--target-dir <dir>]` `[--plugins-dir <dir>]` | Swap `<binary>` ↔ `<binary>.prev`, sync `state.json` + plugin metadata/Skill, rewrite `sidecar.json` + `mcp_config.json` (+ `RefreshMcpServers`), and re-inject (run again to revert) |
| `uninstall` | `[--purge]` `[--target-dir <dir>]` `[--plugins-dir <dir>]` | Stop sidecar, remove `mcp_config.json`, CDP launchers, and AgyTheme default `argv.json` ports (`9222`/`9223`, preserving custom ports), restore UI, remove plugin |
| `version` | Aliases `--version`, `-v` | Print binary version |

- `sidecar` (from `sidecar.json`) and `mcp` (`agytheme mcp [--root <dir>] [--core-dir <dir>]`, from `mcp_config.json`) are managed automatically by Antigravity; do not run them manually.
- Source development helpers: `daemon --core-dir ./core` (live preview), `stage-plugin [--out] <dir> [--os <darwin|linux|windows>]` (stage static plugin metadata; `mcp_config.json` and `sidecar.json` are managed by Go during `install`/`update`/`rollback`), `bundle [--json]` (inspect compiled bundle); see [references/theme-authoring.md](references/theme-authoring.md).

## 7. Paths, rollback, and uninstall

- **Plugin dir**: `~/.gemini/config/plugins/agytheme` (`AGYTHEME_PLUGINS_DIR` / `--plugins-dir`) — holds `bin/`, `plugin.json`, `mcp_config.json`, `skills/agytheme/`, `sidecars/agytheme/sidecar.json`. Plugin CLI: `agy plugin list | enable agytheme | disable agytheme`.
- **Data dir**: `~/.gemini/antigravity/agytheme` (`--target-dir`) — holds `user/{config.json,custom.css,custom.js,i18n.override.json}`, `state.json`, `logs/sidecar.log`.
- **Rollback**: run `AGY rollback` (or **Studio → 设置**) to swap `<binary>` with `<binary>.prev`, swap `version`/`prevVersion` in `state.json`, rewrite `sidecar.json` and `mcp_config.json`, call `RefreshMcpServers`, and resync plugin metadata and Skill via the restored binary.
- **Uninstall**: run `AGY uninstall` to keep the entire `<data>` directory (including `user/`), or `AGY uninstall --purge` to delete `<data>` and clear `RuntimeDir()` lock files as well.

## 8. Security

- **MCP App Studio** (`agytheme mcp`) communicates strictly over local stdio JSON-RPC managed by Antigravity (no listening socket; opaque-origin iframe with no cookies or storage).
- **Sidecar Web UI** (`/` Telemetry `AUX_PANE`) binds strictly to `127.0.0.1` with constant-time token/Cookie authentication and strict CSP.
- `install` enables local CDP (`--remote-debugging-port=0` on launchers; default `9222`/`9223` in `argv.json`); `uninstall` strips AgyTheme's default ports.
- `autoUpdate` defaults to `false` (no background network calls); updates only download from official GitHub Releases over HTTPS with SHA-256 verification.
- `user/custom.js` runs with full workbench privileges (`new Function`); use `AGY verify --safe-mode` to recover. Full details: [references/troubleshooting.md](references/troubleshooting.md).
