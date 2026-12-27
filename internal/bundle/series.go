package bundle

import (
	"math"
	"strconv"
)

// setSeriesOrder decides which color the first, second, third… model gets in the Studio charts. The accent often equals
// one of the usage colors, a different one in every theme, so a fixed order gives two models the same line somewhere.
// Every next color is the one that differs most from those before it.
func setSeriesOrder(decls *cssDeclList, m ModePalette) {
	tt := m.Telemetry
	left := []struct{ name, color string }{{"--st-accent", m.Brand.Accent}, {"--st-tt-cache", tt.Cache}, {"--st-tt-think", tt.Think},
		{"--st-tt-fresh", tt.Fresh}, {"--st-tt-extra", tt.MCP}, {"--st-tt-resp", tt.Resp}}
	var looks [][3][3]float64
	for _, s := range left {
		r, g, b, ok := parseOpaqueHex(s.color)
		if !ok {
			return // the order in 00-tokens.css applies
		}
		looks = append(looks, seenColor(r, g, b))
	}
	gap := make([]float64, len(left))
	for i := range gap {
		gap[i] = math.Inf(1)
	}
	for n := range left {
		next := 0
		for i := range gap {
			if gap[i] > gap[next] {
				next = i
			}
		}
		decls.set("--ag-studio-series-"+strconv.Itoa(n+1), "var("+left[next].name+")")
		for i := range gap {
			gap[i] = min(gap[i], colorGap(looks[next], looks[i]))
		}
		gap[next] = -1
	}
}

// Machado, Oliveira and Fernandes 2009: how red-blind and green-blind readers see linear RGB.
var colorVision = [3][3][3]float64{
	{{1, 0, 0}, {0, 1, 0}, {0, 0, 1}},
	{{0.152286, 1.052583, -0.204868}, {0.114503, 0.786281, 0.099216}, {-0.003882, -0.048116, 1.051998}},
	{{0.367322, 0.860646, -0.227968}, {0.280085, 0.672501, 0.047413}, {-0.011820, 0.042940, 0.968881}},
}

// seenColor gives the OKLab color for full, red-blind and green-blind vision.
func seenColor(r, g, b uint8) (seen [3][3]float64) {
	rgb := [3]float64{srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)}
	mix := func(row [3]float64, v [3]float64) float64 { return row[0]*v[0] + row[1]*v[1] + row[2]*v[2] }
	for i, eye := range colorVision {
		v := [3]float64{mix(eye[0], rgb), mix(eye[1], rgb), mix(eye[2], rgb)}
		l := math.Cbrt(mix([3]float64{0.4122214708, 0.5363325363, 0.0514459929}, v))
		m := math.Cbrt(mix([3]float64{0.2119034982, 0.6806995451, 0.1073969566}, v))
		s := math.Cbrt(mix([3]float64{0.0883024619, 0.2817188376, 0.6299787005}, v))
		seen[i] = [3]float64{0.2104542553*l + 0.7936177850*m - 0.0040720468*s, 1.9779984951*l - 2.4285922050*m + 0.4505937099*s,
			0.0259040371*l + 0.7827717662*m - 0.8086757660*s}
	}
	return seen
}

// colorGap is the distance for full vision, or twice the distance for the others if that is less. They need about half.
func colorGap(a, b [3][3]float64) float64 {
	dist := func(p, q [3]float64) float64 {
		return math.Sqrt((p[0]-q[0])*(p[0]-q[0]) + (p[1]-q[1])*(p[1]-q[1]) + (p[2]-q[2])*(p[2]-q[2]))
	}
	return min(dist(a[0], b[0]), 2*dist(a[1], b[1]), 2*dist(a[2], b[2]))
}
