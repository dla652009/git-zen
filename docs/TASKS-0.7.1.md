# 0.7.1 版本任务

状态：四部分（置顶胶囊带、右栏改版、顶栏改版、区块头与空态）开发完成，待桌面人工验收与发布。范围与后续版本见 [路线图](ROADMAP.md)，发布说明见 [RELEASE-0.7.1](RELEASE-0.7.1.md)。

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

## 6. 右栏改版（0.7.1 第二部分）

设计稿：[docs/design/mocks/changes-panel-redesign.html](design/mocks/changes-panel-redesign.html)（G2 版）。

- [x] 两个区块共用一条滚动区，提交区钉在底部；区块头 26px、11px/600 灰色，左侧 chevron 可折叠，标题后跟胶囊计数（10.5px、tabular-nums、`--muted` 底、圆角 999px）。
- [x] 全部暂存 / 全部取消暂存 / 清除在计数 > 0 时常驻，计数为 0 时随区块头 hover 或 `focus-within` 出现；隐藏用 opacity，按钮仍在 Tab 序列里。
- [x] 已暂存空态压成一行 26px「暂无暂存改动」，删除旧的「无」。
- [x] 文件行 30px：按状态换的 13px 文件图标（A→`FilePlus`、M→`FilePen`、D→`FileMinus`、R→`FileSymlink`、?→`FileQuestion`、U→`GitMerge`，颜色走 `--c-add/mod/del/ren/conf`，未知回退 `FilePen` + muted）、11px 目录段（`direction: rtl` 从右截断，max 96px）、12.5px 文件名；行尾 `+` / `−` 在 hover 或聚焦时淡入。
- [x] 目录树视图保留目录行与深度缩进；平铺视图把完整路径拆成目录段 + 文件名。
- [x] 提交区第一行改为身份胶囊 + 「✦ AI 生成」；胶囊顺序为名字 → 等宽邮箱（可省略）→ chevron，点击打开设置 › 用户信息。
- [x] 提交身份警告（缺失 / 读取失败 / 不来自预设）保留为胶囊下方 10.5px 提示行，完整原因进 `title`。
- [x] 提交信息框保留 v-model、Ctrl+Enter、按仓库隔离草稿与 `text-fixed` 字号；复选框换成自绘 `role="switch"`（Space 可切换、`aria-checked` 正确）。
- [x] 提交按钮满宽 34px：有暂存为实心主色「提交 N 个文件」；无暂存为描边空态「没有暂存改动」，仍可点击并提示原因，不 disabled。
- [x] 提交成功：按钮文案 120ms 交叉淡出成「已提交 N 个文件」、600ms 后回原；分隔线闪一次主色 300ms；键盘提交不触发。
- [x] 冲突面板、merge / cherry-pick / revert / rebase 横幅、stash 区、拖拽暂存、右键菜单、搜索、视图切换、重置、文件历史、blame 入口全部保留。
- [x] 动效只过渡颜色与透明度；区块折叠 / chevron 用 `--dur-base` + `--ease-out`，行进出场用 `--dur-fast`，计数 0→1 闪一次；全部遵守 `prefers-reduced-motion`。
- [x] 新文案全部走 i18n（暂无暂存改动 / 这次改了什么？ / 没有暂存改动 / 提交 N 个文件 / 已提交 N 个文件 等），中英字典同步。
- [x] 新增 `--foreground` on `--muted` 对比度检查（身份胶囊）；`check-contrast.mjs` 通过。

## 7. 顶栏改版（0.7.1 第三部分）

设计稿：[docs/design/mocks/topbar-redesign.html](design/mocks/topbar-redesign.html)（方案 A）。

- [x] 顶栏统一 40px（`h-10`），左右内边距 12px；Pull / Push / 置顶工作流按钮统一 28px（`size="sm"`），与标签栏同一左基线。
- [x] Push 改实心主色（`variant="default"`），Pull 保持描边；加载中的 Spinner 逻辑不变。
- [x] 「打开」收成 28×28 图标按钮（`FolderOpen`，ghost），保留 tooltip 与 aria-label。
- [x] 面包屑变成可点区域：点击打开「打开仓库」弹窗（`openModal = "choose"`），原生 `button` 支持键盘聚焦；hover 使用 `--hover`；父级目录优先省略，仓库名保留到 220px。
- [x] ↑N ↓N 合并成同步 chip：24px 高、全圆角、`--muted` 底、10.5px tabular-nums；↑ 用 `--primary`，↓ 用 `--muted-foreground`；两者都为 0 时不渲染。
- [x] chip 点击：ahead > 0 打开未推送菜单；ahead == 0 且 behind > 0 走 `doPull`（保留原有确认与错误处理）。未推送菜单里有待拉取时多显示一行「待拉取 N」。
- [x] chip 是原生按钮，键盘可达，aria-label 走 i18n。
- [x] 新建分支 / 工作流 / 刷新三颗图标裹进浅底容器（`--foreground` 5% 底、`--radius-sm`、1px padding、1px gap，内部按钮 26×26）；设置独立并用 1px 竖线隔开（两侧 4px）。
- [x] `pinnedFlows` 渲染的置顶工作流按钮保留，只按 28px 新高度对齐。
- [x] 标签栏激活 tab 改为卡片底 + 1px 边框 + 顶部 2px `--primary` 边线，未激活保持透明；hover 仍是 `--hover`。
- [x] 动效只保留颜色 / 背景 / 边框过渡（`--dur-fast` + `--ease-out`），不做位移与缩放；hover 规则包在 `@media (hover: hover) and (pointer: fine)`，遵守 `prefers-reduced-motion`。
- [x] 新增文案（切换仓库、同步状态、待拉取 N）中英字典同步，`check-i18n.mjs` 通过。
- [ ] 桌面人工验收：
  - 顶栏 40px、标签栏高度不变，两者左侧内容对齐；六个主题下顶栏不溢出。
  - 「打开」按钮与面包屑都能打开「打开仓库」弹窗；面包屑可 Tab 聚焦，长路径先省略父级。
  - 有未推送时点同步 chip 打开未推送菜单，菜单顶部出现「待拉取 N」；`ahead == 0 && behind > 0` 时点 chip 走 Pull 确认流程。
  - Push 为实心主色，Pull 为描边；两者加载态都显示 Spinner 且禁用。
  - 仓库内三颗图标在浅底容器内，设置单独用竖线隔开；置顶工作流按钮仍在且高度与其他按钮一致。
  - 标签栏激活 tab 为卡片底 + 顶边主色线，未激活透明，hover 为淡色；深色 / Win7 / XP 下边线清楚可见。
  - 系统开启「减少动态效果」后，顶栏与标签栏没有位移或缩放。

## 8. 区块头与空态

- [x] 区块头 30px、左右内边距 8px，整条压 `--section-head-bg`（`--foreground` 4% 叠在画布上）浅底。
- [x] 分隔线统一只用底部 0.5px `--border-soft`：两个区块都可能收起，上下各画一条会在 header 相邻时叠成 1px 实线。
- [x] 标题 12px / 600 / `--foreground`；chevron 11px / `--muted-foreground`；计数胶囊保留（`--muted` 底、10.5px、tabular-nums、padding 0 5px、line-height 15px、`--muted-foreground` 文字）。
- [x] 全部暂存 / 全部取消暂存 / 清除改为 22×22 图标按钮、间距 2px；常驻条件不变（计数 > 0 / hover 区块头 / `focus-within`），隐藏用 opacity，按钮仍可聚焦。
- [x] 空态改为居中「图标 + 文案」：44px 高、gap 6px、图标 14px / 描边 1.6 / opacity .75、文案 11px `--muted-foreground`；已暂存用 `Inbox`、未暂存用 `List`、过滤无匹配用 `Search`。
- [x] 未暂存空态新增 `changes.section.unstagedEmpty`（「没有未暂存的改动」/「No unstaged changes」），中英字典同步。
- [x] 浅底条与空态的切换只过渡 `background-color` / `opacity`（`--dur-fast` + `--ease-out`）；空态进出场取消 ±6px 位移；`focus-within` 不包在 hover 媒体查询里，键盘可达；遵守 `prefers-reduced-motion`。
- [x] `check-contrast.mjs` 新增「区块头浅底条」检查：6 套主题 × 背景/卡片 × 标题/计数文字共 24 项，均 ≥4.5:1。
- [ ] 桌面人工验收：
  - 六套主题下确认 4% 浅底条能看出分区但不脏（catppuccin-latte 与 win7/xp 浅色尤其看）；标题、chevron、计数胶囊与三个图标按钮比例正常。
  - 计数为 0 时操作按钮隐藏，鼠标悬停区块头或 Tab 聚焦时淡入；计数 > 0 时常驻。
  - 空区块显示居中图标 + 文案（已暂存 Inbox / 未暂存 List），过滤无匹配时显示 Search + 文案。
  - 两个区块都收起时，两条 header 之间只有一条 0.5px 分隔线，没有叠成 1px。
  - 字号 14 与 20 下区块头 30px、空态 44px 等比缩放，文字不裁切。
  - 系统开启「减少动态效果」后，空态进出场只有透明度变化，没有上下位移。

## 9. 验收记录

- [x] `pnpm verify`（契约检查、6 套主题对比度、i18n 扫描、`vue-tsc`、全部前端自检、`vite build`）。
- [x] `cargo check --locked`。
- [x] `cargo test --locked --lib`。
- [x] `git diff --check`。
- [ ] 桌面人工验收（真实窗口）：
  - 置顶 2–3 个分支，确认顶部只剩 Pin 锚点 + 胶囊，没有「已置顶」标题与数量。
  - 点不同 chip 切换分支，确认高亮从旧胶囊/树行平滑滑到新锚点，失败回滚时高亮回旧位置。
  - 右键 chip，确认菜单与树行右键一致，可置顶 / 取消置顶；取消最后一个置顶后整条胶囊带收起且下方分组不跳。
  - 键盘 Tab 聚焦 chip，Enter / Space 切换，focus ring 可见。
  - 拖动侧栏到 180px，确认长分支名截断、可悬停看全文、chip 自动换行且不横向溢出。
  - 六套主题（深色 / 浅色 / 跟随系统及强调色）下查看普通项与当前项 chip 的文字与底色。
  - 字号 14 与 20 下确认 chip、图标、圆角比例正常。
  - 系统开启「减少动态效果」后切换分支，确认只有颜色变化，没有滑动与按下缩放。
  - 右栏：确认两个区块头 26px、计数胶囊、chevron 折叠与展开（高度过渡、无跳动）。
  - 右栏：计数为 0 时操作按钮隐藏，hover 区块头或 Tab 聚焦时出现；计数 > 0 时常驻。
  - 右栏：已暂存为空时只有一行「暂无暂存改动」；未暂存文件行显示按状态换的图标、目录段右截断、文件名；hover 出现 +/−。
  - 右栏：平铺视图显示目录段 + 文件名，目录树视图保留目录行与缩进，两者切换不丢选中。
  - 右栏：提交区固定底部，列表长时只有列表滚动；分隔线始终可见。
  - 右栏：身份胶囊显示名字与等宽邮箱，长邮箱省略；点击进入设置 › 用户信息；缺身份 / 与预设不一致时警告行可见。
  - 右栏：推送开关可用鼠标与 Space 切换，`aria-checked` 正确；「⋯」菜单仍能 amend / 撤销。
  - 右栏：有暂存时主按钮实心「提交 N 个文件」；无暂存时描边「没有暂存改动」，点击出现提示而非无响应。
  - 右栏：提交成功后按钮短暂显示「已提交 N 个文件」、分隔线闪一次，600ms 后回原；Ctrl+Enter 提交不闪。
  - 右栏：六套主题下检查按状态换的文件图标、胶囊、开关、提交两态与警告行；字号 20 与窄栏（180px）下不溢出。
  - 系统开启「减少动态效果」后折叠区块、暂存文件、提交，确认只保留颜色与透明度变化。
