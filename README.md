# AgyTheme

![AgyTheme 宣传海报](assets/poster.png)

Google Antigravity 插件：四套独立浅 / 深色主题包（统一主题引擎 v2 + 统一 Layer-0 全窗口 WebGL2 画布合成器，涵盖动态主页、毛玻璃侧栏与边缘渐透对话阅读区）、原生 MCP App 左侧边栏 **AgyTheme Studio**、双色 `mask-image` 定制图标、中文界面与实时会话用量统计。

单文件 Go 程序，随 Antigravity 插件生命周期启停：侧车（`sidecar.json`）通过本地调试端口（CDP）分阶段注入界面并订阅本地语言服务实时用量，MCP App 服务（`mcp_config.json`）独立承载 AgyTheme Studio。支持 macOS、Windows、Linux（x64 / arm64）。

![AgyTheme 演示](assets/showcase.webp)

## 主题包与架构

内置四套独立浅 / 深色主题包，自动跟随 Antigravity 外观切换：

| 主题 | ID | 浅色 / 深色艺术场景与设计细节 |
| :--- | :--- | :--- |
| **宣墨**（默认） | `washi` | 浅色「穿云」暖光宣纸水墨山水与迎面缓行的行书诗列（对话页默认隐藏前景诗词）；深色「古卷泼墨」熏烟古宣、松烟流金脉络、斑驳朱栏与雕印藏书印；界面全用笔墨与宣纸：卡片只在上沿落一笔，选中处铺一片带远山的淡墨，朱砂只留给印章类按钮，配宋风器物双色图标与宋瓷矿物遥测配色 |
| **星空** | `eclipse` | 浅色「镜湖破晓」GPU 烘焙星云天幕、乌尤尼镜面盐湖与涟漪倒影；深色「暗蚀深空」零蓝偏纯黑星穹、银河尘带、背光环状行星与稀缺光谱日冕微晕；整套界面只有一个光源：卡片和按钮左亮右暗，选中的一行打开成一小格真实星空，琥珀色只给主按钮、发送键和打开的开关，配光谱双色图标 |
| **印象厚涂** | `monolith` | 浅色「日光花园」天窗水洗日光画布与受光浮雕厚涂颜料脊；深色「七彩夜画」托斯卡纳橄榄墨与宝石调七色夜画；界面是那幅画中间的留白，选中处盖上几道并排的绿色笔触，弹窗的颜色从边角长进来，金黄只给发送键，配笔触双色图标与矿彩遥测仪表 |
| **原生纯净** | `classic` | 浅色白纸黑字、深色黑底白字，靠留白、字重与一根细线分层；选中项整块反白并滑动切换，橙色只给你的消息、发送键与正在活动的状态；无动态场景叠层 |

另提供随仓库独立分支 `themes` 分发、不进入主程序体积的**拓展主题**（源码位于 `packs/` 并由 `packs/release.json` 管控目标包与 SemVer 版本，通过独立 GitHub Release `themes-catalog` 按需打包分发；进入 AgyTheme Studio「主题」页时自动按需懒加载清单并支持手动「刷新」，一键校验 SHA-256 安装/更新/卸载至 `<data>/store/themes/`，与 `<data>/user/themes/` 隔离，优先级为 `builtin < official < user`）：

| 拓展主题 | ID | 浅色 / 深色艺术场景与设计细节 |
| :--- | :--- | :--- |
| **梵高** | `vangogh` | 浅色《麦田群鸦》(1890) 提亮天空、独守稻草人与风中振翅滑翔的笔触乌鸦；深色《星月夜》(1889) 原作笔触方向流场与旋转星穹；纯自主流动、无辉光，界面统一为传统厚油彩（铅白与群青面板、刮回亚麻布的凹槽、铬黄与钴蓝选中态），配笔触双色图标与矿彩遥测仪表（动态背景受 `customJs` 开关控制） |

核心架构特性：

- **统一主题引擎 v2** 提供按位置区分的配色 token、组件与槽位、交互状态、组件覆写和独立艺术层。每种模式最少填 3 个颜色即可成套，其余颜色、状态和分割线由引擎推导；34 种组件写一次就在所有界面生效，162 个位置（连同更细的位置共 412 个 id）又能各自指定，id 优先于组件，主题无需编写选择器。宿主、Swarm、Studio 和用量统计共用同一份解析结果。旧格式需按[迁移指南](references/theme-authoring.md)转换。
- **先无边框，再按主题上材质**：引擎的默认骨架不画轮廓边框、左侧竖线和实线聚焦框，用经校准的 CIE `ΔL*` 色块阶梯、柔焦色块（`--ag-focus-bg`）与柔和阴影分出层次；每套主题再用组件和槽位换上自己的材质，边缘、分界线和选中态在主窗口、设置弹窗、浮层菜单、Telemetry Dock 与 Studio 里保持一套；配合两级校验模型（通用安全护栏保证外置主题轻量易写 + 严格 CI 守卫保障内置主题 `ΔL*`/WCAG/1:1 Schema 对齐）。
- **外置与拓展主题热更新** 支持从 Studio 按需安装拓展主题至 `<data>/store/themes/<id>/`（单文件上限 6 MiB）或将个人主题放进 `<data>/user/themes/<id>/`（单文件上限 2 MiB，优先级 `builtin < official < user`）。已打开的 Studio 与宿主会自动监听并更新样式和动态场景。保存出错时，各进程保留本次运行中最近的有效主题，修复后自动恢复。移除 `user` 覆盖包会恢复同名 `official` 或内置主题。
- **双色 CSS `mask-image` 图标与 Antigravity 2.43 适配**：任意提供完整 21 枚 `--ag-ico-*` 掩码 `icons.css` 的主题自动激活双色着墨引擎，兼容 Antigravity 2.42 内联 Material SVG 与旧版 Lucide 图标，并实时响应按钮状态变化且跳过加载旋转图标；同步适配多分屏画布透传与多会话遥测、辅助面板悬浮输入框隔离、`toggle-group` / 焦点环无边框层级与 `--cta` 语义令牌；内置中文词典（4,000+ 词条）没收录的界面文案改用客户端自带的官方中文，检测到官方中文界面时自动让位。
- **统一 Layer-0 全窗口 WebGL2 合成器**：独立 Worker `OffscreenCanvas` 渲染单张持久化全窗口画布（环境受限时自动回退主线程 WebGL2），经三阶段 GPU 管线（实时场景 → 1/4 分辨率高斯模糊 → SDF 圆角分区合成）统一呈现主页实景、顶栏/侧栏毛玻璃、侧栏画透与**对话页边缘渐透阅读区**（`关闭 / 全区模糊 / 边缘渐透 / 通透沉浸`，全程零 CSS `backdrop-filter`）；支持按主题独立开关动态播放与鼠标交互，静置时零 GPU 占用。
- **分阶段 CDP 与 `adoptedStyleSheets`**：通过首帧防闪烁短脚本 + 零闪烁懒加载主题块 + 5 槽位 `document.adoptedStyleSheets`（含自动拆分 `custom.css` 顶层 `@import`）管理样式，Swarm 插件子窗口仅加载轻量 Token 包。

![四套主题包与浅/深色外观](assets/light-dark-themes.png)

![边缘渐透对话阅读区与实时用量面板](assets/active-chat.png)

## 交互与统计

- **AgyTheme Studio（MCP App）**：通过 `mcp_config.json` 注册为 Antigravity 左侧边栏原生 `global` 入口「AgyTheme」（由 `agytheme mcp` 承载，不依赖 CDP 注入，未连调试端口或关闭 `modules.theme` 时同样可用），顶栏右侧集成当前版本标识、新版本被动提示与更新说明弹窗及手动「检查更新」按钮，分为四栏：
  - **主题** 支持预览内置、拓展（`store/themes/`）与个人自定义（`user/themes/`）主题的 WebGL2 场景，单独切换每张卡片的浅色和深色；进入本页时按需懒加载拓展主题清单（配手动「刷新」按钮与一键安装/升级），拓展主题与个人自定义主题均支持两步确认卸载至系统回收站。展廊顶部显示加载错误，支持直接卸载异常外置包或打开主题目录。
  - **统计**：只读增量扫描本机 Antigravity 历史对话并在插件数据目录 `<data>/data/token-usage.db` 维护汇总缓存，提供三项核心指标（消耗总量 / 折合费用 / 缓存命中率）、按模型/构成双视角趋势图（拖拽放大与双击复位）、模型消耗排行（含趋势微图与悬停明细卡片）、四色 Token 构成与效率及 52 周活跃日历；模型费率内置并在首次使用时自动释出至 `<data>/user/models.json` 供自由编辑并热重载重算。
  - **设置**：集中管理顶部统一「启动与开关」控制（总开关同步控制宿主与用量统计 Dock 主题样式、自动重启与带参数快捷方式）、**当前主题**（按主题独立配置动态渲染与鼠标交互、对话背景透出方式 `关闭 / 全区模糊 / 边缘渐透 / 通透沉浸`、顶栏/正文/两侧留白透明度与模糊滑块、宣墨「对话区隐藏诗词」及悬浮实时 GPU 预览窗）、**显示**（状态栏精简 / 详细、缓存口径单步 / 整场、场景分辨率与画质、液态玻璃实验开关）、**功能**（全部 6 个已安装模块热启停：`theme`、`i18n`、`metrics`、`zoomShortcuts`、`customCss`、`customJs`——其中 `customJs` 同时门控 Host 与 Studio 的拓展及个人外置 `hook.js`）与**系统**（静默更新开关、在线检查与一键更新、版本回滚、CDP 连接检测、配置与主题目录一键打开及外置主题校验错误提示）。
  - **更新日志**：按需拉取并本地缓存（`<data>/cache/releases.json`）GitHub Releases 版本历史，与编译期内嵌的 `CHANGELOG.md` 合并展示中英对照版本更新日志，支持离线回退与一键在线升级。

![AgyTheme Studio 的主题、统计与设置页](assets/studio.png)

- **输入框底部状态栏**：实时显示首字耗时、吞吐与缓存读命中率（详细布局额外显示输出 token）；悬停预览调用耗时瀑布，点击展开明细卡片常驻对比。

![输入框底部状态栏](assets/status-bar.png)

- **侧边栏「用量统计」面板**：原生 Sidecar `AUX_PANE` 视图，在 Antigravity 原生侧边栏 `+` 或标签菜单中选择「用量统计」打开，展示上下文占比、压缩状态与分项构成明细（消息、MCP 工具、系统工具、系统提示词、技能与规则）、最近 64 次调用的四视图步进时间线（**缓存**平滑命中率曲线与低命中落点 / **上下文**增长轨迹、75% 警戒线与压缩拐点 / **时间** / **输出**，配底部轮次轴）及桑基流向分布（本轮 / 整场）。

<img src="assets/telemetry-dock.png" width="360" alt="用量统计面板">

## 模块

安装或重配时可通过 `--only` 指定或 `--without` 排除：

| 模块 | 内容 |
| :--- | :--- |
| `theme` | 宣墨（默认）/ 星空 / 印象厚涂 / 原生纯净四套主题包、统一 Layer-0 全窗口 WebGL2 合成器（动态主页、毛玻璃侧栏与边缘渐透对话区）、双色 `mask-image` 定制图标 |
| `i18n` | 中文界面（4,000+ 内置词条，适配 Antigravity 2.43 与上下文推理强度子菜单；没收录的文案改用客户端自带的官方中文；模型名保持英文，检测到官方中文界面时自动让位） |
| `metrics` | 输入框底部状态栏（支持多分屏多会话与悬浮输入框、悬停瀑布与点击展开明细）与原生侧边栏「用量统计」面板 |
| `fixes` | `Cmd/Ctrl + - / = / 0` 缩放快捷键 |

> **AgyTheme Studio** 作为原生 MCP App 入口独立运行，不受 `--only`/`--without` 模块开关或 `modules.theme` 停用影响。

## 安装

**发送给 AI 安装（推荐）**：直接复制下方提示词发送到 Antigravity 对话即可，无需手动下载压缩包：

```text
查看 https://github.com/Spanless/AgyTheme ，按照项目说明结合我的需求进行选择性安装。
```

如只需部分功能可追加说明（例如「仅安装中文界面与用量统计」）；安装后可通过左侧边栏 AgyTheme Studio（顶栏「检查更新」/ 新版本弹窗、「更新日志」或「设置」页）、`agytheme update` 或开启 `autoUpdate` 在线升级，个人配置会自动保留。

<details>
<summary>手动下载安装（离线或命令行）</summary>

从 [Releases](https://github.com/Spanless/AgyTheme/releases) 获取对应平台的安装包：

| 平台 | 文件 |
| :--- | :--- |
| macOS（arm64 / x64） | `AgyTheme-<版本>-darwin-universal.zip` |
| Windows（x64 / arm64） | `AgyTheme-<版本>-windows-universal.zip` |
| Linux（x64 / arm64） | `AgyTheme-<版本>-linux-universal.zip` |

解压后运行对应平台的二进制文件（或将压缩包交给 AI 助手按包内 `SKILL.md` 安装）：

```bash
xattr -dr com.apple.quarantine agytheme 2>/dev/null || true   # macOS 浏览器下载时清除隔离属性
agytheme/bin/agytheme-darwin-arm64 install
agytheme/bin/agytheme-darwin-arm64 install --only i18n,metrics
```

Windows：

```powershell
agytheme\bin\agytheme-windows-amd64.exe install
```

安装后程序会复制到 `~/.gemini/config/plugins/agytheme`，安装包与解压目录均可删除。

</details>

## 定制与开发手册

完整的运维流程、运行时微调、主题包二开与排障参考集中在权威 Skill 与分层手册中：

| 手册 | 适用场景 |
| :--- | :--- |
| [SKILL.md](SKILL.md) | 安装、在线更新、回滚、卸载与完整 CLI 参数参考（同时作为 AI 助手与已安装插件内嵌的 Skill） |
| [references/customization.md](references/customization.md) | **运行时定制**：`config.json` 完整字段、`models.json` 模型费率、`themeVars` 变量覆盖、`custom.css` / `custom.js` / `i18n.override.json` 实战模板与热重载分级 |
| [references/theme-authoring.md](references/theme-authoring.md) | **外置主题热插拔与主题包开发**：`<data>/user/themes/<id>/` 文件夹契约、`tokens` 配色、`components` 与 `slots` 两级样式及按模块拆分的 `slots/*.json`、最低引擎版本 `minEngine`、`schemas/*.schema.json` 契约、WCAG AA 校验、双色掩码图标、WebGL2 `hook.js` 与内置主题开发 |
| [references/troubleshooting.md](references/troubleshooting.md) | **排障与参考**：故障决策树、macOS / Windows / Linux 路径总表、环境变量清单、MCP App / Sidecar / ConnectRPC 接口与安全边界 |

## 常用配置与命令

### 配置速览

配置目录：`~/.gemini/antigravity/plugin_data/agytheme/user/`（升级时自动无损迁移旧 `~/.gemini/antigravity/agytheme/user/`），外置主题包放入首次安装自动创建的 `themes/<id>/`。文件改动由三平台原生文件监听动态捕获并即时触发重载（配定时轮询兜底），在 Studio 内修改立即生效；其中 `theme`、`themeSettings`、`dynamicBackground`、`sceneResolution`、`sceneQuality`、`telemetryLayout`、`telemetryCacheMode` 走轻量热补，无需全量重注入。

高频字段（`user/config.json`，完整字段与 `themeVars` / `custom.css` / `custom.js` / `i18n.override.json` 见 [references/customization.md](references/customization.md)）：

| 字段 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `theme` | `"washi"` | 当前主题包：内置 `washi`（宣墨）/ `eclipse`（星空）/ `monolith`（印象厚涂）/ `classic`（原生纯净），或已安装的拓展主题（`store/themes/<id>/`）与个人外置主题（`user/themes/<id>/`）ID |
| `themeSettings` | `{}` | 按主题独立覆写动态/交互开关、对话背景透出方式、顶栏/正文/留白透明度、模糊强度与宣墨对话区隐藏诗词，热更新即时生效 |
| `channel` | `"auto"` | 目标通道：`auto` / `stable` / `insiders` |
| `dynamicBackground` | `true` | 全局动态背景总开关；关闭后定格为静态画面，静置时不占 GPU |
| `liquidGlass` | `false` | 液态玻璃（实验功能，效果以后可能变）：打开后，面板和控件会折射背后的画面 |
| `sceneResolution` | `"native"` | 动态场景渲染分辨率档位：`low` / `medium` / `high` / `native` |
| `sceneQuality` | `"high"` | 动态场景画质与帧率档位：`low` / `medium` / `high` / `ultra` |
| `telemetryLayout` | `"compact"` | 状态栏布局：`compact`（精简）/ `detailed`（详细） |
| `telemetryCacheMode` | `"session"` | 缓存读命中率口径：`session`（整场累计）/ `step`（当前单步） |
| `autoRelaunch` | `false` | 自动重启开关（默认关闭）；开启后若冷启动或宿主更新未携带 `--remote-debugging-port=0`，将优雅重开一次以补全调试参数（可与带参数快捷方式共存） |
| `autoUpdate` | `false` | 默认关闭且关闭时不后台联网检查；开启后每 2 小时自动检查并热更新 |
| `modules` | 全开启 | 6 项模块开关：`theme`、`i18n`、`metrics`、`zoomShortcuts`、`customCss`、`customJs` |

### 常用命令

程序路径：`~/.gemini/config/plugins/agytheme/bin/agytheme`（Windows 为 `agytheme.exe`）；完整子命令与全部标志见 [SKILL.md](SKILL.md)。

| 命令 | 说明 |
| :--- | :--- |
| `agytheme install [--only <list>] [--without <list>]` | 安装或按需重配插件、Sidecar、`mcp_config.json` 与功能模块（支持 `--channel`、`--preset`、`--with-launcher`、`--legacy-argv`、`--sync-user` 等；默认不改动系统原有快捷方式与 `argv.json`，可在 Studio 设置按需创建带参数快捷方式或开启自动重启） |
| `agytheme doctor` / `agytheme verify [--safe-mode]` | 检查安装、Sidecar、MCP 与注入状态，或执行单次注入校验（`--safe-mode` 忽略 `user/` 与 `store/themes/` 扩展内容） |
| `agytheme slots [<主题 ID 或目录>]` | 列出全部组件和 id，或某个主题里每个 id 的样式来自哪一层、还在用哪些旧字段；名字写错时给出相近的名字 |
| `agytheme update [--check]` / `agytheme rollback` | 检查并在线升级 GitHub 最新版本（自动校验 SHA-256），或回退到上一版本 |
| `agytheme uninstall [--purge]` | 停止 sidecar、清理 `mcp_config.json`、内存恢复原界面、移除独立快捷方式与历史 `argv.json`/快捷方式残留、清理日志/锁/统计缓存/状态/更新日志缓存（`cache/`）/商城缓存（`store/cache/`）与插件目录（默认保留 `user/` 与已安装的 `store/themes/`，`--purge` 连同整个数据目录一并删除） |
| `agytheme version` | 输出当前版本号（别名 `--version` / `-v`） |

插件启停：`agy plugin disable agytheme` / `agy plugin enable agytheme`。

## 开发与发版

```text
cmd/agytheme/       模块化 CLI 命令（入口、daemon/sidecar/mcp、install/update/rollback/uninstall、doctor/verify）
internal/           Bundle（开放槽位 palette 校验/编译器、traits 引擎、三层主题加载器与分阶段 CDP）、Store（拓展主题清单缓存、SHA-256 校验安装与回退）、Tokens（本地历史对话只读增量统计）、Daemon（三平台监听 user/、user/themes/ 与 store/themes/）、CDP、ConnectRPC、MCP App（19 工具）、Sidecar Pane、更新与安装器（Go）
core/runtime/       页面注入脚本、adoptedStyleSheets 管理与 Worker OffscreenCanvas Layer-0 三阶段 GPU 合成/场景引擎
core/pane/          侧边栏「用量统计」AUX_PANE 页面脚本与全变量化样式
core/studio/        AgyTheme Studio MCP App 模块化样式与脚本（状态、WebGL2 预览、画廊与按需懒加载主题商城、统计、设置、顶栏版本更新提示弹窗与更新日志、启动）
core/styles/        全端无边框色块骨架（含 @scope 弹窗/控件与 Portal 浮层）、Layer-1 透明画透层、双色掩码图标引擎与遥测样式
core/themes/        四套内置主题包（washi / eclipse / monolith / classic）
packs/              拓展主题包源码（如 vangogh）与显式发版清单 packs/release.json
core/i18n.json      内置中文词典
schemas/            主题契约 JSON Schema（theme / palette / theme-slots.schema.json）
user/               默认配置模板
references/         运行时定制、外置/拓展主题开发与排障参考手册
tools/              devtool 统一 CI/打包/发版工具链与拓展主题离线资产构建管线（如 tools/vangogh/）
CHANGELOG.md        精简中英对照版本更新日志（编译期内嵌并作为 GitHub Release 说明唯一来源）
dev.py              纯 Python 3 标准库统一开发、CI、三端二进制打包与拓展主题包发版入口
```

本地预览、检查与构建（零配置开箱即用，与 GitHub Actions CI 对称）：

```bash
# 从磁盘加载 core/ 预览主题或脚本改动（替代编译期内嵌资源）
go run ./cmd/agytheme daemon --core-dir ./core

# 静态检查、工具链单测、三端交叉 go vet、Go 测试与本地打包演练
python dev.py doctor
python dev.py check
python dev.py ci
python dev.py package --no-sign
python dev.py check-themes
python dev.py package-themes --only-targets

# 构建二进制并安装本地构建（Windows 请输出 ./agytheme.exe）
go build -o ./agytheme ./cmd/agytheme
./agytheme install
```

分支治理与自动发版（详见 [CONTRIBUTING.md](CONTRIBUTING.md)）：

- **`dev`（默认分支）**：日常开发与 PR 集成；从 `dev` 拉特性分支提 PR（squash 合并），自动运行 `ci` 检查。
- **`master`（主程序发版分支）**：仅接受来自 `dev` 的 merge PR；发版前在 `dev` 的 `CHANGELOG.md` 中补齐精简中英对照的 `## [X.Y.Z] - YYYY-MM-DD` 章节、更新 `assets.go` 中的 `Version` 并确认 `python dev.py check --version` 通过，合并到 `master` 后由 GitHub Actions 自动并行编译 6 端二进制、打包三端压缩包（`darwin-universal` / `windows-universal` / `linux-universal`）与 `SHA256SUMS`，直接从 `CHANGELOG.md` 提取对应版本说明（`--notes-file`，绝不使用未经整理的 GitHub 自动生成提交/PR 列表）原子发布 GitHub Release `vX.Y.Z`。
- **`themes`（拓展主题独立分发分支，与 `master` 平级解耦）**：受 `themes-branch` 规则集保护（强制 PR + `ci` 与 `themes-gate` 状态检查，完全不耦合 `assets.go` 版本号）；当 `packs/<id>/` 有改动时，`check-themes --base origin/themes` 自动强制校验该包 `theme.json` SemVer 递增且显式列入 `packs/release.json` 的 `targets`，合并至 `themes` 后仅增量打包并上传目标主题 zip，滚动更新 `themes-catalog` Release（`--latest=false`，隔离主程序 `/releases/latest`）并自动清理旧版 zip。
- 可选 Windows Authenticode 签名：在 GitHub `release` 环境或本地 `.env`（见 [.env.example](.env.example)）配置 `WINDOWS_SIGN_PFX_BASE64` / `WINDOWS_SIGN_PFX_PASSWORD` / `WINDOWS_SIGN_TIMESTAMP_URL`；未配置时自动以无签名发布，零强制外部依赖。
- 修改现有主题或新增主题包的端到端流程见 [references/theme-authoring.md](references/theme-authoring.md)。

### 规范

- **文档**：只描述当前最新架构与用法，不保留冗余背景说明。
- **注释**：不写解释“做了什么”的注释；仅在外部协议约定（如宿主环境变量、跨进程/跨 iframe 消息、wire 格式）或非直观边界约束处保留简短单行注释。

## 安全

- **本地调试端口与服务隔离**：三端（macOS / Windows / Linux）均将「启用 AgyTheme（总开关）」「自动重启（默认关闭）」与「带参数快捷方式（按需点击创建）」三项拆分独立控制且支持共存，不修改 `argv.json` 或系统原有快捷方式；用户点击创建后生成独立的 `Antigravity (AgyTheme)` 快捷方式（随机端口 `--remote-debugging-port=0`，绝不重启），开启「自动重启」时仅在冷启动或宿主更新缺参数且无活跃对话时优雅重开一次（上次未确认成功时 1 小时内熔断）；若用户在插件列表中禁用或移除插件，前端租约看门狗与退出钩子会自动还原宿主界面并清理私有存储；MCP App Studio 仅通过本地 stdio 通信；Sidecar Web UI 仅绑定 `127.0.0.1` 并通过宿主签发令牌鉴权，CDP 与语言服务客户端严格限制本机回环地址。
- **更新与扩展边界**：默认 `autoUpdate: false` 不后台联网，主程序在线更新与 Studio 按需懒加载的拓展主题目录（`themes-catalog`，支持 `AGYTHEME_STORE_BASE_URL` 镜像覆盖）仅信任 HTTPS 白名单源并做常量时间 SHA-256 校验；`user/custom.js`（Host）以及 `store/themes/<id>/hook.js` 与 `user/themes/<id>/hook.js`（Host 与 Studio 预览双端均受 `modules.customJs` 门控）及 `allowedOrigins` 属高权限扩展点，外置主题同步拒绝 symlink、超限文件（拓展主题包 > 6 MiB、个人外置包 > 2 MiB）、全部 CSS 文件与 `palette.json`/`theme.json` 所有 CSS 值槽位中的外链 URL、`@import` 与 `:has()`，可使用 `agytheme verify --safe-mode` 紧急绕过全部 `user/` 与 `store/themes/` 内容。完整安全模型与漏洞上报见 [SECURITY.md](SECURITY.md)。

## 协议

[MIT](LICENSE)（宣墨主题内嵌的 Zhi Mang Xing 字体子集遵循 SIL Open Font License 1.1）。
