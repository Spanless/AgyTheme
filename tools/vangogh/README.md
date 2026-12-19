# 梵高主题构建管线（`tools/vangogh`）

用于离线组装官方扩展主题包 `packs/vangogh/hook.js`（内嵌浅/深色两幅 AVIF 画作、无损 WebP 笔触流场图与 Living Painting WebGL2 引擎）。

## 画作与输入源（公有领域）

- **深色原画**：《星月夜》(1889) Google Art Project 扫描 `art/starry_3840.jpg` + 流场源配置 `art/flow_dark_src.json` + 单次 16:9 外扩边框 `art/src/starry_one_a_1797511445341.jpg`
- **浅色原画**：《麦田群鸦》(1890) Google Art Project 扫描 `art/crows_gap.jpg` + 流场源配置 `art/flow_light_pb1.json` + 稻草人局部补丁 `art/src/scarecrow_a_v2_1797505788537.jpg` + 单次 16:9 外扩边框 `art/src/crows_one_a_1797511391890.jpg`
- 原画中心区域以全分辨率保留原笔触，`art/src/` 仅取外扩边缘与稻草人差异区域。

## 完整重编流程

在仓库根目录按顺序执行（所有中间产物输出至已忽略的 `.dev/tmp/vangogh/`，不污染 `tools/vangogh/`；各脚本传 `--debug` 才会在 `.dev/debug/vangogh/` 输出调试掩码）：

```bash
# 1. 浅色：克隆修补移除原画静态乌鸦（改为着色器活乌鸦），内存中合成稻草人并单次外扩 + 提亮天空
python tools/vangogh/remove_crows.py
python tools/vangogh/compose_one.py light tools/vangogh/art/src/crows_one_a_1797511391890.jpg tools/vangogh/art/src/scarecrow_a_v2_1797505788537.jpg
python tools/vangogh/crows_grade.py .dev/tmp/vangogh/crows_one.jpg .dev/tmp/vangogh/crows_wide.jpg 0.70 0.30

# 2. 深色：内存中裁去未上色画布边 (64, 24, 3768, 3009) 并单次外扩为 16:9
python tools/vangogh/compose_one.py dark tools/vangogh/art/src/starry_one_a_1797511445341.jpg

# 3. 生成笔触结构张量流场图并编码内嵌资产 (AVIF q=72/66 + 无损 WebP)
python tools/vangogh/make_flow.py .dev/tmp/vangogh/flow_dark.json .dev/tmp/vangogh/starry_wide.jpg .dev/tmp/vangogh/flow_dark.webp
python tools/vangogh/make_flow.py .dev/tmp/vangogh/flow_light.json .dev/tmp/vangogh/crows_wide.jpg .dev/tmp/vangogh/flow_light.webp
python tools/vangogh/build_assets.py 72 66

# 4. 组装 packs/vangogh/hook.js（若 .dev/tmp/vangogh/vg_assets.js 不存在，自动复用现有 hook.js 内嵌的 VG_ASSETS）
python tools/vangogh/assemble_living.py
```

## 展廊预览图与体积上限

- **商城静态预览图**：`packs/vangogh/preview-light.webp` 与 `packs/vangogh/preview-dark.webp`（`480×300` RGB WebP，单张上限 `<= 128 KB`，由 `python dev.py package-themes` 校验并内联入 `themes-catalog.json`）。
- **单文件体积约束**：官方扩展主题包（`<data>/store/themes/<id>/`）单文件硬上限为 **6 MiB**（用户本地热插拔包 `<data>/user/themes/<id>/` 为 2 MiB）；`assemble_living.py` 默认将 `packs/vangogh/hook.js` 控制在 **< 2 MiB**（约 1.84 MiB）以兼顾快速下载与双端复用。
