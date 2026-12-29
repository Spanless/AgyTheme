package pane

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/testkit"
)

func TestThemeCSSFollowsSettings(t *testing.T) {
	testkit.Isolate(t)
	root := t.TempDir()
	config := filepath.Join(root, "user", "config.json")
	src := bundle.EmbeddedSource()
	api := &API{RootDir: root, Source: src}
	handler := NewHandlerWithAPI(bundle.NewPanePage(src), "token", api)
	served := func(raw string) string {
		t.Helper()
		testkit.Write(t, root, map[string]string{"user/config.json": raw})
		req := httptest.NewRequest(http.MethodGet, "/api/themes/css?scope=pane", nil)
		req.Header.Set("x-sidecar-token", "token")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		theme := rec.Header().Get("X-AgyTheme-Theme")
		if rec.Code != http.StatusOK || (theme == "") != (rec.Body.Len() == 0) {
			t.Fatalf("config %q: status %d, theme %q, %d bytes", raw, rec.Code, theme, rec.Body.Len())
		}
		return theme
	}
	for raw, want := range map[string]string{
		`{"theme":"eclipse"}`:                             "eclipse",
		`{"theme":"eclipse","enabled":false}`:             "",
		`{"theme":"eclipse","modules":{"theme":false}}`:   "",
		`{"theme":"eclipse","modules":{"customJs":true},`: "",
	} {
		if got := served(raw); got != want {
			t.Errorf("config %q served theme %q, want %q", raw, got, want)
		}
	}

	// A config that cannot be read is the user's to repair. Saving over it would drop their settings.
	const broken = `{"theme":"eclipse",}`
	served(broken)
	on := true
	if _, err := api.SaveSettings(SettingsPatch{Enabled: &on}); err == nil {
		t.Error("saved over an unreadable config")
	}
	if raw, _ := os.ReadFile(config); string(raw) != broken {
		t.Errorf("unreadable config changed to %q", raw)
	}
}

func TestThemeSettingsMergeAndReset(t *testing.T) {
	testkit.Isolate(t)
	api := &API{RootDir: t.TempDir(), Source: bundle.EmbeddedSource()}
	num := func(v int) *int { return &v }
	save := func(patch map[string]*bundle.ThemeBackdropOverride) (map[string]bundle.ThemeBackdropOverride, error) {
		view, err := api.SaveSettings(SettingsPatch{ThemeSettings: patch})
		return view.Config.ThemeSettings, err
	}
	for _, patch := range []map[string]*bundle.ThemeBackdropOverride{
		{"eclipse": {ChatEdge: num(38)}, "washi": {ChatEdge: num(40)}},
		{"eclipse": {ChatFeather: num(0)}},
	} {
		if _, err := save(patch); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := save(map[string]*bundle.ThemeBackdropOverride{"eclipse": {ChatCore: num(40)}}); err == nil {
		t.Error("out of range value accepted")
	}
	got := api.ReadSettings().Config.ThemeSettings
	if e := got["eclipse"]; e.ChatEdge == nil || *e.ChatEdge != 38 || e.ChatFeather == nil || *e.ChatFeather != 0 || e.ChatCore != nil {
		t.Errorf("a partial save lost or added values: %+v", e)
	}
	got, err := save(map[string]*bundle.ThemeBackdropOverride{"eclipse": nil})
	if _, kept := got["washi"]; err != nil || len(got) != 1 || !kept {
		t.Errorf("reset of one theme left %+v, %v", got, err)
	}
}
