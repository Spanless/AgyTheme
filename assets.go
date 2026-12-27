package agytheme

import "embed"

// Release builds override Version via -ldflags "-X github.com/Spanless/AgyTheme.Version=x.y.z".
var Version = "0.5.0-dev"

//go:embed core
var CoreFS embed.FS

//go:embed user/config.json user/custom.css user/custom.js user/i18n.override.json user/models.json
var UserFS embed.FS

//go:embed user/models.json
var DefaultModelsJSON []byte

//go:embed SKILL.md
var PluginSkill []byte

//go:embed references/*.md
var PluginSkillRefs embed.FS

//go:embed assets/plugin/logo.svg
var PluginLogo []byte

//go:embed CHANGELOG.md
var EmbeddedChangelog []byte
