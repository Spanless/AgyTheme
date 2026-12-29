package bundle

import "slices"

const (
	PaletteVersion  = 2
	MinWCAGContrast = 4.5
)

type ThemePalette struct {
	Version    int               `json:"version"`
	Typography PaletteTypography `json:"typography"`
	Radius     PaletteRadius     `json:"radius"`
	Traits     ThemeTraits       `json:"traits,omitempty"`
	Components ComponentMap      `json:"components,omitempty"`
	Slots      SlotMap           `json:"slots,omitempty"`
	Light      ModePalette       `json:"light"`
	Dark       ModePalette       `json:"dark"`

	vars       pointVars
	origins    map[string]string
	followMix  map[string]int // derived surface percentage for automatic followers
	Deprecated []string       `json:"-"` // old fields the theme still uses, see legacy_points.go
}

// pointVars are variables for single places that the engine derives no value for, by the document that reads them.
type pointVars struct{ host, telemetry, dock, studio, swarm, preview []cssVar }

type cssVar struct{ field, name, value string }

func (v pointVars) all() []cssVar {
	return slices.Concat(v.host, v.telemetry, v.dock, v.studio, v.swarm, v.preview)
}

type ThemeTraits struct {
	BorderStyle string `json:"borderStyle,omitempty"` // "hairline" | "borderless"
}

type ModeTraits struct {
	SidebarActionStyle string `json:"sidebarActionStyle,omitempty"` // "fade" | "truncate"
}

type PaletteTypography struct {
	Display     string `json:"display,omitempty"`
	NumFont     string `json:"numFont,omitempty"`
	WeightLight int    `json:"weightLight,omitempty"`
	WeightBold  int    `json:"weightBold,omitempty"`
}

type PaletteRadius struct {
	Base          string `json:"base,omitempty"`
	Card          string `json:"card,omitempty"`
	Menu          string `json:"menu,omitempty"`
	Btn           string `json:"btn,omitempty"`
	Row           string `json:"row,omitempty"`
	Composer      string `json:"composer,omitempty"`
	Send          string `json:"send,omitempty"`
	Bar           string `json:"bar,omitempty"`
	Pill          string `json:"pill,omitempty"`
	StudioGallery string `json:"studioGallery,omitempty"`
	StudioSeg     string `json:"studioSeg,omitempty"`
	StudioPill    string `json:"studioPill,omitempty"`
}

type ModePalette struct {
	Tokens     *PaletteTokens    `json:"tokens,omitempty"`
	State      StateTokens       `json:"state"`
	Traits     ModeTraits        `json:"traits,omitempty"`
	Surfaces   PaletteSurfaces   `json:"surfaces"`
	Ink        PaletteInk        `json:"ink"`
	Brand      PaletteBrand      `json:"brand"`
	Borders    PaletteBorders    `json:"borders"`
	Shadows    PaletteShadows    `json:"shadows"`
	Controls   PaletteControls   `json:"controls,omitempty"`
	Markdown   PaletteMarkdown   `json:"markdown,omitempty"`
	Telemetry  PaletteTelemetry  `json:"telemetry"`
	Dock       PaletteDock       `json:"dock,omitempty"`
	Wallpaper  string            `json:"wallpaper,omitempty"`
	Backdrop   PaletteBackdrop   `json:"backdrop,omitempty"`
	Studio     PaletteStudio     `json:"studio,omitempty"`
	Extensions map[string]string `json:"extensions,omitempty"`

	vars pointVars
}

type SurfaceOverrides struct {
	SidebarHover       string `json:"sidebarHover,omitempty"`
	SidebarSelected    string `json:"sidebarSelected,omitempty"`
	SidebarRaised      string `json:"sidebarRaised,omitempty"`
	SidebarRaisedHover string `json:"sidebarRaisedHover,omitempty"`
	MenuBg             string `json:"menuBg,omitempty"`
	MenuHover          string `json:"menuHover,omitempty"`
	MenuSelected       string `json:"menuSelected,omitempty"`
	TooltipBg          string `json:"tooltipBg,omitempty"`
	DialogBg           string `json:"dialogBg,omitempty"`
	DialogSidebar      string `json:"dialogSidebar,omitempty"`
	DialogCard         string `json:"dialogCard,omitempty"`
	ControlBg          string `json:"controlBg,omitempty"`
	ControlHoverBg     string `json:"controlHoverBg,omitempty"`
	SegTrack           string `json:"segTrack,omitempty"`
	SegActiveBg        string `json:"segActiveBg,omitempty"`
	ChoiceBg           string `json:"choiceBg,omitempty"`
	ChoiceHoverBg      string `json:"choiceHoverBg,omitempty"`
	ChoiceSelectedBg   string `json:"choiceSelectedBg,omitempty"`
	Composer           string `json:"composer,omitempty"`
	ComposerTop        string `json:"composerTop,omitempty"`
	ComposerCtrlHover  string `json:"composerCtrlHover,omitempty"`
	CodeBlock          string `json:"codeBlock,omitempty"`
	CodeBlockHeader    string `json:"codeBlockHeader,omitempty"`
	UserBubble         string `json:"userBubble,omitempty"`
	InlineCodeBg       string `json:"inlineCodeBg,omitempty"`
	BlockquoteBg       string `json:"blockquoteBg,omitempty"`
	TableHeadBg        string `json:"tableHeadBg,omitempty"`
	Scrim              string `json:"scrim,omitempty"`
}

type PaletteSurfaces struct {
	BaseSurfaces
	SurfaceOverrides
}

type PaletteControls struct {
	SendBg           string `json:"sendBg,omitempty"`
	SendFg           string `json:"sendFg,omitempty"`
	SendHoverBg      string `json:"sendHoverBg,omitempty"`
	SendActiveBg     string `json:"sendActiveBg,omitempty"`
	SendDisabledBg   string `json:"sendDisabledBg,omitempty"`
	SendDisabledFg   string `json:"sendDisabledFg,omitempty"`
	CancelBg         string `json:"cancelBg,omitempty"`
	CancelFg         string `json:"cancelFg,omitempty"`
	CancelHoverBg    string `json:"cancelHoverBg,omitempty"`
	CancelHoverFg    string `json:"cancelHoverFg,omitempty"`
	ScrollbarThumb   string `json:"scrollbarThumb,omitempty"`
	ScrollbarHover   string `json:"scrollbarHover,omitempty"`
	SegActiveFg      string `json:"segActiveFg,omitempty"`
	ChoiceSelectedFg string `json:"choiceSelectedFg,omitempty"`
	SwitchTrackBg    string `json:"switchTrackBg,omitempty"`
	SwitchThumbBg    string `json:"switchThumbBg,omitempty"`
	SwitchCheckedBg  string `json:"switchCheckedBg,omitempty"`
	SliderTrackBg    string `json:"sliderTrackBg,omitempty"`
	SliderFillBg     string `json:"sliderFillBg,omitempty"`
	FocusBg          string `json:"focusBg,omitempty"`
}

type PaletteMarkdown struct {
	HeadingRule     string `json:"headingRule,omitempty"`
	HrLine          string `json:"hrLine,omitempty"`
	LinkUnderline   string `json:"linkUnderline,omitempty"`
	MarkerColor     string `json:"markerColor,omitempty"`
	TableRowHover   string `json:"tableRowHover,omitempty"`
	TableRuleStrong string `json:"tableRuleStrong,omitempty"`
	PreShadow       string `json:"preShadow,omitempty"`
}

type PaletteDock struct {
	Bg               string `json:"bg,omitempty"`
	CardBg           string `json:"cardBg,omitempty"`
	SurfaceDeep      string `json:"surfaceDeep,omitempty"`
	SegTrack         string `json:"segTrack,omitempty"`
	TrackBg          string `json:"trackBg,omitempty"`
	RowHoverBg       string `json:"rowHoverBg,omitempty"`
	RowActiveBg      string `json:"rowActiveBg,omitempty"`
	FrowBg           string `json:"frowBg,omitempty"`
	FrowActiveBg     string `json:"frowActiveBg,omitempty"`
	PillHoverBg      string `json:"pillHoverBg,omitempty"`
	PillActiveBg     string `json:"pillActiveBg,omitempty"`
	PillActiveFg     string `json:"pillActiveFg,omitempty"`
	PillActiveShadow string `json:"pillActiveShadow,omitempty"`
	TtBg             string `json:"ttBg,omitempty"`
	TtSurface        string `json:"ttSurface,omitempty"`
	TtSurfaceHover   string `json:"ttSurfaceHover,omitempty"`
	TtSurfaceActive  string `json:"ttSurfaceActive,omitempty"`
	TtTrack          string `json:"ttTrack,omitempty"`
}

// PaletteBackdropSpec is the sparse disk representation in palette.json under art.backdrop.
// Pointer fields distinguish omitted keys (filled by ResolveTheme) from explicit zeroes (e.g. ambientBlur: 0).
type PaletteBackdropSpec struct {
	Dynamic     *bool  `json:"dynamic,omitempty"`     // Live animated scene rendering toggle (default true for live themes)
	Interactive *bool  `json:"interactive,omitempty"` // Pointer parallax / spotlight interaction toggle (default true for live themes)
	Style       string `json:"style,omitempty"`       // "off" | "soft" | "scenic" | "immersive"
	Chrome      *int   `json:"chrome,omitempty"`      // Topbar + sidebar top veil opacity % [20..98]
	ChromeEnd   *int   `json:"chromeEnd,omitempty"`   // Sidebar bottom veil opacity % [15..98]
	ChromeBlur  *int   `json:"chromeBlur,omitempty"`  // Optional sidebar frost blur px [0..24]
	ChatCore    *int   `json:"chatCore,omitempty"`    // Central chat sanctuary veil opacity % [80..100]
	ChatEdge    *int   `json:"chatEdge,omitempty"`    // Wide-margin outer veil opacity % [20..98]
	ChatFeather *int   `json:"chatFeather,omitempty"` // Horizontal feather width ratio % of side margin [0..100]
	AmbientBlur *int   `json:"ambientBlur,omitempty"` // GPU dual-depth ambient blur radius px [0..40]
	EdgeReveal  *int   `json:"edgeReveal,omitempty"`  // Plan B crisp/figurative outer reveal % [0..100]
	SidePanel   *int   `json:"sidePanel,omitempty"`   // Right auxiliary side panel veil opacity % [65..100]
	CleanChat   *bool  `json:"cleanChat,omitempty"`   // Optional clean-ambient layer toggle (e.g. hide drifting poetry in chat)
}

// PaletteBackdrop is the fully resolved per-mode floating surface veil specification.
type PaletteBackdrop struct {
	Dynamic     bool   `json:"dynamic"`
	Interactive bool   `json:"interactive"`
	Style       string `json:"style"`
	Chrome      int    `json:"chrome"`
	ChromeEnd   int    `json:"chromeEnd"`
	ChromeBlur  int    `json:"chromeBlur"`
	ChatCore    int    `json:"chatCore"`
	ChatEdge    int    `json:"chatEdge"`
	ChatFeather int    `json:"chatFeather"`
	AmbientBlur int    `json:"ambientBlur"`
	EdgeReveal  int    `json:"edgeReveal"`
	SidePanel   int    `json:"sidePanel"`
	CleanChat   bool   `json:"cleanChat,omitempty"`
	// Track whether the theme explicitly opts into per-theme optional controls.
	HasChromeBlurOpt bool `json:"-"`
	HasCleanChatOpt  bool `json:"-"`
	resolved         bool
	rawSpec          *PaletteBackdropSpec
}

type PaletteStudio struct {
	Surface        string `json:"surface,omitempty"`
	Elevated       string `json:"elevated,omitempty"`
	SegTrack       string `json:"segTrack,omitempty"`
	Hover          string `json:"hover,omitempty"`
	HoverBlock     string `json:"hoverBlock,omitempty"`
	SwThumbBg      string `json:"swThumbBg,omitempty"`
	CardBg         string `json:"cardBg,omitempty"`
	CardActiveBody string `json:"cardActiveBody,omitempty"`
}

type PaletteInk struct {
	Foreground  string `json:"foreground"`
	Secondary   string `json:"secondary"`
	Muted       string `json:"muted"`
	Placeholder string `json:"placeholder"`
	Heading     string `json:"heading,omitempty"`
	Code        string `json:"code,omitempty"`
	InlineCode  string `json:"inlineCode,omitempty"`
	Strong      string `json:"strong,omitempty"`
}

type PaletteBrand struct {
	Primary           string `json:"primary"`
	PrimaryForeground string `json:"primaryForeground"`
	Accent            string `json:"accent"`
	AccentHover       string `json:"accentHover,omitempty"`
	AccentForeground  string `json:"accentForeground"`
	IconAccent        string `json:"iconAccent,omitempty"`
	Link              string `json:"link,omitempty"`
	LinkHover         string `json:"linkHover,omitempty"`
	Error             string `json:"error,omitempty"`
	Warning           string `json:"warning,omitempty"`
	Success           string `json:"success,omitempty"`
	Selection         string `json:"selection,omitempty"`
	CommentSelection  string `json:"commentSelection,omitempty"`
}

type PaletteBorders struct {
	Border         string `json:"border,omitempty"`
	Menu           string `json:"menu,omitempty"`
	Focus          string `json:"focus,omitempty"`
	Hairline       string `json:"hairline,omitempty"`
	HairlineStrong string `json:"hairlineStrong,omitempty"`
}

type PaletteShadows struct {
	Composer       string `json:"composer,omitempty"`
	ComposerFocus  string `json:"composerFocus,omitempty"`
	Menu           string `json:"menu,omitempty"`
	Tooltip        string `json:"tooltip,omitempty"`
	SegActive      string `json:"segActive,omitempty"`
	ChoiceSelected string `json:"choiceSelected,omitempty"`
	Send           string `json:"send,omitempty"`
	SendHover      string `json:"sendHover,omitempty"`
	SendActive     string `json:"sendActive,omitempty"`
}

type PaletteTelemetry struct {
	Cache string `json:"cache,omitempty"`
	Good  string `json:"good,omitempty"`
	Fresh string `json:"fresh,omitempty"`
	Think string `json:"think,omitempty"`
	Resp  string `json:"resp,omitempty"`
	MCP   string `json:"mcp,omitempty"`
	Wait  string `json:"wait,omitempty"`
	CP    string `json:"cp,omitempty"`
	Curve string `json:"curve,omitempty"`
}
