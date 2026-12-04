---
name: agytheme
description: Install, update, verify, configure, roll back, or uninstall AgyTheme (artistic light/dark theme packs with live WebGL2 scenes and left-sidebar AgyTheme Studio, Chinese UI, and live usage telemetry for Google Antigravity) on macOS, Windows, and Linux.
---

# AgyTheme

Single Go binary running as a Google Antigravity plugin sidecar (`sidecar.json`). Antigravity starts and stops it with the app; no extra runtime or system autostart entry is required.

## Rules

- Do not install Go, Node.js, Bun, or packages; do not clone or build from source.
- Do not copy binaries manually, modify `PATH`, or create aliases, shortcuts, login items, scheduled tasks, or system services.
- Do not edit Antigravity app files, `argv.json`, or settings manually; `install` patches `~/.antigravity*/argv.json` and platform CDP launchers automatically.
- Pass `--with-launcher` only if requested (macOS `~/Applications/Antigravity (AgyTheme).app`), `--sync-user` only to reset `<data>/user/` files to defaults, and `--only` / `--without` only for partial features.
- Download and extract release zips into a temporary directory and delete it after installation.
- Never run `relaunch --force` or kill Antigravity from inside an Antigravity session.

## 1. Install or upgrade

| System | Zip (`<os>`) | Binary (inside `agytheme/`) |
| :--- | :--- | :--- |
| macOS arm64 | `darwin` | `bin/agytheme-darwin-arm64` |
| macOS x86_64 | `darwin` | `bin/agytheme-darwin-amd64` |
| Windows x64 / arm64 | `windows` | `bin\agytheme-windows-amd64.exe` / `bin\agytheme-windows-arm64.exe` |
| Linux x86_64 / aarch64 | `linux` | `bin/agytheme-linux-amd64` / `bin/agytheme-linux-arm64` |

1. **Detect OS and arch**: determine `<os>` (`darwin` / `windows` / `linux`) and `<arch>` (`arm64` / `amd64`).
2. **Download and verify release zip** (default when no local `<zip>` is provided; if the user already provided a local `<zip>`, skip to step 3):
   - Query `https://api.github.com/repos/Spanless/AgyTheme/releases/latest` for `tag_name` (`v<ver>`, strip leading `v` for `<ver>`).
   - Download `https://github.com/Spanless/AgyTheme/releases/download/<tag>/AgyTheme-<ver>-<os>-universal.zip` and `https://github.com/Spanless/AgyTheme/releases/download/<tag>/SHA256SUMS` into a temporary directory (`$TMPDIR/agytheme-install` on macOS/Linux, `$env:TEMP\agytheme-install` on Windows).
   - Verify the zip's SHA-256 against `SHA256SUMS` before extracting; **abort if missing or mismatched**.
     - macOS / Linux:
       ```bash
       DIR="${TMPDIR:-/tmp}/agytheme-install"; rm -rf "$DIR" && mkdir -p "$DIR"
       TAG="$(curl -fsSL https://api.github.com/repos/Spanless/AgyTheme/releases/latest | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
       [ -n "$TAG" ] || { echo "Failed to resolve latest tag"; exit 1; }
       VER="${TAG#v}"; ZIP="AgyTheme-${VER}-<os>-universal.zip"
       curl -fsSL "https://github.com/Spanless/AgyTheme/releases/download/${TAG}/${ZIP}" -o "$DIR/$ZIP"
       curl -fsSL "https://github.com/Spanless/AgyTheme/releases/download/${TAG}/SHA256SUMS" -o "$DIR/SHA256SUMS"
       EXPECTED="$(awk -v f="$ZIP" '$2==f {print $1}' "$DIR/SHA256SUMS")"
       ACTUAL="$(if command -v sha256sum >/dev/null 2>&1; then sha256sum "$DIR/$ZIP"; else shasum -a 256 "$DIR/$ZIP"; fi | awk '{print $1}')"
       [ -n "$EXPECTED" ] && [ "$ACTUAL" = "$EXPECTED" ] || { echo "SHA256 mismatch"; exit 1; }
       ```
     - Windows (PowerShell):
       ```powershell
       $dir = Join-Path $env:TEMP 'agytheme-install'; Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue; New-Item -ItemType Directory -Path $dir | Out-Null
       $tag = (Invoke-RestMethod 'https://api.github.com/repos/Spanless/AgyTheme/releases/latest').tag_name
       $ver = $tag.TrimStart('v'); $zip = "AgyTheme-$ver-windows-universal.zip"
       Invoke-WebRequest "https://github.com/Spanless/AgyTheme/releases/download/$tag/$zip" -OutFile "$dir\$zip"
       Invoke-WebRequest "https://github.com/Spanless/AgyTheme/releases/download/$tag/SHA256SUMS" -OutFile "$dir\SHA256SUMS"
       $expected = ((Get-Content "$dir\SHA256SUMS") | Where-Object { $_ -match "\s+$([regex]::Escape($zip))$" } | Select-Object -First 1) -split '\s+' | Select-Object -First 1
       $actual = (Get-FileHash "$dir\$zip" -Algorithm SHA256).Hash.ToLower()
       if (-not $expected -or $actual -ne $expected.ToLower()) { throw 'SHA256 mismatch' }
       ```
3. **Extract the zip** into the temporary directory (use `"$DIR/$ZIP"` / `"$dir\$zip"` from step 2, or the local `<zip>` path):
   - macOS / Linux: `DIR="${TMPDIR:-/tmp}/agytheme-install"; mkdir -p "$DIR" && unzip -oq "<zip>" -d "$DIR"`
   - Windows: `$dir = Join-Path $env:TEMP 'agytheme-install'; Expand-Archive "<zip>" "$dir" -Force`
4. **Run install**:
   - macOS: `xattr -dr com.apple.quarantine "$DIR/agytheme" 2>/dev/null || true; chmod +x "$DIR/agytheme/<binary>" && "$DIR/agytheme/<binary>" install`
   - Linux: `chmod +x "$DIR/agytheme/<binary>" && "$DIR/agytheme/<binary>" install`
   - Windows: `& "$dir\agytheme\<binary>" install`
5. **Relay and clean up**: inspect the `[Install Complete]` JSON on stdout (`plugin.enabled`, `cdpStatus`, `activation`, `liveWindow`), relay the final stderr summary line to the user, and delete the temporary directory (`rm -rf "$DIR"` / `Remove-Item -Recurse -Force $dir`).

### In-place update

Let `AGY` be `~/.gemini/config/plugins/agytheme/bin/agytheme` (Windows: `%USERPROFILE%\.gemini\config\plugins\agytheme\bin\agytheme.exe`).

Re-running `install` with a newer zip upgrades in place, backs up the previous binary to `<binary>.prev`, and preserves `<data>/user/`. Existing installations can also update directly from GitHub Releases (verifies SHA-256 against `SHA256SUMS` over HTTPS, updates plugin metadata and `state.json`, and triggers sidecar hot-swap):

```bash
AGY update --check
AGY update
```

- `update --check` prints JSON (`currentVersion`, `latestVersion`, `updateAvailable`, `status`: `up_to_date` | `update_available` | `no_release` | `error`, `releaseNote`, `releaseUrl`, `assetName`, `checkedAt`) and exits non-zero on `error`.
- `update` prints status JSON (`phase`: `idle` | `done` | `error`, `percent`, `currentVersion`, `latestVersion`, `updateAvailable`, `message`, `error`).
- Updates can also be triggered from **AgyTheme Studio → 设置**, or run silently in the background every 2 h when `autoUpdate` is `true`.

### Activation (`activation.status` / `activation.reason`)

- `not_needed` (`reason` = `cdpStatus`: `ready`, `app_not_running`, or `stale_port_file`) / `relaunched` (`relaunched: true`): active immediately (or on next launch if Antigravity is closed).
- `scheduled`: writes `<data>/pending-activation.json` (6 h TTL) and restarts Antigravity automatically after ~30 s without conversation WAL writes (minimum 20 s after install; immediate once idle for `cold-start-active-wal`). Trigger reasons:
  - `installer_inside_antigravity`: `install` ran inside an Antigravity process tree.
  - `active_conversation`: a conversation WAL was modified within the last 15 s.
  - `cold-start-active-wal`: a cold-start sidecar auto-relaunch deferred for an active conversation WAL.
  Never run `relaunch --force` or kill Antigravity from inside Antigravity.
- `disabled` (`no_relaunch_flag`) / `relaunch_failed`: ask the user to quit and reopen Antigravity manually, or run `AGY relaunch` from an external terminal when idle.
- If `plugin.enabled` is `false`, instruct the user to enable AgyTheme in Antigravity plugin settings or run `agy plugin enable agytheme`.

### CLI reference

`--plugins-dir <dir>` overrides `AGYTHEME_PLUGINS_DIR` for any subcommand.

| Command | Flags | Purpose |
| :--- | :--- | :--- |
| `install` | `[--channel auto\|stable\|insiders]` `[--preset light\|dark]` `[--only theme,i18n,metrics,fixes]` `[--without <list>]` `[--with-launcher]` `[--sync-user]` `[--no-relaunch]` `[--target-dir <dir>]` `[--plugins-dir <dir>]` | Install or upgrade plugin, sidecar, user config, and CDP opt-in (`--features`/`--skip` alias `--only`/`--without`; no `--theme` flag—set `theme` in `config.json` or Studio) |
| `doctor` | `[--channel auto\|stable\|insiders]` `[--target-dir <dir>]` `[--plugins-dir <dir>]` | Emit JSON diagnostic report |
| `verify` | `[--safe-mode]` `[--channel auto\|stable\|insiders]` `[--target-dir <dir>]` | Run one-shot injection and verify live window (exits `1` if `ok !== true`; `--safe-mode` ignores `<data>/user/`) |
| `update` | `[--check]` `[--target-dir <dir>]` `[--plugins-dir <dir>]` | Check or apply latest GitHub Release with SHA-256 verification and sidecar hot-swap |
| `relaunch` | `[--channel auto\|stable\|insiders]` `[--force]` `[--target-dir <dir>]` | Restart Antigravity with `--remote-debugging-port=0` and inject (exits `2` if WAL updated in last 15 s without `--force`) |
| `rollback` | `[--target-dir <dir>]` `[--plugins-dir <dir>]` | Swap `<binary>` and `<binary>.prev`, rewrite `sidecar.json`, and re-inject (run again to revert) |
| `uninstall` | `[--purge]` `[--target-dir <dir>]` `[--plugins-dir <dir>]` | Stop sidecar, restore original UI, remove launchers and plugin (`--purge` also deletes `<data>`) |
| `version` | (aliases `--version`, `-v`) | Print binary version |

`sidecar` is launched automatically by Antigravity from `sidecar.json`; do not invoke it manually.

## 2. Paths

| Item | Path |
| :--- | :--- |
| Plugin dir | `~/.gemini/config/plugins/agytheme` (`AGYTHEME_PLUGINS_DIR` / `--plugins-dir`) |
| Binary | `<plugin>/bin/agytheme` (Windows: `agytheme.exe`); rollback backup `<binary>.prev` |
| Plugin metadata | `<plugin>/plugin.json`, `<plugin>/skills/agytheme/SKILL.md` |
| Sidecar manifest | `<plugin>/sidecars/agytheme/sidecar.json` |
| Data dir | `~/.gemini/antigravity/agytheme` (`--target-dir`) |
| User config | `<data>/user/config.json`, `custom.css`, `custom.js`, `i18n.override.json` |
| Installed state | `<data>/state.json` (`version`, `prevVersion`, optional `features`) |
| Sidecar log | `<data>/logs/sidecar.log` (auto-trimmed at 256 KB to 64 KB) |
| Pending restart | `<data>/pending-activation.json` |

Plugin CLI: `agy plugin list`, `agy plugin enable agytheme`, `agy plugin disable agytheme`.

## 3. Verify

Run `AGY doctor` and check the JSON fields:

- `ok === true`: healthy (`antigravity.cdpStatus === "missing_opt_in_flag"` with `install.pendingActivation === true` means idle restart is pending; `"app_not_running"` means Antigravity is closed).
- `install`: `binaryInstalled === true`, `sidecarConfigured === true`, `plugin.enabled === true`, and `sidecarPid` is non-null while Antigravity is running (`rollbackAvailable` indicates `<binary>.prev` exists).
- `liveWindow`: `reachable === true`, `state.hasStyle === true`, and `state.bodyReady === true`;
  - with `i18n`: `state.dictCount >= 2500` (v0.3.0 ships 3,898 entries);
  - with `metrics` in an active conversation: `state.pillMounted === true`.
- Other `liveWindow.state` fields: `version`, `hasUserStyle`, `preset`, `themeMode`, `pageType`, `protoSafe`, `modules`, `pillText`.

Run `AGY verify` for a single one-shot injection check (`ok`, `version`, `themeStyle`, `cdpStatus`, `remediation`, `safeMode`, `channel`, `live`). Use `AGY verify --safe-mode` to isolate issues caused by `<data>/user/` files.

## 4. Features, Studio, and config

| Feature | `modules.*` keys | Scope |
| :--- | :--- | :--- |
| `theme` | `modules.theme` | 4 theme packs (`washi`, `eclipse`, `monolith`, `classic`), live WebGL2 home scenes, custom icons, and left-sidebar **AgyTheme Studio** |
| `i18n` | `modules.i18n` | Chinese UI strings (3,898 entries; model and effort names stay English) |
| `metrics` | `modules.metrics` | Input status bar and native side pane (`用量统计`, `Alt+Shift+M`) |
| `fixes` | `modules.deadlockHealer`, `modules.zoomShortcuts` | Settings modal deadlock fix and `Cmd/Ctrl + -/=/0` zoom |

### Theme packs & AgyTheme Studio

- `washi` (`宣墨`, default): dark ink-gold scroll / light 「穿云」 ink mountains & drifting calligraphy (live WebGL2), custom icons.
- `eclipse` (`星空`): pure-black deep space / snow-white light base with solar-eclipse starfield (live WebGL2), custom icons.
- `monolith` (`印象厚涂`): sunlit garden light / jewel-tone night impasto canvas (live WebGL2), custom icons.
- `classic` (`原生纯净`, fallback): neutral native refinement with single-slab composer island (no live WebGL2 scene or custom icons).

Open **AgyTheme Studio** from the left sidebar (`AgyTheme`, requires `modules.theme: true`) to switch theme packs live (**主题** tab) or manage settings, `dynamicBackground`, module toggles, `autoUpdate`, updates, rollback, and CDP connection status (**设置** tab). The `用量统计` side pane displays usage telemetry only.

### `<data>/user/config.json`

Hot-reloads every ~2.5 s (immediately when saved via Studio; `telemetryLayout`, `telemetryCacheMode`, and `dynamicBackground` patch live without full bundle re-injection):

- `enabled`: `true` (default) | `false` (cleanly unmounts injected UI)
- `channel`: `"auto"` (default) | `"stable"` | `"insiders"`
- `theme`: `"washi"` (default) | `"eclipse"` | `"monolith"` | `"classic"` (unknown falls back to `"classic"`)
- `preset`: `"light"` (default) | `"dark"` (initial fallback flavor; active light/dark mode follows Antigravity appearance)
- `dynamicBackground`: `true` (default when omitted) | `false` (live WebGL2 home scene toggle)
- `telemetryLayout`: `"compact"` (default) | `"detailed"`
- `telemetryCacheMode`: `"session"` (installed default) | `"step"`
- `autoUpdate`: `false` (default) | `true` (silent background update check every 2 h)
- `contextLimit`: `"auto"` (default; fallback `256000` via `fallbackContextLimit`) | positive number
- `modules` (all boolean, default `true` unless excluded at install):
  - `theme`, `i18n`, `metrics`, `deadlockHealer`, `zoomShortcuts` (inactive when `deadlockHealer` is `false`), `cdpAutoRelaunch`, `customCss`, `customJs`
- `themeVars`: `{ "--<css-var>": "<value>" }` (`--ag-*` global, `--ag-dark-*` dark mode, other `--*` light mode)

## 5. Roll back and uninstall

```bash
AGY rollback
AGY uninstall [--purge]
```

`rollback` swaps `<binary>` with `<binary>.prev`, rewrites `sidecar.json`, and re-injects (run again to revert). `uninstall` stops the sidecar, removes CDP launchers, restores the original UI while keeping `<data>/user/config.json`, and removes the plugin; `--purge` also deletes `<data>`.
