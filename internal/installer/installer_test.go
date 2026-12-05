package installer

import (
	"encoding/binary"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestEffectiveCdpStatus(t *testing.T) {
	assertInstEq(t, "reachable", EffectiveCdpStatus(Env{PortFileExists: false}, Live{Reachable: true}), "ready")
	assertInstEq(t, "stale port file", EffectiveCdpStatus(Env{PortFileExists: true}, Live{Reachable: false}), "stale_port_file")
	assertInstEq(t, "not connected", EffectiveCdpStatus(Env{PortFileExists: false}, Live{Reachable: false}), "not_connected")
}

func makeValidAsar(t *testing.T, pkgJSON []byte) []byte {
	t.Helper()
	meta, err := json.Marshal(map[string]any{
		"files": map[string]any{
			"package.json": map[string]any{"size": len(pkgJSON), "offset": "0"},
		},
	})
	assertInstNoErr(t, err)
	alignedMetaLen := (len(meta) + 3) &^ 3
	headerSize := uint32(8 + alignedMetaLen)
	var hdr [16]byte
	binary.LittleEndian.PutUint32(hdr[0:4], 4)
	binary.LittleEndian.PutUint32(hdr[4:8], headerSize)
	binary.LittleEndian.PutUint32(hdr[8:12], headerSize-4)
	binary.LittleEndian.PutUint32(hdr[12:16], uint32(len(meta)))
	buf := make([]byte, 0, 8+int(headerSize)+len(pkgJSON))
	buf = append(buf, hdr[:]...)
	buf = append(buf, meta...)
	for len(buf) < 8+int(headerSize) {
		buf = append(buf, 0)
	}
	buf = append(buf, pkgJSON...)
	return buf
}

func makeRawAsar(outer, headerSize, inner, jsonLen uint32, meta, payload []byte) []byte {
	var hdr [16]byte
	binary.LittleEndian.PutUint32(hdr[0:4], outer)
	binary.LittleEndian.PutUint32(hdr[4:8], headerSize)
	binary.LittleEndian.PutUint32(hdr[8:12], inner)
	binary.LittleEndian.PutUint32(hdr[12:16], jsonLen)
	buf := make([]byte, 0, 16+len(meta)+len(payload))
	buf = append(buf, hdr[:]...)
	buf = append(buf, meta...)
	buf = append(buf, payload...)
	return buf
}

func TestReadVersionFromResourcesDir(t *testing.T) {
	// 1. Unpacked resources/app/package.json
	resDir1 := t.TempDir()
	assertInstNoErr(t, os.MkdirAll(filepath.Join(resDir1, "app"), 0o755))
	assertInstNoErr(t, os.WriteFile(filepath.Join(resDir1, "app", "package.json"), []byte(`{"version":"2.38.1"}`), 0o644))
	assertInstEq(t, "unpacked package.json version", readVersionFromResourcesDir(resDir1), "2.38.1")

	// 2. Non-string unpacked version rejected
	resDirNonStr := t.TempDir()
	assertInstNoErr(t, os.MkdirAll(filepath.Join(resDirNonStr, "app"), 0o755))
	assertInstNoErr(t, os.WriteFile(filepath.Join(resDirNonStr, "app", "package.json"), []byte(`{"version":123}`), 0o644))
	assertInstEq(t, "non-string unpacked version", readVersionFromResourcesDir(resDirNonStr), "")

	// 3. Packed Electron resources/app.asar (valid)
	resDir2 := t.TempDir()
	pkg := []byte(`{"name":"antigravity","version":"2.38.0"}`)
	assertInstNoErr(t, os.WriteFile(filepath.Join(resDir2, "app.asar"), makeValidAsar(t, pkg), 0o644))
	assertInstEq(t, "asar package.json version", readVersionFromResourcesDir(resDir2), "2.38.0")

	// 4. Malformed & boundary app.asar cases
	buildCustomMetaAsar := func(metaJSON string, payload []byte) []byte {
		meta := []byte(metaJSON)
		aligned := (len(meta) + 3) &^ 3
		headerSize := uint32(8 + aligned)
		padded := append(append([]byte{}, meta...), make([]byte, aligned-len(meta))...)
		return makeRawAsar(4, headerSize, headerSize-4, uint32(len(meta)), padded, payload)
	}
	cases := []struct {
		name string
		data []byte
	}{
		{name: "file_too_short", data: []byte{4, 0, 0, 0, 16, 0, 0}},
		{name: "bad_outer_pickle", data: makeRawAsar(8, 16, 12, 4, []byte("{}"), nil)},
		{name: "header_size_zero", data: makeRawAsar(4, 0, 0, 0, nil, nil)},
		{name: "header_size_under_8", data: makeRawAsar(4, 4, 0, 2, []byte("{}"), nil)},
		{name: "header_size_over_16mb", data: makeRawAsar(4, (16<<20)+4, 16<<20, 2, []byte("{}"), nil)},
		{name: "json_len_zero", data: makeRawAsar(4, 16, 12, 0, make([]byte, 8), nil)},
		{name: "json_len_exceeds_header_minus_8", data: makeRawAsar(4, 16, 12, 12, make([]byte, 12), nil)},
		{name: "truncated_json_index", data: makeRawAsar(4, 32, 28, 20, []byte(`{"files":`), nil)},
		{name: "corrupt_json_index", data: buildCustomMetaAsar(`{not-json`, nil)},
		{name: "missing_package_json", data: buildCustomMetaAsar(`{"files":{"index.js":{"size":4,"offset":"0"}}}`, []byte("1234"))},
		{name: "negative_offset", data: buildCustomMetaAsar(`{"files":{"package.json":{"size":10,"offset":"-1"}}}`, pkg)},
		{name: "non_numeric_offset", data: buildCustomMetaAsar(`{"files":{"package.json":{"size":10,"offset":"abc"}}}`, pkg)},
		{name: "overflow_offset", data: buildCustomMetaAsar(`{"files":{"package.json":{"size":10,"offset":"9223372036854775807"}}}`, pkg)},
		{name: "zero_pkg_size", data: buildCustomMetaAsar(`{"files":{"package.json":{"size":0,"offset":"0"}}}`, pkg)},
		{name: "oversized_pkg_over_256kb", data: buildCustomMetaAsar(`{"files":{"package.json":{"size":262145,"offset":"0"}}}`, pkg)},
		{name: "truncated_payload", data: buildCustomMetaAsar(`{"files":{"package.json":{"size":100,"offset":"0"}}}`, []byte(`{"version":"1.0"}`))},
		{name: "non_string_version", data: makeValidAsar(t, []byte(`{"version":{"major":2}}`))},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			assertInstNoErr(t, os.WriteFile(filepath.Join(dir, "app.asar"), tc.data, 0o644))
			assertInstEq(t, tc.name, readVersionFromResourcesDir(dir), "")
		})
	}
}

func TestPatchDesktopExecLinePlacement(t *testing.T) {
	assertInstEq(t, "before %F",
		patchDesktopExecLine("Exec=/usr/share/antigravity/antigravity %F"),
		"Exec=/usr/share/antigravity/antigravity --remote-debugging-port=0 %F")
	assertInstEq(t, "before -- %F",
		patchDesktopExecLine("Exec=/usr/share/antigravity/antigravity -- %F"),
		"Exec=/usr/share/antigravity/antigravity --remote-debugging-port=0 -- %F")
	assertInstEq(t, "before --new-window -- %U with CR",
		patchDesktopExecLine("Exec=/usr/share/antigravity/antigravity --new-window -- %U\r"),
		"Exec=/usr/share/antigravity/antigravity --new-window --remote-debugging-port=0 -- %U\r")
	assertInstEq(t, "quoted path with spaces before %u",
		patchDesktopExecLine(`Exec="/opt/My App/antigravity" %u`),
		`Exec="/opt/My App/antigravity" --remote-debugging-port=0 %u`)
	assertInstEq(t, "no field codes appends at end",
		patchDesktopExecLine("Exec=/usr/bin/antigravity"),
		"Exec=/usr/bin/antigravity --remote-debugging-port=0")
	assertInstEq(t, "already has flag untouched",
		patchDesktopExecLine("Exec=/usr/bin/antigravity --remote-debugging-port=9222 %F"),
		"Exec=/usr/bin/antigravity --remote-debugging-port=9222 %F")
}

func TestLinuxDesktopFileCreateVsPreserveUserCustomizations(t *testing.T) {
	sysApps := t.TempDir()
	userApps := t.TempDir()
	sysDesktop := "[Desktop Entry]\nName=Antigravity\nExec=/usr/share/antigravity/antigravity -- %F\n"
	assertInstNoErr(t, os.WriteFile(filepath.Join(sysApps, "antigravity.desktop"), []byte(sysDesktop), 0o644))

	// Case 1: User had no .desktop override; install copies from sysApps and marks X-AgyTheme=1; uninstall removes it.
	dest, ok := patchLinuxDesktopFile(sysApps, userApps, "antigravity.desktop")
	assertInstEq(t, "created copy ok", ok, true)
	gotCreated, err := os.ReadFile(dest)
	assertInstNoErr(t, err)
	assertInstEq(t, "created copy content", string(gotCreated),
		linuxDesktopMarker+"\n[Desktop Entry]\nName=Antigravity\nExec=/usr/share/antigravity/antigravity --remote-debugging-port=0 -- %F\n")
	_, removed := removeLinuxDesktopFile(userApps, "antigravity.desktop")
	assertInstEq(t, "created copy removed", removed, true)
	if _, err := os.Stat(dest); !os.IsNotExist(err) {
		t.Fatalf("expected AgyTheme-created desktop file to be deleted, err=%v", err)
	}

	// Case 2: User already had custom .desktop; install patches in place with X-AgyTheme-Patched=1; uninstall preserves user file.
	userOrig := "[Desktop Entry]\nName=My Custom Antigravity\nExec=/usr/share/antigravity/antigravity --custom-flag %F\n"
	userPath := filepath.Join(userApps, "antigravity.desktop")
	assertInstNoErr(t, os.WriteFile(userPath, []byte(userOrig), 0o644))

	_, ok2 := patchLinuxDesktopFile(sysApps, userApps, "antigravity.desktop")
	assertInstEq(t, "patched existing ok", ok2, true)
	// Second install must remain idempotent and never upgrade marker to X-AgyTheme=1.
	_, ok3 := patchLinuxDesktopFile(sysApps, userApps, "antigravity.desktop")
	assertInstEq(t, "re-patch existing ok", ok3, true)

	_, restored := removeLinuxDesktopFile(userApps, "antigravity.desktop")
	assertInstEq(t, "pre-existing user file restored", restored, true)
	gotAfter, err := os.ReadFile(userPath)
	assertInstNoErr(t, err)
	assertInstEq(t, "pre-existing user desktop restored byte-for-byte", string(gotAfter), userOrig)
}

func TestEnsureArgvRemoteDebugging(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("HOME override not honoured by os.UserHomeDir on windows")
	}
	home := t.TempDir()
	t.Setenv("HOME", home)
	stable := filepath.Join(home, ".antigravity")
	insiders := filepath.Join(home, ".antigravity-insiders")
	os.MkdirAll(stable, 0o755)
	os.MkdirAll(insiders, 0o755)
	orig := "// VS Code style argv\n{\n\t// comment\n\t\"enable-crash-reporter\": true\n}\n"
	os.WriteFile(filepath.Join(stable, "argv.json"), []byte(orig), 0o644)

	res := EnsureArgvRemoteDebugging("auto")
	if len(res) != 2 || res[0].Action != "patched" || res[0].Port != 9222 || res[1].Action != "created" || res[1].Port != 9223 {
		t.Fatalf("results %+v", res)
	}
	patched, _ := os.ReadFile(filepath.Join(stable, "argv.json"))
	want := "// VS Code style argv\n{\n\t\"remote-debugging-port\": 9222,\n\t// comment\n\t\"enable-crash-reporter\": true\n}\n"
	if string(patched) != want {
		t.Fatalf("patched:\n%q\nwant:\n%q", patched, want)
	}
	created, _ := os.ReadFile(filepath.Join(insiders, "argv.json"))
	if string(created) != "{\n  \"remote-debugging-port\": 9223\n}\n" {
		t.Fatalf("created %q", created)
	}
	again := EnsureArgvRemoteDebugging("auto")
	if again[0].Action != "already-present" || again[1].Action != "already-present" {
		t.Fatalf("idempotent %+v", again)
	}

	os.WriteFile(filepath.Join(stable, "argv.json"), []byte("{}"), 0o644)
	EnsureArgvRemoteDebugging("stable")
	empty, _ := os.ReadFile(filepath.Join(stable, "argv.json"))
	if string(empty) != "{\n\t\"remote-debugging-port\": 9222\n}" {
		t.Fatalf("empty object patch %q", empty)
	}
}

func assertInstNoErr(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
}

func assertInstEq[T comparable](t *testing.T, label string, got, want T) {
	t.Helper()
	if got != want {
		t.Fatalf("%s: got %v, want %v", label, got, want)
	}
}

func assertValidJSON(t *testing.T, raw []byte) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatalf("expected valid JSON, err=%v\ncontent:\n%s", err, string(raw))
	}
	return m
}

func setTestHome(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	return home
}

func TestRemoveCdpArgvRoundTripsAndPreservesComments(t *testing.T) {
	home := setTestHome(t)
	stableDir := filepath.Join(home, ".antigravity")
	insidersDir := filepath.Join(home, ".antigravity-insiders")
	assertInstNoErr(t, os.MkdirAll(stableDir, 0o755))
	assertInstNoErr(t, os.MkdirAll(insidersDir, 0o755))

	origStable := "// VS Code style argv\n{\n\t// comment\n\t\"enable-crash-reporter\": true\n}\n"
	stablePath := filepath.Join(stableDir, "argv.json")
	insidersPath := filepath.Join(insidersDir, "argv.json")
	assertInstNoErr(t, os.WriteFile(stablePath, []byte(origStable), 0o644))

	ensureRes := EnsureArgvRemoteDebugging("auto")
	assertInstEq(t, "ensure result count", len(ensureRes), 2)
	assertInstEq(t, "ensure stable action", ensureRes[0].Action, "patched")
	assertInstEq(t, "ensure insiders action", ensureRes[1].Action, "created")

	removeRes := RemoveCdpArgv()
	assertInstEq(t, "remove result count", len(removeRes), 2)
	assertInstEq(t, "remove stable action", removeRes[0].Action, "removed")
	assertInstEq(t, "remove stable port", removeRes[0].Port, 9222)
	assertInstEq(t, "remove insiders action", removeRes[1].Action, "removed")
	assertInstEq(t, "remove insiders port", removeRes[1].Port, 9223)

	gotStable, err := os.ReadFile(stablePath)
	assertInstNoErr(t, err)
	assertInstEq(t, "stable argv restored byte-for-byte", string(gotStable), origStable)

	gotInsiders, err := os.ReadFile(insidersPath)
	assertInstNoErr(t, err)
	insMap := assertValidJSON(t, gotInsiders)
	assertInstEq(t, "insiders argv empty object", len(insMap), 0)
}

func TestRemoveCdpArgvRemovesLastPropertyWithoutTrailingComma(t *testing.T) {
	home := setTestHome(t)
	stableDir := filepath.Join(home, ".antigravity")
	assertInstNoErr(t, os.MkdirAll(stableDir, 0o755))

	stablePath := filepath.Join(stableDir, "argv.json")
	content := "{\n  \"enable-crash-reporter\": true,\n  \"remote-debugging-port\": 9222\n}\n"
	assertInstNoErr(t, os.WriteFile(stablePath, []byte(content), 0o644))

	res := RemoveCdpArgv()
	assertInstEq(t, "result count", len(res), 1)
	assertInstEq(t, "action", res[0].Action, "removed")

	after, err := os.ReadFile(stablePath)
	assertInstNoErr(t, err)
	parsed := assertValidJSON(t, after)
	assertInstEq(t, "remaining key count", len(parsed), 1)
	assertInstEq(t, "enable-crash-reporter preserved", parsed["enable-crash-reporter"], any(true))
}

func TestRemoveCdpArgvPreservesCustomPortsAndNoOpsOnMissingFiles(t *testing.T) {
	home := setTestHome(t)
	assertInstEq(t, "missing files produce empty result", len(RemoveCdpArgv()), 0)

	stableDir := filepath.Join(home, ".antigravity")
	insidersDir := filepath.Join(home, ".antigravity-insiders")
	assertInstNoErr(t, os.MkdirAll(stableDir, 0o755))
	assertInstNoErr(t, os.MkdirAll(insidersDir, 0o755))

	stableRaw := "{\n  \"remote-debugging-port\": 9333,\n  \"locale\": \"zh-cn\"\n}\n"
	insidersRaw := "{\n  \"remote-debugging-port\": 9222\n}\n"
	stablePath := filepath.Join(stableDir, "argv.json")
	insidersPath := filepath.Join(insidersDir, "argv.json")
	assertInstNoErr(t, os.WriteFile(stablePath, []byte(stableRaw), 0o644))
	assertInstNoErr(t, os.WriteFile(insidersPath, []byte(insidersRaw), 0o644))

	res := RemoveCdpArgv()
	assertInstEq(t, "custom ports result count", len(res), 2)
	assertInstEq(t, "stable custom port preserved", res[0].Action, "preserved")
	assertInstEq(t, "stable custom port value", res[0].Port, 9333)
	assertInstEq(t, "insiders mismatched port preserved", res[1].Action, "preserved")
	assertInstEq(t, "insiders mismatched port value", res[1].Port, 9222)

	gotStable, err := os.ReadFile(stablePath)
	assertInstNoErr(t, err)
	assertInstEq(t, "stable file untouched", string(gotStable), stableRaw)

	gotInsiders, err := os.ReadFile(insidersPath)
	assertInstNoErr(t, err)
	assertInstEq(t, "insiders file untouched", string(gotInsiders), insidersRaw)
}
