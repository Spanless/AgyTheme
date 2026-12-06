package installer

import (
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"
	"unicode/utf16"

	agytheme "github.com/Spanless/AgyTheme"
	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/shared"
)

const (
	macLauncherBundlePrefix   = "com.agytheme.launcher"
	linuxDesktopMarker        = "# X-AgyTheme=1"
	linuxDesktopPatchedMarker = "# X-AgyTheme-Patched=1"
	lsregister                = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
)

func defaultPortFile(appDirName string) string { return bundle.DefaultPortFile(appDirName) }

var plistVersionRe = regexp.MustCompile(`<key>CFBundleShortVersionString</key>\s*<string>([^<]+)</string>`)

func psBool(b bool) string {
	if b {
		return "$true"
	}
	return "$false"
}

// Used solely during Windows install/uninstall to patch/clean .lnk shortcut arguments via WScript.Shell COM.
func runPowerShell(timeout time.Duration, script string) shared.CmdResult {
	u16 := utf16.Encode([]rune(script))
	raw := make([]byte, len(u16)*2)
	for i, c := range u16 {
		raw[2*i] = byte(c)
		raw[2*i+1] = byte(c >> 8)
	}
	encoded := base64.StdEncoding.EncodeToString(raw)
	return shared.RunCmd(timeout, "powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded)
}

const winLnkDirsExpr = `if ($env:AG_WIN32_LNK_DIRS) { $env:AG_WIN32_LNK_DIRS -split ';' } else { @(
  [Environment]::GetFolderPath('Desktop'),
  [Environment]::GetFolderPath('CommonDesktopDirectory'),
  (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'),
  (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs'),
  (Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar')
) }`

func winInstallDirs(channel string) []string {
	home, _ := os.UserHomeDir()
	local := os.Getenv("LOCALAPPDATA")
	if local == "" {
		local = filepath.Join(home, "AppData", "Local")
	}
	prog := os.Getenv("ProgramFiles")
	if prog == "" {
		prog = `C:\Program Files`
	}
	if channel == "insiders" {
		return []string{
			filepath.Join(local, "Programs", "Antigravity - Insiders"),
			filepath.Join(prog, "Antigravity - Insiders"),
		}
	}
	dirs := []string{
		filepath.Join(local, "Programs", "Antigravity"),
		filepath.Join(prog, "Antigravity"),
	}
	if channel != "stable" {
		dirs = append(dirs,
			filepath.Join(local, "Programs", "Antigravity - Insiders"),
			filepath.Join(prog, "Antigravity - Insiders"),
		)
	}
	return dirs
}

func firstExisting(paths []string) string {
	for _, p := range paths {
		if shared.FileExists(p) {
			return p
		}
	}
	return ""
}

// ReadAppVersion reads the installed Antigravity version purely from disk without spawning subprocesses.
func ReadAppVersion(channel string) *string {
	home, _ := os.UserHomeDir()
	switch runtime.GOOS {
	case "darwin":
		apps := []string{
			"/Applications/Antigravity.app",
			filepath.Join(home, "Applications", "Antigravity.app"),
			"/Applications/Antigravity - Insiders.app",
			filepath.Join(home, "Applications", "Antigravity - Insiders.app"),
		}
		if channel == "insiders" {
			apps = apps[2:]
		} else if channel == "stable" {
			apps = apps[:2]
		}
		for _, a := range apps {
			raw, err := os.ReadFile(filepath.Join(a, "Contents", "Info.plist"))
			if err != nil {
				continue
			}
			if m := plistVersionRe.FindStringSubmatch(string(raw)); m != nil {
				if v := strings.TrimSpace(m[1]); v != "" {
					return &v
				}
			}
		}
	case "windows":
		for _, dir := range winInstallDirs(channel) {
			if v := readVersionFromResourcesDir(filepath.Join(dir, "resources")); v != "" {
				return &v
			}
		}
	default:
		var dirs []string
		if channel != "insiders" {
			dirs = append(dirs, "/usr/share/antigravity/resources", "/opt/Antigravity/resources")
		}
		if channel != "stable" {
			dirs = append(dirs, "/usr/share/antigravity-insiders/resources", "/opt/Antigravity - Insiders/resources")
		}
		for _, resDir := range dirs {
			if v := readVersionFromResourcesDir(resDir); v != "" {
				return &v
			}
		}
	}
	return nil
}

func readVersionFromResourcesDir(resDir string) string {
	if v := readPackageJSONVersionFile(filepath.Join(resDir, "app", "package.json")); v != "" {
		return v
	}
	return readVersionFromAsar(filepath.Join(resDir, "app.asar"))
}

func readPackageJSONVersionFile(path string) string {
	var p struct {
		Version string `json:"version"`
	}
	if shared.ReadJSONFile(path, &p) {
		if v := strings.TrimSpace(p.Version); v != "" {
			return v
		}
	}
	return ""
}

// Electron app.asar starts with a Chromium Pickle header (16 bytes) followed by the JSON index.
func readVersionFromAsar(asarPath string) string {
	f, err := os.Open(asarPath)
	if err != nil {
		return ""
	}
	defer f.Close()
	var hdr [16]byte
	if _, err := io.ReadFull(f, hdr[:]); err != nil {
		return ""
	}
	if binary.LittleEndian.Uint32(hdr[0:4]) != 4 {
		return ""
	}
	headerSize := binary.LittleEndian.Uint32(hdr[4:8])
	jsonLen := binary.LittleEndian.Uint32(hdr[12:16])
	const maxHeaderBytes = 16 << 20
	if headerSize < 8 || headerSize > maxHeaderBytes || jsonLen == 0 || jsonLen > headerSize-8 {
		return ""
	}
	metaBuf := make([]byte, jsonLen)
	if _, err := io.ReadFull(f, metaBuf); err != nil {
		return ""
	}
	var meta struct {
		Files map[string]struct {
			Size   int64  `json:"size"`
			Offset string `json:"offset"`
		} `json:"files"`
	}
	if json.Unmarshal(metaBuf, &meta) != nil {
		return ""
	}
	pkg, ok := meta.Files["package.json"]
	const maxPkgBytes = 256 << 10
	if !ok || pkg.Size <= 0 || pkg.Size > maxPkgBytes {
		return ""
	}
	off, err := strconv.ParseInt(pkg.Offset, 10, 64)
	baseOffset := 8 + int64(headerSize)
	if err != nil || off < 0 || off > math.MaxInt64-baseOffset-pkg.Size {
		return ""
	}
	pkgBuf := make([]byte, pkg.Size)
	if _, err := f.ReadAt(pkgBuf, baseOffset+off); err != nil {
		return ""
	}
	var p struct {
		Version string `json:"version"`
	}
	if json.Unmarshal(pkgBuf, &p) == nil {
		return strings.TrimSpace(p.Version)
	}
	return ""
}

func FindDarwinCdpLauncher(channel string) string {
	home, _ := os.UserHomeDir()
	if home == "" {
		return ""
	}
	appsDir := filepath.Join(home, "Applications")
	var candidates []string
	if channel != "insiders" {
		candidates = append(candidates, filepath.Join(appsDir, "Antigravity (AgyTheme).app"))
	}
	if channel != "stable" {
		candidates = append(candidates, filepath.Join(appsDir, "Antigravity - Insiders (AgyTheme).app"))
	}
	return firstExisting(candidates)
}

func EnsureCdpLaunchers(channel string, withLauncher bool) map[string]any {
	home, _ := os.UserHomeDir()
	allowStable := channel != "insiders"
	allowInsiders := channel != "stable"
	switch runtime.GOOS {
	case "darwin":
		if !withLauncher {
			cleaned := RemoveCdpLaunchers()
			return map[string]any{"platform": "darwin", "mode": "cold-start-relaunch", "launchers": []string{}, "removedLaunchers": cleaned}
		}
		appsDir := filepath.Join(home, "Applications")
		type spec struct{ srcApp, launcherName, bundleID, displayName string }
		var specs []spec
		if allowStable {
			if src := firstExisting([]string{"/Applications/Antigravity.app", filepath.Join(appsDir, "Antigravity.app")}); src != "" {
				specs = append(specs, spec{src, "Antigravity (AgyTheme).app", macLauncherBundlePrefix, "Antigravity (AgyTheme)"})
			}
		}
		if allowInsiders {
			if src := firstExisting([]string{"/Applications/Antigravity - Insiders.app", filepath.Join(appsDir, "Antigravity - Insiders.app")}); src != "" {
				specs = append(specs, spec{src, "Antigravity - Insiders (AgyTheme).app", macLauncherBundlePrefix + ".insiders", "Antigravity - Insiders (AgyTheme)"})
			}
		}
		created := []string{}
		for _, s := range specs {
			dest := filepath.Join(appsDir, s.launcherName)
			contents := filepath.Join(dest, "Contents")
			macosDir := filepath.Join(contents, "MacOS")
			resDir := filepath.Join(contents, "Resources")
			if os.MkdirAll(macosDir, 0o755) != nil || os.MkdirAll(resDir, 0o755) != nil {
				continue
			}
			iconBase := ""
			srcRes := filepath.Join(s.srcApp, "Contents", "Resources")
			if shared.FileExists(srcRes) {
				icns := ""
				for _, n := range []string{"icon.icns", "electron.icns"} {
					if shared.FileExists(filepath.Join(srcRes, n)) {
						icns = n
						break
					}
				}
				if icns == "" {
					if entries, err := os.ReadDir(srcRes); err == nil {
						for _, e := range entries {
							if strings.HasSuffix(e.Name(), ".icns") {
								icns = e.Name()
								break
							}
						}
					}
				}
				if icns != "" && copyFile(filepath.Join(srcRes, icns), filepath.Join(resDir, "icon.icns"), 0o644) == nil {
					iconBase = "icon"
				}
			}
			plist := []string{
				`<?xml version="1.0" encoding="UTF-8"?>`,
				`<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`,
				`<plist version="1.0">`, `<dict>`,
				`  <key>CFBundleExecutable</key>`, `  <string>launcher</string>`,
				`  <key>CFBundleIdentifier</key>`, `  <string>` + s.bundleID + `</string>`,
				`  <key>CFBundleName</key>`, `  <string>` + s.displayName + `</string>`,
				`  <key>CFBundleDisplayName</key>`, `  <string>` + s.displayName + `</string>`,
				`  <key>CFBundlePackageType</key>`, `  <string>APPL</string>`,
				`  <key>CFBundleShortVersionString</key>`, `  <string>` + agytheme.Version + `</string>`,
				`  <key>CFBundleVersion</key>`, `  <string>110</string>`,
			}
			if iconBase != "" {
				plist = append(plist, `  <key>CFBundleIconFile</key>`, `  <string>`+iconBase+`</string>`)
			}
			plist = append(plist,
				`  <key>LSMinimumSystemVersion</key>`, `  <string>12.0</string>`,
				`  <key>LSUIElement</key>`, `  <true/>`,
				`  <key>NSHighResolutionCapable</key>`, `  <true/>`,
				`</dict>`, `</plist>`, ``)
			if os.WriteFile(filepath.Join(contents, "Info.plist"), []byte(strings.Join(plist, "\n")), 0o644) != nil {
				continue
			}
			esc := regexp.MustCompile("([\"\\\\$`])").ReplaceAllString(s.srcApp, `\$1`)
			script := "#!/bin/sh\n# Managed by AgyTheme (Optional CDP Opt-in Launcher)\nexec /usr/bin/open -a \"" + esc + "\" --args --remote-debugging-port=0 \"$@\"\n"
			bin := filepath.Join(macosDir, "launcher")
			if os.WriteFile(bin, []byte(script), 0o755) != nil {
				continue
			}
			_ = os.Chmod(bin, 0o755)
			if shared.FileExists(lsregister) {
				shared.RunCmd(4*time.Second, lsregister, "-f", dest)
			}
			created = append(created, dest)
		}
		return map[string]any{"platform": "darwin", "mode": "optional-launcher-app", "launchers": created}
	case "windows":
		script := strings.Join([]string{
			`[Console]::OutputEncoding = [System.Text.Encoding]::UTF8`,
			`$ErrorActionPreference = 'SilentlyContinue'`,
			`$allowStable = ` + psBool(allowStable),
			`$allowInsiders = ` + psBool(allowInsiders),
			`$wsh = New-Object -ComObject WScript.Shell`,
			`$rawDirs = ` + winLnkDirsExpr,
			`$dirs = @($rawDirs | Where-Object { $_ -and (Test-Path -LiteralPath $_) })`,
			`$patched = @(); $already = @(); $skipped = @()`,
			`foreach ($d in $dirs) {`,
			`  Get-ChildItem -LiteralPath $d -Filter '*.lnk' -Recurse -ErrorAction SilentlyContinue | ForEach-Object {`,
			`    $lnkPath = $_.FullName`,
			`    try {`,
			`      $sc = $wsh.CreateShortcut($lnkPath)`,
			`      $leaf = [IO.Path]::GetFileName([string]$sc.TargetPath)`,
			`      $isStable = ($leaf -ieq 'Antigravity.exe')`,
			`      $isIns = ($leaf -ieq 'Antigravity - Insiders.exe')`,
			`      if ((-not $isStable -or -not $allowStable) -and (-not $isIns -or -not $allowInsiders)) { return }`,
			`      $argsStr = [string]$sc.Arguments`,
			`      if ($argsStr -match '--remote-debugging-port') { $already += $lnkPath; return }`,
			`      $sc.Arguments = if ($argsStr.Trim()) { "$($argsStr.Trim()) --remote-debugging-port=0" } else { '--remote-debugging-port=0' }`,
			`      $sc.Save()`,
			`      $patched += $lnkPath`,
			`    } catch { $skipped += $lnkPath }`,
			`  }`,
			`}`,
			`@{ patched = $patched; already = $already; skipped = $skipped } | ConvertTo-Json -Compress -Depth 3`,
		}, "\n")
		r := runPowerShell(8*time.Second, script)
		var parsed struct {
			Patched, Already, Skipped json.RawMessage
		}
		_ = json.Unmarshal([]byte(shared.StripUtf8Bom(strings.TrimSpace(r.Stdout))), &parsed)
		res := map[string]any{
			"platform": "win32",
			"mode":     "in-place-lnk",
			"patched":  strList(parsed.Patched),
			"already":  strList(parsed.Already),
			"skipped":  strList(parsed.Skipped),
		}
		if r.Status != 0 {
			res["error"] = fmt.Sprintf("powershell exited with status %d", r.Status)
		}
		return res
	case "linux":
		updated := []string{}
		sysApps := "/usr/share/applications"
		userApps := filepath.Join(home, ".local", "share", "applications")
		var names []string
		if allowStable {
			names = append(names, "antigravity.desktop")
		}
		if allowInsiders {
			names = append(names, "antigravity-insiders.desktop")
		}
		for _, name := range names {
			if dest, ok := patchLinuxDesktopFile(sysApps, userApps, name); ok {
				updated = append(updated, dest)
			}
		}
		return map[string]any{"platform": "linux", "mode": "desktop-entry", "desktopFiles": updated}
	}
	return map[string]any{"platform": shared.Platform(), "mode": "unknown"}
}

var (
	linuxDesktopExecRe     = regexp.MustCompile(`(?m)^(Exec=.*)$`)
	linuxDesktopPortFlagRe = regexp.MustCompile(`(^|[ \t]+)--remote-debugging-port=0([ \t]+|$)`)
)

func findExecFlagInsertPos(s string) int {
	n := len(s)
	i := 0
	tokIndex := 0
	for i < n {
		for i < n && (s[i] == ' ' || s[i] == '\t') {
			i++
		}
		if i >= n {
			break
		}
		start := i
		var quote byte
		var raw strings.Builder
		for i < n {
			ch := s[i]
			if quote != 0 {
				if ch == '\\' && quote == '"' && i+1 < n {
					raw.WriteByte(s[i+1])
					i += 2
					continue
				}
				if ch == quote {
					quote = 0
					i++
					continue
				}
				raw.WriteByte(ch)
				i++
				continue
			}
			if ch == ' ' || ch == '\t' {
				break
			}
			if ch == '"' || ch == '\'' {
				quote = ch
				i++
				continue
			}
			if ch == '\\' && i+1 < n {
				raw.WriteByte(s[i+1])
				i += 2
				continue
			}
			raw.WriteByte(ch)
			i++
		}
		tok := raw.String()
		if tokIndex >= 1 {
			if tok == "--" || (len(tok) == 2 && tok[0] == '%' && ((tok[1] >= 'a' && tok[1] <= 'z') || (tok[1] >= 'A' && tok[1] <= 'Z'))) {
				return start
			}
		}
		tokIndex++
	}
	return -1
}

func patchDesktopExecLine(line string) string {
	cr := ""
	if strings.HasSuffix(line, "\r") {
		cr = "\r"
		line = strings.TrimSuffix(line, "\r")
	}
	if !strings.HasPrefix(line, "Exec=") || strings.Contains(line, "--remote-debugging-port") {
		return line + cr
	}
	rest := line[len("Exec="):]
	insertAt := findExecFlagInsertPos(rest)
	if insertAt < 0 {
		return strings.TrimRight(line, " \t") + " --remote-debugging-port=0" + cr
	}
	prefix := strings.TrimRight(line[:len("Exec=")+insertAt], " \t")
	suffix := rest[insertAt:]
	return prefix + " --remote-debugging-port=0 " + suffix + cr
}

func unpatchDesktopExecLine(line string) string {
	cr := ""
	if strings.HasSuffix(line, "\r") {
		cr = "\r"
		line = strings.TrimSuffix(line, "\r")
	}
	if !strings.HasPrefix(line, "Exec=") {
		return line + cr
	}
	rest := line[len("Exec="):]
	for {
		loc := linuxDesktopPortFlagRe.FindStringSubmatchIndex(rest)
		if loc == nil {
			break
		}
		hasLeft := loc[3] > loc[2]
		hasRight := loc[5] > loc[4]
		repl := ""
		if hasLeft && hasRight {
			repl = " "
		}
		rest = rest[:loc[0]] + repl + rest[loc[1]:]
	}
	return "Exec=" + strings.TrimRight(rest, " \t") + cr
}

func patchLinuxDesktopFile(sysApps, userApps, name string) (string, bool) {
	userPath := filepath.Join(userApps, name)
	userExisted := shared.FileExists(userPath)
	src := userPath
	if !userExisted {
		src = filepath.Join(sysApps, name)
	}
	raw, err := os.ReadFile(src)
	if err != nil {
		return "", false
	}
	next := linuxDesktopExecRe.ReplaceAllStringFunc(string(raw), patchDesktopExecLine)
	if !userExisted {
		if !strings.Contains(next, linuxDesktopMarker) {
			next = linuxDesktopMarker + "\n" + next
		}
	} else if !strings.Contains(next, linuxDesktopMarker) && !strings.Contains(next, linuxDesktopPatchedMarker) {
		next = linuxDesktopPatchedMarker + "\n" + next
	}
	if err := os.MkdirAll(userApps, 0o755); err != nil {
		return "", false
	}
	if err := WriteFileAtomic(userPath, []byte(next), 0o644); err != nil {
		return "", false
	}
	return userPath, true
}

func removeLinuxDesktopFile(userApps, name string) (string, bool) {
	p := filepath.Join(userApps, name)
	raw, err := os.ReadFile(p)
	if err != nil {
		return "", false
	}
	text := string(raw)
	if strings.Contains(text, linuxDesktopMarker) {
		if os.Remove(p) == nil {
			return p, true
		}
		return "", false
	}
	if !strings.Contains(text, linuxDesktopPatchedMarker) && !strings.Contains(text, "--remote-debugging-port=0") {
		return "", false
	}
	next := strings.ReplaceAll(text, linuxDesktopPatchedMarker+"\r\n", "")
	next = strings.ReplaceAll(next, linuxDesktopPatchedMarker+"\n", "")
	next = strings.ReplaceAll(next, linuxDesktopPatchedMarker, "")
	next = linuxDesktopExecRe.ReplaceAllStringFunc(next, unpatchDesktopExecLine)
	if next == text {
		return "", false
	}
	if err := WriteFileAtomic(p, []byte(next), 0o644); err != nil {
		return "", false
	}
	return p, true
}

func strList(raw json.RawMessage) []string {
	out := []string{}
	s := strings.TrimSpace(string(raw))
	if s == "" || s == "null" {
		return out
	}
	if s[0] == '[' {
		_ = json.Unmarshal(raw, &out)
		return out
	}
	var one string
	if json.Unmarshal(raw, &one) == nil && one != "" {
		out = append(out, one)
	}
	return out
}

func RemoveCdpLaunchers() []string {
	home, _ := os.UserHomeDir()
	removed := []string{}
	switch runtime.GOOS {
	case "darwin":
		appsDir := filepath.Join(home, "Applications")
		for _, name := range []string{
			"Antigravity (AgyTheme).app", "Antigravity - Insiders (AgyTheme).app",
		} {
			app := filepath.Join(appsDir, name)
			raw, err := os.ReadFile(filepath.Join(app, "Contents", "Info.plist"))
			if err != nil || !strings.Contains(string(raw), macLauncherBundlePrefix) {
				continue
			}
			if shared.FileExists(lsregister) {
				shared.RunCmd(4*time.Second, lsregister, "-u", app)
			}
			if shared.FileExists("/usr/bin/trash") {
				shared.RunCmd(4*time.Second, "/usr/bin/trash", app)
			} else {
				_ = os.RemoveAll(app)
			}
			removed = append(removed, app)
		}
	case "windows":
		script := strings.Join([]string{
			`[Console]::OutputEncoding = [System.Text.Encoding]::UTF8`,
			`$ErrorActionPreference = 'SilentlyContinue'`,
			`$wsh = New-Object -ComObject WScript.Shell`,
			`$rawDirs = ` + winLnkDirsExpr,
			`$dirs = @($rawDirs | Where-Object { $_ -and (Test-Path -LiteralPath $_) })`,
			`$removed = @()`,
			`foreach ($d in $dirs) {`,
			`  Get-ChildItem -LiteralPath $d -Filter '*.lnk' -Recurse -ErrorAction SilentlyContinue | ForEach-Object {`,
			`    try {`,
			`      $sc = $wsh.CreateShortcut($_.FullName)`,
			`      $leaf = [IO.Path]::GetFileName([string]$sc.TargetPath)`,
			`      if (($leaf -ieq 'Antigravity.exe') -or ($leaf -ieq 'Antigravity - Insiders.exe')) {`,
			`        $orig = [string]$sc.Arguments`,
			`        $clean = (($orig -replace '(?<=^|\s)--remote-debugging-port(=\d+)?(?=\s|$)', '') -replace '\s{2,}', ' ').Trim()`,
			`        if ($clean -ne $orig.Trim()) { $sc.Arguments = $clean; $sc.Save(); $removed += $_.FullName }`,
			`      }`,
			`    } catch {}`,
			`  }`,
			`}`,
			`@{ removed = $removed } | ConvertTo-Json -Compress -Depth 2`,
		}, "\n")
		r := runPowerShell(8*time.Second, script)
		var parsed struct {
			Removed json.RawMessage
		}
		if json.Unmarshal([]byte(shared.StripUtf8Bom(strings.TrimSpace(r.Stdout))), &parsed) == nil {
			removed = append(removed, strList(parsed.Removed)...)
		}
	case "linux":
		userApps := filepath.Join(home, ".local", "share", "applications")
		for _, name := range []string{"antigravity.desktop", "antigravity-insiders.desktop"} {
			if p, ok := removeLinuxDesktopFile(userApps, name); ok {
				removed = append(removed, p)
			}
		}
	}
	return removed
}

func copyFile(src, dst string, perm os.FileMode) error {
	data, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	return os.WriteFile(dst, data, perm)
}
