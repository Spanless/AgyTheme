# AgyTheme 主题包开发与热插拔指南

本手册面向需要**独立发布/安装外置主题包（`<data>/user/themes/<id>/`）**、**修改现有内置主题**（`washi` / `eclipse` / `monolith` / `classic`）或**编写内置主题源码**的开发者与 AI Agent。

> 如果只是微调单个颜色、字号、圆角、局部 CSS、自定义脚本或翻译覆写，请优先使用轻量用户层配置：[customization.md](customization.md)。

---

## 1. 插件化热插拔架构（内置与用户主题同一契约）

AgyTheme 采用**控制反转 + 开放插槽（Open-Slot Plugin）**架构：上层引擎声明所有可适配位点（Host / Telemetry Dock / Studio / Swarm），由每个主题文件夹自行回答「我想长什么样」，**共享层零硬编码主题 ID 分支**（由单元测试 `TestSharedLayersHaveNoHardcodedThemeIDs` 强制守卫）。

内置主题与外置用户主题遵循**完全一致的目录契约**：

| 位置 | 适用场景 | 生效方式 |
| :--- | :--- | :--- |
| **`<data>/user/themes/<id>/`**（推荐） | 独立发布/分享主题包、零编译自定义整套主题、覆盖同名内置主题 | **直接复制文件夹即可生效**（三平台原生 FS Watcher 自动热重载，无需修改源码或重新编译；可在 **Studio → 设置 → 主题目录** 一键打开） |
| **`core/themes/<id>/`** | 维护官方内置主题（通过 `assets.go` `//go:embed core` 编进二进制） | 开发期用 `go run ./cmd/agytheme daemon --once --core-dir ./core` 预览，验收后 `go build` 发布 |

- 同名覆盖与故障隔离：`<data>/user/themes/<id>/` 若与内置主题同 ID，校验通过时优先生效；若某用户主题校验失败（如极性反转、表面明度塌陷、对比度不足、枚举错误、缺少图标槽位、含外链等），会被自动隔离到诊断错误列表（`AGY doctor` 的 `themes.errors`、**Studio → 主题** 展廊顶部内联错误横幅 `#ag-st-theme-errors` 与 **Studio → 设置 → 配置与主题目录** 提示），**绝不影响内置主题与其他合法主题**。
- 安全边界：
  - 用户主题的 `hook.js` 与 `user/custom.js` 共用权限门控，在 **Host 宿主与 AgyTheme Studio 预览双端**均受 `modules.customJs` 控制（关闭时立即停用并清理用户主题 `hook.js` 及其 GPU/Canvas 预览资源，保留其配色、结构样式与图标）。
  - 严格拒绝符号链接（symlink）、单文件 > 2 MB、外部 `http(s)://` 或 `//` 资源 URL（覆盖全部 CSS 文件、manifest 预览槽与 `palette.json` 全部开放槽位）、`@import`、`:has()` 与 `</style`。
  - 启动 `--safe-mode` 时会完全绕过 `<data>/user/themes/` 与 `<data>/user/` 下全部用户扩展。

### 开发期源码预览（仅修改内置 `core/` 时需要）

```bash
# 单次立即注入预览（不与已运行的 sidecar 冲突）
go run ./cmd/agytheme daemon --once --core-dir ./core
```

> **注意**：原生 FS Watcher 监听 `<data>/user`（含 `<data>/user/themes/<id>/`）与 `<data>`，**不监听 `--core-dir`**。直接编辑 `<data>/user/themes/<id>/` 会即时热重载；编辑源码 `./core/` 请运行 `daemon --once --core-dir ./core`。

---

## 2. 主题文件夹契约与 CSS 拆分管线

每个主题就是一个独立文件夹（`core/themes/<id>/` 或 `<data>/user/themes/<id>/`），目录名 `<id>` 须匹配 `^[A-Za-z0-9_-]{1,64}$` 且与 `theme.json` 中的 `id` 一致：

```text
<themes-dir>/<id>/
├── theme.json      # [必需] 主题元数据、Studio 场景副标题/底色与开放预览插槽（schemas/theme.schema.json）
├── palette.json    # [必需] 明暗双色 SSOT + 开放 Host/Dock/Studio 适配槽位 + 4 项引擎通用开关（schemas/palette.schema.json）
├── base.css        # [可选] 自由创意工艺层（别名 craft.css，两者存在时会合并）；绝大多数主题仅需极简特色规则
├── icons.css       # [可选] 21 枚单态透明掩码 --ag-ico-* SVG 定义（双色自动跟随，挂载后自动激活图标引擎）
├── telemetry.css   # [可选] 仅用于右侧「用量统计」AUX_PANE 的进阶创意覆写（常规 Dock 视觉全部由 palette.json 的 dockStyle / dock / telemetry.bars 驱动）
└── hook.js         # [可选] 主题生命周期钩子与 Worker OffscreenCanvas WebGL2 动态场景
```

> 完整 JSON Schema 见仓库根目录 `schemas/theme.schema.json` 与 `schemas/palette.schema.json`。

### 2.1 Go 后端编译拆分（`internal/bundle/{themes,palette_compile,traits}.go`）

| 方法 | 组成 | 消费端与槽位 | 关键契约 |
| :--- | :--- | :--- | :--- |
| **`TokenCSS()`** | `CompilePaletteCSS(id, palette)` | 宿主 `ag-theme-tokens`、Swarm、Studio、Pane 前置层 | 自动输出 **53 项宿主原生 `!important` 变量** + **37 项 Tailwind v4 `--color-*` 自动镜像别名** + `--ag-*` 语义/弹窗/控件/浮层/提示槽位 + 开放 `controls`/`markdown`/`dockStyle`/`dock`/`telemetry.bars`/`artChrome`/`crest`/`studio` 变量 + 确定性排序的 `extra` + plugin iframe `color-scheme` |
| **`CraftCSS()`** | `HostTraitsCSS` + `base.css`/`craft.css` + `icons.css` | 宿主 `ag-theme-pack`（按需懒推送） | **不含 `telemetry.css`**；仅编译该主题声明的通用引擎能力（`borderStyle` / `surfaceMode` / `sceneChrome` / `sidebarActionStyle`）及 Tier 3 纯美学工艺/图标 |
| **`HostCSS()`** | `TokenCSS()` + `CraftCSS()` | 宿主完整主题样式（`/api/themes/css?scope=host`） | 检测到 Antigravity 官方插件主题且 `modules.nativeThemeYield !== false` 时自动让位 |
| **`PaneCSS()`** | `TokenCSS()` + `DockTraitsCSS` + `telemetry.css` | 右侧「用量统计」Sidecar `AUX_PANE`（`/api/themes/css?scope=pane`） | **不加载 `base.css` 与 `icons.css`**；常规 Dock 定制仅靠 `palette.json` 即可完成，无需手写 `telemetry.css` |
| **`StudioCSS()`** | `TokenCSS()` + `StudioTraitsCSS` | MCP App Studio（`studio_get_theme_css` / `?scope=studio`） | 消费 `--ag-studio-*`、`radius.studio*`、`--ag-studio-sw-thumb-bg` 及纯 CSS 变量驱动的 `--ag-studio-{app-bg,topbar-bg,toast-bg,toast-err-bg}`，Studio 无需任何主题硬编码规则 |

### 2.2 三层可主题化作用域边界（3-Tier Scope Boundary）与无边框色块准则

AgyTheme 将全应用视觉面清晰划分为三层边界，确保结构可维护且主题表达自由：

| 层级 | 范围与驱动方式 | 覆盖界面 | 规范要求 |
| :--- | :--- | :--- | :--- |
| **Tier 1：通用开放契约槽位** | 完全由 `palette.json` + 共享骨架样式（`10-theme-skeleton.css`、`dock.css`、`core/studio/*.css`）驱动，零主题硬编码 | 53 项宿主原生变量 + 37 项 Tailwind v4 `--color-*` 别名；独立 `@scope` 隔离的原生设置弹窗与模态控件（弹窗底色/侧栏/分组卡、下拉与输入框、分段切换、布局选择卡、开关、滑块、无框聚焦）；规范 Portal 浮层菜单/弹窗/Tooltip；单层悬浮输入舱；编辑感 Markdown（含表格与引用排版槽）；侧栏导航与卡片；Telemetry Dock 与 Studio | 内置主题须填满全部 Tier 1 槽位（由 CI 守卫）；外置用户主题可只填最小必填项并按需覆盖任意子集 |
| **Tier 2：按需启用的引擎能力开关（Traits）** | `palette.json` 4 项通用 `traits`（由 `internal/bundle/traits.go` 编译）+ 可选 21 枚 `icons.css` 双色掩码包 | 无边框全端色块模式（`borderStyle`）、画布渐变洗色与 Portal 实色还原（`surfaceMode`）、场景透层羽化/磨砂（`sceneChrome`）、侧栏行操作截断（`sidebarActionStyle`）、双色图标引擎 | 仅提供机制开关，不锁死配色与形态 |
| **Tier 3：纯美学工艺层（`base.css` / `craft.css` / `telemetry.css` / `hook.js`）** | 仅承载无法抽象为通用槽位的主题专属视觉工艺与程序化 WebGL2 场景 | 如宣墨的纯 CSS 水墨梅枝饰纹、朱砂印章与宋刻三线书表；印象厚涂的输入舱顶缘厚涂颜料脊；程序化 `hook.js` 动静场景 | 纯 Token 主题（如 `eclipse`）`base.css` 可完全留空；通用排版/控件样式应进入 Tier 1 槽位而非堆在 `base.css` |

**通用无边框色块层级准则（Borderless Tonal Hierarchy）**：
- **禁止边框线条表达状态**：跨全部主题的 Host、设置弹窗、浮层菜单/Tooltip、Telemetry Dock 与 Studio 中，**严禁**使用 `1px` 轮廓边框、左侧粗竖线（`border-left`）、`inset 0 0 0 1px` 内描边环或 `outline: 2px solid` 聚焦描边来表达选中态、聚焦态、卡片分组或装饰（发送钮 `shadows.send*` 同样禁用 `inset 0 0 0` 描边环）。
- **改用明度阶梯与纯/半透明色块（Tonal Blocks）**：通过经校准的 CIE `ΔL*` 表面明度台阶（`shell` / `background` / `card` / `dialogCard` / `controlBg` / `segTrack` / `segActiveBg` / `choiceSelectedBg` / `menuSelected` / `tooltipBg`）、柔焦色块（`controls.focusBg` → `--ag-focus-bg`）与柔和环境阴影（`shadows.*`）建立层次。
- **浮层透明边框**：内置主题与推荐外置主题将 `borders.menu` 设为 `"transparent"`（缺省或 `borderStyle: "borderless"` 时，编译器也会自动将 `--ag-menu-border`、`--ag-tt-border` 与 `--ag-composer-focus-border` 设为 `transparent`）。仅在 Tier 3 Markdown 散文阅读区允许克制的编辑排版分隔线（如宣墨/厚涂书表底线）。
- **安全约束**：所有自定义 CSS 文件（`base.css` / `craft.css` / `telemetry.css` / `icons.css`）均须限定在 `html[data-ag-theme="<id>"]` 作用域内，且**严禁** `@import`、外链 `url(http(s)://...)` / `url(//...)`、高开销 `:has(...)` 或 `</style`。

---

## 3. `theme.json` 契约与 Studio 开放预览插槽

完整 Schema 见 `schemas/theme.schema.json`。Studio 展台完全数据驱动，**新增主题无需编辑 `core/studio/` 下任何源码**：

```json
{
  "id": "celadon",
  "name": "青瓷",
  "subtitle": "龙泉粉青与梅子青釉面",
  "sceneSubtitle": {
    "light": "粉青 · 晨釉",
    "dark": "影青 · 夜瓷"
  },
  "stageFallback": {
    "light": "linear-gradient(145deg, #E8F1EE 0%, #D9E8E3 100%)",
    "dark": "linear-gradient(145deg, #0D1615 0%, #172725 100%)"
  },
  "description": "温润青瓷质感：浅色粉青素釉，深色幽篁墨青，配轻量克制的数据色谱。",
  "order": 100,
  "version": "1.0.0",
  "accent": { "dark": "#6CC9BC", "light": "#1E6B61" },
  "swatches": {
    "dark": ["#0E1716", "#142120", "#1A2B29", "#6CC9BC"],
    "light": ["#E7F0ED", "#F5FAF8", "#EDF5F2", "#1E6B61"]
  },
  "preview": {
    "greetingSlot": {
      "width": "6px",
      "height": "6px",
      "borderRadius": "50%",
      "background": "var(--sk-accent)"
    },
    "composerSlot": {
      "top": "0",
      "left": "0",
      "right": "0",
      "height": "2px",
      "background": "var(--sk-crest-bg, var(--sk-accent))",
      "opacity": "0.85"
    }
  }
}
```

- `id`（必需）：与文件夹名完全一致；`name`（必需）：展示名；`order`（可选整数，用户主题默认 `100`）。
- `sceneSubtitle.{light,dark}`（可选）：Studio 卡片在浅/深预览下切换显示的副标题，缺省回退 `subtitle`。
- `stageFallback.{light,dark}`（可选）：加载期或无 WebGL2 场景时的展台 CSS 背景/渐变，缺省按 `swatches[mode][0..1]` 派生。
- `preview.greetingSlot` / `preview.composerSlot`（可选）：开放的 Studio 骨架装饰插槽，支持任意安全 CSS 定位与尺寸（`top`/`right`/`bottom`/`left`/`width`/`height`/`borderRadius`/`background`/`image`/`opacity`），可放渐变条、印章色块、模式感知预览变量或内联 `url("data:image/svg+xml,...")` 纹样，禁止外链 `http(s)` URL。
  - **模式感知饰纹（`var(--sk-crest-image)`）**：`CompileStudioPreviewTokensFromPacks` 会为每个主题的 `light`/`dark` 预览态把 `palette.json` 中的 `crest.bg` / `crest.image` 与 `artChrome.veilGradient` 编译为 `--sk-crest-bg`、`--sk-crest-image` 与 `--sk-veil-bg`（统一输出至单个 `<style id="ag-studio-preview-tokens">` 节点）。在 `preview.composerSlot.image` 中引用 `"var(--sk-crest-image)"`（如宣墨浅/深不同墨梅纹样）即可随 Studio 浅/深预览自动切换，无需在 `theme.json` 写死单一模式 SVG。
- `swatches.{dark,light}`（必需）：统一采用 **`[shell, background, composer-or-popover, accent]`** 四色顺序（其中索引 `3` 须与 `accent[mode]` 及 `palette.json` 的 `brand.accent` 保持一致）；所有合法主题的预览 Token 都会自动编译为 `.ag-st-stage[data-scene-theme="<id>"][data-scene-mode="<light|dark>"]` CSS 变量。

---

## 4. `palette.json` 开放适配点与自动校验

完整 Schema 见 `schemas/palette.schema.json`。`palette.json` 将全端样式拆分为 **基础色板 + 开放 CSS 适配槽位 + 4 项通用引擎开关**：

### 4.1 4 项通用引擎开关（仅控制上层引擎行为管线，不锁死视觉形态）

| 位置 | 字段 | 可选值 | 作用 |
| :--- | :--- | :--- | :--- |
| 顶层 `traits` | `borderStyle` | `"hairline"`（默认）\| `"borderless"` | 设为 `"borderless"` 时，在 Host / Telemetry Dock / Studio 三端启用纯色块无边框（tonal surface）模式 |
| `light/dark.traits` | `surfaceMode` | `"opaque"`（默认）\| `"canvas-wash"` | 设为 `"canvas-wash"` 时，启用画布渐变底纹与半透明 tonal 卡片 / 吸顶栏 / 滚动边缘渐隐管线（配合 `canvasWash` 槽位） |
| `light/dark.traits` | `sceneChrome` | `"veil"`（默认）\| `"feather"` \| `"frosted-feather"` | 声明动态场景图 `[data-ag-scene-art]` 下侧边栏与外壳的叠加混合管线（配合 `artChrome.veilGradient`） |
| `light/dark.traits` | `sidebarActionStyle` | `"fade"`（默认）\| `"truncate"` | 设为 `"truncate"` 时移除侧边栏悬停按钮的实色遮罩渐变，改为预留右侧内边距避免遮挡标题 |

### 4.2 开放结构化槽位分组

| 分组 | 位置 | 消费端与说明 |
| :--- | :--- | :--- |
| **`typography`** | 顶层 | `display`、`numFont`、`weightLight`、`weightBold` |
| **`radius`** | 顶层 | `base`/`card`/`menu`（浮层/弹层圆角 `--ag-radius-menu`）/`btn`/`row`/`composer`/`send`/`bar`/`pill` + Studio 专用 `studioGallery`/`studioSeg`/`studioPill` |
| **`dockStyle`** | 顶层 | 37 项开放 CSS 值槽位（标题字体/字号/字重/字距/前置标点、进度条高/圆角/分段圆角、曲线粗细/透明度、图例圆点、浮卡边框/字体等），直接映射 `core/pane/dock.css` 变量 |
| **`surfaces`** | `light`/`dark` | **8 项必需实色 `#RRGGBB`**（`shell`, `background`, `card`, `popover`, `secondary`, `muted`, `sidebarSecondary`, `sidebarMuted`）+ **28 项可选扩展**：<br>• 侧边栏：`sidebarHover`, `sidebarSelected`, `sidebarRaised`（`--ag-sidebar-raised-bg`）, `sidebarRaisedHover`（`--ag-sidebar-raised-hover-bg`）<br>• 浮层与提示：`menuBg`（`--ag-menu-bg`）, `menuHover`, `menuSelected`（`--ag-menu-selected-bg`）, `tooltipBg`（`--ag-tooltip-bg`）<br>• 弹窗与表单：`dialogBg`（`--ag-dialog-bg`）, `dialogSidebar`（`--ag-dialog-sidebar-bg`）, `dialogCard`（`--ag-dialog-card-bg`）, `controlBg`（`--ag-ctrl-bg` + `--input`）, `controlHoverBg`（`--ag-ctrl-hover-bg`）, `segTrack`（`--ag-seg-track-bg`）, `segActiveBg`（`--ag-seg-active-bg`）, `choiceBg`（`--ag-choice-bg`）, `choiceHoverBg`（`--ag-choice-hover-bg`）, `choiceSelectedBg`（`--ag-choice-selected-bg`）<br>• 输入舱与内容：`composer`, `composerTop`, `composerCtrlHover`, `codeBlock`, `codeBlockHeader`（`--ag-codeblock-header-bg`）, `userBubble`, `inlineCodeBg`, `blockquoteBg`, `tableHeadBg`, `scrim` |
| **`ink`** | `light`/`dark` | 4 项必需 `#RRGGBB`（`foreground`, `secondary`, `muted`, `placeholder`）+ 可选 `#RRGGBB`（`heading`, `code`, `inlineCode`, `strong`） |
| **`brand`** | `light`/`dark` | 4 项必需 `#RRGGBB`（`primary`, `primaryForeground`, `accent`, `accentForeground`）+ 可选（`accentHover`, `iconAccent`, `link`, `linkHover`, `error`, `warning`, `success`, `selection`, `commentSelection`） |
| **`borders` / `shadows`** | `light`/`dark` | `borders.{border,menu,focus,hairline,hairlineStrong}`（推荐 `borders.menu: "transparent"`）；`shadows.{composer,composerFocus,menu,tooltip,segActive,choiceSelected,send,sendHover,sendActive}`（分别映射 `--ag-tooltip-shadow`、`--ag-seg-active-shadow`、`--ag-choice-selected-shadow` 等，禁止 `inset` 描边环） |
| **`controls`** | `light`/`dark` | 发送/语音/取消按钮（`sendBg` 渐变自动提升为 `--ag-send-btn-bg-image` 并将 `--ag-send-btn-bg-solid` 自动置 `transparent`）、滚动条、浮层毛玻璃（`menuBackdrop` → `--ag-menu-backdrop`）、菜单勾选色（`menuCheckColor`），以及 **8 项弹窗/交互控件槽位**：`segActiveFg`（`--ag-seg-active-fg`）、`choiceSelectedFg`（`--ag-choice-selected-fg`）、`switchTrackBg`（`--ag-switch-track-bg`）、`switchThumbBg`（`--ag-switch-thumb-bg`）、`switchCheckedBg`（`--ag-switch-checked-bg`）、`sliderTrackBg`（`--ag-slider-track-bg`）、`sliderFillBg`（`--ag-slider-fill-bg`）、`focusBg`（`--ag-focus-bg`） |
| **`markdown`** | `light`/`dark` | 正文行高/字距、各级标题、分割线、列表符号、引用/代码块/表格与问候语槽位；含 **7 项提升至 Tier 1 的通用排版槽位**：`tableHeadWeight`（`--ag-md-th-weight`）、`tableCellPadding`（`--ag-md-cell-padding`）、`tableHeadTransform`（`--ag-md-th-transform`）、`tableHeadTracking`（`--ag-md-th-tracking`）、`linkDecorationStyle`（`--ag-md-link-style`）、`quoteFont`（`--ag-md-quote-font`）、`quoteStyle`（`--ag-md-quote-style`） |
| **`telemetry`** | `light`/`dark` | 遥测色系（`cache`, `good`, `fresh`, `think`, `resp`, `mcp`, `wait`, `cp`, `curve`；编译器同时无条件输出 `--ag-c-ctx-sys: <think>`）+ `bars.{cache,fresh,think,resp,mcp}` 阶梯渐变 |
| **`dock`** | `light`/`dark` | 用量统计面板与悬浮提示卡每模式表面色（`bg`, `cardBg`, `surfaceDeep` 同时映射 `--ag-dk-surface-deep` 与 `--ag-dk-csub-bg`, `segTrack`, `trackBg`, `rowHoverBg`, `rowActiveBg`, `frowBg`, `frowActiveBg`, `pillHoverBg`, `pillActiveBg`, `pillActiveFg`, `pillActiveShadow`, `ttBg`, `ttSurface*`, `ttTrack`） |
| **`veil` / `artChrome` / `canvasWash` / `crest`** | `light`/`dark` | 场景透层遮罩百分比；场景上层半透明控件色（含 `artChrome.chromeSecondary` → `--ag-art-chrome-secondary` 与 `artChrome.chromeMuted` → `--ag-art-chrome-muted` 及 `veilGradient` → `--sk-veil-bg`）；画布洗色表面；输入舱装饰槽（`crest.{bg,image}` → `--ag-composer-crest-*` & `--sk-crest-*`） |
| **`studio`** | `light`/`dark` | 开放 Studio CSS 变量槽位：`appBg`（`--ag-studio-app-bg`）、`topbarBg`（`--ag-studio-topbar-bg`）、`surface`、`elevated`、`elevatedHover`（`--ag-studio-elevated-hover`）、`recessed`、`segTrack`、`pillBg`、`pillShadow`、`hover`、`hoverBlock`、`track`、`swThumbBg`（`--ag-studio-sw-thumb-bg`）、`btnBg`、`btnHoverBg`、`groupShadow`、`cardBg`、`cardActiveBody`、`cardShadow*`、`toastBg`（`--ag-studio-toast-bg`）、`toastErrBg`（`--ag-studio-toast-err-bg`）；编译器同步输出 `--ag-studio-ink-2`（来自 `ink.secondary`） |
| **`extra`** | `light`/`dark` | 自由扩展逃生舱：任意 `--[A-Za-z0-9_-]+` 自定义属性（块内自动去重；`--ag-dk-*`/`--ag-tt-*`/`--ag-c-*`/`--ag-bar-*` 自动镜像到遥测作用域） |

### 4.3 53 项宿主原生变量与 Tailwind v4 `--color-*` 自动镜像

`internal/bundle/palette_compile.go` 在全套 `modeSelectors`（统一覆盖 `data-ag-theme-mode`、`html.dark`、`html[data-theme="dark"]`、`body.dark`、`body.theme-dark`、`body.dark-theme` 与 `body[data-agy-theme][data-newux-theme="onyx"]`）内输出 **53 项宿主原生 `!important` 变量**，并对其中的 **37 项颜色变量** 自动镜像 Tailwind v4 别名 `--color-<name>: var(--<name>) !important`：

- **新增接线的 13 项宿主原生变量**：`--accent`、`--accent-foreground`、`--destructive`、`--destructive-foreground`（自动对比 `#FFFFFF`/`#111318` 选取高对比前景）、`--ring`（固定 `transparent` 以消除轮廓聚焦线）、`--input`（接入 `surfaces.controlBg`）、`--card-foreground`、`--sidebar-foreground`、`--sidebar-primary`、`--sidebar-primary-foreground`、`--sidebar-accent`、`--sidebar-accent-foreground`、`--shell-canvas`。
- **为何镜像 `--color-*`**：Tailwind v4 默认在 `:root` 解析 `--color-*` 别名，宿主切换 `body.dark` 时容易出现别名冻结在根作用域的问题；在 `modeSelectors` 中以 `var(--*)` 镜像所有 37 项宿主色变量，既根治深浅切换颜色滞后，又确保用户在 `themeVars` 中覆盖基础变量（如 `--background`）时自动联动对应的 `--color-background`。

### 4.4 两级校验模型（`palette_validate.go` 通用护栏 vs `palette_test.go` 内置 CI 守卫）

AgyTheme 将校验拆分为两级，兼顾**外置主题的轻量易写**与**内置主题的严格工业一致性**：

1. **Tier A — 通用安全护栏（`ValidatePalette`，作用于全部内置与外置用户主题）**：
   - **版本与核心实色**：`version === 1`；8 项核心 `surfaces`、4 项必需 `ink`、4 项必需 `brand` 及已填可选 `ink` 必须为严格 `#RRGGBB`。
   - **枚举、语法与外链防护**：4 项 `traits` 仅接受合法枚举；全部共享与模式开放槽位（含全部新增的 `surfaces.*`、`controls.*`、`shadows.*`、`markdown.*`、`studio.swThumbBg` 及 `extra`）均禁止 `{};\n\r` 与外链 `http(s)://` / `//`。
   - **明暗极性护栏**：当 `surfaces.background` 可解析时，浅色模式要求 `CIE L*(background) >= 65`，深色模式要求 `L*(background) <= 35`，防止明暗反置。
   - **核心表面防塌陷与浮层抬升**：已填写且可解析的核心相邻对（`shell` vs `background`、`background` vs `card`、`background` vs `secondary`、`sidebarMuted` vs `sidebarSecondary`）须保持最小亮度差 `|ΔL*| >= 0.8`；浮层（`popover` / `menuBg` / `dock.ttBg`）不得反向沉降至 `card` 之下；Dock 交互态 `dock.rowHoverBg != dock.rowActiveBg` 且 `dock.pillHoverBg != dock.pillActiveBg`。
   - **WCAG 对比度校验（支持 RGBA 合成）**：主文本与次文本在核心画布、侧栏、弹窗与控件表面（`background`, `card`, `popover`, `dialogBg`, `dialogCard`, `controlBg`, `segActiveBg`, `choiceSelectedBg`, `secondary`, `muted`, `shell`, `sidebarSecondary`, `menuBg`, `dock.ttBg`）及主/强调按钮前景、链接、行内代码、遥测着底提示须满足 WCAG AA `>= 4.5:1`（`rgba()` 半透明色自动与底色混合后计算）；`ink.muted`（对 `background`/`card`/`dialogBg`）、`brand.iconAccent`（支持 RGBA 混合）与遥测数据系列（对 `dock.cardBg`/`dock.bg`）在通用护栏下要求 `>= 3.0:1`。
   - 最小用户主题只需填写 `version` 与 `light`/`dark` 的核心 `surfaces`/`ink`/`brand` 即可平滑通过。
2. **Tier B — 内置主题严格 CI 守卫（`internal/bundle/palette_test.go`）**：
   - **`assertBuiltinThemeParity` 全槽位对齐**：强制 4 套内置主题 × 明暗 8 份调色板填满全部 Tier 1 开放槽位（含 15 项新增 `surfaces.*`、8 项 `controls.*`、3 项 `shadows.*`、7 项 `markdown.*`、`dock.surfaceDeep`、`studio.{swThumbBg,topbarBg,elevatedHover}`、`HasScene` 主题的 `artChrome.{chromeSecondary,chromeMuted}` 以及 `borders.menu == "transparent"`）。
   - **严格 CIE ΔL\* 阶梯与对比度**：强制画布、弹窗、侧栏、Dock、`segTrack -> segActiveBg` 与浮层的单调明度阶梯；要求 `ink.muted >= 4.5:1`、`brand.iconAccent >= 4.5:1`、Studio 提示栏 `>= 4.5:1`、遥测系列 `>= 3.0:1`，以及清单色块一致性（`swatches[mode][3] == accent[mode] == brand.accent`）。
   - **1:1 Schema ↔ Go 结构体反射校验**：双向核对 `schemas/palette.schema.json`、`schemas/theme.schema.json` 与 `internal/bundle/` Go 结构体字段，防止契约漂移。
   - **无边框静态 CSS 守卫与宿主 Token 覆盖测试**：验证编译后的 Host / Dock / Studio CSS 不含用于选中/聚焦态的 `border-left`、`0 0 0 1px`、`outline: 2px solid` 及 `shadows.send*` 的 `inset 0 0 0` 描边环，并验证全部 53 项宿主变量、37 项 `--color-*` 镜像与暗色选择器完整输出。

---

## 5. 双色 CSS `mask-image` 图标系统（`icons.css`）

图标引擎由 `core/styles/25-icons.css` 与 `core/runtime/22-icon-tagger.js` 驱动，**完全无需修改任何共享文件**：

- 主题只要提供定义全部 **21 个 `--ag-ico-*` 掩码变量**的 `icons.css`（`ValidateIconsCSS` 自动检查完整性），`20-theme-sync.js` 与 `22-icon-tagger.js` 会根据清单 `hasIconPack` / `data-ag-icon-pack="on"` 自动激活双色着墨管线，切回无图标主题时自动还原。
- 21 个必需掩码槽位：
  - **侧边栏与导航（13）**：`sidebar-toggle`, `nav-back`, `nav-forward`, `search`, `new-chat`, `automation`, `skills`, `studio`, `folder`, `filter`, `pin`, `settings`, `more`
  - **辅栏（1）**：`panel-right`
  - **输入框 Composer（7）**：`local`, `branch`, `attach`, `shield`, `mic`, `send`, `stop`
  - **可选空态徽标**：`svg[data-ag-icon="hero-logo"]`
- SVG 掩码仅使用纯黑 `black` 与 `opacity` 透明通道（主线条 `1`，辅色 `.18`~`.45`），自动随明暗模式与 `--ag-icon-accent` 双色着墨。

---

## 6. `hook.js` 与动态场景契约

`internal/bundle/themes.go` 会将 `hook.js` 静态包裹为 `function(ctx) { ... }`（禁止 `eval` / `new Function`）。

### 6.1 注入上下文 `ctx` 与生命周期清理

| 成员 | 说明 |
| :--- | :--- |
| `ctx.id` / `ctx.mode` / `ctx.root` / `ctx.body` / `ctx.isPluginFrame` | 当前主题 ID、明暗模式、DOM 根节点与是否为插件子帧（Swarm 中应直接返回空钩子） |
| `ctx.createLiveScene(ctx, spec)` | 内置 Worker `OffscreenCanvas` WebGL2 渲染管线（支持主线程透明回退、弹窗/失焦自动休眠、静画烘焙 `--ag-scene-art`） |
| `ctx.setVar(name, val)` / `ctx.removeVar(name)` | **推荐**：安全设置/移除挂在 `<html>` 上的动态 CSS 变量（如动态生成的纹理条带），切换主题或卸载时由运行时自动清理，无需在 `00-head.js` 硬编码变量名 |
| `ctx.registerDisposer(key, fn)` | **推荐**：注册离屏缓存/Canvas/定时器等清理回调，切换主题或热重载时由运行时统一执行，彻底避免全局变量硬编码清理 |
| `ctx.blobUrl(dataUrl, win)` | 将 `data:` URI 转为受管 Blob URL |

返回值契约：`{ mount(), update(mode), unmount(), getStatus?() }`。

### 6.2 `createLiveScene` 常用 `spec` 选项

- `id`（必需）：与主题 `id` 一致。
- `fragment(mode)`（必需）：GLSL ES 300 片元着色器主体（引擎自动注入 `vUv`, `o`, `uRes`, `uTime`, `uDpr`, `uMouse`, `uAct`, `uDark` 及 `h12`/`h22`/`vn`/`fbm`/`dith`/`tm`/`outTm`/`outLin`）。
- `staticFragment(mode)` / `liveFragment(mode)` / `staticScale`：动静分离烘焙。
- `build(w, h, dpr, mode, kit)`：程序化纹理与额外 uniform（`kit` 提供 `rng`/`hashi`/`noise2`/`canvas`/`hex`/`cl`/`gray`/`poly`/`resample`）。
- `prepass(gl, frame)` / `release(gl)` / `warmup(gl, mode)`、`idleMs` / `artTime` / `onSync` / `onMode` / `onUnmount`。

---

## 7. 端到端交付 Checklist

### 路线 A：独立发布或安装外置主题包（零源码修改、零编译）

1. 新建文件夹 `<id>/`，放入 `theme.json`、`palette.json`（参考 `schemas/*.schema.json` 或复制 `core/themes/classic/` 起步），按需添加 `base.css`、`icons.css`、`telemetry.css`、`hook.js`。
2. 将整个 `<id>/` 文件夹复制到 `<data>/user/themes/<id>/`（首次安装会自动创建该目录，也可在 **AgyTheme Studio → 设置 → 主题目录** 一键打开）。
3. 后台原生 FS Watcher 会即时加载：
   - 切回 **AgyTheme Studio → 主题** 或窗口重新聚焦时，Studio 自动按服务端 `themeHashes` 比对变化并刷新带「自定义」标签的新主题卡片、预览 Token 与 WebGL2 场景，无需重启；
   - 若校验未通过，在 **Studio → 主题** 顶部内联报错横幅（`#ag-st-theme-errors`，附「打开主题目录」按钮）、**Studio → 设置 → 配置与主题目录** 或 `AGY doctor` 的 `themes.errors` 中查看具体原因（如明暗极性反转、表面塌陷、对比度不足、缺失图标槽位或外链拦截）。

### 路线 B：修改或新增官方内置主题源码（`core/themes/<id>/`）

1. 编辑 `core/themes/<id>/` 下的声明文件与可选工艺文件（**不要**在共享样式/JS/Go 引擎中写任何针对具体主题 ID 的 `if` 或选择器；官方内置主题须同时满足 `internal/bundle/palette_test.go` 中的 `assertBuiltinThemeParity` 全量槽位对齐检查，而外置用户主题仅要求最小必填项即可生效）。
2. 本地热预览：`go run ./cmd/agytheme daemon --once --core-dir ./core`。
3. 运行全量校验与构建：
   ```bash
   go vet ./...
   GOOS=darwin go vet ./...
   GOOS=linux go vet ./...
   go test -race ./...
   go build -o ./agytheme-dev ./cmd/agytheme
   ```
4. 安装与验收：运行新构建二进制的 `install`，再执行 `AGY doctor` 与 `AGY verify`，确认 `ok === true`、`themes.errors` 为空、`liveWindow.state.theme === "<id>"` 且 `liveWindow.state.hasStyle === true`。
