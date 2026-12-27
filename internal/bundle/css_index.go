package bundle

import (
	"slices"
	"strings"
)

// Chromium files every rule under one id, class, attribute or tag of its subject and tests it only on
// elements that have it. A subject like :is(.a, .b) has no such key, so the rule is tested on every element
// of the page each time styles are recalculated. indexCSS splits these subjects into one selector per key.
// Matches, specificity and order stay the same.
func indexCSS(text string) string {
	var out strings.Builder
	out.Grow(len(text) * 2)
	frames := []indexFrame{{}}
	start := 0
	for i := 0; i < len(text); {
		switch c := text[i]; c {
		case '/', '"', '\'', '\\', '(', '[':
			i = skipCSS(text, i)
			continue
		case ';', '}':
			out.WriteString(text[start : i+1])
			start = i + 1
			if c == '}' && len(frames) > 1 {
				frames = frames[:len(frames)-1]
			}
		case '{':
			lead, sel := splitPrelude(text[start:i])
			next := frames[len(frames)-1]
			out.WriteString(lead)
			switch {
			case next.raw || strings.HasPrefix(sel, "--") || strings.HasPrefix(sel, "@") && strings.Contains(sel, "keyframes"):
				next.raw = true
				out.WriteString(sel)
			case strings.HasPrefix(sel, "@"):
				if roots, ok := strings.CutPrefix(sel, "@scope"); ok {
					next.scope = nil
					if roots = strings.TrimSpace(roots); strings.HasPrefix(roots, "(") {
						next.scope = next.keys(roots[1 : skipCSS(roots, 0)-1])
					}
					next.parent = next.scope
				}
				out.WriteString(sel)
			default:
				sel, next.parent = next.rewrite(sel)
				out.WriteString(sel)
			}
			out.WriteByte('{')
			start = i + 1
			frames = append(frames, next)
		}
		i++
	}
	out.WriteString(text[start:])
	return out.String()
}

// More selectors than this cost more in size than they save.
const maxIndexedSelectors = 48

// indexFrame is an open block. parent and scope hold the keys of what & and :scope stand for, nil if unknown.
type indexFrame struct {
	parent, scope []string
	raw           bool
}

func (f indexFrame) rewrite(list string) (string, []string) {
	var sels, keys []string
	known := true
	for _, sel := range splitCSS(list, ",") {
		sel = strings.TrimSpace(sel)
		head, subject := cutSubject(sel)
		found := f.variants(subject)
		if len(found) == 0 || len(found) > maxIndexedSelectors {
			known = false
			sels = append(sels, sel)
			continue
		}
		for _, v := range found {
			sels = append(sels, head+v.text)
			keys = append(keys, v.key)
		}
	}
	if !known {
		keys = nil
	}
	return strings.Join(sels, ", "), dedupe(keys)
}

type indexVariant struct{ text, key string }

// variants returns compounds that together match what subject matches, each with its own key, or nil.
func (f indexFrame) variants(subject string) []indexVariant {
	parts := compoundParts(subject)
	var tag string
	for _, p := range parts {
		switch cssKeyKind(p) {
		case 'k':
			return []indexVariant{{subject, p}}
		case 't':
			tag = p
		}
	}
	var best []indexVariant
	use := func(v []indexVariant) {
		if len(v) > 0 && (best == nil || len(v) < len(best)) {
			best = v
		}
	}
	for i, p := range parts {
		if p == "&" || p == ":scope" {
			keys := f.parent
			if p == ":scope" {
				keys = f.scope
			}
			use(withKeys(parts, keys))
			continue
		}
		args, where := matchesAny(p)
		if len(args) == 0 {
			continue
		}
		var all []indexVariant
		most, ok := [3]int{}, true
		for _, a := range args {
			s, fine := cssSpecificity(a)
			if ok = ok && fine; slices.Compare(s[:], most[:]) > 0 {
				most = s
			}
		}
		for _, a := range args {
			_, last := cutSubject(a)
			keys := f.keysOf(last)
			if keys == nil {
				all = nil
				break
			}
			swap, exact := ":where("+a+")", where
			if s, _ := cssSpecificity(a); !where && ok {
				pad, fits := padSpecificity(most, s)
				if fits {
					swap = ":is(" + a + ")" + pad
				} else {
					// A tag beside a class has more tags than the class, so only the pad may count.
					pad, fits = padSpecificity(most, [3]int{})
					swap += pad
				}
				exact = fits
			}
			if !exact {
				all = append(all, withKeys(parts, keys)...)
				continue
			}
			single := slices.Clone(parts)
			single[i] = swap
			if len(keys) == 1 && len(cssOwnKey(last)) > 0 {
				all = append(all, indexVariant{strings.Join(single, ""), keys[0]})
			} else {
				all = append(all, withKeys(single, keys)...)
			}
		}
		use(all)
	}
	if tag != "" && (best == nil || slices.ContainsFunc(best, func(v indexVariant) bool { return cssKeyKind(v.key) == 't' })) {
		return []indexVariant{{subject, tag}}
	}
	return best
}

func (f indexFrame) keysOf(compound string) []string {
	var keys []string
	for _, v := range f.variants(compound) {
		keys = append(keys, v.key)
	}
	return dedupe(keys)
}

func (f indexFrame) keys(list string) []string {
	_, keys := f.rewrite(list)
	return keys
}

// withKeys repeats a compound once per key. :where adds no specificity.
func withKeys(parts, keys []string) (out []indexVariant) {
	at := 0
	if len(parts) > 0 && (parts[0] == "&" || parts[0] == "*" || cssKeyKind(parts[0]) == 't') {
		at = 1
	}
	for _, k := range keys {
		out = append(out, indexVariant{strings.Join(parts[:at], "") + ":where(" + k + ")" + strings.Join(parts[at:], ""), k})
	}
	return out
}

func cssOwnKey(compound string) string {
	for _, p := range compoundParts(compound) {
		if k := cssKeyKind(p); k == 'k' {
			return p
		}
	}
	return ""
}

// cssKeyKind tells what a simple selector can be filed under: k for an id, class or attribute, t for a tag.
// Nearly every element has a class, so [class*=…] is no better than no key at all.
func cssKeyKind(p string) byte {
	switch c := p[0]; {
	case c == '#' || c == '.':
		return 'k'
	case c == '[':
		name := strings.TrimLeft(p[1:], " ")
		if n := strings.IndexAny(name, " ~|^$*=]"); n >= 0 {
			name = name[:n]
		}
		if name == "class" || name == "style" || name == "id" {
			return 0
		}
		return 'k'
	case c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z':
		return 't'
	}
	return 0
}

func matchesAny(p string) (args []string, where bool) {
	body, ok := strings.CutPrefix(p, ":is(")
	if !ok {
		if body, where = strings.CutPrefix(p, ":where("); !where {
			return nil, false
		}
	}
	for _, a := range splitCSS(strings.TrimSuffix(body, ")"), ",") {
		args = append(args, strings.TrimSpace(a))
	}
	return args, where
}

// cssSpecificity counts ids, classes and tags. It gives up on & because that depends on the parent rule.
func cssSpecificity(sel string) (n [3]int, ok bool) {
	for sel = strings.TrimSpace(sel); sel != ""; {
		head, last := cutSubject(sel)
		for _, p := range compoundParts(last) {
			name, body, call := strings.Cut(p, "(")
			switch {
			case p == "&" || strings.HasPrefix(name, ":nth-") && strings.Contains(body, " of "):
				return n, false
			case p[0] == '#':
				n[0]++
			case name == ":where" || p == "*":
			case call && (name == ":is" || name == ":not" || name == ":has"):
				var most [3]int
				for _, a := range splitCSS(strings.TrimSuffix(body, ")"), ",") {
					s, fine := cssSpecificity(strings.TrimLeft(strings.TrimSpace(a), ">+~ "))
					if !fine {
						return n, false
					}
					if slices.Compare(s[:], most[:]) > 0 {
						most = s
					}
				}
				for i := range n {
					n[i] += most[i]
				}
			case strings.HasPrefix(p, "::") || cssKeyKind(p) == 't':
				n[2]++
			default:
				n[1]++
			}
		}
		sel = strings.TrimRight(head, " \t\r\n>+~")
	}
	return n, true
}

// padSpecificity raises have to want with a :not() that is always true.
func padSpecificity(want, have [3]int) (string, bool) {
	if want == have {
		return "", true
	}
	for i := range want {
		if want[i] < have[i] || i == 2 && want[i]-have[i] > 1 {
			return "", false
		}
	}
	return ":not(" + strings.Repeat("_", want[2]-have[2]) + strings.Repeat("#_", want[0]-have[0]) + strings.Repeat("._", want[1]-have[1]) + ")", true
}

func dedupe(keys []string) []string {
	var out []string
	for _, k := range keys {
		if !slices.Contains(out, k) {
			out = append(out, k)
		}
	}
	return out
}

// skipCSS returns the end of the comment, string, escape or bracket pair at i.
func skipCSS(s string, i int) int {
	switch c := s[i]; c {
	case '/':
		if strings.HasPrefix(s[i:], "/*") {
			if n := strings.Index(s[i+2:], "*/"); n >= 0 {
				return i + 2 + n + 2
			}
			return len(s)
		}
		return i + 1
	case '\\':
		return min(i+2, len(s))
	case '"', '\'':
		for i++; i < len(s); i++ {
			if s[i] == '\\' {
				i++
			} else if s[i] == c {
				return i + 1
			}
		}
		return len(s)
	case '(', '[':
		if c == '(' && i >= 3 && strings.EqualFold(s[i-3:i], "url") {
			if rest := strings.TrimLeft(s[i+1:], " \t\r\n"); rest != "" && rest[0] != '"' && rest[0] != '\'' {
				if n := strings.IndexByte(s[i:], ')'); n >= 0 {
					return i + n + 1
				}
				return len(s)
			}
		}
		for i++; i < len(s); {
			switch s[i] {
			case ')', ']':
				return i + 1
			case '/', '"', '\'', '\\', '(', '[':
				i = skipCSS(s, i)
			default:
				i++
			}
		}
		return len(s)
	}
	return i + 1
}

// splitPrelude separates leading space and comments from the selector or at-rule.
func splitPrelude(s string) (lead, sel string) {
	i := 0
	for i < len(s) {
		if strings.HasPrefix(s[i:], "/*") {
			i = skipCSS(s, i)
		} else if strings.IndexByte(" \t\r\n", s[i]) >= 0 {
			i++
		} else {
			break
		}
	}
	return s[:i], s[i:]
}

func splitCSS(s, seps string) (out []string) {
	start := 0
	for i := 0; i < len(s); {
		if strings.IndexByte(seps, s[i]) >= 0 {
			out = append(out, s[start:i])
			i++
			start = i
			continue
		}
		i = skipCSS(s, i)
	}
	return append(out, s[start:])
}

// cutSubject splits a selector before its last compound.
func cutSubject(sel string) (head, subject string) {
	sel = strings.TrimSpace(sel)
	cut := 0
	for i := 0; i < len(sel); {
		if strings.IndexByte(" \t\r\n>+~", sel[i]) >= 0 {
			i++
			cut = i
			continue
		}
		i = skipCSS(sel, i)
	}
	return sel[:cut], sel[cut:]
}

// compoundParts splits a compound into its simple selectors.
func compoundParts(compound string) (out []string) {
	start := 0
	for i := 0; i < len(compound); {
		if c := compound[i]; i > start && (c == '.' || c == '#' || c == '[' || c == '&' || c == ':' && compound[i-1] != ':') {
			out = append(out, compound[start:i])
			start = i
		}
		i = skipCSS(compound, i)
	}
	if start < len(compound) {
		out = append(out, compound[start:])
	}
	return out
}
