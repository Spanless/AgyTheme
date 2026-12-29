package bundle

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"sort"
	"strings"
)

// All child lookups stay relative to the directory handle, including the
// signature scan. A symlink inside a pack cannot resolve outside that pack.
func openThemeRoot(dir string) (*os.Root, []fs.DirEntry, error) {
	fi, err := os.Lstat(dir)
	if err != nil {
		return nil, nil, err
	}
	if fi.Mode()&os.ModeSymlink != 0 {
		return nil, nil, fmt.Errorf("symlink theme root is not allowed")
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, nil, err
	}
	current, err := root.Stat(".")
	if err == nil && !os.SameFile(fi, current) {
		err = errors.New("theme root changed while opening")
	}
	var entries []fs.DirEntry
	if err == nil {
		entries, err = fs.ReadDir(root.FS(), ".")
	}
	if err != nil {
		root.Close()
		return nil, nil, err
	}
	return root, entries, nil
}

const (
	userThemeFileLimit     = 2 * 1024 * 1024
	officialThemeFileLimit = 6 * 1024 * 1024
)

func themeFileLimit(source string) int64 {
	if source == "official" {
		return officialThemeFileLimit
	}
	return userThemeFileLimit
}

func readThemeFile(root *os.Root, name string, limit int64) (string, error) {
	fi, err := root.Lstat(name)
	if errors.Is(err, fs.ErrNotExist) {
		return "", fs.ErrNotExist
	}
	if err != nil {
		return "", err
	}
	if fi.Mode()&os.ModeSymlink != 0 {
		return "", fmt.Errorf("symlink file %q is not allowed", name)
	}
	if !fi.Mode().IsRegular() {
		return "", fmt.Errorf("%q is not a regular file", name)
	}
	if fi.Size() > limit {
		return "", fmt.Errorf("file %q exceeds %d bytes limit", name, limit)
	}
	file, err := root.Open(name)
	if err != nil {
		return "", err
	}
	defer file.Close()
	actual, err := file.Stat()
	if err != nil {
		return "", err
	}
	if !actual.Mode().IsRegular() || !os.SameFile(fi, actual) {
		return "", fmt.Errorf("file %q changed while opening", name)
	}
	b, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil {
		return "", err
	}
	if int64(len(b)) > limit {
		return "", fmt.Errorf("file %q exceeds %d bytes limit", name, limit)
	}
	return presentThemeFile(name, b)
}

func hasLiveSceneHookFile(root *os.Root, limit int64) bool {
	raw, err := readThemeFile(root, "hook.js", limit)
	if err != nil {
		return false
	}
	trimmed := strings.TrimSpace(raw)
	return trimmed != "" && strings.Contains(trimmed, "createLiveScene")
}

func readExternalThemePackDir(root *os.Root, dirID, sourceName string, disableJS bool, previous ThemePack) (*ThemePack, error) {
	return readExternalThemePackDirWithCatalog(defaultCatalog(), root, dirID, sourceName, disableJS, previous)
}

func readExternalThemePackDirWithCatalog(cat *slotCatalog, root *os.Root, dirID, sourceName string, disableJS bool, previous ThemePack) (*ThemePack, error) {
	if cat == nil {
		cat = defaultCatalog()
	}
	// Compile exactly the bytes we fingerprint. Avoid parsing every unchanged
	// palette and JS program each time a different theme or preference changes.
	limit := themeFileLimit(sourceName)
	packFiles := themePackFilesFor(cat)
	files := make(map[string]string, len(packFiles))
	hasBlockedHook := disableJS && hasLiveSceneHookFile(root, limit)
	h := sha256.New()
	fmt.Fprintf(h, "src:%s;js:%t;blocked:%t;cat:", sourceName, !disableJS, hasBlockedHook)
	h.Write(cat.hash[:])
	for _, name := range packFiles {
		if disableJS && name == "hook.js" {
			continue
		}
		raw, err := readThemeFile(root, name, limit)
		// Only an absent directory entry is optional. A disappearance after
		// Lstat is a failed read.
		if err == fs.ErrNotExist {
			h.Write([]byte("-:"))
			continue
		}
		if err != nil {
			return nil, fmt.Errorf("read %s: %w", name, err)
		}
		files[name] = raw
		fmt.Fprintf(h, "%d:", len(raw))
		h.Write([]byte(raw))
	}
	var hash [32]byte
	copy(hash[:], h.Sum(nil))
	if previous.inputHash == hash {
		return &previous, nil
	}
	pack, err := compilePackWithCatalog(cat, dirID, sourceName, disableJS, hasBlockedHook, func(name string) (string, error) { return files[name], nil })
	if err != nil {
		return nil, err
	}
	pack.inputHash = hash
	return pack, nil
}

// ValidatePackDir validates a theme directory on disk (including hook.js syntax) before atomic store installation.
func ValidatePackDir(dir, expectedID, sourceName string) (*ThemePack, error) {
	if !isValidThemeID(expectedID) {
		return nil, fmt.Errorf("invalid theme id %q", expectedID)
	}
	root, _, err := openThemeRoot(dir)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	return readExternalThemePackDir(root, expectedID, sourceName, false, ThemePack{})
}

func withoutHook(p ThemePack) ThemePack {
	if p.HookJS != "" {
		hadScene := p.Manifest.HasScene || strings.Contains(p.HookJS, "createLiveScene")
		p.inputHash = [32]byte{}
		p.HookJS = ""
		p.Manifest.HookRevision = ""
		p.Manifest.HasScene = false
		p.Manifest.HasBlockedScene = hadScene
		if p.Palette != nil {
			populateManifestDerived(&p.Manifest, p.Palette, p.IconsCSS, "", p.Manifest.Source)
			p.Manifest.HasBlockedScene = hadScene
		} else {
			p.Manifest.HasBackdrop = false
			p.Manifest.Backdrop = nil
		}
		p.setRevision()
	}
	return p
}

func (s Source) readUserThemes(publish bool) ([]ThemePack, []ThemeLoadError) {
	return s.readExternalThemes(s.UserThemesDir, "user", publish)
}

func (s Source) readExternalThemes(rawDir, sourceName string, publish bool) ([]ThemePack, []ThemeLoadError) {
	dir := strings.TrimSpace(rawDir)
	var prev map[string]ThemePack
	session := s.session
	if session != nil {
		session.mu.Lock()
		defer session.mu.Unlock()
		if sourceName == "official" {
			if session.storeDir == dir {
				prev = session.storeGood
			}
		} else if session.dir == dir {
			prev = session.good
		}
	}
	next := make(map[string]ThemePack)
	var issues []ThemeLoadError
	cat, catErr := s.slotCatalog()
	if catErr != nil {
		issues = append(issues, ThemeLoadError{ID: "catalog", Source: sourceName, Error: catErr.Error()})
		cat = defaultCatalog()
	}
	root, entries, err := openThemeRoot(dir)
	if err != nil {
		// Only a confirmed deletion drops the catalog. Transient directory
		// errors still respect a newly revoked customJs permission.
		if !errors.Is(err, fs.ErrNotExist) {
			issues = append(issues, ThemeLoadError{Source: sourceName, Error: fmt.Sprintf("read themes directory: %v", err)})
			for id, p := range prev {
				if s.DisableUserJS {
					p = withoutHook(p)
				}
				next[id] = p
			}
		}
	} else {
		defer root.Close()
		for _, entry := range entries {
			id := entry.Name()
			if ignoredThemeEntry(id) {
				continue
			}
			if entry.Type()&os.ModeSymlink != 0 {
				issues = append(issues, ThemeLoadError{ID: id, Source: sourceName, Error: "symlink theme folders are not allowed"})
				continue
			}
			if !entry.IsDir() {
				continue
			}
			if !isValidThemeID(id) {
				issues = append(issues, ThemeLoadError{ID: id, Source: sourceName, Error: fmt.Sprintf("invalid theme folder name %q (allowed: letters, digits, -, _)", id)})
				continue
			}
			old, ok := prev[id]
			pack, err := s.loadExternalPack(cat, root, id, sourceName, old, ok)
			if err != nil {
				issues = append(issues, ThemeLoadError{ID: id, Source: sourceName, Error: err.Error()})
			}
			if pack != nil {
				next[id] = *pack
			}
		}
	}
	if publish && session != nil {
		if sourceName == "official" {
			session.storeDir, session.storeGood = dir, next
		} else {
			session.dir, session.good = dir, next
		}
	}
	packs := make([]ThemePack, 0, len(next))
	for _, p := range next {
		packs = append(packs, p)
	}
	sort.Slice(packs, func(i, j int) bool { return packs[i].Manifest.ID < packs[j].Manifest.ID })
	return packs, issues
}

func (s Source) loadExternalPack(cat *slotCatalog, parent *os.Root, id, sourceName string, old ThemePack, hasOld bool) (*ThemePack, error) {
	fi, err := parent.Lstat(id)
	if err == nil && (!fi.IsDir() || fi.Mode()&os.ModeSymlink != 0) {
		return nil, fmt.Errorf("theme directory replaced by a symlink or file")
	}
	var root *os.Root
	if err == nil {
		root, err = parent.OpenRoot(id)
	}
	if err == nil {
		defer root.Close()
		actual, statErr := root.Stat(".")
		if statErr != nil || !os.SameFile(fi, actual) {
			return nil, errors.New("theme directory changed while opening")
		}
		pack, loadErr := readExternalThemePackDirWithCatalog(cat, root, id, sourceName, s.DisableUserJS, old)
		if loadErr == nil || errors.Is(loadErr, errUnsupportedPalette) {
			return pack, loadErr
		}
		err = loadErr
		hook, hookErr := root.Lstat("hook.js")
		if errors.Is(hookErr, fs.ErrNotExist) || (hookErr == nil && !hook.Mode().IsRegular()) {
			old = withoutHook(old)
			old.Manifest.HasBlockedScene = false
		}
	} else if errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	if !hasOld {
		return nil, err
	}
	if s.DisableUserJS {
		old = withoutHook(old)
	}
	return &old, err
}
