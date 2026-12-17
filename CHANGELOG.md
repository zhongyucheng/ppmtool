# Changelog

## 0.2.0

- 新增 PBM（P1/P4）、PGM（P2/P5）和标准 PAM（P7）预览与比较，支持 `.pbm`、`.pgm`、`.pam` 和通用 `.pnm`；按文件头识别实际格式，原有 PPM（P3/P6）继续支持。
- 保留高位深原始像素值和 PAM 透明度；同 Maxval 的像素比较保留原始差值。PNG 导出保留透明度，转换为 8 位。
- 修复触摸缩放和拖动的衔接；在画布外操作工具栏不会被误算为画布捏合。

### English

- Preview and compare PBM (P1/P4), PGM (P2/P5), and standard PAM (P7), including generic `.pnm` files. The file header determines the actual format; PPM (P3/P6) remains supported.
- Preserve high-bit-depth native samples and PAM opacity, including exact differences at matching Maxval. PNG export retains opacity at 8-bit precision.
- Improve transitions between pinch zoom and dragging. A touch starting on the toolbar is no longer counted as a canvas pinch.
