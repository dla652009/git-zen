# 文档目录

改代码前至少要读 `NOTES.md`。其余按需要查。

## 活文档（跟着代码一起变）

| 文件 | 什么时候看 |
| --- | --- |
| [NOTES.md](NOTES.md) | **改代码前必读**。决策、踩过的坑、约定 |
| [BUGS.md](BUGS.md) | 缺陷记录与根因分析（含「为什么测试没抓到」） |
| [ROADMAP.md](ROADMAP.md) | 已交付需求、版本安排与后续候选 |

## 版本任务（`TASKS-<版本>.md`）

每个排期版本一份，记录本版范围、任务状态和验收结果。

- [0.5.7](TASKS-0.5.7.md) · [0.5.8](TASKS-0.5.8.md) · [0.5.9](TASKS-0.5.9.md) · [0.6.0](TASKS-0.6.0.md) · [0.6.1](TASKS-0.6.1.md) · [0.6.2](TASKS-0.6.2.md) · [0.6.3](TASKS-0.6.3.md) · [0.7.0](TASKS-0.7.0.md) · [0.7.1](TASKS-0.7.1.md) · [0.7.2](TASKS-0.7.2.md)

## 设计与方案（`design/`）

写的时候是提案，做完就变成「为什么长这样」的说明。

| 文件 | 内容 |
| --- | --- |
| [design/DESIGN.md](design/DESIGN.md) | 总体设计：架构、技术选型、关键决策 |
| [design/DESIGN-WORKTREE.md](design/DESIGN-WORKTREE.md) | 工作树：为什么是「另一个仓库 tab」而不是新面板 |
| [design/DESIGN-WORKFLOW-MULTI-REPO.md](design/DESIGN-WORKFLOW-MULTI-REPO.md) | 多仓库批量执行工作流 |
| [design/DIALOG-OPTIMIZATION.md](design/DIALOG-OPTIMIZATION.md) | 共用弹窗布局约定与人工冒烟清单 |
| [design/mocks/branch-alias.html](design/mocks/branch-alias.html) | 已确认的本地分支别名原型 |

## 维护手册

- [发布与自动更新](RELEASE-AUTO-UPDATE.md)
- [官网与部署](SITE.md)

## 历史归档（`archive/`）

| 路径 | 内容 |
| --- | --- |
| [releases/](archive/releases/) | 0.2.0 至 0.7.0 的版本说明（19 份） |
| [TASKS.md](archive/TASKS.md) | 旧任务总表、里程碑与验收记录 |
| [review/](archive/review/SUMMARY.md) | 全面代码审查的总览与四份报告 |
| [ANALYSIS.md](archive/ANALYSIS.md) | 早期项目分析快照 |
| [BTW.md](archive/BTW.md) | 早期想法与实施记录 |
| [design/](archive/design/) | 界面精修提案与实施记录 |
| [mockups/](archive/mockups/) | 历史设计稿 |

## 约定

- 文件名保持英文，正文中文——搜索和链接都不容易坏。
- 移动或改名本文档目录里的文件时，**顺手全库搜一遍旧路径**：`README.md`、`AGENTS.md`
  和源码注释里都有直接引用（例如 `src/App.vue` 指着 `docs/design/DESIGN-WORKTREE.md`）。
- 版本任务与待发布说明保存在 `docs/` 下。发布成功后，在后续提交里将版本说明移到 `archive/releases/`，让旧标签保留 CI 所需的原路径。
