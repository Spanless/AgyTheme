package bundle

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
)

// A browser drops a background or border-image declaration it cannot read, and the picture then sits somewhere else or
// is gone without a word. These checks report such a value when the theme loads.

const cssAmount = `[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?`

var (
	cssLengthPercent = regexp.MustCompile(`^(?:[+-]?0+(?:\.0+)?|` + cssAmount + `(?:%|px|r?em|r?lh|ch|ex|cap|ic|[sdl]?v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max)|cm|mm|q|in|pt|pc))$`)
	cssNumberPercent = regexp.MustCompile(`^` + cssAmount + `%?$`)
	cssMath          = regexp.MustCompile(`^(?:calc|min|max|clamp)\(`)
	// h is left or right, v is top or bottom, c is center and l a length.
	cssPosition = regexp.MustCompile(`^(?:[hvcl]|[hcl][vcl]|[vc][hc]|hl[vc]|[hc]vl|vl[hc]|[vc]hl|hlvl|vlhl)$`)
)

func isCSSLength(v string) bool { return cssLengthPercent.MatchString(v) || cssMath.MatchString(v) }

func isCSSNumber(v string) bool { return cssNumberPercent.MatchString(v) || cssMath.MatchString(v) }

func isPosition(parts []string) bool {
	shape := ""
	for _, v := range parts {
		switch {
		case v == "left" || v == "right":
			shape += "h"
		case v == "top" || v == "bottom":
			shape += "v"
		case v == "center":
			shape += "c"
		case isCSSLength(v):
			shape += "l"
		default:
			return false
		}
	}
	return cssPosition.MatchString(shape)
}

func isPictureSize(parts []string) bool {
	if len(parts) == 1 && (parts[0] == "cover" || parts[0] == "contain") {
		return true
	}
	return len(parts) <= 2 && !slices.ContainsFunc(parts, func(v string) bool {
		return v != "auto" && (!isCSSLength(v) || strings.HasPrefix(v, "-"))
	})
}

func isTiling(parts []string) bool {
	if len(parts) == 1 && (parts[0] == "repeat-x" || parts[0] == "repeat-y") {
		return true
	}
	return onlyWords(parts, "repeat", "space", "round", "no-repeat")
}

func isFrameTiling(parts []string) bool {
	return onlyWords(parts, "stretch", "repeat", "round", "space")
}

func isFrameSlice(parts []string) bool {
	parts = slices.Clone(parts)
	if i := slices.Index(parts, "fill"); i == 0 || i > 0 && i == len(parts)-1 {
		parts = slices.Delete(parts, i, i+1)
	}
	return len(parts) >= 1 && len(parts) <= 4 && !slices.ContainsFunc(parts, func(v string) bool {
		return !isCSSNumber(v) || strings.HasPrefix(v, "-")
	})
}

func isOpacity(parts []string) bool { return len(parts) == 1 && isCSSNumber(parts[0]) }

func onlyWords(parts []string, words ...string) bool {
	return len(parts) <= 2 && !slices.ContainsFunc(parts, func(v string) bool { return !slices.Contains(words, v) })
}

type pictureValue struct {
	name, value string
	layers      bool // takes one entry per picture, with commas in between
	ok          func(parts []string) bool
	want        string
}

func (o SlotOrnament) values() []pictureValue {
	return []pictureValue{
		{"ornament.at", o.At, true, isPosition, "a position such as center bottom or left 4px top 50%"},
		{"ornament.size", o.Size, true, isPictureSize, "cover, contain or one to two lengths such as 100% 8px"},
		{"ornament.repeat", o.Repeat, true, isTiling, "repeat-x, repeat-y or one to two of repeat, space, round, no-repeat"},
		{"ornament.opacity", o.Opacity, false, isOpacity, "a number such as 0.8"},
	}
}

func (f SlotFrame) values() []pictureValue {
	return []pictureValue{
		{"frame.slice", f.Slice, false, isFrameSlice, "one to four numbers without a unit, with fill after them if wanted"},
		{"frame.repeat", f.Repeat, false, isFrameTiling, "one to two of stretch, repeat, round, space"},
	}
}

func validatePictureValues(id, at string, values []pictureValue) error {
	for _, v := range values {
		if v.value == "" {
			continue
		}
		layers := []string{v.value}
		if v.layers {
			layers = cssList(v.value)
		}
		for _, layer := range layers {
			layer = strings.ToLower(layer)
			if strings.Contains(layer, "var(") {
				continue // only the browser knows what it holds
			}
			if parts := cssComponents(layer); len(parts) == 0 || !v.ok(parts) {
				return fmt.Errorf("theme %q %s.%s must be %s, got %q", id, at, v.name, v.want, v.value)
			}
		}
	}
	return nil
}
