# PPM Image Preview

支持 Netpbm P1/P4 (PBM)、P2/P5 (PGM)、P3/P6 (PPM) 以及 P7 (PAM) 的 BLACKANDWHITE、GRAYSCALE、RGB 及其 _ALPHA 元组。可打开 .pbm、.pgm、.ppm、.pam、.pnm 文件，以文件头而非后缀识别格式。像素检查和复制保留 PAM 原始 Alpha；显示和 PNG 会将各通道归一化为 8 位，保留透明度但不是原始位深。

[English](README.en.md) | 简体中文

PPM Image Preview 是一款 VS Code 图像预览扩展，使用 Rust 和 WebAssembly 解析 Netpbm 图像。它适合查看图像处理结果、检查像素颜色，以及按不同坐标约定读取图像位置。

## 界面预览

收起详情时，底部工具栏显示像素数据和常用操作。

![紧凑预览界面](images/preview-compact.jpg)

展开详情后，可查看图像信息、调整坐标参考系和查看像素放大预览。

![展开详情与坐标设置](images/preview.jpg)

截图使用示例图像，在浏览器预览环境中生成。

## 功能特性

- **Netpbm 格式支持**：读取 ASCII 和二进制 PBM、PGM、PPM，以及标准 PAM。对于带 Maxval 的格式，支持通道上限 65535。
- **紧凑预览界面**：底部信息栏显示 X、Y、RGB 和颜色色块，详情区按需展开。窄窗口中工具栏会换行。
- **缩放和平移**：使用鼠标滚轮以指针为中心缩放，拖拽图像平移。支持单指拖拽和双指缩放。
- **像素检查**：移动鼠标查看位置和颜色，画布显示跟随指针的十字线，详情区显示局部放大预览。
- **自定义坐标参考系**：选择四个角或中心为原点，分别设置 X、Y 轴的正方向。设置会保存供后续预览使用。
- **复制和导出**：复制当前采样位置、RGB 和十六进制颜色，或将图像导出为 PNG。
- **自动刷新和语言切换**：监测打开的图像文件变化，支持中文和英文界面，并保存语言选择。

## 安装与打开

需要 VS Code 1.100 或更新版本。安装扩展后，在 VS Code 中打开 `.pbm`、`.pgm`、`.ppm`、`.pam` 或 `.pnm` 文件，编辑器会使用 PPM Preview 显示图像。

如果文件当前以文本方式打开，可在命令面板运行 **PPM: Open Preview**。也可通过编辑器的“重新打开方式”选择 **PPM Preview**。

## 使用方式

### 浏览图像

| 操作 | 作用 |
| --- | --- |
| 鼠标滚轮 | 以鼠标位置为中心缩放 |
| 鼠标左键拖拽 | 平移图像 |
| `−` / `+` | 缩小或放大 |
| 重置 | 居中并缩放至适合可用画布，最大为 100% |
| 单指拖拽 / 双指捏合 | 在触摸设备上平移 / 缩放 |

缩放范围为 1%–10000%。缩小时采用图像平滑，放大时保留像素边缘。调整窗口大小或展开详情会改变画布可用空间。

### 检查与复制像素

1. 将鼠标移到图像像素上，底部显示该位置的 X、Y、RGB 数值和颜色色块。
2. 展开 **详情**，在“像素放大预览”中查看附近像素，方框标记当前像素。
3. 点击 **复制像素**，剪贴板内容包含位置、RGB 和 Hex，例如：

   ```text
   Position: (12, 34)
   RGB: (128, 64, 32)
   Hex: #804020
   ```

移动鼠标离开画布后，复制使用最近一次有效采样。若没有选中有效像素，界面会提示先选择像素。

### 设置坐标原点与方向

打开 **详情 → 坐标参考系**，依次选择：

- **参考原点**：左上角、右上角、左下角、右下角或中心。
- **X 正方向**：向右或向左。
- **Y 正方向**：向下或向上。

默认左上角像素为 `(0, 0)`，X 向右递增、Y 向下递增。选择后立即更新当前像素显示，并自动保存为后续预览的偏好。底栏与复制结果均使用选定坐标系，颜色值仍取自对应图像像素。

中心原点采用像素坐标范围的几何中心，即 `((宽度 - 1) / 2, (高度 - 1) / 2)`。例如 4×4 图像的中心为原始坐标 `(1.5, 1.5)`，左上角像素在 X 向右、Y 向下时显示为 `(-1.5, -1.5)`。奇数尺寸有中心像素，偶数尺寸会出现半整数坐标。

### 导出 PNG 与切换语言

点击 **导出 PNG**，在保存对话框中选择路径。导出的 PNG 使用原图 A 的 8 位显示颜色；缩放和平移不会改变导出尺寸。它保留透明度，但不保留原始位深。

展开 **详情**，点击 **中文** 或 **EN** 切换语言。所选语言会保存，供新预览使用。

## 注意事项

- 输入图像文件最大为 256 MiB，PNG 导出数据最大为 128 MiB。图像解码后的内存占用可能高于文件大小。
- 显示 RGB、色块、Hex 和 PNG 仍使用 8 位颜色。Maxval 不是 255 时，信息栏与复制内容另外给出原始 RGB 和 Maxval。预览保留已读取的源图像缓冲区供按需取样，不再生成一份完整的 RGB16 数据；双图会同时占用两份源缓冲。
- 坐标原点和方向改变显示与复制的位置，不改变文件内容或导出图像。
- 坐标配置和语言偏好保存在 VS Code 扩展的全局状态中。已打开的其他预览不会立即同步更改，新建预览会读取已保存设置。
- 包含多张图像的二进制 Netpbm 文件目前只预览第一张；A/B 对比仍需分别选择两个文件。
- 若预览无法加载，请检查文件头是否为上面列出的 Netpbm 格式、文件大小是否超限，以及 VS Code 中显示的错误信息。

## 开发与构建

需要 Node.js 24 LTS（或符合依赖要求的 Node.js 版本）、npm 和 VS Code 1.100 或更新版本。构建需要 Rust、`wasm32-unknown-unknown` 目标和 `wasm-pack`。CI 使用 Rust 1.95.0 和 wasm-pack 0.14.0。

```bash
npm ci
npm run build:wasm
npm run compile
node --test "test/*.test.cjs"
npx tsc --noEmit
npx --yes @vscode/vsce@4.1.1 package --out ppm-preview.vsix
python test/check-vsix.py ppm-preview.vsix
```

`npm run compile` 构建开发资源，首次运行前需先生成 WASM。`npm run package` 和 VSIX 打包会自动重建 WASM；缺少运行时文件时构建报错。

在 Windows 实机上，可先在测试用 Python 环境中安装 `playwright`，再执行 `python test/smoke-vscode-windows.py ppm-preview.vsix`。测试会用独立的 VS Code 配置和扩展目录安装 VSIX，验证首帧、半写文件、快速覆盖及删除后恢复，不修改日常配置。非默认安装位置可传入 `--code <Code.exe 路径>`。

## 许可证

[MIT](LICENSE)

### 预览交互更新

- 100% 按钮以画布中心为基准恢复原始比例；适应窗口按钮重新居中。
- 单击图像锁定像素，再次单击或使用“解锁像素”解除；拖拽仍用于平移。
- 文件刷新保留缩放、平移与采样位置，并更新像素值；目标像素超出新尺寸时清除锁定。
- 所有 Maxval 均归一化到 8 位显示，拒绝零尺寸及超过 Maxval 的采样值。

### 加载与文件更新

解析在独立 Web Worker 中完成，新的加载会取消旧请求并终止旧 Worker。刷新失败时会明确标记上一帧，并暂停复制、导出，直到加载成功。文件变化事件合并为 150 ms 延迟刷新，删除后重建仍会触发加载。PNG 使用异步 Blob 编码，经 VS Code JSON 消息桥传输时仍使用 Base64。文件访问和默认导出路径保留原 URI 的 scheme 与 authority；SSH、WSL 和虚拟文件系统仍需实际环境验证。

## GitHub 自动化与安装包

- [Actions](https://github.com/zhongyucheng/ppmtool/actions) 在 PR、推送 `main` 及手动运行时执行 Windows / Ubuntu 测试和 VSIX 检查。打开一次成功运行，下载 `ppm-preview-vsix` 测试包。此类产物保留 14 天，不是正式发布。
- [Releases](https://github.com/zhongyucheng/ppmtool/releases) 提供正式 VSIX 和 `SHA256SUMS.txt`。下载后可用 `code --install-extension ppm-preview-<版本>.vsix` 安装；Windows 用 `Get-FileHash <文件> -Algorithm SHA256` 核对校验值，Linux 可运行 `sha256sum -c SHA256SUMS.txt`。
- 维护者先在 `main` 更新 `package.json` 和 `package-lock.json` 的版本，再推送同版本的 `vX.Y.Z` 标签。正式标签必须指向 `main` 历史中的匹配版本。Windows 和 Ubuntu 检查通过后，流程先创建 GitHub Release；对高于 `0.2.0` 的正式版本，校验该 Release 的 VSIX 后自动上架 VS Code Marketplace。普通提交和 PR 不会上架。

### 双图像素对比

打开一张支持的 Netpbm 图像后，点「对比 Netpbm…」，选择另一张同尺寸的本地图像。两侧同步缩放、平移和锁定像素；底部显示同一像素的 A/B 显示 RGB，以及有符号显示差值 Δ(B−A)。

- 任一图的 Maxval 不是 255 时会额外显示原始值。原始 RGB 差值仅在双方 Maxval 相同且同为 PBM 或同为非 PBM 格式时计算；PBM 的 1 表示黑色，不能直接与非 PBM 的原始值相减。
- 任一图含原生 Alpha 时，显示两侧的 8 位 Alpha 和 Δα(B−A)，无 Alpha 的图在显示中视为完全不透明（255）。当任一图 Maxval 不是 255 时，也显示可用的原始 Alpha；原始 Δα 仅在双方均含原始 Alpha 且 Maxval 相同时计算。例如 Maxval 65535 下原始 Alpha 32768 → 32769，显示 Alpha 均为 127，显示差值为 0，原始差值为 +1。无原始 Alpha 显示为「—」，不是 0。

对齐按原始像素索引，不自动配准；复制像素、导出 PNG 和文件自动刷新仍针对原图 A。B 是本地快照，如需更新请重新选择。
