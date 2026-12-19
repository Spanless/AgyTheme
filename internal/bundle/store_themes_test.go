package bundle

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/Spanless/AgyTheme/internal/shared"
)

func redirectTrashForBundleTest(t *testing.T) {
	t.Helper()
	trashDir := t.TempDir()
	seq := 0
	t.Cleanup(shared.SetTrashFuncForTest(func(absPath string) error {
		seq++
		return os.Rename(absPath, filepath.Join(trashDir, strconv.Itoa(seq)+"-"+filepath.Base(absPath)))
	}))
}

func TestOfficialPacksContract(t *testing.T) {
	root := repoRoot(t)
	packsRoot := filepath.Join(root, "packs")
	entries, err := os.ReadDir(packsRoot)
	if err != nil {
		if os.IsNotExist(err) {
			return
		}
		t.Fatalf("read packs dir: %v", err)
	}
	builtins := map[string]bool{}
	for _, p := range EmbeddedSource().DiscoverThemes() {
		builtins[p.Manifest.ID] = true
	}

	validatedCount := 0
	for _, entry := range entries {
		name := entry.Name()
		if !entry.IsDir() || ignoredThemeEntry(name) {
			continue
		}
		validatedCount++
		if builtins[name] {
			t.Fatalf("official pack %q must not collide with built-in theme ID", name)
		}
		packDir := filepath.Join(packsRoot, name)
		pack, err := ValidatePackDir(packDir, name, "official")
		if err != nil {
			t.Fatalf("ValidatePackDir(%s): %v", name, err)
		}
		if pack.Manifest.Source != "official" {
			t.Fatalf("pack %s source = %q, want official", name, pack.Manifest.Source)
		}
		if !shared.IsValidSemVer(pack.Manifest.Version) {
			t.Fatalf("pack %s version %q must be valid SemVer", name, pack.Manifest.Version)
		}
		if pack.Palette == nil {
			t.Fatalf("pack %s compiled nil palette", name)
		}
		assertNoDuplicateDeclsPerBlock(t, name+"/palette", pack.HostTokenCSS())
		assertNoDuplicateDeclsPerBlock(t, name+"/host", pack.HostCSS())
		assertNoDuplicateDeclsPerBlock(t, name+"/pane", pack.PaneCSS())
		assertNoDuplicateDeclsPerBlock(t, name+"/studio", pack.StudioCSS())
		assertBuiltinThemeParity(t, pack.Manifest, *pack.Palette)
	}
	if validatedCount == 0 {
		t.Fatal("expected at least one official theme directory under packs/")
	}
}

func TestStoreThemesPrecedenceSafeModeBoundariesAndRevisionInvariants(t *testing.T) {
	redirectTrashForBundleTest(t)

	tmp := t.TempDir()
	storeDir := filepath.Join(tmp, "store", "themes")
	userDir := filepath.Join(tmp, "user", "themes")

	officialFiles := sampleValidThemeFiles("celadon", "拓展青瓷")
	writeThemeFolder(t, storeDir, "celadon", officialFiles)

	// 1. Shared session toggle cycle (true -> false -> true) and blocked-scene revision updates while customJs=false
	baseSrc := EmbeddedSource().WithStoreThemes(storeDir)
	srcOn := baseSrc.WithUserThemes(userDir, false)
	srcOff := baseSrc.WithUserThemes(userDir, true)

	pOn, ok := srcOn.FindExactThemePack("celadon")
	if !ok || pOn.Manifest.Source != "official" || !pOn.Manifest.HasScene || pOn.Manifest.HasBlockedScene || pOn.HookJS == "" {
		t.Fatalf("expected active official scene pack, got ok=%v manifest=%+v", ok, pOn.Manifest)
	}

	pOff, ok := srcOff.FindExactThemePack("celadon")
	if !ok || pOff.Manifest.HasScene || !pOff.Manifest.HasBlockedScene || pOff.HookJS != "" {
		t.Fatalf("expected blocked scene when customJs=false, got ok=%v manifest=%+v", ok, pOff.Manifest)
	}
	if pOff.StudioRevision == pOn.StudioRevision || pOff.HostRevision == pOn.HostRevision {
		t.Fatal("disabling customJs must change StudioRevision and HostRevision")
	}

	// Comment-only hook.js without createLiveScene must NOT flag HasBlockedScene, and flipping HasBlockedScene while customJs=false must advance revisions
	writeThemeFolder(t, storeDir, "celadon", map[string]string{"hook.js": "// comment-only hook without live scene\n"})
	pOffNoScene, ok := srcOff.FindExactThemePack("celadon")
	if !ok || pOffNoScene.Manifest.HasBlockedScene {
		t.Fatalf("comment-only hook.js must not set HasBlockedScene: %+v", pOffNoScene.Manifest)
	}
	if pOffNoScene.StudioRevision == pOff.StudioRevision || pOffNoScene.HostRevision == pOff.HostRevision || pOffNoScene.Manifest.Revision == pOff.Manifest.Revision {
		t.Fatal("HasBlockedScene change while customJs=false must update StudioRevision, HostRevision, and Manifest.Revision")
	}

	// Restore scene hook while customJs=false -> HasBlockedScene returns to true and revisions return to pOff
	writeThemeFolder(t, storeDir, "celadon", map[string]string{"hook.js": officialFiles["hook.js"]})
	pOffRestored, _ := srcOff.FindExactThemePack("celadon")
	if !pOffRestored.Manifest.HasBlockedScene || pOffRestored.StudioRevision != pOff.StudioRevision {
		t.Fatal("restoring scene hook while customJs=false must restore blocked-scene revision")
	}

	// Re-enabling customJs=true on the same session restores HookJS and original revision
	pOnAgain, ok := srcOn.FindExactThemePack("celadon")
	if !ok || !pOnAgain.Manifest.HasScene || pOnAgain.Manifest.HasBlockedScene || pOnAgain.HookJS == "" || pOnAgain.StudioRevision != pOn.StudioRevision {
		t.Fatal("re-enabling customJs on shared session did not restore live scene")
	}

	// 2. Three-tier precedence: builtin < official < user (official cannot shadow builtin; user overrides official)
	writeThemeFolder(t, storeDir, "classic", sampleValidThemeFiles("classic", "伪造内置"))
	packsShadow, errsShadow := srcOn.DiscoverThemesWithErrors()
	if len(errsShadow) != 1 || !strings.Contains(errsShadow[0].Error, "cannot override built-in") {
		t.Fatalf("expected official builtin-shadow error, got %v", errsShadow)
	}
	for _, p := range packsShadow {
		if p.Manifest.ID == "classic" && p.Manifest.Source != "builtin" {
			t.Fatalf("built-in classic shadowed by %q", p.Manifest.Source)
		}
	}
	cBeforeTrash := srcOn.ThemeCursor([]byte("{}"))
	if err := shared.MoveToTrash(filepath.Join(storeDir, "classic")); err != nil {
		t.Fatalf("trash shadow pack: %v", err)
	}
	if srcOn.ThemeCursor([]byte("{}")) == cBeforeTrash {
		t.Fatal("ThemeCursor must advance when store/themes changes")
	}

	userOverride := sampleValidThemeFiles("celadon", "用户覆盖青瓷")
	writeThemeFolder(t, userDir, "celadon", userOverride)
	if pUser, ok := srcOn.FindExactThemePack("celadon"); !ok || pUser.Manifest.Source != "user" || pUser.Manifest.Name != "用户覆盖青瓷" {
		t.Fatalf("expected user override to shadow official pack, got %+v", pUser.Manifest)
	}
	if err := shared.MoveToTrash(filepath.Join(userDir, "celadon")); err != nil {
		t.Fatalf("trash user override: %v", err)
	}
	if pRestored, ok := srcOn.FindExactThemePack("celadon"); !ok || pRestored.Manifest.Source != "official" || pRestored.Manifest.Name != "拓展青瓷" {
		t.Fatalf("removing user override must restore official pack, got %+v", pRestored.Manifest)
	}

	// 3. File size boundary: 3 MiB hook.js accepted in official (6 MiB limit), rejected in user (2 MiB limit); >6 MiB rejected in official
	threeMiBHook := "/*" + strings.Repeat("a", 3<<20) + "*/\n" + officialFiles["hook.js"]
	sizeFiles := sampleValidThemeFiles("bigpack", "大体积包")
	sizeFiles["hook.js"] = threeMiBHook
	bigOfficialDir := writeThemeFolder(t, storeDir, "bigpack", sizeFiles)
	if _, err := ValidatePackDir(bigOfficialDir, "bigpack", "official"); err != nil {
		t.Fatalf("3 MiB hook.js must pass official 6 MiB limit: %v", err)
	}
	if _, err := ValidatePackDir(bigOfficialDir, "bigpack", "user"); err == nil || !strings.Contains(err.Error(), "exceeds") {
		t.Fatalf("3 MiB hook.js must fail user 2 MiB limit, got %v", err)
	}
	sevenMiBFiles := sampleValidThemeFiles("hugepack", "超限包")
	sevenMiBFiles["hook.js"] = "/*" + strings.Repeat("b", (6<<20)+64) + "*/\n" + officialFiles["hook.js"]
	hugeOfficialDir := writeThemeFolder(t, storeDir, "hugepack", sevenMiBFiles)
	if _, err := ValidatePackDir(hugeOfficialDir, "hugepack", "official"); err == nil || !strings.Contains(err.Error(), "exceeds") {
		t.Fatalf(">6 MiB hook.js must fail official 6 MiB limit, got %v", err)
	}
	_ = shared.MoveToTrash(hugeOfficialDir)

	// 4. Controller --safe-mode excludes both store/themes and user/themes
	writeThemeFolder(t, userDir, "useronly", sampleValidThemeFiles("useronly", "用户独立包"))
	if err := os.WriteFile(filepath.Join(tmp, "user", "config.json"), []byte(`{"theme":"celadon","modules":{"customJs":true}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	ctrlSafe := NewController(Options{
		RootDir: tmp,
		Source:  EmbeddedSource(),
		Cli:     CliOpts{SafeMode: true},
	})
	ctrlSafe.RebuildIfNeeded()
	if _, ok := ctrlSafe.ThemeChunkJS("celadon"); ok {
		t.Fatal("--safe-mode must exclude store/themes official packs")
	}
	if _, ok := ctrlSafe.ThemeChunkJS("useronly"); ok {
		t.Fatal("--safe-mode must exclude user/themes drop-in packs")
	}
	activeSafe, _, ok := ctrlSafe.PublishedTheme("")
	if !ok || activeSafe.Manifest.Source != "builtin" {
		t.Fatalf("--safe-mode must fall back to a builtin theme, got ok=%v source=%q", ok, activeSafe.Manifest.Source)
	}
}
