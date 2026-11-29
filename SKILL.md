---
name: agytheme
description: Install, update, verify, configure, roll back, or uninstall AgyTheme (light/dark themes, Chinese UI, and live usage telemetry for Google Antigravity) on macOS, Windows, and Linux.
---

# AgyTheme

Single Go binary running as a Google Antigravity plugin sidecar. Antigravity starts and stops it with the app; no extra runtime or system autostart entry is required.

## Rules

- Do not install Go, Node.js, Bun, or packages; do not clone or build from source.
- Do not copy binaries manually, modify `PATH`, or create aliases, shortcuts, login items, scheduled tasks, or system services.
- Do not edit Antigravity app files, `argv.json`, or settings manually.
- Pass `--with-launcher` only if requested (macOS Dock launcher), `--sync-user` only to reset user settings, and `--only` / `--without` for partial features.
- Download and extract release zips into a temporary directory and delete it after installation.

## 1. Install or upgrade

| System | Zip (`<os>`) | Binary |
| :--- | :--- | :--- |
| macOS arm64 | `darwin` | `bin/agytheme-darwin-arm64` |
| macOS x86_64 | `darwin` | `bin/agytheme-darwin-amd64` |
| Windows x64 / arm64 | `windows` | `bin\agytheme-windows-amd64.exe` / `bin\agytheme-windows-arm64.exe` |
| Linux x86_64 / aarch64 | `linux` | `bin/agytheme-linux-amd64` / `bin/agytheme-linux-arm64` |

1. **Detect OS and arch**: determine `<os>` (`darwin` / `windows` / `linux`) and `<arch>` (`arm64` / `amd64`).
2. **Download and verify release zip** (default when no local `<zip>` is provided; if the user already provided a local `<zip>`, use it directly and jump to step 3):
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
3. **Extract the zip** into the temporary directory (`$TMPDIR/agytheme-install` / `$env:TEMP\agytheme-install`):
   - macOS / Linux: `DIR="${TMPDIR:-/tmp}/agytheme-install"; mkdir -p "$DIR" && unzip -oq <zip> -d "$DIR"`
   - Windows: `$dir = Join-Path $env:TEMP 'agytheme-install'; Expand-Archive <zip> "$dir" -Force`
4. **Run install**:
   - macOS: `xattr -dr com.apple.quarantine "$DIR/agytheme" 2>/dev/null || true; chmod +x "$DIR/agytheme/<binary>" && "$DIR/agytheme/<binary>" install`
   - Linux: `chmod +x "$DIR/agytheme/<binary>" && "$DIR/agytheme/<binary>" install`
   - Windows: `& "$dir\agytheme\<binary>" install`
5. **Relay and clean up**: relay the final stderr summary line to the user and remove the temporary directory (`rm -rf "$DIR"` / `Remove-Item -Recurse -Force $dir`).

Re-running `install` with a newer zip upgrades in place and preserves `user/`. Existing installations can also update directly from GitHub Releases (with SHA-256 verification against `SHA256SUMS` and automatic sidecar hot-swap):

```bash
AGY update --check
AGY update
```

**Activation (`activation` field):**

- `not_needed` / `relaunched`: active immediately.
- `scheduled`: restarts automatically after ~30 seconds of idle time when triggered inside Antigravity (`installer_inside_antigravity`), during an active conversation (`active_conversation`), or when a cold-start relaunch defers for an active conversation WAL (`cold-start-active-wal`). Never run `relaunch --force` or kill Antigravity from inside Antigravity.
- `disabled` / `relaunch_failed`: ask the user to restart Antigravity manually.

**Flags:**

- `--only theme,i18n,metrics,fixes` / `--without <list>`
- `--preset light|dark` (initial fallback flavor; active theme follows Antigravity appearance)
- `--sync-user`
- `--channel auto|stable|insiders`
- `--no-relaunch`
- `--with-launcher` (macOS)
- `--target-dir <dir>` / `--plugins-dir <dir>`

## 2. Paths

| Item | Path |
| :--- | :--- |
| Plugin dir | `~/.gemini/config/plugins/agytheme` |
| Binary | `<plugin>/bin/agytheme` (`.exe`); rollback copy `agytheme.prev` |
| Sidecar manifest | `<plugin>/sidecars/agytheme/sidecar.json` |
| Data dir | `~/.gemini/antigravity/agytheme` |
| User config | `<data>/user/config.json`, `custom.css`, `custom.js`, `i18n.override.json` |
| Installed features | `<data>/state.json` |
| Log | `<data>/logs/sidecar.log` |
| Pending restart | `<data>/pending-activation.json` |

Plugin CLI: `agy plugin list`, `agy plugin disable agytheme`, `agy plugin enable agytheme`.

## 3. Verify

Let `AGY` be `~/.gemini/config/plugins/agytheme/bin/agytheme` (Windows: `%USERPROFILE%\.gemini\config\plugins\agytheme\bin\agytheme.exe`).

Run `AGY doctor`:

- `ok === true` (`antigravity.cdpStatus === "missing_opt_in_flag"` with `install.pendingActivation === true` means restart is pending).
- `install.binaryInstalled`, `install.sidecarConfigured`, `install.plugin.enabled` are `true`, and `install.sidecarPid` is present while Antigravity is running.
- `liveWindow.reachable` and `liveWindow.state.hasStyle` are `true`; with `i18n`, `dictCount >= 2500`; with `metrics` in an active chat, `pillMounted === true`.

`AGY verify` runs a single injection check. `AGY verify --safe-mode` ignores `user/`.

## 4. Features and config

| Feature | Config keys | Scope |
| :--- | :--- | :--- |
| `theme` | `modules.theme` | Light and dark themes following Antigravity appearance |
| `i18n` | `modules.i18n` | Chinese UI strings (model and effort names stay English) |
| `metrics` | `modules.metrics` | Input status bar and native side pane (`用量统计`, `Alt+Shift+M`) |
| `fixes` | `modules.deadlockHealer`, `modules.zoomShortcuts` | Settings modal fix and `Cmd/Ctrl + -/=/0` zoom |

`<data>/user/config.json` hot-reloads in ~2.5 s:

- `enabled`: `true` | `false`
- `channel`: `"auto"` | `"stable"` | `"insiders"`
- `preset`: `"light"` | `"dark"` (initial fallback flavor; active theme follows Antigravity appearance)
- `telemetryLayout`: `"compact"` | `"detailed"`
- `telemetryCacheMode`: `"session"` | `"step"`
- `autoUpdate`: `true` | `false` (silent background update, default `false`)
- `contextLimit`: `"auto"` | number
- `modules.cdpAutoRelaunch`: `true` | `false`
- `modules.customCss` / `modules.customJs`: `true` | `false`
- `themeVars`: `{ "<css-var>": "<value>" }`

## 5. Roll back and uninstall

```bash
AGY rollback
AGY uninstall [--purge]
```

`rollback` swaps in `agytheme.prev` (run again to revert). `uninstall` stops the sidecar, restores the original UI, and removes the plugin; `--purge` also deletes `<data>`.
