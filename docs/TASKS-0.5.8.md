# 0.5.8 版本任务

状态：开发完成，待桌面人工验收与发布。范围与后续版本见 [路线图](ROADMAP.md)。

## 1. 远程状态新鲜度（首版）

**状态：开发完成，待人工验收。** 数据层与自检见 `src/lib/fetchFreshness.ts`、`src/lib/fetchFreshness.test.ts`；界面接线在 `src/composables/useRepoSession.ts`、`src/composables/useWorkflowRun.ts`、`src/components/BranchSyncBadge.vue`、`src/components/BranchTree.vue` 和 `src/App.vue`。

- [x] 按仓库记录最近一次**成功** Fetch 的时刻，只存内存；仓库键使用归一化路径，切库与切 worktree 互不串台。失败不覆盖上次成功时间；工作流「检出远程分支」节点的成功 Fetch 也同步时间。
- [x] 现有分支同步提示（↑/↓ 箭头、通知点及其 `title` / `aria-label`）追加远程状态时间，例如「待推送 3 个提交 · 远程状态 5 分钟前获取」。相对时间复用 `src/lib/relDate.ts` 的 `relFrom`；没有成功记录时显示「尚未获取」，不编造时间。
- [x] Fetch 失败后，在分支侧栏标题旁出现「获取失败，重试」的原地入口，复用 `fetchOnce()`；重试成功后按钮消失、时间刷新。不新开弹窗、不加常驻错误条，也不在分支列表上方插入会挤动布局的提示。
- [x] 不改动 ahead/behind 语义，不引入自动轮询；窗口聚焦仍只调用 `refresh()` 刷新本地状态，后台 Fetch 仍只在打开/切回仓库和手动刷新时执行。
- [x] UI 只用现有主题变量、通知点样式与 `ui` 组件；时间只进 tooltip/无障碍标签，失败重试只在侧栏标题行占位，不改变分支列表布局。

首版只覆盖分支侧栏的同步提示。仓库总览是否也显示新鲜度，等使用反馈再定。

## 2. 版本验收

- [x] 运行 `pnpm verify`（契约、对比度、`vue-tsc`、全部前端自检、`vite build`）。
- [x] 运行 `cargo check --locked`（0 error，1 条既有 `unused_mut` 警告，位于未改动的 `src/git.rs`）。
- [x] 运行 `cargo test --locked --lib`（96 项通过、0 失败）。
- [x] 运行 `git diff --check`。
- [x] 版本号已同步为 0.5.8：`package.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 的 `git-zen` 包、`src-tauri/tauri.conf.json`。
- [ ] 桌面人工验收：真实 Tauri 窗口里看时间与断网重试。步骤：
  1. 打开一个带远程的仓库，等后台 Fetch 成功；在分支侧栏找到带 ↑/↓ 的行，悬停确认 `title` 含「远程状态 …前获取」，用读屏确认 `aria-label` 给出同一句。
  2. 断开网络后切换仓库（或点顶部刷新），确认「分支」标题旁出现「获取失败，重试」，分支行仍显示上一次成功时间（从未成功则显示「尚未获取」），ahead/behind 保持上次取得的远程引用。
  3. 恢复网络后点「获取失败，重试」，确认显示「获取中…」后入口消失、相对时间变为「刚刚获取」。
  4. 在两个仓库、主工作树与另一 worktree 之间来回切换，确认时间与失败状态互不串台。
  5. 在窄侧栏、长分支名、字号 14/20 与六套主题下检查提示文字可读、分支行与标题行没有布局跳动。
