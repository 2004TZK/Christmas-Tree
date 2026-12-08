# 图片测试集

这些图片由 `scripts/create-test-fixtures.py` 生成，不含用户照片，可用于自动化和手动验收。

| 文件 | 预期 |
| --- | --- |
| `photo1-landscape.jpg` | 横图，1200 × 800 |
| `photo2-portrait.jpg` | 竖图，800 × 1200 |
| `photo3-exif6.jpg` | 原始 1200 × 800，EXIF 方向 6，显示尺寸 800 × 1200；左上应为绿色 |
| `photo4-alpha.png` | 400 × 300，透明背景在卡片中填充统一米白色 |
| `photo5-large.jpg` | 4096 × 3072，常规纹理长边至多 512，标准聚焦至多 2048 |
| `photo10-square.webp` | 静态方图，900 × 900；自然排序应排在 photo5 后面 |
| `broken.jpg` | 损坏内容，跳过并提示 |
| `unsupported.gif` | 不支持格式，跳过并提示 |
| `animated.webp`、`animated.png` | 动态图片，跳过并提示 |

浏览器测试还使用同一张合成图组成 28 个不同文件名的 File，验证自然排序、24 张上限和超量提示；使用 24 张合成大图验证取消处理。生成脚本需要 Python + Pillow，正常运行应用及执行测试不需要重新生成。
