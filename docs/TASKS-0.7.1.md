# 0.7.1 版本任务

状态：开发完成，待桌面人工验收与发布。范围与后续版本见 [路线图](ROADMAP.md)，发布说明见 [RELEASE-0.7.1](RELEASE-0.7.1.md)。

## 1. 置顶区改为胶囊带

设计稿：[docs/design/mocks/pinned-branch-redesign.html](design/mocks/pinned-branch-redesign.html)（方案 A）。

- [x] 删除「已置顶」组头（Pin + 文字 + 数量），改为一条胶囊带：左侧 12px Pin 图标，右侧 chip 自动换行。
- [x] 没有可见置顶项时整条不渲染，沿用 `<Transition name="collapse">` 避免下方分组跳动。
- [x] chip 22px 高、全圆角、`--pin-chip-bg` 底色、透明边框；hover 使用 `--hover` + `--border-soft`。
- [x] 长分支名按 170px 截断（`overflow:hidden` + ellipsis），完整名进原生 `title`。
- [x] 当前分支 chip：`--primary-soft` 底色、主色 34% 边框、主色倾向文字、左侧 3×10px 主色竖条。
- [x] 待推送 / 待拉取箭头与通知点保留在 chip 内右端；已在别的目录检出的分支保留占用图标。
- [x] 交互不变：点 chip 走 `switchBranch(b, true, true)`，保留 worktree 占用保护、乐观高亮与失败回滚。
- [x] 右键 chip 打开同一个分支菜单（含置顶 / 取消置顶）。
- [x] chip 是原生 `button`，可 Tab 聚焦、Enter / Space 触发，`focus-visible` 使用 `--focus-ring`。
- [x] chip 的 `title` / `aria-label` 全部走 i18n，中英字典补齐；胶囊带用 `role="group"` + `aria-label` 保留语义。

## 2. 高亮锚点与动效

- [x] 高亮锚点从 `BranchTree` 的 `data-branch-current` 移到 chip（属性名与语义不变）。
- [x] `useBranchHighlight` 同时测量横向偏移与宽高：树行量整行，chip 量胶囊本身；从树行滑到胶囊时底色收成胶囊大小。
- [x] `pinHighlightName` 的三条用例保持不变（点置顶 / 原树不渲染 / 原树渲染），自检继续覆盖。
- [x] 切换动效 120ms `cubic-bezier(0.2, 0, 0, 1)`；按下 `scale(0.97)` 12ms，无弹跳、无额外位移。
- [x] `prefers-reduced-motion` 下取消缩放与滑动，只保留颜色过渡。

## 3. 清理旧实现

- [x] 移除 `pinnedNodes`、`pinnedBranches`、`pinnedGroupOpen` 与 `gz:pinned` 折叠键。
- [x] `BranchTree` 删除只服务置顶区的 `ordered` / `currentName` props 及递归透传。
- [x] `treeBranches` 删除已无调用方的 `dedupePinned` 参数。
- [x] `visiblePinned` 仍被 `searchPinned` 使用，保留。

## 4. 视觉与自检

- [x] 六套主题 × 背景/卡片两种底，chip 普通项与当前项文字对比度 ≥ 4.5:1；`check-contrast.mjs` 新增 24 项检查。
- [x] 窄侧栏（180px）下 chip 自动换行、长名截断，不横向溢出。
- [x] 尺寸使用 rem，字号 14/20 下等比缩放不破形。
- [x] `useBranchHighlight.test.ts` 更新桩几何并新增「从树行滑到胶囊」用例。

## 5. 文档与版本

- [x] 新增 `docs/TASKS-0.7.1.md`、`docs/RELEASE-0.7.1.md`。
- [x] `docs/ROADMAP.md` 已交付表新增 0.7.1。
- [x] `docs/NOTES.md` 记录胶囊带、几何高亮与对比度取舍。
- [x] 版本号同步为 0.7.1：`package.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 的 `git-zen` 包、`src-tauri/tauri.conf.json`。
- [x] 设计稿 `docs/design/mocks/pinned-branch-redesign.html` 纳入提交。

## 6. 验收记录

- [ ] `pnpm verify`（契约检查、6 套主题对比度、i18n 扫描、`vue-tsc`、全部前端自检、`vite build`）。
- [ ] `cargo check --locked`。
- [ ] `cargo test --locked --lib`。
- [ ] `git diff --check`。
- [ ] 桌面人工验收（真实窗口）：
  - 置顶 2–3 个分支，确认顶部只剩 Pin 锚点 + 胶囊，没有「已置顶」标题与数量。
  - 点不同 chip 切换分支，确认高亮从旧胶囊/树行平滑滑到新锚点，失败回滚时高亮回旧位置。
  - 右键 chip，确认菜单与树行右键一致，可置顶 / 取消置顶；取消最后一个置顶后整条胶囊带收起且下方分组不跳。
  - 键盘 Tab 聚焦 chip，Enter / Space 切换，focus ring 可见。
  - 拖动侧栏到 180px，确认长分支名截断、可悬停看全文、chip 自动换行且不横向溢出。
  - 六套主题（深色 / 浅色 / 跟随系统及强调色）下查看普通项与当前项 chip 的文字与底色。
  - 字号 14 与 20 下确认 chip、图标、圆角比例正常。
  - 系统开启「减少动态效果」后切换分支，确认只有颜色变化，没有滑动与按下缩放。
