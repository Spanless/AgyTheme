# AgyTheme 主题包开发手册（修改内置主题 & 从零新增主题包）

本手册面向需要**修改现有内置主题**（`washi` / `eclipse` / `monolith` / `classic`）或**从零新增一套独立主题包**的开发者与 AI Agent。

> 如果只是微调颜色、字号、圆角、局部 CSS、自定义脚本或翻译覆写，请优先使用零编译用户层方案：[customization.md](customization.md)。

---

## 1. 架构前提与开发期预览

### 1.1 编译期打包机制（无外部主题目录外挂）

AgyTheme 通过仓库根目录 `assets.go` 中的 `//go:embed core` 将 `core/themes/*`、运行时脚本与样式全部编译进单一 Go 二进制。**生产环境不支持从 `<data>/user/themes/` 动态加载外部主题包。**

修改内置主题或新增主题包的完整闭环：

```text
编辑 core/themes/<id>/ → 本地预览调试 → Go 校验 & 前端测试 → go build → agytheme install → doctor/verify 验收
```

### 1.2 开发期免重编热预览（`--core-dir`）

开发调试阶段可通过 `--core-dir ./core` 从磁盘直接读取源码，无需每次改动都重新 `go build`：

```bash
# 单次立即注入预览（推荐，改完代码执行一次即刻生效，不与已运行的 sidecar 冲突）
go run ./cmd/agytheme daemon --once --core-dir ./core

# 持续守护预览（适合尚未启用侧车或临时禁用插件后调试）
go run ./cmd/agytheme daemon --core-dir ./core
```

> **注意**：`daemon` 的原生文件系统监听器**仅监听 `<data>/user` 与 `<data>`，不监听 `--core-dir`**。在持续守护模式下修改 `./core/` 最多需等待兜底轮询周期 **12.5 秒**（未附着态 2.5 秒），或直接运行 `daemon --once --core-dir ./core` 立刻刷新。

---

## 2. 6 文件 `palette.json` SSOT 结构与 CSS 拆分契约

每个主题包位于 `core/themes/<id>/`，目录名 `<id>` 必须与 `theme.json` 中的 `id` 完全一致（允许字母、数字、`-`、`_`，建议小写字母与连字符，如 `celadon`）：

```text
core/themes/<id>/
├── theme.json      # [必需] 主题元数据、展示顺序与 Studio 色板
├── palette.json    # [必需] 明暗双色单一真相源（SSOT），由 Go 编译为 TokenCSS
├── base.css        # [必需] 主题五表面结构与质感微调（Token-First，零 :has()）
├── telemetry.css   # [可选] 仅用于右侧「用量统计」AUX_PANE（#ag-telemetry-dock / #ag-telemetry-hover）的结构润色
├── icons.css       # [可选] 21 枚单态透明掩码 --ag-ico-* SVG 定义（双色自动跟随）
└── hook.js         # [可选] 主题生命周期钩子与 Worker OffscreenCanvas WebGL2 动态场景
```

### 2.1 Go 后端 CSS 拆分与按需下发（`internal/bundle/bundle.go`）

| 方法 | 组成 | 消费端与槽位 | 关键契约 |
| :--- | :--- | :--- | :--- |
| **`TokenCSS()`** | `CompilePaletteCSS(id, palette)` | 宿主 `ag-theme-tokens` 槽位、Swarm 子窗口、Studio、Pane 前置层 | 自动生成全部 **40 项原生宿主 `!important` 变量** + `--ag-*` + `--ag-icon-accent` + `--ag-studio-*` + `--ag-theme-c-*` + `--ag-dk-*` + `--ag-tt-*` + `--ag-c-*` + `--ag-art-veil-*` + 确定性排序的 `extra` + plugin iframe `color-scheme` |
| **`CraftCSS()`** | `base.css` + `icons.css` | 宿主 `ag-theme-pack` 槽位（分阶段 CDP 仅随活跃主题下发，切主题时通过 `ThemeChunkJS` 懒推送） | **严禁包含 `telemetry.css`**，宿主侧状态栏与悬停卡片的颜色全部直接读取 `TokenCSS()` |
| **`HostCSS()`** | `TokenCSS()` + `CraftCSS()` | 宿主完整主题样式（含 `/api/themes/css?scope=host`） | 检测到 Antigravity 官方插件主题且 `modules.nativeThemeYield !== false` 时，宿主同时清空 `ag-theme-tokens` 与 `ag-theme-pack` 槽位、移除 `data-ag-theme` 并卸载 `hook.js` |
| **`PaneCSS()`** | `TokenCSS()` + `telemetry.css` | 右侧「用量统计」原生 Sidecar `AUX_PANE` iframe（`/api/themes/css?scope=pane`） | **不加载 `base.css` 与 `icons.css`**；`telemetry.css` 引用的变量全部来自 `palette.json` 编译产物或自身定义 |
| **`StudioCSS()`** | `TokenCSS()` | MCP App Studio（`studio_get_theme_css`）；Sidecar `/api/themes/css?scope=studio` 复用同一编译输出 | 仅含 Token，确保 Studio 界面干净独立 |

### 2.2 Token-First 五表面约束

主题 `base.css` 与共享骨架 `core/styles/10-theme-skeleton.css` 遵循 **Token-First** 架构：

- 原生设置弹窗（`[role="dialog"]`）、表单控件、标签页与标准菜单**不做侵入式结构覆写**，完全依靠 `palette.json` 输出的 40 项宿主原生变量自动染色。
- `base.css` 仅聚焦五个高价值视觉面：主页 WebGL2 场景与侧边栏画透层、单层悬浮输入框岛、编辑感 Markdown 与用户气泡、双色定制图标、极少量硬编码宿主补丁。
- **严禁**编写高开销 `:has(...)` 选择器、裸 `[data-base-ui-portal]` 穿透规则或外链 `url(http(s)://...)`；所有规则必须限定在 `html[data-ag-theme="<id>"]` 作用域内。

---

## 3. `theme.json` Schema 与 Studio 展台约定

```json
{
  "id": "celadon",
  "name": "青瓷",
  "subtitle": "龙泉粉青与梅子青釉面",
  "description": "温润青瓷质感：浅色粉青素釉，深色幽篁墨青，配轻量克制的数据色谱。",
  "order": 5,
  "version": "1.0.0",
  "accent": {
    "dark": "#56B6A6",
    "light": "#2C7A6E"
  },
  "swatches": {
    "dark": ["#0E1414", "#141D1C", "#1D2A28", "#56B6A6"],
    "light": ["#E7EFEA", "#F6FAF7", "#FFFFFF", "#2C7A6E"]
  }
}
```

- `id`（必需）：与目录名完全一致。
- `name`（必需）：非空主题显示名；`subtitle` / `description` 用于 Studio 卡片展示。
- `order`（必需）：**整数**（`ThemeManifest.Order` 按 `int` 解析，严禁小数），按升序排列（内置为 `washi: 1`、`eclipse: 2`、`monolith: 3`、`classic: 4`）。
- `accent.{dark, light}`（必需）：深/浅模式主强调色。
- `swatches.{dark, light}`（必需）：Studio 通过 `internal/bundle/pane.go` 将所有带 `hook.js` 的主题编译进 `window.__AG_STUDIO_SCENE_HOOKS__`，由 `StudioSceneEngine`（`core/studio/studio.js`）实时渲染 WebGL2 展廊预览；仅对 `classic`、无 `hook.js` 的主题，或 WebGL2 不可用 / 上下文丢失（`webglcontextlost`）时，自动回退到 `renderArchitecturalCanvas` 按固定下标绘制 2D 预览展台：
  - `swatches[mode][0]` → 外壳 / 侧边栏底色（`shell`）
  - `swatches[mode][1]` → 主画布底色（`canvas`）
  - `swatches[mode][2]` → 输入框 / 卡片表面色（`composer`）
  - 强调色优先取 `accent[mode]`，缺失时回退 `swatches[mode][3]`（`classic` 走内置中性兜底色板）。

---

## 4. `palette.json` Schema 与自动校验（`internal/bundle/palette.go`）

### 4.1 完整 JSON 结构

```json
{
  "version": 1,
  "typography": {
    "display": "'Songti SC', 'Noto Serif SC', Georgia, serif",
    "numFont": "'Songti SC', 'Noto Serif SC', Georgia, serif",
    "weightLight": 300,
    "weightBold": 700
  },
  "radius": {
    "base": "8px",
    "card": "10px",
    "btn": "7px",
    "row": "8px",
    "composer": "13px",
    "send": "6px",
    "bar": "2px",
    "pill": "6px"
  },
  "light": {
    "surfaces": {
      "shell": "#E7EFEA",
      "background": "#F6FAF7",
      "card": "#EEF4F0",
      "popover": "#FFFFFF",
      "secondary": "#DFE9E3",
      "muted": "#EAF1EC",
      "sidebarSecondary": "#DCE7E0",
      "sidebarMuted": "#DFE9E3",
      "composer": "#FFFFFF",
      "composerTop": "#EEF4F0",
      "codeBlock": "#EAF1EC",
      "userBubble": "#EAF1EC",
      "inlineCodeBg": "rgba(44, 122, 110, 0.12)",
      "blockquoteBg": "#EEF4F0",
      "tableHeadBg": "#EEF4F0",
      "scrim": "rgba(17, 24, 22, 0.34)"
    },
    "ink": {
      "foreground": "#131C1A",
      "secondary": "#33423E",
      "muted": "#566863",
      "placeholder": "#667873",
      "heading": "#101816",
      "code": "#1A2623",
      "inlineCode": "#206157",
      "strong": "#101816"
    },
    "brand": {
      "primary": "#246B60",
      "primaryForeground": "#FFFFFF",
      "accent": "#246B60",
      "accentHover": "#1C574E",
      "accentForeground": "#FFFFFF",
      "iconAccent": "#246B60",
      "link": "#1E665B",
      "linkHover": "#154F46",
      "error": "#C43124",
      "warning": "#8E5B08",
      "success": "#216A50",
      "selection": "rgba(36, 107, 96, 0.16)",
      "commentSelection": "rgba(142, 91, 8, 0.18)"
    },
    "borders": {
      "border": "rgba(19, 28, 26, 0.08)",
      "menu": "rgba(19, 28, 26, 0.10)",
      "focus": "rgba(19, 28, 26, 0.16)",
      "hairline": "rgba(19, 28, 26, 0.08)",
      "hairlineStrong": "rgba(19, 28, 26, 0.16)"
    },
    "shadows": {
      "composer": "0 6px 22px -6px rgba(19, 28, 26, 0.09), 0 1px 4px rgba(19, 28, 26, 0.05)",
      "composerFocus": "0 10px 28px -6px rgba(19, 28, 26, 0.13), 0 2px 6px rgba(19, 28, 26, 0.07)",
      "menu": "0 16px 38px rgba(19, 28, 26, 0.12), 0 3px 8px rgba(19, 28, 26, 0.06)",
      "send": "none",
      "sendHover": "none",
      "sendActive": "none"
    },
    "telemetry": {
      "cache": "#246B60",
      "fresh": "#2B60C8",
      "think": "#7C3AED",
      "resp": "#33423E",
      "mcp": "#C96A14",
      "wait": "rgba(86, 104, 99, 0.28)",
      "cp": "#0284C7",
      "curve": "#246B60"
    },
    "veil": {
      "shell": "74%",
      "shellEnd": "56%"
    },
    "extra": {
      "--ag-heading-rule": "rgba(36, 107, 96, 0.24)"
    }
  },
  "dark": {
    "...": "与 light 结构完全相同的深色 ModePalette"
  }
}
```

### 4.2 字段分组说明

| 分组 | 必需键（必须为不透明 `#RRGGBB`） | 可选键（缺省时由编译器自动派生） |
| :--- | :--- | :--- |
| **`surfaces`** | `shell`, `background`, `card`, `popover`, `secondary`, `muted`, `sidebarSecondary`, `sidebarMuted`（**8 个核心表面色**） | `composer`, `composerTop`, `codeBlock`, `userBubble`, `inlineCodeBg`, `blockquoteBg`, `tableHeadBg`, `scrim` |
| **`ink`** | `foreground`, `secondary`, `muted`, `placeholder` | `heading`, `code`, `inlineCode`, `strong`（若填写亦须为 `#RRGGBB`） |
| **`brand`** | `primary`, `primaryForeground`, `accent`, `accentForeground` | `accentHover`, `iconAccent`（编译为 `--ag-icon-accent`，默认回退 `accent`）, `link`, `linkHover`, `error`, `warning`, `success`, `selection`, `commentSelection` |
| **`borders`** | — | `border`, `menu`, `focus`, `hairline`, `hairlineStrong` |
| **`shadows`** | — | `composer`, `composerFocus`, `menu`, `send`, `sendHover`, `sendActive` |
| **`telemetry`** | — | `cache`, `fresh`, `think`, `resp`, `mcp`, `wait`, `cp`, `curve`（同时生成 `--ag-theme-c-*` 与 `--ag-c-*`；`--ag-c-good` 默认取 `telemetry.cache`，缺省回退 `brand.success`，可通过 `extra["--ag-c-good"]` 独立覆写） |
| **`veil`** | — | `shell`, `shellEnd`（场景画透层遮罩百分比，编译为 `--ag-art-veil-shell` / `--ag-art-veil-shell-end`） |
| **`extra`** | — | 主题专属 `--*` 自定义属性字典（按键名排序并在块内原地去重输出）；覆写 40 项宿主 `!important` 变量会自动并入宿主块去重，`--ag-dk-*` / `--ag-tt-*` / `--ag-c-*`（含 `--ag-c-good`）/ `--ag-theme-c-*` / `--ag-bar-*` 会自动镜像到遥测元素作用域 |

### 4.3 编译期硬性校验（`ValidatePalette`）

`internal/bundle/palette.go` 在加载每套主题时自动执行以下校验，任一项不通过都会拒绝加载并使 `go test ./internal/bundle/...` 失败：

1. **版本号**：`version` 必须等于 `1`。
2. **不透明实色校验**：`light` 与 `dark` 的 8 个核心表面色、必需 `ink`/`brand` 色以及已填写的可选 `ink` 色（`heading`、`code`、`inlineCode`、`strong`），均必须是严格的 7 位不透明十六进制 `#RRGGBB`（禁止 `rgba(...)`、`transparent` 或 8 位带透明通道十六进制）。
3. **WCAG AA >= 4.5:1 对比度校验**：对 `light` 与 `dark` 各自强制校验以下全部前景/背景对：
   - **6 组核心语义对**：`ink.foreground` vs `surfaces.background` / `surfaces.card` / `surfaces.popover`，`ink.secondary` vs `surfaces.background`，`brand.primaryForeground` vs `brand.primary`，`brand.accentForeground` vs `brand.accent`；
   - **Markdown 链接与行内代码**：`brand.link`（缺省回退 `brand.accent`）vs `surfaces.card` 与 `surfaces.background`；`ink.inlineCode`（缺省回退 `ink.code` / `ink.foreground`）vs `surfaces.card`，以及与合成到 `surfaces.card` 上的 `surfaces.inlineCodeBg` 之间的对比度；
   - **遥测胶囊、徽标与告警/错误提示**（含半透明着底混合色）：`brand.accent` 在 `surfaces.popover` 叠层（浅色 11% / 深色 16%）上的实时胶囊，`brand.error` 在 `surfaces.popover` 14% 着底上的错误提示，`brand.warning` 在 `surfaces.popover` 与 `dkCardBg`（`extra["--ag-dk-card-bg"]` 或 `surfaces.background`）14% 着底上的警告提示/徽标，以及 `--ag-c-good`（优先 `extra["--ag-c-good"]`，否则回退 `telemetry.cache` → `brand.success`）vs `surfaces.popover` 及其在 `dkCardBg` / `dkFrowBg`（`extra["--ag-dk-frow-bg"]` 或 `surfaces.card`）14% 着底上的良好徽标（若 `telemetry.cache` 对比度不足，可通过 `extra["--ag-c-good"]` 独立指定）。
4. **CSS 语法安全校验**：所有自由格式 CSS 字符串字段（`typography.*`、`radius.*`、非核心 `surfaces.*`、可选 `brand.*`、`borders.*`、`shadows.*`、`telemetry.*`、`veil.*` 以及 `extra` 值）均禁止包含 `{`、`}`、`;`、`\n`、`\r`；`extra` 键名必须匹配 `--[a-zA-Z0-9_-]+`。

---

## 5. 双色 CSS `mask-image` 图标系统

图标系统由**共享 CSS 优先引擎**（`core/styles/25-icons.css`）、**轻量语义打标器**（`core/runtime/22-icon-tagger.js`）与**主题单态掩码表**（`core/themes/<id>/icons.css`）三部分协同工作，彻底避免浅/深双套硬编码 SVG。

### 5.1 工作原理

1. **CSS-First Lucide 匹配（`core/styles/25-icons.css`）**：使用 Chromium 133+ `@scope (html[data-ag-icon-pack="on"]:not([data-ag-native-theme="active"]) :is(.bg-sidebar, aside, header, #antigravity\.agentSidePanelInputBox)) to ([role="dialog"], [role="alertdialog"], [data-base-ui-portal], [data-radix-popper-content-wrapper], [data-markdown-root], .prose, .markdown, [data-testid="user-message-content"], [data-lexical-editor="true"], .monaco-editor, .monaco-diff-editor, .xterm, [role="menu"], [role="listbox"], [role="option"], [role="menuitem"], ...)`，直接按稳定 Lucide 类名及 `[data-ag-icon]` 属性将 `<svg>` 映射到对应的 `--ag-ico-*` 掩码变量，同时将原 SVG 子图元隐藏（`opacity: 0; visibility: hidden`），不改动任何 React DOM 子节点。
2. **双色自适应着墨**：
   - `icons.css` 中的 SVG 掩码**仅使用纯黑 `black` 与 alpha 通道**（主线条 `opacity=1`，辅色点缀 `opacity=.45` 或 `.18`~`.28`）。
   - `25-icons.css` 通过 `mask-image: var(--ag-icon-mask)` 裁切 `background: var(--ag-icon-fill, ...)`：常态为 `currentColor` 到 `color-mix(in srgb, var(--ag-icon-accent) 44%, currentColor)` 的双色过渡，悬停/激活/关键入口增强 `--ag-icon-accent` 占比，`send`/`stop`/禁用态保持纯净 `currentColor`。
   - 切换浅/深色、切换主题或在 `themeVars` 中自定义 `--ag-icon-accent` 时，全部 21 枚图标立即同步变色。
3. **轻量语义打标器（`core/runtime/22-icon-tagger.js`）**：仅对无法单靠 Lucide 类名区分上下文的语义图标（如 `studio`、`local`、`shield`、`send`、`stop`、`automation`、`skills`、`pin`、`more`、`settings`、`hero-logo`）打上 `data-ag-icon` 属性；仅监听 `childList: true, subtree: true`（零 `attributes` 监听、零 `getBoundingClientRect()`），自动跳过弹窗、菜单、Portal、Markdown、编辑器与工具卡片。

### 5.2 21 个 `--ag-ico-*` 掩码槽位（+ `hero-logo`）

| 区域 | `--ag-ico-*` 掩码变量后缀 |
| :--- | :--- |
| **侧边栏与导航（13）** | `sidebar-toggle`, `nav-back`, `nav-forward`, `search`, `new-chat`, `automation`, `skills`, `studio`, `folder`, `filter`, `pin`, `settings`, `more` |
| **辅栏（1）** | `panel-right` |
| **输入框 Composer（7）** | `local`, `branch`, `attach`, `shield`, `mic`, `send`, `stop` |
| **主页空态徽标（1）** | `svg[data-ag-icon="hero-logo"]`（按需隐藏或自定义） |

### 5.3 `icons.css` 最小写法示例

```css
html[data-ag-theme="celadon"] {
  --ag-ico-new-chat: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M12 5v14M5 12h14'/%3E%3Ccircle cx='12' cy='12' r='2.4' fill='black' stroke='none' opacity='.45'/%3E%3C/svg%3E");
  /* ...其余 20 个 --ag-ico-* 掩码... */
}

html[data-ag-theme="celadon"] svg[data-ag-icon="hero-logo"] { display: none !important; }
```

> **新增带自定义图标的主题包时**：无需编辑 `core/styles/25-icons.css`。只要主题包提供定义了 `--ag-ico-*` 掩码的 `icons.css`，`20-theme-sync.js` 在 Slot 3（`ag-theme-pack`）挂载 `CraftCSS` 后会自动设置 `html[data-ag-icon-pack="on"]`，从而自动激活 `25-icons.css` 的 Lucide 匹配与双色着墨管线（切往无图标主题、懒加载间隙或触发 `nativeThemeYield` 时自动清除该属性）；`22-icon-tagger.js` 检测到 `CraftCSS` 包含 `--ag-ico-` 或 `data-ag-icon` 时也会自动启用。

---

## 6. `telemetry.css` 定制指南

遥测配色全部由 `palette.json` 的 `telemetry`（及 `extra` 中可选 `--ag-dk-*` / `--ag-tt-*` / `--ag-c-*` / `--ag-bar-*`）编译进 `TokenCSS()`，宿主侧状态栏（`#ag-live-metrics-pill`）与悬停/展开明细卡片（`#ag-live-metrics-tooltip`）自动消费这些 Token，**不再加载 `telemetry.css`**。

`core/themes/<id>/telemetry.css` **仅加载于右侧「用量统计」原生 Sidecar `AUX_PANE`（`PaneCSS()`）**，用于定制 `#ag-telemetry-dock` 与 `#ag-telemetry-hover` 的结构润色（如卡片边框、分段控件阴影、字重与间距，参考 `core/themes/classic/telemetry.css` 与 `core/themes/washi/telemetry.css`）。

- `telemetry.css` 必须包含 `html[data-ag-theme="<id>"]` 作用域，禁止外链 URL 与 `:has()`。
- `PaneCSS()` 不包含 `base.css`，所有变量须来自 `palette.json`（`TokenCSS()`）或 `telemetry.css` 自身。

---

## 7. `hook.js` 与 Worker `OffscreenCanvas` WebGL2 引擎

### 7.1 静态编译包装契约

`internal/bundle/bundle.go` 在打包及懒加载 `ThemeChunkJS` 时将 `core/themes/<id>/hook.js` 静态包裹为 `function(ctx) { ... }`：

- **严禁**使用 `eval(...)` 或 `new Function(...)`（受 CSP 与 `tests/hygiene.test.ts` 限制）。
- **入参 `ctx` 字段**：`ctx.id`、`ctx.mode`（`"light"` \| `"dark"`）、`ctx.root`、`ctx.body`、`ctx.isPluginFrame`（Swarm 子 iframe 中直接返回空操作）、`ctx.createLiveScene(ctx, spec)`、`ctx.blobUrl(dataUrl, win)`。
- **返回值契约**：`{ mount(), update(mode), unmount(), getStatus?() }`；`getStatus()` 会被 `AGY doctor` 采集到 `liveWindow.state.sceneStatus`（包含 `state`、`worker`、`hasCanvas`、`hasGl`、`hasArt`、`draws`、`blockReason`、`error` 等字段）。

### 7.2 `core/runtime/24-live-scene.js` 渲染管线

`ctx.createLiveScene(ctx, spec)` 封装完整的 WebGL2 生命周期：

- **默认 Worker `OffscreenCanvas` WebGL2 渲染**：创建内联 Blob `Worker` 并通过 `canvas.transferControlToOffscreen()` 移交画布，在后台线程执行 `KHR_parallel_shader_compile`、静态 FBO 烘焙、可转移 `ImageBitmap` 纹理上传及静态场景画烘焙（`OffscreenCanvas.convertToBlob` → `--ag-scene-art: url(blob:...)`），避免阻塞主线程交互。
- **透明自动回退主线程 WebGL2**：当宿主 CSP/环境禁用 Blob Worker 或 `OffscreenCanvas`、Worker 握手超过 1800 ms 未就绪、或当前模式声明了自定义 GPU `prepass(gl, frame)` 时，自动无感回退到主线程 `<canvas>` WebGL2 渲染路径。
- **智能暂停与零回流**：打开 `[role="dialog"]` 弹窗、离开主页、窗口失焦/隐藏、浏览器嵌入洞口、窄视口或 `prefers-reduced-motion: reduce` 时自动停泊降帧或暂停 Worker；关闭 `dynamicBackground: false` 时仍保留静态 `--ag-scene-art` 透层。

#### 关键 `spec` 选项与 `kit` 辅助函数

| 选项 | 必需 | 说明 |
| :--- | :--- | :--- |
| `id` | 是 | 场景唯一标识（与主题 `id` 一致） |
| `fragment(mode)` | 是 | 返回 GLSL ES 300 片元着色器主体（FBO 回退与静画烘焙依赖它）；引擎自动前置公共 `HEAD`，提供 `in vec2 vUv;`、`out vec4 o;`、`uRes`/`uTime`/`uDpr`/`uMouse`/`uAct`/`uDark` 及 `h12`/`h22`/`vn`/`fbm`/`dith`/`tm`/`outTm`/`outLin` |
| `staticFragment(mode)` / `liveFragment(mode)` / `staticScale` | 否 | 动静分离模式：将静态层烘焙到 FBO，作为 `sampler2D uStatic` 传给 `liveFragment` |
| `build(w, h, dpr, mode, kit)` | 否 | 生成程序化纹理与额外 uniform，返回 `{ tex, uni }`；`tex` 支持 2D `<canvas>`、`{ data, w, h }`（R16F）、`{ r8, w, h }`（R8）、`{ pack: [c0,c1,c2,c3], w, h }`（RGBA8 四通道打包）及 `repeatX`/`repeatY` |
| `prepass(gl, frame)` / `release(gl)` / `warmup(gl, mode)` | 否 | 自定义多通道前处理（存在 `prepass` 的模式自动走主线程 WebGL2）、GPU 资源释放与首帧预热 |
| `idleMs` / `staticIdle` / `reuseOnResize` / `premultiplyAlpha` / `timeOffset` / `artTime` | 否 | 帧率节流、Resize 纹理复用、透明预乘、时间偏移与静画捕获时刻 |
| `onSync(info, api)` / `onMode(mode, api)` / `onUnmount(api)` | 否 | 视口同步、模式切换与卸载回调 |

`kit` 辅助工具（传入 `build`）：`kit.rng(seed)`、`kit.hashi(x, y)`、`kit.noise2(x, y)`、`kit.canvas(w, h)`、`kit.hex(str)`、`kit.cl(v)`、`kit.gray(v, a)`、`kit.poly(ctx2d, pts)`、`kit.resample(pts, step, jitter, rnd)`。

#### 最小 `hook.js` 示例

```javascript
if (ctx.isPluginFrame) {
  return { mount() {}, update() {}, unmount() {}, getStatus() { return { state: 'skipped-plugin-frame' }; } };
}

return ctx.createLiveScene(ctx, {
  id: 'celadon',
  idleMs: 120,
  artTime: 2.0,
  fragment(mode) {
    return `
void main() {
  vec2 uv = vUv;
  float n = fbm(uv * 3.0 + vec2(uTime * 0.03, 0.0));
  vec3 c1 = uDark > 0.5 ? vec3(0.055, 0.085, 0.082) : vec3(0.92, 0.96, 0.94);
  vec3 c2 = uDark > 0.5 ? vec3(0.11, 0.19, 0.175) : vec3(0.84, 0.91, 0.88);
  vec3 col = mix(c1, c2, smoothstep(0.25, 0.8, n));
  o = vec4(outLin(col), 1.0);
}`;
  }
});
```

---

## 8. 源码耦合点检查清单

修改或新增主题包时，请逐项核对以下 5 处耦合点：

1. **`classic` 兜底主题不可删除**：`internal/bundle/bundle.go`、`core/runtime/20-theme-sync.js` 与 `tests/hygiene.test.ts` 均以 `classic` 作为强制兜底主题；默认安装主题 `washi` 定义在 `internal/bundle/bundle.go` 与 `user/config.json`。
2. **`core/styles/25-icons.css`（自动通过 `html[data-ag-icon-pack="on"]` 激活）**：`25-icons.css` 统一以 `html[data-ag-icon-pack="on"]:not([data-ag-native-theme="active"])` 门控；自定义主题只要包含定义 `--ag-ico-*` 的 `icons.css`，`20-theme-sync.js` 在 Slot 3 挂载 `CraftCSS` 后会自动开启该属性，无需修改 `25-icons.css`。
3. **`core/studio/studio.js`（`StudioSceneEngine` 与可选元数据映射）**：`internal/bundle/pane.go` 会自动将全部主题的 `hook.js` 编译进 `window.__AG_STUDIO_SCENE_HOOKS__`，由 `StudioSceneEngine` 渲染实时 WebGL2 预览；仅 `classic`、无 `hook.js` 或 WebGL2 不可用 / 上下文丢失时回退到 `renderArchitecturalCanvas`（读取 `theme.json` 的 `swatches[mode][0..2]` 与 `accent[mode]`）。可按需在 `core/studio/studio.js` 中补充 `THEME_SCENE_SUBTITLES`（浅/深色场景副标题）、`THEME_STAGE_FALLBACKS`（加载期 CSS 渐变底色）与 `THEME_FALLBACK_NAMES`（`theme.json` 缺失 `name` 时的兜底名）。
4. **`core/studio/studio.css`**：对 `washi`、`eclipse`、`monolith` 设定了差异化展示字体与圆角；新主题默认继承 Studio 通用样式，可按需追加 `[data-ag-theme="<id>"]` 规则。
5. **`tests/theme-hook-lifecycle.test.ts`**：包含 WebGL2 场景生命周期回归列表 `['eclipse', 'monolith', 'washi']`；若新主题提供 WebGL2 `hook.js`，请将新主题 ID 加入该列表。

---

## 9. 端到端操作 Checklist

### 路线 A：修改现有内置主题

1. **编辑目标文件**：修改 `core/themes/<id>/{palette.json,base.css,telemetry.css,icons.css,hook.js,theme.json}`。
   - 保持 `palette.json` 8 个核心表面色为不透明 `#RRGGBB`，核心文本、`brand.link`、`ink.inlineCode` 与遥测徽标/提示 WCAG AA 对比度 >= 4.5:1（必要时通过 `extra["--ag-c-good"]` 独立覆写），且自由格式 CSS 字段不含 `{};\n\r`；
   - `base.css`、`icons.css`、`telemetry.css` 均限定在 `html[data-ag-theme="<id>"]` 且无 `:has()`、无外链 URL。
2. **本地预览**：`go run ./cmd/agytheme daemon --once --core-dir ./core`。
3. **运行测试与编译**（见下方统一命令）。
4. **重新安装并验收**：运行新编译二进制的 `install`，再执行 `AGY doctor` 与 `AGY verify`。

### 路线 B：从零新增一套主题包

1. **创建目录与文件**：
   - 创建 `core/themes/<id>/`；
   - 编写 `theme.json`（确认 `id === "<id>"`、整数 `order`、`accent.{dark,light}`、`swatches.{dark,light}` 按 `[shell, canvas, composer]` 排序）；
   - 复制 `core/themes/classic/palette.json` 或 `washi/palette.json` 作为起点，定制 `light` / `dark` 色板；
   - 编写 `base.css`（包含 `html[data-ag-theme="<id>"]`，遵循 Token-First 五表面原则）；
   - 按需编写 `telemetry.css`、`icons.css`（21 个单态 `--ag-ico-*` 掩码，运行时自动通过 `html[data-ag-icon-pack="on"]` 激活 `25-icons.css` 引擎）、`hook.js`（无 `eval`/`new Function`）。
2. **检查耦合点**：若含 WebGL2 `hook.js`，将 `<id>` 加入 `tests/theme-hook-lifecycle.test.ts`；按需在 `core/studio/studio.js` 补充 `THEME_SCENE_SUBTITLES` / `THEME_STAGE_FALLBACKS` 或在 `core/studio/studio.css` 追加字体规则。
3. **本地热预览**：在 `<data>/user/config.json` 中设 `"theme": "<id>"`，运行 `go run ./cmd/agytheme daemon --once --core-dir ./core`，分别在浅/深色下检查主对话区、侧边栏、输入框、原生设置弹窗、AgyTheme Studio 与「用量统计」面板。
4. **全量校验与构建**（macOS / Linux；Windows 替换为 `./agytheme-dev.exe` 与 `$env:AGYTHEME_BIN`）：
   ```bash
   go vet ./...
   go test -race ./...
   bun run typecheck
   go build -o ./agytheme-dev ./cmd/agytheme
   AGYTHEME_BIN=./agytheme-dev bun test
   ```
   *(可选安全扫描：`govulncheck ./...`)*
5. **安装并验收**：
   ```bash
   ./agytheme-dev install
   AGY doctor
   AGY verify
   ```
   确认 `ok === true`、`install.mcpConfigured === true`、`liveWindow.state.theme === "<id>"`、`liveWindow.state.hasStyle === true`，以及若包含 `hook.js`，`liveWindow.state.hookStatus === "mounted"` 且 `liveWindow.state.hookError === null`。
