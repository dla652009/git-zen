# 文档目录

改代码前至少要读 `NOTES.md`。其余按需要查。

## 活文档（跟着代码一起变）

| 文件 | 什么时候看 |
| --- | --- |
| [NOTES.md](NOTES.md) | **改代码前必读**。决策、踩过的坑、约定 |
| [TASKS.md](TASKS.md) | 里程碑进度、已完成项与遗留项 |
| [BUGS.md](BUGS.md) | 缺陷记录与根因分析（含「为什么测试没抓到」） |
| [ROADMAP.md](ROADMAP.md) | 后续扩展方向与取舍（全部未排期） |

## 设计与方案（`design/`）

写的时候是提案，做完就变成「为什么长这样」的说明。

| 文件 | 内容 |
| --- | --- |
| [design/DESIGN.md](design/DESIGN.md) | 总体设计：架构、技术选型、关键决策 |
| [design/DESIGN-WORKTREE.md](design/DESIGN-WORKTREE.md) | 工作树：为什么是「另一个仓库 tab」而不是新面板 |
| [design/DESIGN-WORKFLOW-MULTI-REPO.md](design/DESIGN-WORKFLOW-MULTI-REPO.md) | 多仓库批量执行工作流 |
| [design/DIALOG-OPTIMIZATION.md](design/DIALOG-OPTIMIZATION.md) | 全部弹窗的布局约定与人工冒烟清单 |
| [design/UI-REDESIGN-PROPOSAL.md](design/UI-REDESIGN-PROPOSAL.md) | 界面优化提案（保留布局，精修视觉） |
| [design/UI-POLISH.md](design/UI-POLISH.md) | 上面那份的实施与验证记录 |

## 版本说明（根目录 `RELEASE-<版本>.md`）

每个版本一份，内容是「这一版改了什么、为什么」。发版流程见 [RELEASE-AUTO-UPDATE.md](RELEASE-AUTO-UPDATE.md)。

`0.2.0` · `0.2.1` · `0.3.0` · `0.4.0` · `0.5.0` · `0.5.1` · `0.5.2` · `0.5.3`

**为什么这些不放进子目录**：`.github/workflows/release.yml` 按 `docs/RELEASE-${VERSION}.md`
这个路径读发版说明，读不到不会报错，只会把 Release 与更新弹窗的说明发成空
（0.5.1 就出过「本次更新没有附说明」）。要挪进 `release/` 就得同时改 CI 路径，
而改 `.github/workflows/` 需要带 `workflow` scope 的凭据。两件事都做到之后再动。

## 其他

| 路径 | 内容 |
| --- | --- |
| [review/](review/) | 一次全面代码审查的五份报告（只读历史，结论已并入 BUGS/TASKS） |
| [ANALYSIS.md](ANALYSIS.md) | 2026-09-03 的项目分析快照，**不代表当前状态** |
| [BTW.md](BTW.md) | 未归类的零散想法与它们的实现 |
| [mockups/](mockups/) | 设计稿图片 |

## 约定

- 文件名保持英文，正文中文——搜索和链接都不容易坏。
- 移动或改名本文档目录里的文件时，**顺手全库搜一遍旧路径**：`README.md`、`AGENTS.md`
  和源码注释里都有直接引用（例如 `src/App.vue` 指着 `docs/design/DESIGN-WORKTREE.md`）。
- 根目录只放活文档。一次性提案与版本说明各归其位，别堆在根上。
