# Changelog / 更新日志

## [Unreleased]

### 新增 / Added

- 新增「敦煌」拓展主题，可在 Studio 的「主题」页下载使用
  Added the Dunhuang extension theme, available to download from the Themes tab in Studio.
- 重做四套内置主题与「梵高」主题的界面，侧栏、菜单、弹窗、输入框、设置和 Studio 使用同一套材质
  Redesigned the interface of the four built-in themes and Van Gogh, with one material across the sidebar, menus, dialogs, composer, settings, and Studio.
- 「原生纯净」的选中块会滑到新选项
  The selection in the Classic theme now slides to the new option.
- 自定义主题可以按控件类型和具体位置设置样式，每种外观最少只需填 3 个颜色
  Custom themes can style controls by type and by place, and need as few as 3 colors per appearance.
- 新增 `agytheme slots` 命令，列出主题可以设置的位置和当前样式的来源
  Added the `agytheme slots` command to list the places a theme can style and where each style comes from.
- 「设置」新增液态玻璃实验开关，默认关闭
  Added an experimental Liquid Glass switch to Settings, off by default.
- 统计页会随对话进行自动刷新
  The Statistics tab now refreshes while conversations are running.
- 词典没收录的界面文案改用 Antigravity 自带的官方中文，检测到官方中文界面时自动让位
  Interface text missing from the dictionary now uses Antigravity's own Chinese translation, and localization steps aside when the native Chinese interface is active.

### 修复 / Fixed

- 适配 Antigravity 2.43 的界面变化
  Updated for the interface changes in Antigravity 2.43.
- 修复继续旧对话时，新的用量被计入对话创建当天的问题
  Fixed new usage in resumed conversations being counted on the day the conversation was created.

## [0.4.2] - 2026-12-19

### 新增 / Added

- 新增「统计」标签页，展示本地历史对话的 Token 消耗、折合费用、缓存命中率、模型排行与活跃日历，并支持自定义模型价格
  Added a Statistics tab showing token usage, estimated cost, cache hit rate, model breakdown, and an activity calendar from local history, with customizable model pricing.
- 「主题」页新增拓展主题区域，支持按需下载、更新与卸载拓展主题，首批上线「梵高」主题
  Added an Extension Themes section to download, update, and uninstall themes on demand, launching with the Van Gogh theme.
- 支持在「主题」页将自定义主题及加载失败的外置主题两步确认卸载至系统回收站
  Added two-step uninstall to the system Trash or Recycle Bin for custom and broken external themes.
- 顶栏新增版本号、新版本提示弹窗与检查更新按钮，左侧新增「更新日志」标签页
  Added version display, new-version prompt dialog, and check-for-updates button to the top bar, along with a Changelog tab.

### 修复 / Fixed

- 修复统计页加载占位显示异常、构成条内容缺失与部分模型名称显示错乱的问题
  Fixed broken loading placeholders, missing breakdown bar content, and misformatted model names on the Statistics tab.

## [0.4.1] - 2026-12-14

### 修复 / Fixed

- 修复切换主题后首页背景透明度未及时更新的问题
  Fixed home background transparency not updating immediately after switching themes.

## [0.4.0] - 2026-12-14

### 新增 / Added

- 支持在个人主题目录放入自定义主题包，并在 Studio 中直接预览与切换
  Added drop-in custom theme support in the user themes folder with live switching in Studio.
- 支持按主题分别调节背景风格、透明度、模糊度与画质档位，并提供实时预览
  Added per-theme background style, transparency, blur, and quality controls with live preview.
- 支持在 Studio 中按需创建独立启动快捷方式，不改动原有应用快捷方式
  Added on-demand dedicated launcher shortcut creation in Studio without altering original shortcuts.
- 用量统计侧边栏新增缓存命中率趋势曲线与上下文构成视图
  Added a cache hit rate trend curve and context breakdown view to the usage side pane.

### 调整 / Changed

- 更新与清理产生的文件改为移入系统回收站，不再直接永久删除
  Changed update and cleanup file removals to use the system Trash or Recycle Bin instead of permanent deletion.

### 修复 / Fixed

- 修复拖拽分栏时的界面卡顿，以及浅色与深色模式切换时的背景闪烁
  Fixed panel resize stuttering and background flicker when switching between light and dark modes.
- 修复子菜单配色未随主题同步、弹窗按钮对比度不足及标题栏遮挡的问题
  Fixed submenu colors not following the active theme, low dialog button contrast, and titlebar overlap.

## [0.3.2] - 2026-12-06

### 新增 / Added

- 新增可选的冷启动自动重开开关，并按不同系统展示对应的启动指引
  Added an opt-in cold-start auto-relaunch toggle with platform-specific launch guidance in Studio.

### 修复 / Fixed

- 修复覆盖安装或在线更新后 Studio 侧边栏入口偶发未刷新的问题
  Fixed the Studio sidebar entry occasionally failing to refresh after in-place installs or updates.

## [0.3.1] - 2026-12-05

### 新增 / Added

- Studio 升级为独立侧边栏应用，在主题尚未激活时也可直接打开修改设置与自检
  Moved Studio to a standalone sidebar app that opens for settings and diagnostics even when themes are inactive.
- 在线更新新增预览版识别，并在更新异常时自动恢复原版本
  Added prerelease version detection and automatic rollback when an update fails.

### 修复 / Fixed

- 修复调整窗口大小时动态背景位置偏移及多窗口重复刷新的问题
  Fixed dynamic background misalignment during window resizing and redundant refreshes across windows.

## [0.3.0] - 2026-12-04

### 新增 / Added

- 新增「宣纸朱砂」「日蚀暗房」「印象油画」三款内置主题与「经典默认」主题，均支持浅色与深色模式
  Added three built-in themes (Washi, Eclipse, Monolith) alongside Classic, all supporting light and dark modes.
- 新增 AgyTheme Studio 面板，支持浏览切换主题、管理功能开关与检查更新
  Added the AgyTheme Studio panel for browsing themes, toggling features, and checking updates.
- 新增主题动态背景与配套图标，支持在设置中随时开关动态背景
  Added animated theme backgrounds with matching icon sets and a toggle in settings.

### 修复 / Fixed

- 修复弹出菜单背景透底叠字、多余边框及更新后侧边栏按钮偶发点击无响应的问题
  Fixed overlapping text on translucent menus, redundant popover borders, and unresponsive sidebar clicks after updates.

## [0.2.0] - 2026-11-29

### 新增 / Added

- 首发支持 Antigravity 中文界面翻译、浅色与深色主题样式及页面缩放快捷键
  Initial release with Chinese UI localization, light and dark theme styling, and zoom shortcuts.
- 新增输入框底部实时状态栏与「用量统计」侧边栏面板
  Added a live status bar below the composer and a usage statistics side pane.
- 提供一键安装、在线更新、版本回退、健康检查与卸载命令行工具
  Added command-line tools for installation, updates, rollback, health checks, and uninstallation.
