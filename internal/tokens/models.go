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
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	return strings.Join(strings.Fields(strings.ToLower(trimmed)), " ")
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
	out := make([]Model, 0, len(file.Models)+1)
	seen := make(map[string]bool, len(file.Models)+1)
	for _, m := range file.Models {
		if clean, err := sanitizeModel(m); err == nil {
			out = append(out, clean)
			seen[clean.ID] = true
		}
	}
	for _, extra := range supplementalBuiltinModels() {
		if clean, err := sanitizeModel(extra); err == nil && !seen[clean.ID] {
			out = append(out, clean)
			seen[clean.ID] = true
		}
	}
	return builtinCatalogData{updatedAt: strings.TrimSpace(file.UpdatedAt), models: out}
})

func supplementalBuiltinModels() []Model {
	return []Model{
		{
			ID:          "gemini-helium",
			DisplayName: "Gemini Helium",
			Provider:    "Google",
			Variants: []string{
				"google/gemini-helium",
				"gemini-4-helium",
				"google/gemini-4-helium",
				"Gemini Helium",
				"Gemini 4 Helium",
				"Orchestrator (Helium)",
				"antigravity:Orchestrator (Helium)",
			},
			Pricing: &Pricing{
				InputPerMillion:       1.5,
				CachedInputPerMillion: 0.075,
				OutputPerMillion:      7.5,
			},
		},
	}
}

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
	for idx, m := range r.models {
		r.registerFallbackAliases(idx, m)
	}
	raw, _ := json.Marshal(r.models)
	h := sha256.New()
	_, _ = h.Write([]byte("resolver-v3\x00"))
	_, _ = h.Write(raw)
	sum := h.Sum(nil)
	r.fingerprint = hex.EncodeToString(sum[:8])
	return r
}

var genericGeminiTiers = map[string]bool{
	"pro":          true,
	"flash":        true,
	"lite":         true,
	"ultra":        true,
	"nano":         true,
	"exp":          true,
	"experimental": true,
	"thinking":     true,
	"live":         true,
}

func geminiElementCodename(id string) (string, bool) {
	var elem string
	if rest, ok := strings.CutPrefix(id, "gemini-4-"); ok {
		elem = rest
	} else if rest, ok := strings.CutPrefix(id, "gemini-"); ok {
		elem = rest
	} else {
		return "", false
	}
	if elem == "" || genericGeminiTiers[elem] {
		return "", false
	}
	for i := 0; i < len(elem); i++ {
		if elem[i] < 'a' || elem[i] > 'z' {
			return "", false
		}
	}
	return elem, true
}

func collapseSeparators(s string, sep byte) string {
	var b strings.Builder
	b.Grow(len(s))
	pending := false
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c == ' ' || c == '-' || c == '_' {
			if b.Len() > 0 {
				pending = true
			}
			continue
		}
		if pending {
			b.WriteByte(sep)
			pending = false
		}
		b.WriteByte(c)
	}
	return b.String()
}

func dotDigitsToSep(s string, sep byte) string {
	if !strings.ContainsRune(s, '.') {
		return s
	}
	buf := []byte(s)
	for i := 1; i+1 < len(buf); i++ {
		if buf[i] == '.' && buf[i-1] >= '0' && buf[i-1] <= '9' && buf[i+1] >= '0' && buf[i+1] <= '9' {
			buf[i] = sep
		}
	}
	return string(buf)
}

func (r *Registry) addFallbackVariant(key string, idx int) {
	k := variantKey(key)
	if k == "" {
		return
	}
	if _, exists := r.variants[k]; !exists {
		r.variants[k] = idx
	}
}

func (r *Registry) registerFallbackAliases(idx int, m Model) {
	seeds := make([]string, 0, len(m.Variants)+2)
	seeds = append(seeds, m.ID, m.DisplayName)
	seeds = append(seeds, m.Variants...)
	for _, raw := range seeds {
		k := variantKey(raw)
		if k == "" {
			continue
		}
		hyph := collapseSeparators(k, '-')
		spac := collapseSeparators(k, ' ')
		r.addFallbackVariant(hyph, idx)
		r.addFallbackVariant(spac, idx)
		r.addFallbackVariant(dotDigitsToSep(hyph, '-'), idx)
		r.addFallbackVariant(dotDigitsToSep(spac, ' '), idx)
	}
	if elem, ok := geminiElementCodename(m.ID); ok {
		r.addFallbackVariant("gemini-"+elem, idx)
		r.addFallbackVariant("gemini "+elem, idx)
		r.addFallbackVariant("gemini-4-"+elem, idx)
		r.addFallbackVariant("gemini 4 "+elem, idx)
		r.addFallbackVariant("google/gemini-"+elem, idx)
		r.addFallbackVariant("google/gemini-4-"+elem, idx)
		r.addFallbackVariant("orchestrator ("+elem+")", idx)
		r.addFallbackVariant("orchestrator-"+elem, idx)
		r.addFallbackVariant("antigravity:orchestrator ("+elem+")", idx)
	}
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
	} else if !errors.Is(err, os.ErrNotExist) {
		return false, err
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
	"low":          true,
	"medium":       true,
	"med":          true,
	"high":         true,
	"xhigh":        true,
	"extra":        true,
	"ultra":        true,
	"max":          true,
	"min":          true,
	"minimal":      true,
	"none":         true,
	"off":          true,
	"auto":         true,
	"fast":         true,
	"standard":     true,
	"thinking":     true,
	"reasoning":    true,
	"extended":     true,
	"effort":       true,
	"tier":         true,
	"tiered":       true,
	"preview":      true,
	"latest":       true,
	"exp":          true,
	"experimental": true,
	"beta":         true,
}

var effortSlugSuffixes = []string{
	"-extra-high",
	"-x-high",
	"-xhigh",
	"-high",
	"-medium",
	"-med",
	"-low",
	"-extra",
	"-max",
	"-minimal",
	"-min",
	"-thinking",
	"-reasoning",
	"-extended",
	"-tiered",
	"-fast",
	"-auto",
	"-preview",
	"-latest",
	"-experimental",
	"-exp",
	"-beta",
}

var knownModelPrefixes = []string{
	antigravityPref,
	modelsSlashPref,
	"google/",
	"anthropic/",
	"openai/",
}

func normalizeXHighToken(s string) string {
	return strings.ReplaceAll(s, "x-high", "xhigh")
}

func isEffortParenQualifier(inner string) bool {
	norm := normalizeXHighToken(inner)
	tokens := strings.FieldsFunc(norm, func(r rune) bool {
		return r == ' ' || r == '\t' || r == ',' || r == '-' || r == '_' || r == '/' || r == '+'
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

func (r *Registry) lookupNormalized(key string) *Model {
	if m := r.lookupKey(key); m != nil {
		return m
	}
	if strings.ContainsRune(key, '_') {
		if m := r.lookupKey(strings.ReplaceAll(key, "_", "-")); m != nil {
			return m
		}
	}
	return nil
}

func (r *Registry) resolveCandidate(c string) *Model {
	if m := r.lookupNormalized(c); m != nil {
		return m
	}
	cur := strings.ReplaceAll(c, "_", "-")
	for range 6 {
		next, ok := stripTrailingParenQualifier(cur)
		if !ok {
			next, ok = stripTrailingSlugQualifier(cur)
		}
		if !ok {
			break
		}
		if m := r.lookupNormalized(next); m != nil {
			return m
		}
		cur = next
	}
	return nil
}

func stripModelPrefix(s string) (string, bool) {
	for _, pref := range knownModelPrefixes {
		if rest, ok := strings.CutPrefix(s, pref); ok {
			rest = strings.TrimSpace(rest)
			if rest != "" {
				return rest, true
			}
		}
	}
	return "", false
}

func (r *Registry) resolve(raw string) *Model {
	key := variantKey(raw)
	if key == "" {
		return nil
	}
	if m := r.resolveCandidate(key); m != nil {
		return m
	}
	cur := key
	for range 3 {
		next, ok := stripModelPrefix(cur)
		if !ok {
			break
		}
		if m := r.resolveCandidate(next); m != nil {
			return m
		}
		cur = next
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
	if m := r.resolve(canonical); m != nil {
		return m.DisplayName
	}
	return FormatModelDisplayName(canonical)
}

var specialModelWords = map[string]string{
	"gpt":      "GPT",
	"oss":      "OSS",
	"llm":      "LLM",
	"ai":       "AI",
	"vl":       "VL",
	"xhigh":    "XHigh",
	"deepseek": "DeepSeek",
}

func isParamScaleToken(low string) bool {
	if len(low) < 2 {
		return false
	}
	last := low[len(low)-1]
	if last != 'b' && last != 'k' && last != 'm' {
		return false
	}
	for i := 0; i < len(low)-1; i++ {
		if low[i] < '0' || low[i] > '9' {
			return false
		}
	}
	return true
}

func formatModelWord(tok, prevFormatted string, inParen bool) string {
	low := strings.ToLower(tok)
	if mapped, ok := specialModelWords[low]; ok {
		return mapped
	}
	if !inParen {
		if low == "o1" || low == "o3" || low == "o4" {
			return low
		}
		if (prevFormatted == "o1" || prevFormatted == "o3" || prevFormatted == "o4") && (low == "mini" || low == "pro") {
			return low
		}
	}
	if isParamScaleToken(low) {
		return strings.ToUpper(low)
	}
	for i := 0; i < len(tok); i++ {
		if tok[i] >= 'A' && tok[i] <= 'Z' {
			return tok
		}
	}
	for i := 0; i < len(tok); i++ {
		if tok[i] >= 'a' && tok[i] <= 'z' {
			return tok[:i] + string(tok[i]-'a'+'A') + tok[i+1:]
		}
	}
	return tok
}

func startsWithASCIIDigit(s string) bool {
	return len(s) > 0 && s[0] >= '0' && s[0] <= '9'
}

func shouldJoinWithHyphen(prev, cur string) bool {
	if prev == "GPT" && (startsWithASCIIDigit(cur) || cur == "OSS") {
		return true
	}
	if (prev == "o1" || prev == "o3" || prev == "o4") && (cur == "mini" || cur == "pro") {
		return true
	}
	if prev == "Flash" && cur == "Lite" {
		return true
	}
	return false
}

func FormatModelDisplayName(raw string) string {
	s := strings.TrimSpace(raw)
	low := strings.ToLower(s)
	if low == "" || low == "unknown" || low == antigravityDefaultModel {
		return "Unknown"
	}
	for range 3 {
		found := false
		for _, pref := range knownModelPrefixes {
			if len(s) > len(pref) && strings.EqualFold(s[:len(pref)], pref) {
				rest := strings.TrimSpace(s[len(pref):])
				if rest != "" {
					s = rest
					found = true
					break
				}
			}
		}
		if !found {
			break
		}
	}

	var out strings.Builder
	prevWord := ""
	appendChunkWords := func(chunk string) {
		norm := strings.ReplaceAll(strings.ReplaceAll(chunk, "x-high", "xhigh"), "X-High", "XHigh")
		words := strings.FieldsFunc(norm, func(r rune) bool {
			return r == ' ' || r == '\t' || r == '-' || r == '_'
		})
		for _, w := range words {
			fw := formatModelWord(w, prevWord, false)
			if fw == "" {
				continue
			}
			if out.Len() > 0 {
				if shouldJoinWithHyphen(prevWord, fw) {
					out.WriteByte('-')
				} else {
					out.WriteByte(' ')
				}
			}
			out.WriteString(fw)
			prevWord = fw
		}
	}

	for i := 0; i < len(s); {
		openRel := strings.IndexByte(s[i:], '(')
		if openRel < 0 {
			appendChunkWords(s[i:])
			break
		}
		if openRel > 0 {
			appendChunkWords(s[i : i+openRel])
		}
		openIdx := i + openRel
		closeRel := strings.IndexByte(s[openIdx+1:], ')')
		if closeRel < 0 {
			appendChunkWords(s[openIdx+1:])
			break
		}
		inner := s[openIdx+1 : openIdx+1+closeRel]
		innerNorm := strings.ReplaceAll(strings.ReplaceAll(inner, "x-high", "xhigh"), "X-High", "XHigh")
		innerTokens := strings.FieldsFunc(innerNorm, func(r rune) bool {
			return r == ' ' || r == '\t' || r == '-' || r == '_' || r == ',' || r == '/'
		})
		if len(innerTokens) > 0 {
			formattedInner := make([]string, 0, len(innerTokens))
			prevInner := ""
			for _, tok := range innerTokens {
				fw := formatModelWord(tok, prevInner, true)
				if fw != "" {
					formattedInner = append(formattedInner, fw)
					prevInner = fw
				}
			}
			if len(formattedInner) > 0 {
				if out.Len() > 0 {
					out.WriteByte(' ')
				}
				out.WriteByte('(')
				out.WriteString(strings.Join(formattedInner, " "))
				out.WriteByte(')')
				prevWord = ""
			}
		}
		i = openIdx + 1 + closeRel + 1
	}

	if out.Len() == 0 {
		return "Unknown"
	}
	return out.String()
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
