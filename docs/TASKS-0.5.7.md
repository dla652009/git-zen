# 0.5.7 版本任务

状态：开发完成，待桌面人工验收与发布。范围与后续版本见 [路线图](ROADMAP.md)。

## 1. AI 分支命名规则

**状态：已包含在本地 `feature/0.5.7` 发版准备分支。** 实现提交 `b067a25`、`185f1bb`，本分支与 `dla-feature/ai-branch-name` 同源；尚未打 tag 或发布。

- [x] 支持自定义 AI 分支命名规则，并将规则保存在本机。
- [x] 新建分支与工作流「新建分支」槽共用 `AiBranchNameField`，规则读写同一份 `settings.aiBranchRule`。
- [x] 重启保留、清空恢复默认由 `src/settings.test.ts` 覆盖；生成结果可编辑与未配置提示由组件内联逻辑保证。
- [ ] 桌面人工验收：真实 AI 请求生成一次，并在未配置 AI 时确认行内提示。

## 2. 本地分支置顶

**状态：开发完成，待人工验收。** 实现与自检见 `src/lib/pinnedBranches.ts`、`src/lib/pinnedBranches.test.ts`。

- [x] 本地分支右键支持「置顶分支」和「取消置顶」。有置顶项时才显示「已置顶」分组，按置顶顺序排列，点击沿用现有切换与 worktree 占用保护。
- [x] 按主工作树身份保存，重启后保留。同一仓库的主工作树与其他 worktree 共用列表，不同仓库彼此独立。
- [x] 分支保持在原树中的位置；搜索时同一分支只出现一次。置顶行显示完整分支路径。
- [x] 应用内重命名成功后迁移置顶，删除成功后清理；失败时保留。外部删除的分支刷新后不再显示。
- [x] 置顶操作只改界面偏好；切库加载中或读取失败的空列表不会修剪已有置顶。
- [ ] 桌面人工验收：置顶、取消置顶、搜索去重、重命名、删除、重启和跨 worktree，以及切换时的选中、高亮和 worktree 占用提示。

首版范围是本地分支和固定的置顶顺序。远程分支置顶与拖拽排序继续留在路线图待评估。

## 3. 版本验收

- [x] 运行 `pnpm verify`。
- [x] 运行 `cargo check --locked` 和 `cargo test --locked --lib`（Rust 代码未改动，版本号与锁文件同步）。
- [x] 运行 `git diff --check`。
- [x] 隔离临时仓库的 Git 层冒烟：主仓库加 `alpha` / `beta` 两个 worktree，分别在各自分支完成 commit、stash、push，本地裸仓库收到三个分支，文件没有串到别的目录。该用例只验证 git 行为，不覆盖 Git Zen 的界面、确认框与刷新流程。
- [ ] 桌面人工冒烟覆盖置顶、取消置顶、搜索去重、重命名、删除、重启和跨 worktree。顺带完成 M28 留下的冒烟项，在主仓库和两个 worktree 分别执行 commit、stash、push，确认操作落到正确的工作树和分支。见 [M28 历史验收](archive/TASKS.md#m28-工作树worktree支持)。
- [x] 版本号已同步为 0.5.7，`docs/RELEASE-0.5.7.md` 已放在 CI 读取的路径。尚未打 tag 或发布。

**复核记录**：代码冻结后由主会话独立重跑 `pnpm verify`、`cargo check --locked`、`cargo test --locked --lib`（96 项通过、0 失败）与 `git diff --check`，均通过。另有一次独立只读复核提出「当前分支已置顶且原树不渲染该行时选中底色会消失」，已修（`pinHighlightName` + `branchVisibleInTree`，附自检），修复后再次通过上述检查。桌面人工冒烟仍是本版唯一未完成的验收项。
