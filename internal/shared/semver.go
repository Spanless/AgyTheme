package shared

import (
	"strconv"
	"strings"
)

// NormalizeVersion trims whitespace and strips a single leading 'v' or 'V' prefix.
func NormalizeVersion(v string) string {
	v = strings.TrimSpace(v)
	if len(v) > 0 && (v[0] == 'v' || v[0] == 'V') {
		return v[1:]
	}
	return v
}

// IsValidSemVer reports whether raw is a valid X.Y.Z[-prerelease][+build] version
// (optionally prefixed with a single 'v' or 'V').
func IsValidSemVer(raw string) bool {
	_, _, ok := parseSemVer(raw)
	return ok
}

// CompareVersion compares two SemVer strings per SemVer 2.0.0 precedence rules
// (stripping a single leading v/V and +build metadata, ordering -prerelease before release).
// If either version is malformed, CompareVersion fails closed and returns 0.
func CompareVersion(a, b string) int {
	pa, preA, okA := parseSemVer(a)
	pb, preB, okB := parseSemVer(b)
	if !okA || !okB {
		return 0
	}
	return compareParsedSemVer(pa, preA, pb, preB)
}

// IsNewerVersion reports whether candidate is a valid SemVer strictly newer than valid SemVer baseline.
func IsNewerVersion(candidate, baseline string) bool {
	pa, preA, okA := parseSemVer(candidate)
	pb, preB, okB := parseSemVer(baseline)
	if !okA || !okB {
		return false
	}
	return compareParsedSemVer(pa, preA, pb, preB) > 0
}

// SameVersion reports whether a and b are both valid SemVer strings with equal precedence
// (ignoring leading v/V and +build metadata).
func SameVersion(a, b string) bool {
	pa, preA, okA := parseSemVer(a)
	pb, preB, okB := parseSemVer(b)
	if !okA || !okB {
		return false
	}
	return compareParsedSemVer(pa, preA, pb, preB) == 0
}

func compareParsedSemVer(pa [3]int, preA string, pb [3]int, preB string) int {
	for i := 0; i < 3; i++ {
		if pa[i] != pb[i] {
			if pa[i] > pb[i] {
				return 1
			}
			return -1
		}
	}
	if preA == preB {
		return 0
	}
	if preA == "" {
		return 1
	}
	if preB == "" {
		return -1
	}
	return comparePrerelease(preA, preB)
}

func parseSemVer(raw string) ([3]int, string, bool) {
	var zero [3]int
	s := NormalizeVersion(raw)
	if s == "" {
		return zero, "", false
	}
	if plus := strings.IndexByte(s, '+'); plus >= 0 {
		if !isValidDotIdentifiers(s[plus+1:]) {
			return zero, "", false
		}
		s = s[:plus]
	}
	var pre string
	if dash := strings.IndexByte(s, '-'); dash >= 0 {
		pre = s[dash+1:]
		if !isValidDotIdentifiers(pre) {
			return zero, "", false
		}
		s = s[:dash]
	}
	parts := strings.Split(s, ".")
	if len(parts) != 3 {
		return zero, "", false
	}
	var out [3]int
	for i := 0; i < 3; i++ {
		if !isASCIIUint(parts[i]) {
			return zero, "", false
		}
		n, err := strconv.Atoi(parts[i])
		if err != nil || n < 0 {
			return zero, "", false
		}
		out[i] = n
	}
	return out, pre, true
}

func isValidDotIdentifiers(s string) bool {
	if s == "" {
		return false
	}
	for _, seg := range strings.Split(s, ".") {
		if seg == "" {
			return false
		}
		for i := 0; i < len(seg); i++ {
			c := seg[i]
			ok := (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '-'
			if !ok {
				return false
			}
		}
	}
	return true
}

func isASCIIUint(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func comparePrerelease(a, b string) int {
	pa := strings.Split(a, ".")
	pb := strings.Split(b, ".")
	n := len(pa)
	if len(pb) < n {
		n = len(pb)
	}
	for i := 0; i < n; i++ {
		ia, ib := pa[i], pb[i]
		if ia == ib {
			continue
		}
		na, nb := isASCIIUint(ia), isASCIIUint(ib)
		switch {
		case na && nb:
			va, errA := strconv.ParseUint(ia, 10, 64)
			vb, errB := strconv.ParseUint(ib, 10, 64)
			if errA == nil && errB == nil {
				if va > vb {
					return 1
				}
				if va < vb {
					return -1
				}
				continue
			}
		case na && !nb:
			return -1
		case !na && nb:
			return 1
		}
		if ia > ib {
			return 1
		}
		return -1
	}
	if len(pa) > len(pb) {
		return 1
	}
	if len(pa) < len(pb) {
		return -1
	}
	return 0
}
