package pane

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Spanless/AgyTheme/internal/bundle"
)

func TestAPIReadsDropInUserThemesAndErrors(t *testing.T) {
	tmp := t.TempDir()
	userThemes := filepath.Join(tmp, "user", "themes")
	validDir := filepath.Join(userThemes, "jade")
	brokenDir := filepath.Join(userThemes, "broken")
	if err := os.MkdirAll(validDir, 0o755); err != nil {
		t.Fatalf("mkdir valid: %v", err)
	}
	if err := os.MkdirAll(brokenDir, 0o755); err != nil {
		t.Fatalf("mkdir broken: %v", err)
	}

	if err := os.WriteFile(filepath.Join(validDir, "theme.json"), []byte(`{
  "id": "jade",
  "name": "翠玉",
  "subtitle": "Jade",
  "order": 80,
  "accent": { "light": "#1E6B55", "dark": "#6BC9AF" },
  "swatches": { "light": ["#E7F0EC", "#F5FAF8", "#EDF5F2", "#1E6B55"], "dark": ["#0E1715", "#14211E", "#1A2B27", "#6BC9AF"] }
}`), 0o644); err != nil {
		t.Fatalf("write theme.json: %v", err)
	}
	if err := os.WriteFile(filepath.Join(validDir, "palette.json"), []byte(`{
  "version": 1,
  "light": {
    "surfaces": {
      "shell": "#E7F0EC", "background": "#F5FAF8", "card": "#EDF5F2", "popover": "#F9FCFB",
      "secondary": "#E2ECE8", "muted": "#EAF2EF", "sidebarSecondary": "#DCE9E4", "sidebarMuted": "#E2EEE9"
    },
    "ink": { "foreground": "#162A24", "secondary": "#334E47", "muted": "#4A655D", "placeholder": "#607B73" },
    "brand": { "primary": "#1E6B55", "primaryForeground": "#FFFFFF", "accent": "#1E6B55", "accentForeground": "#FFFFFF" }
  },
  "dark": {
    "surfaces": {
      "shell": "#0E1715", "background": "#14211E", "card": "#1A2B27", "popover": "#1F332E",
      "secondary": "#213631", "muted": "#182824", "sidebarSecondary": "#1E322D", "sidebarMuted": "#162622"
    },
    "ink": { "foreground": "#E5F2EE", "secondary": "#B9D1CA", "muted": "#93B0A8", "placeholder": "#76938B" },
    "brand": { "primary": "#6BC9AF", "primaryForeground": "#0C1815", "accent": "#6BC9AF", "accentForeground": "#0C1815", "error": "#FF9BA5" }
  }
}`), 0o644); err != nil {
		t.Fatalf("write palette.json: %v", err)
	}
	if err := os.WriteFile(filepath.Join(brokenDir, "theme.json"), []byte(`{"id":"broken","name":"Broken"}`), 0o644); err != nil {
		t.Fatalf("write broken theme.json: %v", err)
	}

	api := &API{RootDir: tmp, Source: bundle.EmbeddedSource()}

	settings := api.ReadSettings()
	if settings.UserThemesDir != userThemes {
		t.Errorf("expected UserThemesDir=%q, got %q", userThemes, settings.UserThemesDir)
	}
	foundJade := false
	for _, mf := range settings.Themes {
		if mf.ID == "jade" && mf.Source == "user" {
			foundJade = true
		}
	}
	if !foundJade {
		t.Errorf("expected jade in SettingsView.Themes")
	}
	if len(settings.ThemeErrors) != 1 || settings.ThemeErrors[0].ID != "broken" {
		t.Errorf("expected 1 ThemeError for broken, got %+v", settings.ThemeErrors)
	}

	themesView := api.ReadThemes()
	if len(themesView.ThemeErrors) != 1 || themesView.ThemeErrors[0].ID != "broken" {
		t.Errorf("expected ThemesView.ThemeErrors to report broken, got %+v", themesView.ThemeErrors)
	}

	if css := api.ReadThemeCSS("jade", "studio"); !strings.Contains(css, `html[data-ag-theme="jade"]`) {
		t.Errorf("ReadThemeCSS(jade, studio) missing compiled studio CSS")
	}
	if preview := api.ReadStudioPreviewCSS(); !strings.Contains(preview, `.ag-st-stage[data-scene-theme="jade"]`) {
		t.Errorf("ReadStudioPreviewCSS missing jade preview tokens")
	}
}
