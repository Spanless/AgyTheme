package bundle

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/Spanless/AgyTheme/internal/shared"
)

const (
	PaletteVersion  = 1
	MinWCAGContrast = 4.5
)

type ThemePalette struct {
	Version    int               `json:"version"`
	Typography PaletteTypography `json:"typography"`
	Radius     PaletteRadius     `json:"radius"`
	Traits     ThemeTraits       `json:"traits,omitempty"`
	DockStyle  PaletteDockStyle  `json:"dockStyle,omitempty"`
	Light      ModePalette       `json:"light"`
	Dark       ModePalette       `json:"dark"`
}

type ThemeTraits struct {
	BorderStyle string `json:"borderStyle,omitempty"` // "hairline" | "borderless"
}

type ModeTraits struct {
	SurfaceMode        string `json:"surfaceMode,omitempty"`        // "opaque" | "canvas-wash"
	SceneChrome        string `json:"sceneChrome,omitempty"`        // "veil" | "feather" | "frosted-feather"
	SidebarActionStyle string `json:"sidebarActionStyle,omitempty"` // "fade" | "truncate"
}

// PaletteDockStyle exposes open CSS adaptation points on core/pane/dock.css.
// Every field accepts arbitrary valid CSS values (no closed preset lock-in).
type PaletteDockStyle struct {
	TitleFont          string `json:"titleFont,omitempty"`
	TitleSize          string `json:"titleSize,omitempty"`
	TitleWeight        string `json:"titleWeight,omitempty"`
	TitleTracking      string `json:"titleTracking,omitempty"`
	TitleTransform     string `json:"titleTransform,omitempty"`
	TitleColor         string `json:"titleColor,omitempty"`
	TitleDotSize       string `json:"titleDotSize,omitempty"`
	TitleDotRadius     string `json:"titleDotRadius,omitempty"`
	TitleDotColor      string `json:"titleDotColor,omitempty"`
	TitleDotOpacity    string `json:"titleDotOpacity,omitempty"`
	NumWeight          string `json:"numWeight,omitempty"`
	CpctSize           string `json:"cpctSize,omitempty"`
	CpctTracking       string `json:"cpctTracking,omitempty"`
	DtotTracking       string `json:"dtotTracking,omitempty"`
	BarHeight          string `json:"barHeight,omitempty"`
	BarRadius          string `json:"barRadius,omitempty"`
	BarSegRadius       string `json:"barSegRadius,omitempty"`
	BarCapRadius       string `json:"barCapRadius,omitempty"`
	TlbarRadius        string `json:"tlbarRadius,omitempty"`
	TlthumbColor       string `json:"tlthumbColor,omitempty"`
	TlthumbOpacity     string `json:"tlthumbOpacity,omitempty"`
	LegendRadius       string `json:"legendRadius,omitempty"`
	FdotSize           string `json:"fdotSize,omitempty"`
	HcDotRadius        string `json:"hcDotRadius,omitempty"`
	PillsRadius        string `json:"pillsRadius,omitempty"`
	PillBtnRadius      string `json:"pillBtnRadius,omitempty"`
	PillActiveWeight   string `json:"pillActiveWeight,omitempty"`
	BadgeRadius        string `json:"badgeRadius,omitempty"`
	RowRadius          string `json:"rowRadius,omitempty"`
	CurveWidth         string `json:"curveWidth,omitempty"`
	CurveOpacity       string `json:"curveOpacity,omitempty"`
	CurveFillOpacity   string `json:"curveFillOpacity,omitempty"`
	HoverBorder        string `json:"hoverBorder,omitempty"`
	HoverRadius        string `json:"hoverRadius,omitempty"`
	HoverTitleFont     string `json:"hoverTitleFont,omitempty"`
	HoverTitleTracking string `json:"hoverTitleTracking,omitempty"`
	WfRadius           string `json:"wfRadius,omitempty"`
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
	Veil       PaletteVeil       `json:"veil,omitempty"`
	ArtChrome  PaletteArtChrome  `json:"artChrome,omitempty"`
	CanvasWash PaletteCanvasWash `json:"canvasWash,omitempty"`
	Crest      PaletteCrest      `json:"crest,omitempty"`
	Studio     PaletteStudio     `json:"studio,omitempty"`
	Extra      map[string]string `json:"extra,omitempty"`
}

type PaletteSurfaces struct {
	Shell              string `json:"shell"`
	Background         string `json:"background"`
	Card               string `json:"card"`
	Popover            string `json:"popover"`
	Secondary          string `json:"secondary"`
	Muted              string `json:"muted"`
	SidebarSecondary   string `json:"sidebarSecondary"`
	SidebarMuted       string `json:"sidebarMuted"`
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

type PaletteControls struct {
	SendBg                string `json:"sendBg,omitempty"`
	SendBgSolid           string `json:"sendBgSolid,omitempty"`
	SendBgImage           string `json:"sendBgImage,omitempty"`
	SendFg                string `json:"sendFg,omitempty"`
	SendHoverBg           string `json:"sendHoverBg,omitempty"`
	SendHoverBgImage      string `json:"sendHoverBgImage,omitempty"`
	SendActiveBgImage     string `json:"sendActiveBgImage,omitempty"`
	SendHoverTransform    string `json:"sendHoverTransform,omitempty"`
	SendActiveTransform   string `json:"sendActiveTransform,omitempty"`
	SendDisabledBg        string `json:"sendDisabledBg,omitempty"`
	SendDisabledFg        string `json:"sendDisabledFg,omitempty"`
	VoicePillRadius       string `json:"voicePillRadius,omitempty"`
	VoicePillShadow       string `json:"voicePillShadow,omitempty"`
	CancelBg              string `json:"cancelBg,omitempty"`
	CancelFg              string `json:"cancelFg,omitempty"`
	CancelHoverBg         string `json:"cancelHoverBg,omitempty"`
	CancelHoverFg         string `json:"cancelHoverFg,omitempty"`
	CancelRadius          string `json:"cancelRadius,omitempty"`
	CancelActiveTransform string `json:"cancelActiveTransform,omitempty"`
	ScrollbarSize         string `json:"scrollbarSize,omitempty"`
	ScrollbarRadius       string `json:"scrollbarRadius,omitempty"`
	ScrollbarThumb        string `json:"scrollbarThumb,omitempty"`
	ScrollbarHover        string `json:"scrollbarHover,omitempty"`
	ScrollbarActive       string `json:"scrollbarActive,omitempty"`
	MenuBackdrop          string `json:"menuBackdrop,omitempty"`
	MenuCheckColor        string `json:"menuCheckColor,omitempty"`
	SegActiveFg           string `json:"segActiveFg,omitempty"`
	ChoiceSelectedFg      string `json:"choiceSelectedFg,omitempty"`
	SwitchTrackBg         string `json:"switchTrackBg,omitempty"`
	SwitchThumbBg         string `json:"switchThumbBg,omitempty"`
	SwitchCheckedBg       string `json:"switchCheckedBg,omitempty"`
	SliderTrackBg         string `json:"sliderTrackBg,omitempty"`
	SliderFillBg          string `json:"sliderFillBg,omitempty"`
	FocusBg               string `json:"focusBg,omitempty"`
}

type PaletteMarkdown struct {
	LineHeight          string `json:"lineHeight,omitempty"`
	Tracking            string `json:"tracking,omitempty"`
	HeadingFont         string `json:"headingFont,omitempty"`
	H1Tracking          string `json:"h1Tracking,omitempty"`
	H2Tracking          string `json:"h2Tracking,omitempty"`
	H3Tracking          string `json:"h3Tracking,omitempty"`
	HeadingRule         string `json:"headingRule,omitempty"`
	HrLine              string `json:"hrLine,omitempty"`
	HrBg                string `json:"hrBg,omitempty"`
	LinkUnderline       string `json:"linkUnderline,omitempty"`
	LinkOffset          string `json:"linkOffset,omitempty"`
	LinkDecorationStyle string `json:"linkDecorationStyle,omitempty"`
	MarkerColor         string `json:"markerColor,omitempty"`
	QuoteRadius         string `json:"quoteRadius,omitempty"`
	QuotePadding        string `json:"quotePadding,omitempty"`
	QuoteFont           string `json:"quoteFont,omitempty"`
	QuoteStyle          string `json:"quoteStyle,omitempty"`
	PreRadius           string `json:"preRadius,omitempty"`
	CodeRadius          string `json:"codeRadius,omitempty"`
	TableRadius         string `json:"tableRadius,omitempty"`
	TableStripe         string `json:"tableStripe,omitempty"`
	TableRowHover       string `json:"tableRowHover,omitempty"`
	TableRuleStrong     string `json:"tableRuleStrong,omitempty"`
	TableHeadWeight     string `json:"tableHeadWeight,omitempty"`
	TableCellPadding    string `json:"tableCellPadding,omitempty"`
	TableHeadTransform  string `json:"tableHeadTransform,omitempty"`
	TableHeadTracking   string `json:"tableHeadTracking,omitempty"`
	PreShadow           string `json:"preShadow,omitempty"`
	GreetingFont        string `json:"greetingFont,omitempty"`
	GreetingWeight      string `json:"greetingWeight,omitempty"`
	GreetingTracking    string `json:"greetingTracking,omitempty"`
	GreetingLineHeight  string `json:"greetingLineHeight,omitempty"`
	GreetingShadow      string `json:"greetingShadow,omitempty"`
}

type PaletteTelemetryBars struct {
	Cache string `json:"cache,omitempty"`
	Fresh string `json:"fresh,omitempty"`
	Think string `json:"think,omitempty"`
	Resp  string `json:"resp,omitempty"`
	MCP   string `json:"mcp,omitempty"`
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

type PaletteArtChrome struct {
	ChromeSecondary string `json:"chromeSecondary,omitempty"`
	ChromeMuted     string `json:"chromeMuted,omitempty"`
	SbHover         string `json:"sbHover,omitempty"`
	SbSelected      string `json:"sbSelected,omitempty"`
	SbRaised        string `json:"sbRaised,omitempty"`
	SbRaisedHover   string `json:"sbRaisedHover,omitempty"`
	SbFade          string `json:"sbFade,omitempty"`
	SbFadeSelected  string `json:"sbFadeSelected,omitempty"`
	SbStuck         string `json:"sbStuck,omitempty"`
	VeilGradient    string `json:"veilGradient,omitempty"`
}

type PaletteCanvasWash struct {
	Main            string `json:"main,omitempty"`
	Side            string `json:"side,omitempty"`
	Sticky          string `json:"sticky,omitempty"`
	StickyHover     string `json:"stickyHover,omitempty"`
	StickyStuck     string `json:"stickyStuck,omitempty"`
	Card            string `json:"card,omitempty"`
	CardHover       string `json:"cardHover,omitempty"`
	CardSubtle      string `json:"cardSubtle,omitempty"`
	CardReview      string `json:"cardReview,omitempty"`
	CardReviewHover string `json:"cardReviewHover,omitempty"`
	CardPlan        string `json:"cardPlan,omitempty"`
	SideScrim       string `json:"sideScrim,omitempty"`
}

type PaletteCrest struct {
	Bg    string `json:"bg,omitempty"`
	Image string `json:"image,omitempty"`
}

type PaletteStudio struct {
	AppBg            string `json:"appBg,omitempty"`
	TopbarBg         string `json:"topbarBg,omitempty"`
	Surface          string `json:"surface,omitempty"`
	Elevated         string `json:"elevated,omitempty"`
	ElevatedHover    string `json:"elevatedHover,omitempty"`
	Recessed         string `json:"recessed,omitempty"`
	SegTrack         string `json:"segTrack,omitempty"`
	PillBg           string `json:"pillBg,omitempty"`
	PillShadow       string `json:"pillShadow,omitempty"`
	Hover            string `json:"hover,omitempty"`
	HoverBlock       string `json:"hoverBlock,omitempty"`
	Track            string `json:"track,omitempty"`
	SwThumbBg        string `json:"swThumbBg,omitempty"`
	BtnBg            string `json:"btnBg,omitempty"`
	BtnHoverBg       string `json:"btnHoverBg,omitempty"`
	GroupShadow      string `json:"groupShadow,omitempty"`
	CardBg           string `json:"cardBg,omitempty"`
	CardActiveBody   string `json:"cardActiveBody,omitempty"`
	CardShadow       string `json:"cardShadow,omitempty"`
	CardHoverShadow  string `json:"cardHoverShadow,omitempty"`
	CardActiveShadow string `json:"cardActiveShadow,omitempty"`
	ToastBg          string `json:"toastBg,omitempty"`
	ToastErrBg       string `json:"toastErrBg,omitempty"`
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
	Cache string               `json:"cache,omitempty"`
	Good  string               `json:"good,omitempty"`
	Fresh string               `json:"fresh,omitempty"`
	Think string               `json:"think,omitempty"`
	Resp  string               `json:"resp,omitempty"`
	MCP   string               `json:"mcp,omitempty"`
	Wait  string               `json:"wait,omitempty"`
	CP    string               `json:"cp,omitempty"`
	Curve string               `json:"curve,omitempty"`
	Bars  PaletteTelemetryBars `json:"bars,omitempty"`
}

type PaletteVeil struct {
	Shell    string `json:"shell,omitempty"`
	ShellEnd string `json:"shellEnd,omitempty"`
	Rail     string `json:"rail,omitempty"`
}

func ParsePalette(raw string) (ThemePalette, error) {
	clean := strings.TrimSpace(shared.StripUtf8Bom(raw))
	if clean == "" {
		return ThemePalette{}, fmt.Errorf("empty palette.json")
	}
	var p ThemePalette
	if err := json.Unmarshal([]byte(clean), &p); err != nil {
		return ThemePalette{}, fmt.Errorf("invalid palette.json: %w", err)
	}
	return p, nil
}
