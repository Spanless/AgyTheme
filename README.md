# AgyTheme

Google Antigravity 插件：四套独立浅 / 深色主题包（`palette.json` 单一真相源 + Worker `OffscreenCanvas` WebGL2 动态主页与场景画透层）、原生 MCP App 左侧边栏 **AgyTheme Studio**、双色 `mask-image` 定制图标、中文界面与实时会话用量统计。

单文件 Go 程序，随 Antigravity 插件生命周期启停：侧车（`sidecar.json`）通过本地调试端口（CDP）分阶段注入界面并订阅本地语言服务实时用量，MCP App 服务（`mcp_config.json`）独立承载 AgyTheme Studio。支持 macOS、Windows、Linux（x64 / arm64）。

![AgyTheme 演示](assets/showcase.webp)

## 主题包与架构

内置四套独立浅 / 深色主题包，自动跟随 Antigravity 外观切换：

| 主题 | ID | 浅色 / 深色艺术场景与设计细节 |
| :--- | :--- | :--- |
| **宣墨**（默认） | `washi` | 浅色「穿云」暖光宣纸水墨山水与迎面缓行的行书诗列；深色「古卷泼墨」熏烟古宣、松烟流金脉络、斑驳朱栏与雕印藏书印；配宋风器物双色图标、输入栏纯 CSS 水墨梅枝饰纹与宋瓷矿物遥测配色 |
| **星空** | `eclipse` | 浅色「镜湖破晓」乌尤尼镜面盐湖破晓天幕、星轨银河与涟漪倒影；深色「暗蚀深空」零蓝偏纯黑星穹、银河尘带、背光环状行星与稀缺光谱日冕微晕；配无框单层极简输入舱与光谱双色图标 |
| **印象厚涂** | `monolith` | 浅色「日光花园」暖亚麻画布与受光浮雕厚涂颜料脊；深色「七彩夜画」托斯卡纳橄榄墨与宝石调七色夜画厚涂；配输入栏顶缘厚涂颜料镶边、厚涂笔触双色图标与矿彩遥测仪表 |
| **原生纯净** | `classic` | 保留 Antigravity 原生中性视觉语言，修正深浅色亮度层级与中文排版节奏，将输入框收束为单层悬浮岛，无动态场景叠层 |

核心架构特性：

- **`palette.json` 开放插槽与单真相源（SSOT）**：上层引擎（Host / Telemetry Dock / Studio / Swarm）采用控制反转 + 开放适配槽位设计，共享层零硬编码主题 ID；每套主题由 `palette.json` 统一编译出 40 项宿主原生 CSS 变量、开放 Host/Dock/Studio 适配变量与 4 项通用引擎开关，编译期自动校验核心不透明色、安全 CSS 语法与 WCAG AA（>= 4.5:1）对比度。
- **零源码外置主题热插拔（`<data>/user/themes/<id>/`）**：内置与外置主题共享同一文件夹契约与 JSON Schema（`schemas/theme.schema.json`、`schemas/palette.schema.json`）。单独发布或自定义主题时，直接将主题文件夹复制到 `<data>/user/themes/<id>/` 即可热重载生效，无需修改源码或重编译；校验失败的外置主题会自动隔离报错，不影响内置主题。
- **Token-First 五表面染色**：主题样式聚焦五处高价值视觉面（主页 WebGL2 场景与侧边栏画透层、单层悬浮输入框岛、编辑感 Markdown 与用户气泡、双色定制图标、极少量宿主补丁）；原生设置弹窗、表单、标签页与标准菜单完全继承 40 项原生宿主变量，不破坏交互。
- **双色 CSS `mask-image` 图标**：内置艺术主题及任意提供完整 21 枚 `--ag-ico-*` 单态透明掩码 `icons.css` 的外置主题，都会自动激活 `currentColor` / `var(--ag-icon-accent)` 双色着墨引擎，随浅/深色与强调色自动同步。
- **Worker `OffscreenCanvas` WebGL2**：内置 WebGL2 引擎在独立 Worker 中通过 `OffscreenCanvas` 实时程序化渲染（无外部图片请求，环境受限时自动无感回退主线程 WebGL2），并烘焙一帧静态场景画透入侧边栏与底壳；关闭 `dynamicBackground` 仅停用主页实时动画，静画透层仍会保留。
- **分阶段 CDP 与 `adoptedStyleSheets`**：通过首帧防闪烁短脚本 + 按需懒加载主题块 + 5 槽位 `document.adoptedStyleSheets` 管理样式，Swarm 插件子窗口仅加载轻量 Token 包。

![四套主题包与浅/深色外观](assets/light-dark-themes.png)

## 交互与统计

- **AgyTheme Studio（官方 MCP App）**：通过 `mcp_config.json` 注册为 Antigravity 左侧边栏官方 `global` 入口「AgyTheme」（由 `agytheme mcp` 承载，不依赖 CDP 注入，未连调试端口或关闭 `modules.theme` 时同样可用），分为两栏：
  - **主题**：宽幅展廊实时渲染内置及 `<data>/user/themes/` 外置主题包的 WebGL2 场景、开放预览插槽与浅 / 深色缩略图（外置主题标注「自定义」），无刷新热切换即时生效。
  - **设置**：集中管理顶部统一「启动与开关」控制（总开关、自动重启与带参数快捷方式）、**显示**（状态栏精简 / 详细、缓存口径单步 / 整场、动态背景开关、场景分辨率与画质）、**功能**（全部 6 个已安装模块热启停：`theme`、`i18n`、`metrics`、`zoomShortcuts`、`customCss`、`customJs`）与**系统**（静默更新开关、在线检查与一键更新、版本回滚、CDP 连接检测、配置与主题目录一键打开及外置主题校验错误提示）。

![AgyTheme Studio 主题展廊与控制设置](assets/studio.png)

- **输入框底部状态栏**：实时显示首字耗时、吞吐与缓存读命中率（详细布局额外显示输出 token）；悬停预览调用耗时瀑布，点击展开明细卡片常驻对比。

![输入框底部状态栏](assets/status-bar.png)

- **侧边栏「用量统计」面板**：官方 Sidecar `AUX_PANE` 视图，在 Antigravity 原生侧边栏 `+` 或标签菜单中选择「用量统计」打开，展示上下文占比、压缩状态与分项构成明细（消息、MCP 工具、系统工具、系统提示词、技能与规则）、最近 64 次调用的步进时间线（耗时 / 缓存读 / 输出）及桑基流向分布（本轮 / 整场）。

<img src="assets/telemetry-dock.png" width="360" alt="用量统计面板">

## 模块

安装或重配时可通过 `--only` 指定或 `--without` 排除：

| 模块 | 内容 |
| :--- | :--- |
| `theme` | 宣墨（默认）/ 星空 / 印象厚涂 / 原生纯净四套主题包、Worker `OffscreenCanvas` WebGL2 动态主页与场景画透层、双色 `mask-image` 定制图标 |
| `i18n` | 中文界面（数千条内置词条；模型名与推理强度保持英文） |
| `metrics` | 输入框底部状态栏（悬停瀑布与点击展开明细）与原生侧边栏「用量统计」面板 |
| `fixes` | `Cmd/Ctrl + - / = / 0` 缩放快捷键 |

> **AgyTheme Studio** 作为官方 MCP App 入口独立运行，不受 `--only`/`--without` 模块开关或 `modules.theme` 停用影响。

## 安装

**发送给 AI 安装（推荐）**：直接复制下方提示词发送到 Antigravity 对话即可，无需手动下载压缩包：

```text
读取 https://raw.githubusercontent.com/Spanless/AgyTheme/main/SKILL.md ，按其中的步骤从 https://github.com/Spanless/AgyTheme/releases/latest 下载当前系统对应的安装包（校验 SHA256SUMS）并为我安装 AgyTheme。
```

如只需部分功能可追加说明（例如「仅安装中文界面与用量统计」）；安装后可通过左侧边栏 AgyTheme Studio「设置」页、`agytheme update` 或开启 `autoUpdate` 在线升级，个人配置会自动保留。

<details>
<summary>手动下载安装（离线或命令行）</summary>

从 [Releases](https://github.com/Spanless/AgyTheme/releases) 获取对应平台的安装包：

| 平台 | 文件 |
| :--- | :--- |
| macOS（arm64 / x64） | `AgyTheme-<版本>-darwin-universal.zip` |
| Windows（x64 / arm64） | `AgyTheme-<版本>-windows-universal.zip` |
| Linux（x64 / arm64） | `AgyTheme-<版本>-linux-universal.zip` |
| 全平台 | `AgyTheme-<版本>-all-platforms.zip` |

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
| [references/customization.md](references/customization.md) | **运行时定制**：`config.json` 完整字段、`themeVars` 变量覆盖、`custom.css` / `custom.js` / `i18n.override.json` 实战模板与热重载分级 |
| [references/theme-authoring.md](references/theme-authoring.md) | **外置主题热插拔与主题包开发**：`<data>/user/themes/<id>/` 文件夹契约、`schemas/*.schema.json` 开放插槽、WCAG AA 校验、双色掩码图标、WebGL2 `hook.js` 与内置主题开发 |
| [references/troubleshooting.md](references/troubleshooting.md) | **排障与参考**：故障决策树、macOS / Windows / Linux 路径总表、环境变量清单、MCP App / Sidecar / ConnectRPC 接口与安全边界 |

## 常用配置与命令

### 配置速览

配置目录：`~/.gemini/antigravity/plugin_data/agytheme/user/`（升级时自动无损迁移旧 `~/.gemini/antigravity/agytheme/user/`），外置主题包放入其下的 `themes/<id>/`。文件改动由原生文件监听即时触发重载（配定时轮询兜底），在 Studio 内修改立即生效；其中 `theme`、`dynamicBackground`、`telemetryLayout`、`telemetryCacheMode` 走轻量热补，无需全量重注入。

高频字段（`user/config.json`，完整字段与 `themeVars` / `custom.css` / `custom.js` / `i18n.override.json` 见 [references/customization.md](references/customization.md)）：

| 字段 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `theme` | `"washi"` | 当前主题包：内置 `washi`（宣墨）/ `eclipse`（星空）/ `monolith`（印象厚涂）/ `classic`（原生纯净），或 `user/themes/<id>/` 中的外置自定义主题 ID |
| `channel` | `"auto"` | 目标通道：`auto` / `stable` / `insiders` |
| `dynamicBackground` | `true` | 主页实时 WebGL2 动画画布开关（关闭时仍保留侧边栏 / 底壳静态场景画透层） |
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
| `agytheme doctor` / `agytheme verify [--safe-mode]` | 检查安装、Sidecar、MCP 与注入状态，或执行单次注入校验（`--safe-mode` 忽略 `user/` 自定义内容） |
| `agytheme update [--check]` / `agytheme rollback` | 检查并在线升级 GitHub 最新版本（自动校验 SHA-256），或回退到上一版本 |
| `agytheme uninstall [--purge]` | 停止 sidecar、清理 `mcp_config.json`、内存恢复原界面、移除独立快捷方式与历史 `argv.json`/快捷方式残留、清理日志/锁/状态与插件目录（默认仅保留 `user/`，`--purge` 连同 `user/` 一并删除） |
| `agytheme version` | 输出当前版本号（别名 `--version` / `-v`） |

插件启停：`agy plugin disable agytheme` / `agy plugin enable agytheme`。

## 开发与发版

```text
cmd/agytheme/       模块化 CLI 命令（入口、daemon/sidecar/mcp、install/update/rollback/uninstall、doctor/verify）
internal/           Bundle（开放槽位 palette 校验/编译器、traits 引擎、外置主题加载器与分阶段 CDP）、Daemon（三平台监听 user/ 与 user/themes/）、CDP、ConnectRPC、MCP App、Sidecar Pane、更新与安装器（Go）
core/runtime/       页面注入脚本、adoptedStyleSheets 管理与模块化 Worker OffscreenCanvas WebGL2 场景引擎
core/pane/          侧边栏「用量统计」AUX_PANE 页面脚本与全变量化样式
core/studio/        AgyTheme Studio MCP App 模块化样式与脚本（状态、WebGL2 预览、画廊、设置、启动）
core/styles/        Token-First 五表面骨架、场景画透层、双色掩码图标引擎与遥测样式
core/themes/        四套内置主题包（washi / eclipse / monolith / classic，与 user/themes/<id>/ 共享契约）
core/i18n.json      内置中文词典
schemas/            主题契约 JSON Schema（theme.schema.json / palette.schema.json）
user/               默认配置模板
references/         运行时定制、外置主题热插拔与排障参考手册
scripts/release.py  多平台构建、签名校验与 GitHub 发版脚本（Python 3 标准库）
```

本地预览、检查与构建（与 CI 及发版脚本保持一致）：

```bash
# 从磁盘加载 core/ 预览主题或脚本改动（替代编译期内嵌资源）
go run ./cmd/agytheme daemon --core-dir ./core

# Go 静态检查、竞态测试与漏洞扫描
go vet ./...
go test -race ./...
go run golang.org/x/vuln/cmd/govulncheck@latest ./...

# 构建二进制并安装本地构建（Windows 请输出 ./agytheme.exe）
go build -o ./agytheme ./cmd/agytheme
./agytheme install
```

发版流程：更新 `assets.go` 中的 `Version` 并推送到 `main`，确保已安装 Python 3 与 GitHub CLI（`gh auth login`）后执行 `python3 scripts/release.py vX.Y.Z`：

- 常用选项：`--dry-run`（仅本地构建、校验与打包，不打 tag、不上传、不归档）；`--skip-tests` 与 `--allow-dirty` 仅可与 `--dry-run` 组合使用。
- 可选本地环境变量（见 [.env.example](.env.example)）：通过 `.env` 或环境变量配置 `WINDOWS_SIGN_PFX_BASE64` / `WINDOWS_SIGN_PFX_PASSWORD` / `WINDOWS_SIGN_TIMESTAMP_URL` 启用 Windows `.exe` 签名（需 `osslsigncode` 与 `openssl`），或配置 `DEVELOP_CACHE_ROOT` / `DEVELOP_ARTIFACT_ROOT` 覆盖本地缓存与归档目录。
- 修改现有主题或新增主题包的端到端流程见 [references/theme-authoring.md](references/theme-authoring.md)。

### 规范

- **文档**：只描述当前最新架构与用法，不保留冗余背景说明。
- **注释**：不写解释“做了什么”的注释；仅在外部协议约定（如宿主环境变量、跨进程/跨 iframe 消息、wire 格式）或非直观边界约束处保留简短单行注释。

## 安全

- **本地调试端口与服务隔离**：三端（macOS / Windows / Linux）均将「启用 AgyTheme（总开关）」「自动重启（默认关闭）」与「带参数快捷方式（按需点击创建）」三项拆分独立控制且支持共存，不修改 `argv.json` 或系统原有快捷方式；用户点击创建后生成独立的 `Antigravity (AgyTheme)` 快捷方式（随机端口 `--remote-debugging-port=0`，绝不重启），开启「自动重启」时仅在冷启动或宿主更新缺参数且无活跃对话时优雅重开一次（上次未确认成功时 1 小时内熔断）；若用户在插件列表中禁用或移除插件，前端租约看门狗与退出钩子会自动还原宿主界面并清理私有存储；MCP App Studio 仅通过本地 stdio 通信；Sidecar Web UI 仅绑定 `127.0.0.1` 并通过宿主签发令牌鉴权，CDP 与语言服务客户端严格限制本机回环地址。
- **更新与扩展边界**：默认 `autoUpdate: false` 不后台联网，在线更新仅信任 GitHub 官方 HTTPS 源并校验 SHA-256；`user/custom.js`、`user/themes/<id>/hook.js`（均受 `modules.customJs` 门控）与 `allowedOrigins` 属用户侧高权限扩展点，外置主题同步拒绝 symlink、> 2 MB 文件、外链 URL、`@import` 与 `:has()`，可使用 `agytheme verify --safe-mode` 紧急绕过全部 `user/` 内容。完整安全模型与漏洞上报见 [SECURITY.md](SECURITY.md)。

## 协议

[MIT](LICENSE)（宣墨主题内嵌的 Zhi Mang Xing 字体子集遵循 SIL Open Font License 1.1）。
