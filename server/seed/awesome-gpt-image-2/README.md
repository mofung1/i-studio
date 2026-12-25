# awesome-gpt-image-2 内容来源

来源：[freestylefly/awesome-gpt-image-2](https://github.com/freestylefly/awesome-gpt-image-2)，维护者为 **freestylefly**。iStudio 维护者确认，早期 549 条案例集合及后续同步案例来源于该项目；上游采用 MIT 许可证，原始版权声明和许可全文保存在 [LICENSE](LICENSE)。

## 本仓库中的内容

- 数据：`server/seed/inspiration-catalog.json` 中使用 `case*.jpg` 或 `case*.png` 封面的 554 条案例（早期 549 条 + `2026-12-25.json` 同步的 `case-545~547, 549~550` 共 5 条，固定上游 commit `1622bb6547f7044acfcc7391af548e72d1b47029`）。
- 图片：`server/storage/uploads/inspiration/library/<sha256>.jpg` 或 `.png`；原始 case 文件名保留在来源记录中，随 Git 和应用镜像分发。
- 作者及来源：保留每条记录的 `source`，不以集合来源覆盖原作者署名。
- 历史补充材料：`server/seed/handdraw-*.md` 中的 8 条手绘记录仍保留原有的 handraw-style 来源标注。

早期 549 条原始导入时未记录上游 commit（2026-10-27 核对并保存上游 [main 分支许可](https://github.com/freestylefly/awesome-gpt-image-2/blob/main/LICENSE) 副本）；2026-12-25 增量同步的 5 条记录固定版本与校验值保存在 `2026-12-25.json`。

上游许可和原作者署名随内容保留，不以项目根目录的许可证替换。完整公共库来源见 [公共内容与许可](../../../docs/assets.md)。
