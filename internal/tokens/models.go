package tokens

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	agytheme "github.com/Spanless/AgyTheme"
	"github.com/Spanless/AgyTheme/internal/shared"
)

const (
	maxUserModels      = 2000
	maxPricePerMillion = 1_000_000.0
	antigravityPref    = "antigravity:"
	modelsSlashPref    = "models/"
)

type Pricing struct {
	InputPerMillion       float64 `json:"inputPerMillion"`
	CachedInputPerMillion float64 `json:"cachedInputPerMillion"`
	OutputPerMillion      float64 `json:"outputPerMillion"`
}

func validPriceComponent(v float64) bool {
	return !math.IsNaN(v) && !math.IsInf(v, 0) && v >= 0 && v <= maxPricePerMillion
}

func (p Pricing) invalid() bool {
	return !validPriceComponent(p.InputPerMillion) ||
		!validPriceComponent(p.CachedInputPerMillion) ||
		!validPriceComponent(p.OutputPerMillion)
}

func pricingEqual(a, b *Pricing) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	return a.InputPerMillion == b.InputPerMillion &&
		a.CachedInputPerMillion == b.CachedInputPerMillion &&
		a.OutputPerMillion == b.OutputPerMillion
}

type Model struct {
	ID          string   `json:"id"`
	DisplayName string   `json:"displayName"`
	Provider    string   `json:"provider"`
	Variants    []string `json:"variants"`
	Pricing     *Pricing `json:"pricing"`
}

func modelEqual(a, b Model) bool {
	return a.ID == b.ID &&
		a.DisplayName == b.DisplayName &&
		a.Provider == b.Provider &&
		slices.Equal(a.Variants, b.Variants) &&
		pricingEqual(a.Pricing, b.Pricing)
}

type catalogFile struct {
	Version   int     `json:"version,omitempty"`
	UpdatedAt string  `json:"updatedAt,omitempty"`
	Models    []Model `json:"models"`
}

type CatalogInfo struct {
	UpdatedAt      string   `json:"updatedAt"`
	Warning        string   `json:"warning,omitempty"`
	OverriddenCnt  int      `json:"overriddenCount"`
	UnmappedModels []string `json:"unmappedModels,omitempty"`
}

type Registry struct {
	updatedAt   string
	models      []Model
	ids         map[string]int
	variants    map[string]int
	overridden  map[string]bool
	fingerprint string
	warning     string
}

func variantKey(raw string) string {
	return strings.ToLower(strings.TrimSpace(raw))
}

func cloneModel(m Model) Model {
	out := m
	if m.Variants != nil {
		out.Variants = slices.Clone(m.Variants)
	} else {
		out.Variants = []string{}
	}
	if m.Pricing != nil {
		p := *m.Pricing
		out.Pricing = &p
	}
	return out
}

func sanitizeModel(m Model) (Model, error) {
	out := cloneModel(m)
	rawID := strings.TrimSpace(out.ID)
	out.ID = strings.ToLower(rawID)
	out.DisplayName = strings.TrimSpace(out.DisplayName)
	out.Provider = strings.TrimSpace(out.Provider)
	if out.ID == "" {
		return Model{}, errors.New("模型缺少 id")
	}
	if out.DisplayName == "" {
		out.DisplayName = rawID
	}
	if out.Provider == "" {
		out.Provider = "Custom"
	}
	cleanVariants := make([]string, 0, len(out.Variants))
	seen := map[string]bool{}
	for _, raw := range out.Variants {
		trimmed := strings.TrimSpace(raw)
		key := variantKey(trimmed)
		if key == "" || seen[key] {
			continue
		}
		seen[key] = true
		cleanVariants = append(cleanVariants, trimmed)
	}
	out.Variants = cleanVariants
	if out.Pricing != nil && out.Pricing.invalid() {
		return Model{}, fmt.Errorf("模型 %s 价格无效（须为 0 到 %.0f 之间的有限数值）", rawID, maxPricePerMillion)
	}
	return out, nil
}

type builtinCatalogData struct {
	updatedAt string
	models    []Model
}

var builtinCatalog = sync.OnceValue(func() builtinCatalogData {
	var file catalogFile
	if err := json.Unmarshal([]byte(shared.StripUtf8Bom(string(agytheme.DefaultModelsJSON))), &file); err != nil {
		return builtinCatalogData{}
	}
	out := make([]Model, 0, len(file.Models))
	for _, m := range file.Models {
		if clean, err := sanitizeModel(m); err == nil {
			out = append(out, clean)
		}
	}
	return builtinCatalogData{updatedAt: strings.TrimSpace(file.UpdatedAt), models: out}
})

func buildRegistry(updatedAt string, models []Model, overridden map[string]bool, warning string) *Registry {
	r := &Registry{
		updatedAt:  updatedAt,
		models:     make([]Model, 0, len(models)),
		ids:        make(map[string]int, len(models)),
		variants:   make(map[string]int, len(models)*4),
		overridden: overridden,
		warning:    warning,
	}
	for _, m := range models {
		idx := len(r.models)
		r.models = append(r.models, cloneModel(m))
		r.ids[m.ID] = idx
		r.variants[variantKey(m.ID)] = idx
		for _, v := range m.Variants {
			key := variantKey(v)
			if key == "" {
				continue
			}
			if _, exists := r.variants[key]; !exists {
				r.variants[key] = idx
			}
		}
	}
	for idx, m := range r.models {
		if dnKey := variantKey(m.DisplayName); dnKey != "" {
			if _, exists := r.variants[dnKey]; !exists {
				r.variants[dnKey] = idx
			}
		}
	}
	raw, _ := json.Marshal(r.models)
	h := sha256.New()
	_, _ = h.Write([]byte("resolver-v2\x00"))
	_, _ = h.Write(raw)
	sum := h.Sum(nil)
	r.fingerprint = hex.EncodeToString(sum[:8])
	return r
}

func defaultRegistry(warning string) *Registry {
	base := builtinCatalog()
	return buildRegistry(base.updatedAt, base.models, map[string]bool{}, warning)
}

func LoadRegistry(userModelsPath string) *Registry {
	base := builtinCatalog()
	if strings.TrimSpace(userModelsPath) == "" {
		return defaultRegistry("")
	}
	raw, err := os.ReadFile(userModelsPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return defaultRegistry("")
		}
		return defaultRegistry("无法读取 user/models.json，已回退内置费率")
	}
	var file catalogFile
	if err := json.Unmarshal([]byte(shared.StripUtf8Bom(string(raw))), &file); err != nil {
		return defaultRegistry(fmt.Sprintf("user/models.json 格式错误（%v），已回退内置费率", err))
	}
	if len(file.Models) == 0 {
		return defaultRegistry("user/models.json 缺少 models 列表，已回退内置费率")
	}
	if len(file.Models) > maxUserModels {
		return defaultRegistry(fmt.Sprintf("user/models.json 模型数超过上限 %d，已回退内置费率", maxUserModels))
	}

	userByID := make(map[string]Model, len(file.Models))
	userOrder := make([]string, 0, len(file.Models))
	var warnings []string
	for _, rawModel := range file.Models {
		clean, verr := sanitizeModel(rawModel)
		if verr != nil {
			warnings = append(warnings, verr.Error())
			continue
		}
		if _, dup := userByID[clean.ID]; dup {
			warnings = append(warnings, fmt.Sprintf("重复的模型 id：%s", clean.ID))
			continue
		}
		userByID[clean.ID] = clean
		userOrder = append(userOrder, clean.ID)
	}
	if len(userOrder) == 0 {
		return defaultRegistry("user/models.json 中没有有效模型，已回退内置费率")
	}

	// User entries override matching built-in IDs and claim listed variants while preserving newer built-in models.
	claimedVariants := map[string]string{}
	for _, id := range userOrder {
		m := userByID[id]
		claimedVariants[variantKey(m.ID)] = m.ID
		for _, v := range m.Variants {
			k := variantKey(v)
			if owner, ok := claimedVariants[k]; ok && owner != m.ID {
				warnings = append(warnings, fmt.Sprintf("别名 %s 同时属于 %s 与 %s", v, owner, m.ID))
				continue
			}
			claimedVariants[k] = m.ID
		}
	}

	baseByID := make(map[string]Model, len(base.models))
	for _, m := range base.models {
		baseByID[m.ID] = m
	}

	merged := make([]Model, 0, len(base.models)+len(userOrder))
	overridden := map[string]bool{}
	emitted := map[string]bool{}

	for _, bm := range base.models {
		if um, ok := userByID[bm.ID]; ok {
			merged = append(merged, um)
			emitted[bm.ID] = true
			if !modelEqual(bm, um) {
				overridden[bm.ID] = true
			}
			continue
		}
		kept := cloneModel(bm)
		filtered := make([]string, 0, len(kept.Variants))
		for _, v := range kept.Variants {
			if owner, taken := claimedVariants[variantKey(v)]; !taken || owner == bm.ID {
				filtered = append(filtered, v)
			}
		}
		kept.Variants = filtered
		merged = append(merged, kept)
		emitted[bm.ID] = true
	}
	for _, id := range userOrder {
		if emitted[id] {
			continue
		}
		merged = append(merged, userByID[id])
		overridden[id] = true
	}

	updatedAt := strings.TrimSpace(file.UpdatedAt)
	if updatedAt == "" {
		updatedAt = base.updatedAt
	}
	warnText := ""
	if len(warnings) > 0 {
		if len(warnings) > 2 {
			warnText = strings.Join(warnings[:2], "；") + fmt.Sprintf("（另有 %d 项提示）", len(warnings)-2)
		} else {
			warnText = strings.Join(warnings, "；")
		}
	}
	return buildRegistry(updatedAt, merged, overridden, warnText)
}

func EnsureUserModelsFile(userModelsPath string) (bool, error) {
	if strings.TrimSpace(userModelsPath) == "" {
		return false, nil
	}
	if _, err := os.Stat(userModelsPath); err == nil {
		return false, nil
	}
	if err := writeAtomicFile(userModelsPath, agytheme.DefaultModelsJSON, 0o644); err != nil {
		return false, err
	}
	return true, nil
}

func writeAtomicFile(path string, data []byte, perm os.FileMode) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, "."+filepath.Base(path)+".*.tmp")
	if err != nil {
		return err
	}
	tmp := f.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = shared.MoveToTrash(tmp)
		}
	}()
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	if err := os.Chmod(tmp, perm); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		return err
	}
	cleanup = false
	return nil
}

func (r *Registry) Fingerprint() string { return r.fingerprint }
func (r *Registry) Warning() string     { return r.warning }

var effortParenTokens = map[string]bool{
	"low":      true,
	"medium":   true,
	"med":      true,
	"high":     true,
	"xhigh":    true,
	"max":      true,
	"min":      true,
	"minimal":  true,
	"none":     true,
	"off":      true,
	"auto":     true,
	"fast":     true,
	"standard": true,
	"thinking": true,
	"extended": true,
	"effort":   true,
	"tier":     true,
	"tiered":   true,
	"preview":  true,
}

var effortSlugSuffixes = []string{
	"-xhigh",
	"-high",
	"-medium",
	"-low",
	"-max",
	"-minimal",
	"-thinking",
	"-tiered",
	"-preview",
	"-latest",
}

func isEffortParenQualifier(inner string) bool {
	tokens := strings.FieldsFunc(inner, func(r rune) bool {
		return r == ' ' || r == '\t' || r == ',' || r == '-' || r == '/' || r == '+'
	})
	if len(tokens) == 0 {
		return false
	}
	for _, tok := range tokens {
		if !effortParenTokens[tok] {
			return false
		}
	}
	return true
}

func stripTrailingParenQualifier(s string) (string, bool) {
	if !strings.HasSuffix(s, ")") {
		return "", false
	}
	open := strings.LastIndexByte(s, '(')
	if open <= 0 {
		return "", false
	}
	inner := strings.TrimSpace(s[open+1 : len(s)-1])
	if !isEffortParenQualifier(inner) {
		return "", false
	}
	base := strings.TrimSpace(s[:open])
	if base == "" {
		return "", false
	}
	return base, true
}

func isEightDigitReleaseDate(s string) bool {
	if len(s) != 8 || s[0] != '2' || s[1] != '0' {
		return false
	}
	for i := 2; i < 8; i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func stripTrailingSlugQualifier(s string) (string, bool) {
	for _, suf := range effortSlugSuffixes {
		if base, ok := strings.CutSuffix(s, suf); ok && base != "" {
			return base, true
		}
	}
	if len(s) > 9 && s[len(s)-9] == '-' && isEightDigitReleaseDate(s[len(s)-8:]) {
		return s[:len(s)-9], true
	}
	return "", false
}

func (r *Registry) lookupKey(key string) *Model {
	if key == "" {
		return nil
	}
	if idx, ok := r.variants[antigravityPref+key]; ok {
		return &r.models[idx]
	}
	if idx, ok := r.variants[key]; ok {
		return &r.models[idx]
	}
	return nil
}

func (r *Registry) resolveCandidate(c string) *Model {
	if m := r.lookupKey(c); m != nil {
		return m
	}
	cur := c
	for range 3 {
		next, ok := stripTrailingParenQualifier(cur)
		if !ok {
			break
		}
		if m := r.lookupKey(next); m != nil {
			return m
		}
		cur = next
	}
	cur = c
	for range 3 {
		next, ok := stripTrailingSlugQualifier(cur)
		if !ok {
			break
		}
		if m := r.lookupKey(next); m != nil {
			return m
		}
		cur = next
	}
	return nil
}

func (r *Registry) resolve(raw string) *Model {
	key := variantKey(raw)
	if key == "" {
		return nil
	}
	if m := r.resolveCandidate(key); m != nil {
		return m
	}
	if stripped, ok := strings.CutPrefix(key, antigravityPref); ok && stripped != "" {
		if m := r.resolveCandidate(stripped); m != nil {
			return m
		}
	}
	if stripped, ok := strings.CutPrefix(key, modelsSlashPref); ok && stripped != "" {
		if m := r.resolveCandidate(stripped); m != nil {
			return m
		}
	}
	return nil
}

func (r *Registry) Normalize(raw string) string {
	if m := r.resolve(raw); m != nil {
		return m.ID
	}
	k := variantKey(raw)
	if k == "" {
		return "unknown"
	}
	return k
}

func (r *Registry) IsMapped(canonical string) bool {
	_, ok := r.ids[canonical]
	return ok
}

func (r *Registry) DisplayName(canonical string) string {
	if idx, ok := r.ids[canonical]; ok {
		return r.models[idx].DisplayName
	}
	return canonical
}

func (r *Registry) Price(canonical string, usage Totals) (costUSD float64, priced bool) {
	idx, ok := r.ids[canonical]
	if !ok {
		return 0, false
	}
	p := r.models[idx].Pricing
	if p == nil {
		return 0, false
	}
	cached := min(usage.CachedInputTokens, usage.InputTokens)
	uncached := usage.InputTokens - cached
	cost := (float64(uncached)*p.InputPerMillion +
		float64(cached)*p.CachedInputPerMillion +
		float64(usage.OutputTokens)*p.OutputPerMillion) / 1_000_000
	return cost, true
}

func (r *Registry) Info(unmapped []string) CatalogInfo {
	return CatalogInfo{
		UpdatedAt:      r.updatedAt,
		Warning:        r.warning,
		OverriddenCnt:  len(r.overridden),
		UnmappedModels: unmapped,
	}
}
