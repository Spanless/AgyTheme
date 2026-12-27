# AgyTheme 主题包开发与迁移指南

本版只加载 `palette.json` 中声明 `"version": 2` 的主题。`theme.json` 的 `version` 是作者自己的发布版本。旧包会收到迁移提示，文件保持原样。

## 1. 创建最小主题

在 Studio 设置中打开主题目录，在 `<data>/user/themes/` 下新建 `mint`，放入以下两个文件。内置主题也使用同一套规则，完整示例见 [Classic](https://github.com/Spanless/AgyTheme/tree/master/core/themes/classic)。

**theme.json**

```json
{"id": "mint", "name": "青墨"}
```

**palette.json**

```json
{
  "version": 2,
  "light": {
    "tokens": { "background": "#F6F0E2", "foreground": "#2E2417", "primary": "#2F6B5E" }
  },
  "dark": {
    "tokens": { "background": "#171A21", "foreground": "#E9E4D8", "primary": "#7FC4B2" }
  }
}
```

每种模式填 3 个颜色就能用，其余颜色、悬停和选中状态、分割线都由引擎推导，并保证文字读得清。

把 JSON 分别关联到 [清单 Schema](https://github.com/Spanless/AgyTheme/blob/master/schemas/theme.schema.json)、[配色 Schema](https://github.com/Spanless/AgyTheme/blob/master/schemas/palette.schema.json) 和 [槽位 Schema](https://github.com/Spanless/AgyTheme/blob/master/schemas/theme-slots.schema.json)，即可在编辑器里检查字段。ID 与目录名必须相同，使用 1 至 64 个英文字母、数字、短横线或下划线。以点或下划线开头的外置目录会被跳过。

## 2. 用 token 定颜色

`tokens` 写在 `light` 和 `dark` 里，值都是不透明的 `#RRGGBB`。前三个必填，其余不填就推导。

| 类别 | token |
| --- | --- |
| 必填 | `background` 主内容区、`foreground` 文字、`primary` 发送等主要按钮 |
| 各位置的底色 | `sidebar` 侧栏和窗口边框、`card` 卡片、`composer` 输入框、`bubble` 用户气泡、`code` 代码块、`field` 输入栏、`menu` 菜单、`tooltip` 悬停提示、`dialog` 弹窗、`dock` 用量面板 |
| 强调和线条 | `accent` 强调色（默认同 `primary`）、`line` 分割线 |
| 含义色 | `success`、`warning`、`error` |
| 用量图表 | `charts` 对象，可写 `cache` 缓存、`fresh` 新输入、`think` 思考、`resp` 输出、`mcp` 上下文里的 MCP 部分 |

同一个颜色放在不同位置，观感会差很多，所以每个位置的底色分开填。悬停、选中、分割线和内层底色都按所在位置的底色单独计算，不会全局共用一个值。

`charts` 里没写的颜色照常推导，并避开已写的颜色。在用量面板上不够清楚的颜色会自动加深或提亮，柱体渐变也由这一个颜色生成。

槽位和 `base.css` 里可以直接用下面的变量，两种模式自动切换：

| 变量 | 含义 |
| --- | --- |
| `--ag-token-surface`、`-raised`、`-hover`、`-selected`、`-line`、`-accent`、`-muted` | 当前位置的底色、抬高一层、悬停、选中、分割线、强调色、次要文字。写在侧栏里取侧栏的值，写在菜单里取菜单的值 |
| `--ag-token-background`、`-foreground`、`-primary`、`-success`、`-warning`、`-error` | 全局固定的值 |

同一种模式只有一个文字颜色，所以各位置的底色要同为浅色或同为深色。浅色模式里放深色侧栏会校验失败。

需要更细的控制时，再写第 4 节的 `base`、`state`、`components`。写了的字段优先于推导结果。

## 3. 用组件和槽位做装饰

样式写在 `components` 和 `slots` 里，两种模式共用。主题只写“什么东西画成什么样”，选择器、层级和特殊状态由引擎处理，Antigravity 改版时也只改引擎。主窗口、用量面板和 AgyTheme Studio 用同一套写法，Swarm 子窗口只使用配色。

```json
"components": {
  "button": { "fill": "var(--theme-silk)", "radius": "6px", "hover": { "fill": "var(--theme-silk-lit)" } },
  "row": { "radius": "6px", "selected": { "fill": "var(--theme-gilt)" } }
},
"slots": {
  "composer.box": {
    "fill": "var(--theme-paper)",
    "pad": "11px 0 0",
    "frame": { "image": "var(--theme-roller)", "slice": "32 30", "width": "32px 30px", "outset": "18px 16px" }
  },
  "control.button.dialog": { "radius": "10px" },
  "studio.button.checkUpdate": { "fill": "var(--theme-gilt)", "ink": "var(--theme-on-gilt)" },
  "sidebar.newChat": { "inherit": false }
}
```

### 写在哪个文件

小主题直接写在 `palette.json` 顶层即可。样式多了就按模块拆到 `slots/` 目录，内容不变，只是换个地方：

| 文件 | 内容 |
| --- | --- |
| `palette.json` | 颜色、字体、圆角、背景 |
| `slots/shared.json` | `components`，以及多个模块共用的变量 |
| `slots/<区域>.json` | 只放以该区域名开头的 id，例如 `sidebar.item` 写在 `slots/sidebar.json` |

区域有 `window`、`sidebar`、`pane`、`home`、`composer`、`chat`、`request`、`markdown`、`menu`、`dialog`、`control`、`dock`、`studio`。用不到的文件不用建。

```json
{
  "slots": {
    "sidebar.item": { "radius": "6px", "selected": { "fill": "var(--theme-gilt)" } }
  },
  "light": { "--theme-gilt": "#D9B45B" },
  "dark": { "--theme-gilt": "#8A6A2A" }
}
```

`light` 和 `dark` 里直接写 `--theme-*` 变量，作用和 `palette.json` 的 `extensions` 一样，所有文件都能引用。同一个组件、id 或变量只能写在一个文件里，重复会报错并指出是哪两个文件。

### 三层写法

| 层 | 名字 | 作用范围 |
| --- | --- | --- |
| 组件 | `button` | 所有界面里的同一种东西，写一次处处生效 |
| 区域 | `control.button` | 界面的一个部分 |
| 具体位置 | `control.button.dialog` | 上一层里更细的一处，名字多一段 |

名字越具体越优先，与书写顺序无关。规则只有四条：

1. **按字段合并**。没写的字段依次取自更宽的 id、组件、配色。`frame` 和 `ornament` 各算一个字段，整体替换。
2. **状态也按字段合并**。例外：某一层改了常态的 `fill` 或 `ink`，更宽一层为旧底色配的状态 `fill`、`ink` 就不再沿用，改由引擎在新底色上自动叠加。
3. **`"inherit": false`** 让这个 id 不沿用更宽的 id 和组件，从配色重新开始。只想去掉边框或装饰时，把它的 `image` 写成 `"none"`；写在状态里，就是进入那个状态时不画。
4. **组件里写了某处不支持的字段，那一处会忽略它**。在 `slots` 里写不支持的字段则会报错。

每个元素只归一个 id。例如输入框里的图标按钮归 `composer.control`，弹窗导航条目归 `dialog.navItem`，`control.*` 不会再叠加到它们身上。

写在组件里的颜色在每个位置都一样。想让它随所在位置变化，用 `var(--ag-token-raised)` 这类位置颜色。

轻提示、弹窗这类 id 也可以什么都不写：表格里有“不填时跟随”的，会沿用那个 id 的颜色，并按自己所在位置的底色调深浅。写了对应组件就不再跟随，写空对象 `{}` 也不再跟随。

### 字段

| 字段 | 作用 |
| --- | --- |
| `fill` | 底色，可写颜色、渐变、图片或多层背景。分割线只写颜色或渐变 |
| `ink`、`shadow`、`radius`、`pad` | 文字颜色、阴影、圆角、额外内边距（某一边写 `0` 表示保留原值）。`composer.box` 的 `pad` 从整个输入框算起，上排的项目信息和下排的输入区一起让位 |
| `inkMuted` | 里面次要文字的颜色，如副标题、时间。各状态可以分别写 |
| `opacity`、`mask` | 透明度与遮罩渐变，仅表格里列出的用量图表与图例槽位支持 |
| `frame` | 边框。填 `slice` 时按九宫格拉伸，几乎每个 id 都支持。不填时画一圈跟随圆角的等宽边，只有表格里列出 `frame` 的 id 支持 |
| `ornament` | 一层装饰图，用 `at`、`size`、`repeat`、`outset`、`mask`、`opacity` 摆放 |
| `slide` | 分段控件的选中块滑到新选项，写在底槽上，只有表格里列出 `slide` 的 id 支持。可填 `time`、`ease`、`invert`，写 `{}` 就用默认值 |
| `hover`、`focus`、`selected`、`active` | 对应状态，里面可再写 `fill`、`ink`、`inkMuted`、`shadow`、`frame`、`ornament` |

九宫格 `frame` 不占位置，画在底色之上、内容之下，菜单这类会滚动的浮层里也不会跟着滚走。控件比两侧 `width` 之和还小时，四边一起按比例缩小，不会伸到控件外面。它从元素的最外沿画起，并盖掉 Antigravity 自带的细边框，不用在 `base.css` 里另外清除，也不用拿 `outset` 去补那 1px。只有分割线、页面底色、滚动条、滑块圆钮、选中的文字、加载图标、正文图片、列表标记、表格单元格和热力图色块不支持。组件里写了不带 `slice` 的 `frame`，不支持等宽边的 id 会忽略它，在 `slots` 里这样写会报错。只想要一圈纯色细边时，用 `"shadow": "inset 0 0 0 1px 颜色"`，每个能写 `shadow` 的 id 都行。

“提交”和它右边的下拉箭头是同一个按钮的两半，圆角和九宫格 `frame` 只画在外侧，相接的一侧始终是直边。底图自带毛边时，要在 `base.css` 里分别处理 `.rounded-r-none`（左半）和 `.rounded-l-none`（右半）。

`outset` 让边框或装饰伸出元素外。`pane.main`、`pane.side` 伸出的部分会被 Antigravity 裁掉，`chat.card`、`chat.notice`、`dialog.card` 里的 `ornament` 和等宽边也一样，九宫格 `frame` 不受影响。用量面板、Studio 这类插件页面会盖住所在面板，此时面板的 `frame` 仍然可见，`ornament` 会被挡住。

右侧面板停靠时紧贴主面板。两者都写了 `frame`，引擎就不画 `pane.side` 的左边，中间只留一条线。`dialog.nav` 的底色会同时画到吸顶的搜索栏上，不用另写。

设置导航右边的分界线单独写在 `dialog.navDivider.fill`。它只画一次，从搜索栏顶端贯穿到导航底端，列表滚动时保持固定。默认宽度为 1px，宽纹理可在 `slots/dialog.json` 的 `light` 和 `dark` 中设置 `"--theme-nav-divider-width": "8px"`。不填这个槽位就不额外画线。

可点击的控件被键盘选中时，默认用 `hover` 的样子，不用另写。想区分开就写 `focus`，没写的字段仍取自 `hover`；`focus` 自己填了底色时，不再沿用 `hover` 的文字颜色。已选中的条目保持选中的底色和边框，只有 `focus` 自己写的 `shadow` 会换上去，让焦点看得出来。菜单里已勾选的那一行没写 `focus.shadow` 时，底色是纯色就叠一层 `hover` 的颜色，否则借用 `dialog.navItem` 的 `focus.shadow`。选中的底色和底图会自己淡入淡出，不用写 `transition`。主题在 `base.css` 里自己做选中动画、不想要这段淡出时，在选中的元素上写 `--theme-select-fade: 0s`，它只能把淡出改短。主窗口里的按钮和列表行大多自带一圈强调色的焦点描边。`focus` 里写了 `fill`、`shadow`、`frame` 或 `ornament`，引擎就去掉这圈描边，焦点由主题自己表现，要保证看得出来。弹窗和设置里的控件（`control.*.{dialog,settings}`）没有宿主自带描边，未单独填写 `focus` 时会自动继承所属组件或上层 `control.*` 的 `focus` 与常态回退，无需在 `.dialog` 和 `.settings` 里重复抄写同一套焦点样式；仅需与主窗口区分时再用 `control.button.dialog`、`control.button.settings` 单独覆盖。设置窗口一打开，焦点就在关闭按钮上，可以用 `control.iconButton.close` 单独写它。

`slide` 让用量面板和 Studio 里的分段控件在点击后滑过去，例如 `"segment": {"slide": {"time": "240ms", "ease": "cubic-bezier(.2, .8, .2, 1)", "invert": true}}`。规则如下：

- 不写就和以前一样直接切换。写在组件 `segment` 里对几处一起生效，写在 `studio.segment` 这类 id 上只管那一处，某处不想滑就写 `"time": "0s"`。主窗口里的分段控件不支持。
- 选中块用选项 `selected` 里的 `fill`、`shadow` 和选项的 `radius`。只有鼠标按下后的半秒内会滑，内容刷新、改变窗口大小时块始终贴着选中项。系统开了“减少动态效果”时直接切换。
- `invert` 改成一块反色：盖到哪里，底槽和文字就在哪里反过来，适合黑白主题。这时不用 `selected` 的颜色，但仍要写好，直接切换时会用到。底槽的 `fill` 必须是不透明的纯色，否则主题校验失败。
- 底槽或选项写了 `frame`、`ornament` 的分段不会滑。
- `ease` 只写 CSS 自带的缓动，不能用 `var()`。
- 用到 `slide` 的主题，`minEngine` 至少写 `0.5.0`。

填了底色但没写状态时，引擎在底色上自动叠一层，悬停、按下和选中始终看得见。按下时叠在悬停的底色上；已选中的条目和行内小按钮被按下时，整行不变。如果叠色后文字会看不清，引擎会同时加深文字。次要文字也一样：没写 `inkMuted`，而底色让它变得难读时，引擎会把它往正文颜色靠。底色含图片时算不出来，需要自己写 `inkMuted`。选项卡片（`control.choice`）选中时另有一圈强调色细边，给选中态写了 `shadow` 或 `frame` 就不再画，写 `"shadow": "none"` 也算。客户端自己用半透明变淡的文字（分组小标题、模型档位等）和红绿黄蓝的提示文字，引擎统一换成主题的次要色与 `error`、`success`、`warning`、`accent`，主题不用处理。

### 检查

- 所有宿主、用量面板与 Studio 的槽位能力与 DOM 选择器统一声明在 `core/slots/catalog.json` 中（源码开发时传 `--core-dir ./core` 即可直接热加载，无需重编译 Go）。
- `agytheme slots` 列出全部组件和 id，以及各自支持的字段。
- `agytheme slots <主题 ID 或目录>` 列出每个 id 的样式由哪几层合成。写错的名字会单独列出，并提示相近的名字，命令以失败结束。主题本身仍能加载，因为新版本的名字在旧版本里也是不认识的。
- `agytheme slots --json <主题 ID 或目录>` 输出结构化 JSON（含清单、解析后的 `light`/`dark` 配色与按端裁切后的 `host`/`dock`/`studio` 编译样式），供构建脚本或外部渲染管线直接消费。
- 同一条命令还会列出主题用到的旧字段（见第 5 节），以及 `slots/` 里引擎不读的文件。
- `ornament` 的 `at`、`size`、`repeat`、`opacity` 和 `frame` 的 `slice`、`repeat` 写错时，主题校验失败并指出字段。含 `var()` 的那一层由浏览器判断，不检查。
- 文字对比度按合并后的结果检查，低于 4.5:1 时主题校验失败，报错会写明颜色来自哪几层。底色含图片时无法判断，需要自己确认。头像、开关、进度条这类没有文字的位置不参与检查，它们的颜色也不会当成文字色。底色里的装饰细线要写成单独一层并带尺寸，例如 `linear-gradient(gold 0 0) left / 2px 100% no-repeat`，宽或高不超过 12px 的层不参与检查。

用量面板和 Studio 是独立页面，另外注意两点：

- 它们不加载 `base.css`。组件里用到的 `--theme-*` 变量要写在 `extensions` 或 `slots/` 文件里，图片用 data URI。
- 写了 `page` 组件、`dock.page` 或 `studio.page`，对应页面就会透出后面的场景，并遵守用户的透明度设置。想要不透明，把 `fill` 写成不透明颜色。主窗口与页面的主题或明暗不一致时，页面自动恢复不透明底色。展廊里的主题预览不受影响。

两种模式要用不同图案时，在各自的 `extensions` 里定义同名 `--theme-*` 变量，再引用。这里覆盖不到的效果写在 `base.css`。引擎声明了三层 CSS 级联 `@layer ag-user, ag-theme, ag-slots;`（液态玻璃补充规则在 `@layer ag-slots.glass`）：槽位编译在 `@layer ag-slots`，默认优先于 `base.css` 里的普通规则和未分层 `!important`；主题在 `base.css` 中确需覆盖槽位的 `!important` 属性时，把规则写进 `@layer ag-theme { ... }` 并保留 `!important`（切勿占用预留给用户 `user/custom.css` 的最高层 `@layer ag-user`）。引擎还会按 `host`、`dock`、`studio` 各端实际引用的闭包裁切 `--theme-*` 变量，未在 Dock 或 Studio 引用的宿主大图不会下发到子页面。

顶层的 `components` 决定控件的画法，`light`、`dark` 里的 `components`（第 4 节）只改配色，两者互不影响。

### 组件和 id 一览

所有项都支持 `fill`、`ink`、`shadow`、`radius` 和带 `slice` 的 `frame`（例外见上文“字段”一节），表格只列出例外和额外支持的字段。“更细的位置”接在 id 后面写，例如 `menu.item.danger`。通用控件的位置是固定的几处：

- **按钮九处**：`.titlebar` 顶栏、`.sidebar` 侧栏、`.terminal` 终端、`.chat` 主面板、`.side` 右侧面板、`.request` 授权和提问卡、`.menu` 菜单、`.dialog` 弹窗、`.settings` 设置。
- **控件五处**：`.chat`、`.side`、`.menu`、`.dialog`、`.settings`。

**组件**

| 组件 | 是什么 | 用在这些 id | 另外支持 | 状态 |
| --- | --- | --- | --- | --- |
| `bar` | 贴边的横条 | `window.statusBar`、`dock.header`、`studio.topbar`、`studio.dialogFooter` | `inkMuted`、`frame`、`ornament` |  |
| `button` | 次要按钮 | `sidebar.newChat`、`chat.scrollBottom`、`request.reject`、`control.button`、`control.buttonOutline`、`dock.button`、`studio.button`、`studio.updateButton` | `frame`、`ornament` | hover、focus、selected、active |
| `buttonDanger` | 危险操作按钮 | `control.buttonDanger` |  | hover、focus、active |
| `buttonPrimary` | 主要按钮，含发送和停止 | `composer.send`、`composer.stop`、`request.approve`、`control.buttonPrimary`、`studio.buttonPrimary` | `frame`、`ornament` | hover、focus、active |
| `card` | 卡片 | `composer.attachment`、`chat.card`、`dialog.card`、`dock.card`、`studio.card`、`studio.themeCard` | `inkMuted`、`frame`、`ornament` | hover、selected |
| `composer` | 输入框，以及占用它位置的卡片 | `composer.box`、`request.card` | `inkMuted`、`pad`、`frame`、`ornament` | focus |
| `dialog` | 弹窗 | `dialog.panel`、`studio.dialog` | `inkMuted`、`frame`、`ornament` |  |
| `field` | 输入栏和下拉框 | `control.field`、`studio.field` |  | focus |
| `heading` | 标题 | `markdown.heading1`、`markdown.heading2`、`markdown.heading3`、`studio.heading` | `pad`、`ornament` |  |
| `iconButton` | 图标按钮，以及输入框里的按钮 | `window.appMenu`、`window.control`、`composer.control`、`control.iconButton`、`studio.iconButton` |  | hover、focus、active |
| `label` | 分组小标题 | `sidebar.label`、`chat.timeLabel`、`menu.label` | `ornament` |  |
| `line` | 分割线 | `sidebar.line`、`pane.line`、`pane.split`、`chat.cardLine`、`markdown.divider`、`menu.line`、`dialog.line` | 仅 `fill`、`ornament` | hover |
| `menu` | 菜单和浮层 | `pane.overview`、`composer.card`、`chat.selectionBar`、`menu.panel`、`studio.menu` | `inkMuted`、`frame`、`ornament` |  |
| `notice` | 提示块和横幅 | `chat.banner`、`chat.notice`、`studio.notice` | `inkMuted`、`frame`、`ornament` |  |
| `page` | 用量面板和 Studio 的页面底色，写空对象也会透出场景 | `dock.page`、`studio.page` | `inkMuted`、`ornament` |  |
| `pane` | 主面板和右侧面板的边框 | `pane.main`、`pane.side` | 不支持 `fill`；`frame`、`ornament` |  |
| `progress` | 进度条底槽 | `control.progress`、`dock.bar`、`studio.progress` |  |  |
| `progressBar` | 进度条已完成的部分 | `control.progressBar`、`studio.progressBar` |  |  |
| `row` | 列表行、菜单项、选项 | `sidebar.item`、`pane.row`、`chat.listRow`、`chat.toolStep`、`request.option`、`menu.item`、`dialog.navItem`、`dock.row`、`studio.row`、`studio.kpi` | `inkMuted`、`frame`、`ornament` | hover、focus、selected、active |
| `rowLine` | 行与行之间的线，默认没有 | `markdown.tableLine`、`studio.rowLine` | 仅 `fill` |  |
| `scrollbar` | 滚动条 | `control.scrollbar`、`dock.scrollbar` |  | hover |
| `segment` | 分段控件底槽 | `control.segment`、`dock.segment`、`studio.tabs`、`studio.segment` | `frame`、`ornament`、`slide` |  |
| `segmentItem` | 分段控件选项 | `control.segmentItem`、`dock.segmentItem`、`dock.turn`、`studio.segmentItem` | `frame`、`ornament` | hover、focus、selected、active |
| `selection` | 选中的文字 | `control.selection`、`dock.selection`、`studio.selection` |  |  |
| `slider` | 滑块轨道 | `control.slider`、`studio.slider` |  |  |
| `sliderThumb` | 滑块圆钮 | `control.sliderThumb`、`studio.sliderThumb` |  |  |
| `switch` | 开关底槽 | `control.switch`、`studio.switch` | `frame` | selected |
| `switchThumb` | 开关圆钮 | `control.switchThumb`、`studio.switchThumb` |  | selected |
| `tab` | 标签页 | `window.tab`、`studio.tab` | `frame`、`ornament` | hover、focus、selected、active |
| `tag` | 标签和徽标 | `control.pill`、`control.tag`、`dock.tag`、`studio.tag`、`studio.accentTag`、`studio.thumbTag` | `frame` | hover、focus、selected、active |
| `textButton` | 没有底色的文字按钮 | `window.breadcrumb`、`control.textButton`、`studio.textButton` | `frame` | hover、focus、active |
| `tile` | 卡片里的小块 | `control.choice`、`dock.tile`、`studio.tile` | `inkMuted`、`frame`、`ornament` | hover、focus、selected、active |
| `toast` | 轻提示 | `control.toast`、`studio.toast` | `inkMuted`、`frame`、`ornament` |  |
| `tooltip` | 悬停提示 | `composer.metricsTip`、`control.tooltip`、`dock.tooltip`、`studio.tooltip` | `inkMuted`、`frame`、`ornament` |  |

**分割线**

| id | 位置 | 组件 | 另外支持 | 状态 | 更细的位置 | 不填时跟随 |
| --- | --- | --- | --- | --- | --- | --- |
| `sidebar.line` | 侧栏分割线 | `line` | 仅 `fill` |  |  | `pane.line` |
| `pane.line` | 面板里的分割线 | `line` | 仅 `fill` |  |  |  |
| `pane.split` | 面板之间的分割线和拖拽条 | `line` | 仅 `fill` | hover |  | `pane.line` |
| `chat.cardLine` | 卡片里的分割线 | `line` | 仅 `fill` |  |  | `pane.line` |
| `markdown.divider` | 正文里的分割线 | `line` | 仅 `fill`、`ornament` |  |  | `pane.line` |
| `markdown.tableLine` | 表格行线，默认没有 | `rowLine` | 仅 `fill` |  |  |  |
| `menu.line` | 菜单里的分割线 | `line` | 仅 `fill` |  |  | `pane.line` |
| `dialog.line` | 弹窗和设置里的分割线 | `line` | 仅 `fill` |  |  | `pane.line` |
| `dialog.navDivider` | 设置导航右侧的通高分界线 |  | 仅 `fill` |  |  |  |
| `studio.rowLine` | 行与行之间的分割线，默认没有 | `rowLine` | 仅 `fill` |  |  |  |

**窗口和侧栏**

| id | 位置 | 组件 | 另外支持 | 状态 | 更细的位置 | 不填时跟随 |
| --- | --- | --- | --- | --- | --- | --- |
| `window.titlebar` | 窗口顶栏 |  | `ornament` |  |  |  |
| `window.statusBar` | 底部状态栏（Antigravity 2.43 起已去掉，只对旧版有效） | `bar` |  |  |  |  |
| `window.terminal` | 底部终端 |  | `ornament` |  |  |  |
| `window.tab` | 右侧面板标签 | `tab` | `frame`、`ornament` | hover、focus、selected、active |  | `sidebar.item` |
| `window.breadcrumb` | 顶栏的路径导航 | `textButton` |  | hover、focus、active |  |  |
| `window.appMenu` | 顶栏的应用菜单按钮 | `iconButton` |  | hover、focus、active |  |  |
| `window.control` | 最小化、最大化、关闭按钮，关闭按钮悬停时保持红色 | `iconButton` |  | hover、focus、active | `.minimize`、`.maximize`、`.close` |  |
| `sidebar.panel` | 侧栏整体 |  | `inkMuted` |  |  |  |
| `sidebar.top` | 侧栏顶部 |  | `ornament` |  |  |  |
| `sidebar.footer` | 侧栏底部设置区 |  | `ornament` |  |  |  |
| `sidebar.nav` | 侧栏导航区 |  | `pad` |  |  |  |
| `sidebar.list` | 对话列表区 |  |  |  |  |  |
| `sidebar.label` | 列表分组标题 | `label` |  |  |  |  |
| `sidebar.newChat` | 新建对话按钮 | `button` | `frame`、`ornament` | hover、focus、active |  |  |
| `sidebar.item` | 侧栏条目 | `row` | `inkMuted`、`frame`、`ornament` | hover、focus、selected、active | `.nav`、`.chat`、`.settings` |  |
| `pane.main` | 主内容面板 | `pane` | 不支持 `fill`；`frame`、`ornament` |  |  |  |
| `pane.side` | 右侧面板 | `pane` | 不支持 `fill`；`frame`、`ornament` |  |  | `pane.main` |
| `pane.overview` | 对话右上角的概览面板：文件、拉取请求、任务、交付工件 | `menu` | `inkMuted`、`frame`、`ornament` |  |  | `menu.panel` |
| `pane.row` | 概览面板和右侧面板列表里的行 | `row` | `inkMuted` | hover、focus、selected、active |  | `chat.listRow` |
| `pane.pageHeader` | 插件页等页面吸顶的页头，内容会从它下面滚过，底色别太透 |  |  |  |  |  |
| `pane.fileHeader` | 代码审查里每个文件的标题栏 |  | `inkMuted` | hover、active |  | `markdown.codeHeader` |
| `pane.diffInsertedLine` | 代码差异里新增行的底色 |  | 仅 `fill` |  |  |  |
| `pane.diffRemovedLine` | 代码差异里删除行的底色 |  | 仅 `fill` |  |  |  |
| `pane.diffInsertedText` | 行内新增文字的底色，保留语法高亮 |  | 仅 `fill` |  |  |  |
| `pane.diffRemovedText` | 行内删除文字的底色，保留语法高亮 |  | 仅 `fill` |  |  |  |
| `pane.carouselStage` | 插件页推荐轮播的背景层 |  | 仅 `fill` |  |  |  |
| `pane.carouselTile` | 推荐轮播里的图标块 |  |  | hover、selected |  |  |

**首页和输入框**

| id | 位置 | 组件 | 另外支持 | 状态 | 更细的位置 | 不填时跟随 |
| --- | --- | --- | --- | --- | --- | --- |
| `home.greeting` | 首页问候语 |  | `pad`、`frame`、`ornament` |  |  |  |
| `composer.box` | 输入框 | `composer` | `pad`、`frame`、`ornament` | focus |  |  |
| `composer.shelf` | 输入框顶部的长条：首页的“本机 / 项目 / 分支”，悬浮输入框的任务状态 |  | `inkMuted` |  |  |  |
| `composer.card` | 输入框上方的卡片：排队的消息、账号和错误提醒、是否使用浏览器的询问 | `menu` | `inkMuted` |  |  | `menu.panel` |
| `composer.control` | 输入框里的按钮 | `iconButton` |  | hover、focus、active | `.attach`、`.model`、`.permissions`、`.usage`、`.voice` |  |
| `composer.attachment` | 上下文和附件标签 | `card` | `inkMuted` |  |  | `chat.card` |
| `composer.metrics` | 输入框里的实时用量文字 |  |  | hover、active |  |  |
| `composer.send` | 发送按钮 | `buttonPrimary` | `frame`、`ornament` | hover、focus、active |  |  |
| `composer.stop` | 停止按钮 | `buttonPrimary` | `frame`、`ornament` | hover、focus、active |  |  |
| `composer.metricsTip` | 实时用量浮窗 | `tooltip` |  |  |  | `control.tooltip` |

**对话和授权**

| id | 位置 | 组件 | 另外支持 | 状态 | 更细的位置 | 不填时跟随 |
| --- | --- | --- | --- | --- | --- | --- |
| `chat.userBubble` | 用户消息气泡 |  | `pad`、`frame`、`ornament` |  |  |  |
| `chat.card` | 对话、右侧面板、插件页和自动化页里的卡片，包括凭据请求、电脑权限、子任务、音视频 | `card` | `inkMuted`、`frame`、`ornament` |  | `.artifact`、`.changes`、`.plan` |  |
| `chat.banner` | 横幅和细长的提示条。表示警告、错误、成功的保留客户端自己的颜色 | `notice` | `inkMuted` |  |  | `chat.notice` |
| `chat.listRow` | 文件和建议行 | `row` | `inkMuted` | hover、focus、active |  | `chat.toolStep` |
| `chat.avatar` | 头像，`chat.avatar.account` 单独控制设置导航的账号头像底 |  |  |  | `.account` |  |
| `chat.toolStep` | 工具步骤行。「已运行命令」「已工作」这两种折叠行只有文字那么宽，约 110 到 130px，底图在这么窄时也要看得清 | `row` | `inkMuted` | hover、focus、active | `.summary` |  |
| `chat.timeLabel` | 消息之间的时间标记 | `label` | `ornament` |  |  |  |
| `chat.scrollBottom` | 回到底部按钮 | `button` |  | hover、focus、active |  | `control.button` |
| `chat.notice` | 提示块 | `notice` | `inkMuted`、`frame`、`ornament` |  |  | `chat.card` |
| `chat.turnMark` | 对话左缘的轮次标记，`selected` 是当前这一轮 |  |  | hover、selected |  |  |
| `chat.selectionBar` | 浮在内容上的小工具条：选中文字后的操作、图片缩放、语音、“内容已更新” | `menu` |  |  |  | `menu.panel` |
| `request.card` | 权限和提问卡片 | `composer` | `inkMuted`、`frame`、`ornament` |  |  | `composer.box` |
| `request.option` | 授权卡和提问卡里的选项 | `row` | `inkMuted` | hover、focus、active | `.allow`、`.deny`、`.answer` |  |
| `request.approve` | 子任务等待授权时的允许按钮 | `buttonPrimary` |  | hover、focus、active |  |  |
| `request.reject` | 子任务等待授权时的拒绝按钮 | `button` |  | hover、focus、active |  |  |

**正文**

| id | 位置 | 组件 | 另外支持 | 状态 | 更细的位置 | 不填时跟随 |
| --- | --- | --- | --- | --- | --- | --- |
| `markdown.heading1` | 一级标题 | `heading` | `pad`、`ornament` |  |  |  |
| `markdown.heading2` | 二级标题 | `heading` | `pad`、`ornament` |  |  |  |
| `markdown.heading3` | 三级标题 | `heading` | `pad`、`ornament` |  |  |  |
| `markdown.quote` | 引用 |  | `pad`、`frame`、`ornament` |  |  |  |
| `markdown.codeBlock` | 代码块 |  |  |  |  |  |
| `markdown.inlineCode` | 行内代码 |  |  |  |  |  |
| `markdown.image` | 正文图片，不含文件和链接的小图标 |  | 不支持 `fill` |  |  |  |
| `markdown.codeHeader` | 代码块标题栏 |  |  |  |  |  |
| `markdown.link` | 链接 |  |  | hover |  |  |
| `markdown.listMarker` | 列表符号 |  | 不支持 `fill` |  |  |  |
| `markdown.table` | 表格 |  | `ornament` |  |  |  |
| `markdown.tableHead` | 表头 |  |  |  |  |  |
| `markdown.tableRow` | 表格内容，`.even` 是隔行的那一行 |  |  | hover | `.even` |  |

**菜单和弹窗**

| id | 位置 | 组件 | 另外支持 | 状态 | 更细的位置 | 不填时跟随 |
| --- | --- | --- | --- | --- | --- | --- |
| `menu.panel` | 菜单和浮层，包括展开的二级菜单、批注卡片和批注输入框 | `menu` | `inkMuted` |  | `.model`、`.mention`、`.quickPick` |  |
| `menu.item` | 菜单项。自带开关的行只用开关表示状态，开着时不算 `selected` | `row` | `inkMuted` | hover、focus、selected、active | `.model`、`.quickPick`、`.danger` |  |
| `menu.label` | 菜单分组标题 | `label` |  |  |  |  |
| `dialog.panel` | 弹窗和设置，包括网页弹出的提示框和语音选择 | `dialog` | `inkMuted`、`frame`、`ornament` |  | `.settings` |  |
| `dialog.backdrop` | 弹窗后的遮罩，透明度写在颜色里 |  | 仅 `fill` |  |  |  |
| `dialog.quotaRing` | 用量页配额圆环，`fill` 画底，`ink` 只改底轨，保留进度色 |  |  |  |  |  |
| `dialog.nav` | 弹窗左侧导航 |  | `inkMuted` |  |  | `sidebar.panel` |
| `dialog.navItem` | 弹窗导航条目 | `row` | `inkMuted` | hover、focus、selected、active |  | `sidebar.item` |
| `dialog.card` | 弹窗里的卡片 | `card` | `inkMuted`、`frame`、`ornament` |  | `.settings` | `chat.card` |

**通用控件**

| id | 位置 | 组件 | 另外支持 | 状态 | 更细的位置 | 不填时跟随 |
| --- | --- | --- | --- | --- | --- | --- |
| `control.tooltip` | 悬停提示 | `tooltip` |  |  |  | `menu.panel` |
| `control.toast` | 轻提示 | `toast` | `inkMuted` |  |  | `menu.panel` |
| `control.button` | 次要按钮，包括变更卡的“代码审查”和差异里的展开按钮 | `button` |  | hover、focus、active | 按钮九处 |  |
| `control.buttonPrimary` | 主要按钮 | `buttonPrimary` |  | hover、focus、active | 按钮九处 | `composer.send` |
| `control.iconButton` | 图标按钮 | `iconButton` |  | hover、focus、active | 按钮九处、`.close`（弹窗和设置右上角的关闭按钮） |  |
| `control.buttonOutline` | 描边按钮 | `button` |  | hover、focus、active | 按钮九处 |  |
| `control.buttonDanger` | 危险操作按钮 | `buttonDanger` |  | hover、focus、active | 控件五处 |  |
| `control.textButton` | 没有底色的文字按钮 | `textButton` |  | hover、focus、active | 按钮九处 |  |
| `control.pill` | 标签 | `tag` |  | hover、focus、active | 控件五处 | `control.button` |
| `control.tag` | 窗口各处的小标签和计数，如模型菜单里的“新”、任务和插件的标签。`.menu` 是菜单里的，警告等带含义色的不受影响 | `tag` |  |  | `.sidebar`、`.chat`、`.side`、`.menu`、`.dialog`、`.settings` |  |
| `control.keycap` | 快捷键 |  |  |  |  |  |
| `control.segment` | 分段控件底槽 | `segment` |  |  | 控件五处 |  |
| `control.segmentItem` | 分段控件选项 | `segmentItem` |  | hover、focus、selected、active | 控件五处 |  |
| `control.environmentBorder` | 插件页环境切换按钮的描边 |  | 仅 `fill` |  |  |  |
| `control.choice` | 选项卡片，选中标记可写在 `selected.ornament` | `tile` | `inkMuted`、`frame`、`ornament` | hover、focus、selected、active | 控件五处 | `chat.card` |
| `control.switch` | 开关底槽 | `switch` |  | selected | 控件五处 |  |
| `control.switchThumb` | 开关圆钮 | `switchThumb` |  | selected | 控件五处 |  |
| `control.checkbox` | 复选框 |  |  | selected | 控件五处 |  |
| `control.slider` | 滑块 | `slider` |  |  |  |  |
| `control.sliderThumb` | 滑块圆钮 | `sliderThumb` |  |  |  |  |
| `control.progress` | 进度条底槽 | `progress` |  |  |  |  |
| `control.progressBar` | 进度条 | `progressBar` |  |  |  |  |
| `control.spinner` | 加载图标 |  | 不支持 `fill` |  |  |  |
| `control.scrollbar` | 滚动条 | `scrollbar` |  | hover |  |  |
| `control.selection` | 选中的文字 | `selection` |  |  |  |  |
| `control.field` | 输入栏、搜索框和下拉框 | `field` |  | focus | 控件五处 |  |

**用量面板**

| id | 位置 | 组件 | 另外支持 | 状态 | 更细的位置 | 不填时跟随 |
| --- | --- | --- | --- | --- | --- | --- |
| `dock.page` | 用量面板整体 | `page` | `inkMuted`、`ornament` |  |  |  |
| `dock.card` | 用量面板卡片 | `card` | `inkMuted` |  | `.context`、`.timeline`、`.totals` |  |
| `dock.header` | 用量面板标题 | `bar` | `inkMuted` |  |  |  |
| `dock.bar` | 用量条底槽，`.tooltip` 是悬浮卡里的那条 | `progress` |  |  | `.context`、`.tooltip` |  |
| `dock.context` | 上下文构成色块与图例点 |  | 仅 `fill`、`opacity` |  | `.msg`、`.tools`、`.sys`、`.mcp`、`.cfg` |  |
| `dock.chartLine` | 用量趋势折线，`ink` 改线色 |  | 不支持 `fill`；`opacity` |  |  |  |
| `dock.chartArea` | 用量趋势折线下方填充区 |  | 仅 `fill`、`opacity`、`mask` |  |  |  |
| `dock.row` | 用量面板行 | `row` | `inkMuted` | hover、focus、selected、active | `.category`、`.flow` |  |
| `dock.segment` | 用量面板标签底槽 | `segment` | `slide` |  | `.timeline`、`.totals` |  |
| `dock.segmentItem` | 用量面板标签 | `segmentItem` |  | hover、focus、selected、active | 同 `dock.segment` |  |
| `dock.turn` | 时间线下方的“第几轮” | `segmentItem` |  | hover、selected |  |  |
| `dock.scrollbar` | 时间线的滚动条 | `scrollbar` |  | hover |  |  |
| `dock.tile` | 悬浮卡底部的提示 | `tile` |  |  |  |  |
| `dock.button` | 取消锁定按钮 | `button` |  | hover、focus、active |  |  |
| `dock.tag` | 缓存率标签，`ink` 着重数字、`inkMuted` 着外层说明；高低两档默认保留原色，可用 `.good`、`.warn` 单独覆写 | `tag` | `inkMuted` |  | `.good`、`.warn` |  |
| `dock.selection` | 选中的文字 | `selection` |  |  |  |  |
| `dock.tooltip` | 用量面板悬浮卡 | `tooltip` | `inkMuted` |  |  |  |

**Studio**

| id | 位置 | 组件 | 另外支持 | 状态 | 更细的位置 | 不填时跟随 |
| --- | --- | --- | --- | --- | --- | --- |
| `studio.page` | 页面底色，写空对象也会透出场景 | `page` | `inkMuted`、`ornament` |  |  |  |
| `studio.topbar` | 顶栏 | `bar` | `inkMuted`、`frame`、`ornament` |  |  |  |
| `studio.tabs` | 顶部页签的底槽 | `segment` | `frame`、`ornament`、`slide` |  |  |  |
| `studio.tab` | 顶部页签 | `tab` | `frame`、`ornament` | hover、focus、selected、active | `.gallery`、`.stats`、`.settings`、`.changelog` |  |
| `studio.segment` | 分段控件的底槽 | `segment` | `frame`、`ornament`、`slide` |  | `.statusBar`、`.cacheMode`、`.backdrop`、`.resolution`、`.quality`、`.statsPeriod`、`.statsView` |  |
| `studio.segmentItem` | 分段控件的选项 | `segmentItem` | `frame`、`ornament` | hover、focus、selected、active | 同 `studio.segment` |  |
| `studio.card` | 设置分组、统计卡片、更新日志卡片，`selected` 是可更新的版本 | `card` | `inkMuted`、`frame`、`ornament` | selected | `.power`、`.theme`、`.display`、`.modules`、`.system`、`.summary`、`.models`、`.trend`、`.calendar`、`.release` |  |
| `studio.themeCard` | 展廊里的主题卡片，`selected` 是当前主题 | `card` | `inkMuted`、`frame`、`ornament` | hover、selected | `.store` | `studio.card` |
| `studio.thumb` | 主题卡片上的浅色、深色缩略图 |  | 不支持 `fill`；`frame` | hover、selected |  |  |
| `studio.row` | 设置行、模型行 | `row` | `inkMuted`、`frame`、`ornament` | hover、focus、active | `.setting`、`.model` |  |
| `studio.tile` | 卡片里的小块，警告、出错、完成时保留原色。`.chartTotal` 是图表浮层里的合计 | `tile` | `inkMuted`、`frame`、`ornament` |  | `.chartTotal`、`.guide`、`.guideFile`、`.guideStep`、`.updateProgress` |  |
| `studio.notice` | 提示条，保留原色，只接受圆角、边框和装饰。`.store` 是展廊里的离线和加载提示，可以改颜色 | `notice` | `inkMuted`、`frame`、`ornament` |  | `.store` |  |
| `studio.progress` | 各种占比条和进度条的底槽，数据颜色不变 | `progress` |  |  | `.model`、`.composition`、`.tooltip`、`.update` |  |
| `studio.progressBar` | 更新进度，出错和完成时保留原色 | `progressBar` |  |  |  |  |
| `studio.kpis` | 图表上方的一排关键指标，默认没有底色 |  | `inkMuted`、`frame`、`ornament` |  |  |  |
| `studio.kpi` | 关键指标 | `row` | `inkMuted`、`frame`、`ornament` | hover、focus、selected、active |  |  |
| `studio.button` | 次要按钮 | `button` | `frame`、`ornament` | hover、focus、selected、active | `.topVersion`、`.topCheck`、`.checkUpdate`、`.themesDir`、`.configDir`、`.copyFlag`、`.storeRefresh`、`.themeUpdate`、`.themeUninstall`、`.statsRange`、`.rangePreset`、`.rangeReset`、`.statsRefresh`、`.clearRetained`、`.zoomReset`、`.changelogRefresh`、`.updateLater` |  |
| `studio.updateButton` | 顶栏的“发现新版”按钮。组件只影响圆角和边框，颜色要写在这个 id 上，出错时保留原色 | `button` | `frame`、`ornament` | hover、focus、active |  |  |
| `studio.buttonPrimary` | 主要按钮 | `buttonPrimary` | `frame`、`ornament` | hover、focus、active | `.checkUpdate`、`.createShortcut`、`.revealShortcut`、`.install`、`.rangeApply`、`.applyUpdate`、`.updateNow` |  |
| `studio.textButton` | 文字按钮 | `textButton` | `frame` | hover、focus、active | `.openSettings`、`.openThemesDir`、`.enableCustomJs`、`.removeTheme`、`.shortcutGuide`、`.revealLauncher`、`.closeGuide`、`.resetTheme`、`.rollback`、`.recheck`、`.retry`、`.legend`、`.allReleases` |  |
| `studio.iconButton` | 问号和关闭按钮 | `iconButton` |  | hover、focus、active | `.hint`、`.closeDialog` |  |
| `studio.switch` | 开关底槽 | `switch` | `frame` | selected | `.power`、`.theme`、`.modules`、`.system` |  |
| `studio.switchThumb` | 开关圆钮 | `switchThumb` |  | selected | 同 `studio.switch` |  |
| `studio.slider` | 滑杆底槽 | `slider` |  |  |  |  |
| `studio.sliderThumb` | 滑杆圆钮 | `sliderThumb` |  |  |  |  |
| `studio.tag` | 标签，带含义色的只跟随圆角和边框。`.queued`、`.apply` 是主题卡片上的“待启用”和“切换” | `tag` | `frame` |  | `.version`、`.category`、`.meta`、`.status`、`.hitRate`、`.source`、`.queued`、`.apply`、`.preview`、`.delta`、`.code`、`.retained` |  |
| `studio.accentTag` | 用强调色的标签，`.active` 是主题卡片上的“使用中”。组件只影响圆角和边框，颜色要写在这个 id 上 | `tag` | `frame` |  | `.active`、`.newVersion`、`.previewValue`、`.platform`、`.step` |  |
| `studio.thumbTag` | 缩略图上的“浅色”“深色”角标，`selected` 是当前主题里选中的那张。组件只影响圆角，颜色要写在这个 id 上 | `tag` |  | selected |  |  |
| `studio.heading` | 页面、分组和主题标题 | `heading` | `pad`、`ornament` |  | `.release`、`.section`、`.panel`、`.theme`、`.store` |  |
| `studio.field` | 日期输入框 | `field` |  | focus |  |  |
| `studio.selection` | 选中的文字 | `selection` |  |  |  |  |
| `studio.heat` | 活跃日历的空格子 |  |  |  |  |  |
| `studio.heatOn` | 叠在格子上的颜色，活跃度越高越实（24% 到 100%） |  |  |  |  |  |
| `studio.tooltip` | 悬停提示 | `tooltip` | `inkMuted`、`frame`、`ornament` |  | `.hint`、`.chart`、`.calendar`、`.model` |  |
| `studio.menu` | 统计页的日期选择浮层 | `menu` | `inkMuted`、`frame`、`ornament` |  |  | `studio.tooltip` |
| `studio.dialog` | 更新弹窗 | `dialog` | `inkMuted`、`frame`、`ornament` |  |  | `studio.menu` |
| `studio.dialogFooter` | 更新弹窗底部的按钮栏 | `bar` | `inkMuted`、`frame`、`ornament` |  |  |  |
| `studio.toast` | 轻提示 | `toast` | `inkMuted`、`frame`、`ornament` |  |  | `studio.tooltip` |

下面这些地方暂时不能单独指定：弹窗里的某一个按钮（只能按主要、次要、描边、危险和弹窗类型区分），设置里的某个分组或某一行，插件页面的滚动条（用量时间线那条除外）。Antigravity 没有给它们统一的稳定标记。

## 4. 默认值和组件覆写

`light` 和 `dark` 各自独立。没有写 `tokens` 时，每种模式都要填写下面示例中的 16 个基础颜色，使用不透明 `#RRGGBB`；写了 `tokens` 时可以只写想改的字段。顶层 `typography`、`radius`、`dockStyle` 和 `traits` 由两种模式共用。

```json
{
  "version": 2,
  "light": {
    "base": {
      "surfaces": {
        "shell": "#EBECEF",
        "background": "#F9FAFB",
        "card": "#F3F4F7",
        "popover": "#FFFFFF",
        "secondary": "#E7EAF1",
        "muted": "#EDEFF4",
        "sidebarSecondary": "#D8DDE8",
        "sidebarMuted": "#E2E5EC"
      },
      "ink": {
        "foreground": "#111318",
        "secondary": "#3B404A",
        "muted": "#555B67",
        "placeholder": "#666C78"
      },
      "brand": {
        "primary": "#165BC9",
        "primaryForeground": "#FFFFFF",
        "accent": "#165BC9",
        "accentForeground": "#FFFFFF"
      }
    },
    "state": {
      "hover": "#EFF1F5",
      "selected": "#D8E6FF"
    },
    "components": {
      "controls": {
        "sendBg": "#123456",
        "sendFg": "#FEFFFD"
      }
    },
    "extensions": {
      "--theme-ornament": "#165BC9"
    }
  },
  "dark": {
    "base": {
      "surfaces": {
        "shell": "#0E0F12",
        "background": "#15161A",
        "card": "#1E2026",
        "popover": "#23262E",
        "secondary": "#282B33",
        "muted": "#1A1C22",
        "sidebarSecondary": "#282B33",
        "sidebarMuted": "#181A20"
      },
      "ink": {
        "foreground": "#F5F6F9",
        "secondary": "#D5D8E0",
        "muted": "#9CA1AC",
        "placeholder": "#848996"
      },
      "brand": {
        "primary": "#6EA4FF",
        "primaryForeground": "#090C12",
        "accent": "#6EA4FF",
        "accentForeground": "#090C12"
      }
    }
  }
}
```

| 所在位置 | 用途 |
| --- | --- |
| `base.surfaces`、`base.ink`、`base.brand` | 提供表面、文字、品牌颜色。发送按钮默认继承 `primary` 和 `primaryForeground`。 |
| `state` | 统一 `hover`、`selected`、`focus`、`disabledBg`、`disabledFg`。默认悬停和选中分别来自 `sidebarMuted` 和 `sidebarSecondary`。 |
| `components` | 局部调整 `surfaces`、`controls`、`borders`、`shadows`、`markdown`、`telemetry`、`dock`、`studio`。示例中的发送按钮覆写只影响浅色宿主和对应预览。 统计图里的模型颜色取自强调色和 `telemetry`，引擎会按实际色差排序，让前几名最容易区分。 |
| `art` | 在 `wallpaper`（可选静态壁纸：CSS 渐变或 `url("data:image/...")`）、`backdrop`（浮层遮罩与方案 B 双层景深默认参数）与 `crest`（输入框顶缘装饰）中配置背景。有 WebGL2 `hook.js` 的主题自动接入同一套底层画布与四浮层引擎，无需写额外耦合 CSS。 |
| `extensions` | 自定义 CSS 变量只使用 `--theme-*` 命名空间。引擎变量保留给适配器。 |

例如 `components.surfaces.sidebarSelected` 可以独立改变侧栏选中底色，菜单仍沿用 `state.selected`。顶层 `traits.borderStyle` 支持 `hairline` 和 `borderless`。选择 `borderless` 时，`components.borders` 中的五个边线颜色统一解析为透明。每个带壁纸或动态场景的主题均自动获得整窗统一底层画布、1/4 分辨率 GPU 实时模糊、对话正文区保护与两侧留白渐变透出（支持全区模糊 / 边缘渐透 / 通透沉浸），以及 Studio 设置页的「当前主题」独立参数配置（存放在 `user/config.json` 的 `themeSettings` 中）。各模式的 `traits` 可选 `sidebarActionStyle`（`fade` 或 `truncate`）。具体取值及其枚举见 Schema。

解析器在派生默认值和应用覆写后验证 `ResolvedTheme`。检查项包括明暗极性、核心表面层次、悬停与选中是否相同、正文、发送按钮及 Dock 激活分段按钮（`components.dock.pillActiveFg` / `pillActiveBg`）对比度，以及遥测数据色在 `components.dock.cardBg` 和 `bg` 上的对比度。可计算的控件前景与背景需达到 4.5∶1，图表数据色需达到 3∶1。发送按钮的默认、悬停、按下三种背景及 Dock 激活分段按钮都会按自底向上的多层背景合成校验，支持线性/径向/锥形/重复渐变色标及 `color-mix(in srgb, ...)`，半透明色标会先与对应底层表面合成。渐变中间过渡色、CSS 变量、非 sRGB 混色、动态画布和自定义样式仍需分别检查明暗两种模式下的实际显示。

## 5. 旧写法和旧格式

### 仍可使用的旧写法

下面这些是槽位出现之前给单个位置上样式的写法，现在照常生效，以后的版本会停用。新主题请先用槽位，槽位做不到的再用它们。`base.css` 和 `telemetry.css` 不在其中，会一直保留，给槽位覆盖不到的效果兜底。

| 旧写法 | 换成 |
| --- | --- |
| `dockStyle` | `dock.*` |
| `light`、`dark` 里的 `components` | 底色用 `tokens` 或对应 id 的 `fill`，边线、阴影、按钮等用对应 id |
| `art.crest` | `composer.box` 的 `ornament` |
| `craft.css` | 槽位，或移到 `base.css` |

同一处两种写法都有时，以槽位为准。引擎对旧写法的支持全部在 `internal/bundle/legacy_points.go` 一个文件里。

### 从旧格式迁移

先在独立目录完成转换，再把完整目录放入主题目录。仅修改版本号会触发未知字段或缺少基础色的错误。

| 旧字段或文件 | 新写法 |
| --- | --- |
| 每种模式的 `surfaces` | 示例中的八个基础字段放到 `base.surfaces`，其余放到 `components.surfaces`。共用交互颜色可以提取到 `state`。 |
| `ink`、`brand` | 移至 `base`。 |
| `controls`、`shadows`、`borders`、`markdown`、`telemetry`、`studio`、`dock` | 移至 `components`。删除与继承值相同的字段。 |
| `sendBgSolid`、`sendBgImage`、`sendHoverBgImage`、`sendActiveBgImage` | 在 `components.controls` 中直接设置 `sendBg`、`sendHoverBg`、`sendActiveBg`，各字段均支持纯色或渐变。 |
| `veil`、`artChrome`、`canvasWash`、`sceneChrome`、`surfaceMode` | 已废除并统一收编为 `art.wallpaper`（可选静态壁纸）与 `art.backdrop`（含 `dynamic`、`interactive`、`style`、`chrome`、`chromeEnd`、`chromeBlur`、`chatCore`、`chatEdge`、`chatFeather`、`ambientBlur`、`edgeReveal`、`sidePanel`、`cleanChat`），由共享 3 阶段 GPU 合成器自动驱动，无需主题编写耦合 CSS。 |
| `extra` | 用对应组件字段替代框架变量覆写。装饰变量改名后放入 `extensions`，同步修改引用。 |
| `theme.json` 中的 `accent` 和 `swatches` | 删除。框架从最终品牌色、外壳、背景和输入框派生。 |

## 6. 样式、预览和热更新

| 可选文件或字段 | 生效位置 |
| --- | --- |
| `base.css` | 宿主里槽位做不到的装饰，按 `html[data-ag-theme="mint"]` 限定作用域。 |
| `telemetry.css` | 只进入用量统计 Dock。仅编辑此文件也会改变主题内容版本。 |
| `icons.css` | 只进入宿主，提供下节的图标槽。Swarm 只读取编译后的变量。 |
| `theme.json` 中的 `sceneSubtitle`、`stageFallback` | 每种模式的展廊副标题和场景占位图。 |
| `preview.greetingSlot`、`preview.composerSlot` | 展廊缩略图里的小装饰，声明位置、大小、背景或图像，参见 [印象厚涂](https://github.com/Spanless/AgyTheme/blob/master/core/themes/monolith/theme.json)。浅色和深色要不同时，在里面加 `light`、`dark`，只写有变化的字段。缩略图是按比例画的示意图，不读槽位：真实尺寸的边框缩小后会糊成一团，未安装的主题也只有清单可用。 |
| `hook.js` | 宿主生命周期和 Studio 的动态场景。仅使用可信脚本。 |

个人外置包（`<data>/user/themes/<id>/`）每个文件上限 **2 MiB**，拓展主题包（`<data>/store/themes/<id>/`）每个文件上限 **6 MiB**；两者统一禁止符号链接、`@import`、`:has()`、`</style`、未闭合块/注释/字符串以及协议相对（`//`）或除 `data:` 外的任意 URI 协议。样式中禁止声明 `--ag-*`、`--sk-*`、`--st-*` 及宿主原生变量（`--background`、`--foreground`、`--cta`、`--color-*`、`--onyx-*`、`--vscode-*` 等），`icons.css` 的 `--ag-ico-*` 掩码槽除外。只需调整个人宿主样式时可使用 [用户定制](customization.md)。

- **选择器性能**：客户端每次重算样式都会用到这些规则。祖先位置不要写 `[style*=…]`、`[class*=…]` 或 `:not([aria-hidden="true"])`，被选中的元素要带 class、id 或属性名。`:is(.a, .b)` 可以放心写，引擎打包时会拆开，优先级不变。
- **输入框装饰**：请用 `composer.box`，悬浮胶囊、展开态、嵌套输入框和浏览器画面透出等情况已由引擎处理。确实要在 `base.css` 里写时，须排除 `.agy-floating-composer-pill`，并避免在插件子页和浏览器画面透出时显示装饰。勿编写已废弃的 `[data-newux-theme="onyx"]` 选择器。

Sidecar 在同一批次发布宿主、Dock 和 Swarm 产物。各端按自己使用的内容计算版本。只改 `telemetry.css` 时，宿主通知 Dock 获取该版本的样式，宿主和 Swarm 保持运行。只改 `base.css` 时，Swarm 保持运行。共享数据色同时供宿主用量浮窗和 Dock 使用，修改后两端都会更新。

Studio 可见时每 1.5 秒通过应用专用 `studio_sync_themes` 检查变化，隐藏时暂停，恢复可见时立即检查。脚本更换按来源与脚本版本判断。保存设置时会带回同步游标，避免下一轮重复拉取同一快照。

- 解析失败、配色校验失败或脚本有语法错误时，当前进程保留该主题最近一次通过校验的版本。Studio 展廊和设置显示错误。修复文件后自动重试。
- 历史只保存在内存。独立启动的 MCP、Sidecar 或诊断命令没有其他进程的历史。首次加载失败会隔离该包。旧格式包不会运行脚本。
- **三层覆盖优先级（`builtin < official < user`）**：拓展主题包（`<data>/store/themes/<id>/`）禁止与四套内置主题重名（无法覆盖 `builtin`）；有效个人外置包（`<data>/user/themes/<id>/`）可覆盖同 ID 的 `official` 或 `builtin` 主题，移除个人外置目录后自动恢复下层同名 `official` 或 `builtin` 主题，找不到已选主题时回退 Classic。
- 关闭 `modules.customJs` 会同时清理 `store/themes/` 与 `user/themes/` 的外置脚本和动态场景，保留合法样式和图标。安全模式（`--safe-mode`）同时跳过 `user/` 与 `store/themes/`。只在信任脚本时开启执行权限，语法检查无法验证脚本行为。

## 7. 双色 CSS `mask-image` 图标系统（`icons.css`）

图标引擎由 `core/styles/25-icons.css` 与 `core/runtime/22-icon-tagger.js` 驱动，自动兼容 Antigravity 2.42 内联 Material SVG（`viewBox="0 -960 960 960"`）与旧版 Lucide 图标，**完全无需修改任何共享文件**：

- 主题只要提供定义全部 **21 个 `--ag-ico-*` 掩码变量**的 `icons.css`（`ValidateIconsCSS` 自动检查完整性），`20-theme-sync.js` 与 `22-icon-tagger.js` 会根据清单 `hasIconPack` / `data-ag-icon-pack="on"` 自动激活双色着墨管线，切回无图标主题时自动还原。
- 21 个必需掩码槽位：
  - **侧边栏与导航（13）**：`sidebar-toggle`, `nav-back`, `nav-forward`, `search`, `new-chat`, `automation`, `skills`, `studio`, `folder`, `filter`, `pin`, `settings`, `more`
  - **辅栏（1）**：`panel-right`
  - **输入框 Composer（7）**：`local`, `branch`, `attach`, `shield`, `mic`, `send`, `stop`
  - **可选空态徽标**：`svg[data-ag-icon="hero-logo"]`
- SVG 掩码仅使用纯黑 `black` 与 `opacity` 透明通道（主线条 `1`，辅色 `.18`~`.45`），自动随明暗模式与 `--ag-icon-accent` 双色着墨。

---

## 8. `hook.js` 与动态场景契约

`internal/bundle/themes.go` 会将 `hook.js` 在严格模式（`"use strict";`）下校验并统一包裹为 `function(ctx) { "use strict"; ... }`（宿主初始化、懒加载块与 Studio 预览一致，禁止 `eval` / `new Function`）。

### 8.1 注入上下文 `ctx` 与生命周期清理

| 成员 | 说明 |
| :--- | :--- |
| `ctx.id` / `ctx.mode` / `ctx.root` / `ctx.body` / `ctx.isPluginFrame` | 当前主题 ID、明暗模式、DOM 根节点与是否为插件子帧。Studio 预览也设置 isPluginFrame，仍需注册场景，避免在该分支访问宿主 DOM |
| `ctx.createLiveScene(ctx, spec)` | 内置统一 3 阶段 GPU Worker `OffscreenCanvas` 管线（全窗常驻底层画布、1/4 分辨率 GPU 模糊、圆角 SDF 分区与自适应正文遮罩/两侧留白渐变、窗口拖拽冻结 0.15ms 重投影、按主题独立的动态渲染/交互开关） |
| `ctx.setVar(name, val)` / `ctx.removeVar(name)` | **推荐**：安全设置/移除挂在 `<html>` 上的动态 CSS 变量（如动态生成的纹理条带），切换主题或卸载时由运行时自动清理，无需在 `00-head.js` 硬编码变量名 |
| `ctx.registerDisposer(key, fn)` | **推荐**：注册离屏缓存/Canvas/定时器等清理回调，切换主题或热重载时由运行时统一执行，彻底避免全局变量硬编码清理 |
| `ctx.blobUrl(dataUrl, win)` | 将 `data:` URI 转为受管 Blob URL |

返回值契约：`{ mount(), update(mode), unmount(), getStatus?() }`。

### 8.2 `createLiveScene` 常用 `spec` 选项

- `id`（必需）：与主题 `id` 一致。
- `fragment(mode, quality)`（必需）：GLSL ES 300 片元着色器主体（引擎自动注入 `vUv`, `o`, `uRes`, `uTime`, `uDpr`, `uMouse`, `uAct`, `uDark`, `uQuality` 及常用噪声/色调映射工具）。
- `staticFragment(mode, quality)` / `liveFragment(mode, quality)` / `staticScale`：动静分离烘焙。
- `canonicalSize` / `framing`：`{ w, h }` 标准构建分辨率（`build()` 仅按 `(theme, mode, quality)` 执行 1 次，拉伸窗口 0 重建）与 `{ minAspect, maxAspect, focalX, focalY }` 安全画幅范围（Stage 3 自动等比 `cover` 投影，兼顾竖屏与超宽屏）。
- `build(w, h, dpr, mode, kit)`：程序化纹理与额外 uniform（`kit` 提供 `rng`/`hashi`/`noise2`/`canvas`/`hex`/`cl`/`gray`/`poly`/`resample`）。
- `parts`：可选，把 `build()` 的贴图分成互不依赖的几组，写组名数组，耗时长的排前面，如 `['Ring', 'Atlas']`。引擎最多用 5 个线程同时画，每次把一个组名作为第 6 个参数传入：`build(w, h, dpr, mode, kit, part)` 只画这一组并返回它的 `{ tex, uni }`。没有传 `part` 时必须画出全部，线程不够、某一组报错或没有返回贴图时都会退回这种画法，Studio 预览也用它。各组在不同线程里运行，不能依赖别的组留下的变量。
- `gpuBakes(mode, quality)`：声明式一次性 GPU 纹理烘焙（在 Worker 线程内完成，无需回退主线程）。
- `workerPrepass`：可选自包含 Worker prepass 工厂函数（配合 `api.postAux(key, item)` 从主线程传递一次性资产如字形图集）。
- `prepass(gl, frame)` / `release(gl)` / `warmup(gl, mode)`、`idleMs` / `artTime` / `staticIdle` / `onSync` / `onMode` / `onUnmount`。

---

## 9. 拓展主题（`packs/` 与 `themes` 分支）及发布前验证

仓库内置以外的拓展主题（如 `packs/vangogh/`）源码位于顶层 `packs/<id>/`，通过与 `master` 平级解耦的 **`themes`** 分支独立分发至滚动 GitHub Release `themes-catalog`：

- **包内结构与清单**：遵循相同文件夹契约（`theme.json` 必须显式声明严格 `X.Y.Z` SemVer `version` 且不得与 `core/themes/*` 重名），可额外提供展廊静态预览图 `preview-light.{webp,png,jpg}` 与 `preview-dark.{webp,png,jpg}`（建议 `480×300` RGB WebP，单张 `<= 128 KB`，不打入主题 zip，仅以 `data:` URI 写入 `themes-catalog.json`）。
- **显式发版清单与变更门禁（`packs/release.json`）**：所有拓展主题包须登记在 `packs/release.json` 的 `packages` 映射中且版本号与 `theme.json` 完全一致；修改或新增任何 `packs/<id>/` 时，必须递增其 SemVer `version` 并将其 ID 列入 `packs/release.json` 的 `targets`（`python dev.py check-themes --base origin/themes` 自动检测 git diff 并拦截未升版或漏填 `targets` 的改动）。
- **本地打包与演练命令**：
  - `python dev.py check-themes [--base origin/themes]`：校验 `packs/release.json`、所有包清单/预览图、确定性 zip 与版本递增门禁；
  - `python dev.py package-themes [--only-targets] [--packs id1,id2]`：打包指定或 `targets` 目标 zip 并生成完整 `themes-catalog.json` + `SHA256SUMS`；
  - `python dev.py release-themes --dry-run`：演练增量上传、未变更在线包 SHA-256 一致性核验与旧版 `theme-*.zip` 清理。

- **最低引擎版本（`minEngine`）**：`theme.json` 写明能加载这个主题的最低 AgyTheme 版本，例如 `"minEngine": "0.5.0"`，与主题自己的 `version` 无关。拓展主题必填，不能低于 0.5.0，因为更早的版本不认识这个字段。用了新版本才有的字段或槽位时，同步调高它。版本不够的 AgyTheme 会提示需要哪个版本。
- **新旧客户端各取所需**：`themes-catalog.json` 里，`themes` 是没有 `minEngine` 的旧版主题，只供 0.4.2 及更早的客户端读取；`releases` 是写了 `minEngine` 的版本。0.5.0 起的客户端从两者中选自己能用的最高版本。发布新版主题时，旧客户端仍需要的版本和压缩包会自动保留，其余的才清理。

发布前通用验证清单：

1. 在一个空目录中试装，检查明暗模式、发送按钮、输入框、菜单、侧栏和 Dock。切回 Classic，确认图标、画布和装饰已清理。
2. 保持 Studio 打开，分别修改遥测样式、动态场景和配色。检查旧请求没有覆盖新版本，主题与预览模式保持不变。
3. 制造一次无效的脚本保存，再修复，检查错误提示与场景恢复。关闭用户脚本后确认两端都已清理资源。
4. 修改引擎、内置主题或 `packs/` 拓展主题时运行 `python dev.py check --require-node`、`python dev.py check-themes`（发布拓展主题时加 `--base origin/themes`）与 `python dev.py test`（涵盖 `go vet` 与 `go test`）。
