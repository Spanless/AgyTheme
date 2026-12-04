# AgyTheme

Google Antigravity 插件：四套独立浅 / 深色主题包（含 WebGL2 动态主页与场景画透层）、左侧边栏 AgyTheme Studio、中文界面与实时会话用量统计。

单文件 Go 程序，作为 Antigravity 插件 sidecar 随应用启停；通过本地调试端口（CDP）注入界面，通过本地语言服务实时订阅会话用量。支持 macOS、Windows、Linux（x64 / arm64）。

![AgyTheme 演示](assets/showcase.webp)

## 主题包

内置四套独立浅 / 深色主题包，自动跟随 Antigravity 外观切换：

| 主题 | ID | 浅色 / 深色艺术场景与设计细节 |
| :--- | :--- | :--- |
| **宣墨**（默认） | `washi` | 浅色「穿云」暖光宣纸水墨山水与迎面缓行的行书诗列；深色「古卷泼墨」熏烟古宣、松烟流金脉络、斑驳朱栏与雕印藏书印；配双色宋风器物图标、输入栏水墨梅枝饰纹与宋瓷矿物遥测配色 |
| **星空** | `eclipse` | 浅色「镜湖破晓」乌尤尼镜面盐湖破晓天幕、星轨银河与涟漪倒影；深色「暗蚀深空」零蓝偏纯黑星穹、银河尘带、背光环状行星与稀缺光谱日冕微晕；配无框单层极简输入舱与光谱双色图标 |
| **印象厚涂** | `monolith` | 浅色「日光花园」暖亚麻画布与受光浮雕厚涂颜料脊；深色「七彩夜画」托斯卡纳橄榄墨与宝石调七色夜画厚涂；配输入栏顶缘厚涂颜料镶边、多色厚涂图标与矿彩遥测仪表 |
| **原生纯净** | `classic` | 保留 Antigravity 原生中性视觉语言，修正深浅色亮度层级与中文排版节奏，将输入框收束为单层悬浮岛，无动态场景叠层 |

宣墨、星空、印象厚涂三套艺术主题的主页由内置 WebGL2 引擎实时程序化渲染（无外部图片请求），同时烘焙一帧静画作为场景画透层，透过柔和色罩映入侧边栏与界面底壳；可随时在 AgyTheme Studio「设置」页或 `config.json` 中关闭 `dynamicBackground`。

![四套主题包与浅/深色外观](assets/light-dark-themes.png)

## 交互与统计

- **AgyTheme Studio**：点击左侧边栏「AgyTheme」入口打开全画布浮层，分为两栏：
  - **主题**：可视化展廊预览并实时热切换四套主题包，无刷新即时生效。
  - **设置**：集中管理**显示**（状态栏精简 / 详细、缓存口径本轮 / 整场、动态背景开关）、**功能**（已安装模块热启停）与**系统**（静默更新开关、在线检查与一键更新、版本回滚、CDP 连接检测与重启连接、打开配置目录）。
- **输入框底部状态栏**：实时显示首字耗时、吞吐、缓存读命中率（详细布局额外显示输出 token）与上下文用量圆环；悬停预览瀑布耗时与剩余步数估算，点击直接打开侧边栏对应区块。

![输入框底部状态栏](assets/status-bar.png)

- **侧边栏「用量统计」面板**：通过顶栏按钮、底部状态栏点击、悬停卡片「详情」或 `Alt + Shift + M` 打开，展示上下文占比、压缩状态与分项构成明细（消息、MCP 工具、系统工具、系统提示词、技能与规则）、最近 64 次调用的步进时间线（耗时 / 缓存读 / 输出）及桑基流向分布（本轮 / 整场）。

<img src="assets/telemetry-dock.png" width="360" alt="用量统计面板">

## 模块

安装或重配时可通过 `--only` 指定或 `--without` 排除：

| 模块 | 内容 |
| :--- | :--- |
| `theme` | 宣墨（默认）/ 星空 / 印象厚涂 / 原生纯净四套主题包、WebGL2 动态主页与场景画透层、主题定制图标、左侧边栏 AgyTheme Studio |
| `i18n` | 中文界面（3,898 条词条；模型名与推理强度保持英文） |
| `metrics` | 输入框底部状态栏、原生侧边栏「用量统计」面板 |
| `fixes` | 设置弹窗僵死自愈与 `Cmd/Ctrl + - / = / 0` 缩放快捷键 |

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

## 配置

配置目录：`~/.gemini/antigravity/agytheme/user/`，修改后约 2.5 秒自动生效；在 Studio 内切换主题、动态背景与遥测显示项即时生效。

**`config.json`**

| 字段 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `enabled` | `true` | 插件注入总开关 |
| `channel` | `"auto"` | 目标通道：`auto` / `stable` / `insiders` |
| `theme` | `"washi"` | 当前主题包：`washi`（宣墨）/ `eclipse`（星空）/ `monolith`（印象厚涂）/ `classic`（原生纯净） |
| `preset` | `"light"` | `light` / `dark`（初始主题风味兜底；实际深浅色自动跟随 Antigravity 外观） |
| `dynamicBackground` | `true` | 主页 WebGL2 动态艺术背景开关 |
| `telemetryLayout` | `"compact"` | 状态栏布局：`compact`（精简）/ `detailed`（详细） |
| `telemetryCacheMode` | `"session"` | 缓存命中率口径：`session`（整场累计）/ `step`（当前单步） |
| `autoUpdate` | `false` | 后台静默自动更新开关 |
| `contextLimit` | `"auto"` | 上下文上限：`auto`（自动识别）或自定义数字 |
| `modules` | 全开启 | 逐项开关：`theme`、`i18n`、`metrics`、`deadlockHealer`、`zoomShortcuts`、`cdpAutoRelaunch`、`customCss`、`customJs` |
| `themeVars` | `{}` | 覆盖主题 CSS 变量 |

**扩展文件**

- `i18n.override.json`：追加或覆盖中文词条
- `custom.css` / `custom.js`：自定义样式与脚本

## 命令

程序路径：`~/.gemini/config/plugins/agytheme/bin/agytheme`（Windows 为 `agytheme.exe`）。

| 命令 | 说明 |
| :--- | :--- |
| `agytheme install [--only <list>] [--without <list>]` | 安装或按需重配已安装模块；支持 `--channel`、`--preset`、`--with-launcher`、`--sync-user`、`--no-relaunch` |
| `agytheme doctor [--channel <ch>]` | 检查安装、sidecar 与注入状态 |
| `agytheme verify [--safe-mode]` | 执行单次注入校验；`--safe-mode` 忽略 `user/` 自定义内容 |
| `agytheme update [--check]` | 检查或下载并安装 GitHub 最新版本（自动校验 SHA-256） |
| `agytheme relaunch [--force]` | 带调试端口重启 Antigravity；`--force` 忽略活跃对话检查 |
| `agytheme rollback` | 回退到上一版本（再次执行可撤销） |
| `agytheme uninstall [--purge]` | 恢复原界面并移除插件；`--purge` 同时删除数据目录 |
| `agytheme version` | 输出当前版本号 |

插件启停：`agy plugin disable agytheme` / `agy plugin enable agytheme`。

## 开发

```text
cmd/agytheme/       CLI 入口
internal/           Daemon、CDP、语言服务订阅、侧边栏与 Studio 服务、更新与安装器（Go）
core/runtime/       页面注入脚本、侧边栏入口与 WebGL2 动态场景引擎
core/pane/          侧边栏用量统计页面脚本与样式
core/studio/        AgyTheme Studio 主题展廊与设置页面
core/styles/        共享骨架、场景画透层与遥测样式
core/themes/        四套独立主题包（washi / eclipse / monolith / classic）
core/i18n.json      中文词典（3,898 条）
user/               默认配置模板
tests/              前端运行时测试（Bun + TypeScript）
scripts/release.sh  发版脚本
```

```bash
go run ./cmd/agytheme daemon --core-dir ./core
go vet ./... && go test ./...
bun install && bun run typecheck && bun test
go run ./cmd/agytheme install
```

发版：同步 `assets.go` 与 `package.json` 版本号并推送后执行 `scripts/release.sh vX.Y.Z`（`--dry-run` 仅本地构建）。

### 规范

- **文档**：只描述当前最新架构与用法，不保留冗余背景说明。
- **注释**：不写解释“做了什么”的注释；仅在外部协议约定（如宿主环境变量、跨进程/跨 iframe 消息、wire 格式）或非直观边界约束处保留简短单行注释。

## 安全

- **本地调试端口边界**：AgyTheme 通过 Electron 的 `--remote-debugging-port` 注入界面；开启该端口意味着本机同用户下的其他进程也可连接并调试 Antigravity 窗口。启动器与自动重连使用随机端口（`--remote-debugging-port=0`），`argv.json` 配置本机回环调试端口（`9222` / `9223`）。
- **本地服务隔离**：侧边栏面板与 AgyTheme Studio 均仅监听 `127.0.0.1`，校验宿主签发的访问令牌并通过 `HttpOnly; SameSite=Strict` Cookie 与自定义请求头保护写操作；CDP 与语言服务客户端仅连接本机回环地址；运行时锁文件存放在用户私有目录。
- **更新与扩展边界**：内置更新仅接受 GitHub 官方 HTTPS 源，替换前校验安装包 SHA-256；`user/custom.js` 按设计在渲染进程执行，可通过 `agytheme verify --safe-mode` 跳过。漏洞上报见 [SECURITY.md](SECURITY.md)。

## 协议

[MIT](LICENSE)（宣墨主题内嵌的 Zhi Mang Xing 字体子集遵循 SIL Open Font License 1.1）。
