package bundle

import (
	"strings"

	"github.com/Spanless/AgyTheme/internal/shared"
)

// Liquid glass is an experiment behind one switch (liquidGlass in config.json, off by default). While it is off nothing here
// reaches the host. While it is on, core/runtime/25-liquid-glass.js finds the elements below, reads the colors the theme
// gave them, and puts a lens with those colors in place of the fill. It follows the slot table and the themes. Neither has
// to make room for it.

const glassRuntime = "runtime/25-liquid-glass.js"

// glassSlot tells how thick the glass of a slot is.
type glassSlot struct {
	name  string
	kind  string // panel, card, control or lens, from thick to thin, or wash for a part of a pane that only shades its glass
	holds bool   // glass can sit inside it, so its own lens goes on a layer that does not cut off what is behind
	on    string // only in this state, for rows that are plain until picked
	solid bool   // the color carries the meaning, so the glass keeps nearly all of it
}

// glassSlots leaves out reading surfaces (pane.main, tables, prose, code blocks), lines, and rows that are not picked.
var glassSlots = []glassSlot{
	{name: "control.buttonPrimary", kind: "control", solid: true},
	{name: "control.buttonDanger", kind: "control", solid: true},
	{name: "request.approve", kind: "control", solid: true},
	{name: "composer.send", kind: "lens", solid: true},

	{name: "sidebar.panel", kind: "panel", holds: true},
	{name: "dialog.panel", kind: "panel", holds: true},
	{name: "dialog.nav", kind: "wash"},

	{name: "composer.box", kind: "card", holds: true},
	{name: "composer.attachment", kind: "control"},
	{name: "request.card", kind: "card", holds: true},
	{name: "menu.panel", kind: "card"},
	{name: "pane.overview", kind: "card", holds: true},
	{name: "chat.userBubble", kind: "card"},
	{name: "chat.card", kind: "card", holds: true},
	{name: "chat.notice", kind: "card", holds: true},
	{name: "chat.banner", kind: "card", holds: true},
	{name: "chat.selectionBar", kind: "control"},
	{name: "dialog.card", kind: "card", holds: true},
	{name: "control.toast", kind: "card", holds: true},

	{name: "control.tooltip", kind: "control"},
	{name: "composer.metricsTip", kind: "control"},
	{name: "control.button", kind: "control"},
	{name: "control.buttonOutline", kind: "control"},
	{name: "control.field", kind: "control"},
	{name: "control.choice", kind: "control"},
	{name: "control.segment", kind: "control", holds: true},
	{name: "sidebar.newChat", kind: "control"},
	{name: "sidebar.item", kind: "control", on: "selected"},
	{name: "dialog.navItem", kind: "control", on: "selected"},
	{name: "window.tab", kind: "control", on: "selected"},
	{name: "chat.scrollBottom", kind: "lens"},
	{name: "request.reject", kind: "control"},

	{name: "control.segmentItem", kind: "lens", on: "selected"},
	{name: "composer.stop", kind: "lens"},
	{name: "control.switchThumb", kind: "lens"},
}

type glassTarget struct {
	Selector string `json:"sel"`
	Kind     string `json:"kind"`
	Holds    bool   `json:"holds,omitempty"`
	Solid    bool   `json:"solid,omitempty"`
	Inner    string `json:"inner,omitempty"`  // parts the host paints again, which would hide the lens
	Sticky   string `json:"sticky,omitempty"` // headers in a wash that the content scrolls under
}

func glassTargets(cat *slotCatalog) []glassTarget {
	if cat == nil {
		cat = defaultCatalog()
	}
	var out []glassTarget
	for _, g := range glassSlots {
		def := cat.byName(g.name)
		if def == nil || def.sel == "" || g.on != "" && def.state[g.on] == "" {
			continue
		}
		out = append(out, glassTarget{Selector: def.sel + def.state[g.on], Kind: g.kind, Holds: g.holds, Solid: g.solid, Inner: def.inner, Sticky: def.sticky})
	}
	return out
}

func glassScript(source string, cat *slotCatalog) string {
	targets, _ := shared.MarshalNoEscape(glassTargets(cat))
	return strings.Replace(source, "/*__AG_GLASS_TARGETS__*/ []", string(targets), 1)
}
