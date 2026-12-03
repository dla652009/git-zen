# git-zen 开发任务

状态标记：[ ] 待做 · [x] 完成 · [~] 进行中 · [-] 明确不做

## M31 分支侧栏按已批准的 v4 视觉稿落地（2026-12-03）

**密度与层级**（只动左侧分支区，搜索框 / 视图切换 / 右键菜单 / 折叠 / worktree 标识全部保留）

- [x] 行高收紧：分支行 29px、组行与目录行 30px；用 `--row-h-branch` / `--row-h-group`
      两个 rem 令牌（默认字号 14px 下正好 29/30，字号调到 20px 时一起长）。
- [x] 缩进收紧成一个步长：组内分支行起点 40px（文字 x=48）、目录 24px，每深一层 +10px；
      目录行自带 chevron 12 + gap 4，退够 16px 之后同层目录名与分支名同列（独立验收后修正：
      原 28/20 让同层叶子落在目录名左边、子项只差 2px）；目录字号退到 `text-xs` 次要色，
      一级组与分支同为 `text-sm`（组靠字重 + 图标立层级）。
- [x] 删掉每层一条的垂直引导线（v4 里没有；收紧后与行底色打架）。
- [x] 一级组之间 6px 间隔；组/目录数量只在**折叠**时显示，展开时用 `visibility` 占位保持尺寸稳定。
- [x] 同步提示改为小箭头（↑/↓）+ 右上角 5px 通知点（整体约 26px），去掉胶囊与常驻数字；
      完整方向与数量留在 `title` 与读屏文本里（`components/BranchSyncBadge.vue`）。

**动效**

- [x] 当前分支的底色独立成一层（`.branch-indicator`），只有它滑动，文字与徽章原地；
      行不再自己画选中底色。160ms / `cubic-bezier(.77,0,.175,1)`，`prefers-reduced-motion` 由全局规则压平。
- [x] 鼠标在分支列表里点出的切换，**接受的那一刻**就滑（和乐观加粗同一轮 DOM），
      不等 checkout / refresh；相邻 / 不相邻 / 跨组都走同一条 transform。
      切换期间锁住落位，陈旧刷新不会把高亮拉回旧行；失败回滚直接落回、不播第二次滑动。
      远程独有分支（本地还没有同名分支）延迟到 checkout 成功后的刷新再滑，不留闪烁。
      键盘（命令面板 / Ctrl+B）与程序状态（工作流、打开仓库）直接落位。
      （独立验收后修正：原实现先加粗、等 checkout 成功并重拉仓库状态后才滑，点下去有明显的延迟感。）
- [x] 折叠 / 搜索 / 滚动 / 换仓库不留幽灵底色：折叠期间 rAF 跟量、被折叠容器裁住的行整层隐藏，
      行不渲染时藏起来并忘掉旧坐标。实现与规则见 `composables/useBranchHighlight.ts` + `docs/NOTES.md`。

**验证**：`pnpm verify` 全绿；`useBranchHighlight.test.ts` 用桩元素驱动状态机（无浏览器、可控 pending）
——首帧不滑、键盘不滑、**接受即滑且无需解析 checkout promise**、pending 期间陈旧刷新不拉回、
成功刷新不二次滑、失败回滚直接落回、换仓库忘坐标、pending 中行消失要藏。

## M30 分支名 AI 生成：需求名 → kebab-case 后缀（2026-12-03）

用户需求：两个「新建分支」入口都要能「填一句需求名，让 AI 起个分支名」，但只做可选增强 ——
不填需求名就跟以前一模一样；只有主动点「AI 生成」才发请求。

**范围（两个入口同一块 UI）**

- [x] 工具栏「新建分支」弹窗：在「分支前缀 / 分支名称」下方新增「需求名（可选）+ AI 生成」。
- [x] 工作流执行确认弹窗：每个运行时 `createBranch` 槽（`InputSlot.branch`）各带一个同样的控件；
      写死名字的步骤本来就不产生槽，其它槽（切到/合并某分支）维持原行为。
- [x] 共用组件 `components/AiBranchNameField.vue`：需求名输入 + AI 生成按钮 + 最终分支名预览 + 行内状态。
- [x] 提示词集中在 `src/ai.ts`：`AI_PROMPTS.branchName`（只输出英文小写 kebab-case 后缀，数字可用，
      不超过 40 字符，不带 `feat/` 之类前缀、不带引号/代码块/解释）。

**数据与一致性**

- [x] 业务输入只有需求名（不读 diff、不读分支列表）；`aiComplete` 沿用现有实现，无新增依赖、无 Rust 改动。
- [x] `lib/branchName.ts`：`composeBranchName`（trim + 前缀去重）是**唯一**的拼接实现，弹窗预览、
      工具栏创建、工作流 `createBranch` 步骤三处都调它 —— 看到的名字就是建出来的名字。
- [x] `cleanAiBranchSuffix`：剥离代码块围栏 / 行内反引号 / 成对引号 / 末尾句号 / 多行解释，统一转小写，
      再严格校验 `^[a-z0-9]+(-[a-z0-9]+)*$` 与长度；不合格直接抛错（不做宽容纠错）。
- [x] 新增 `src/lib/branchName.test.ts`（30 条断言，含 11 条拒绝用例），已加进 `tsconfig` exclude 与 `pnpm verify`。

**交互与竞态**

- [x] 只有点「AI 生成」才发请求；生成结果只回填本槽的分支名，需求名草稿保留、可继续手改。
- [x] 每槽各自 `loading`：工作流里多个分支槽互不串扰；有操作进行中（`busy`）时按钮不可点。
- [x] 在途结果失败/成功都要判「期间改过没有」：需求名或分支名被改过一次就丢弃结果（**改回原值也算改过**），
      用改动计数而不是值比较。
- [x] 关弹窗 / 切工作流后旧结果丢弃：组件卸载即作废；工作流槽的 `key` 带上流程 id，
      避免不同流程的同序号槽复用同一实例。
- [x] 未配置 / 已关闭 / 超时 / 网络 / 格式错误：都在行内说明原因并保留草稿，同一个按钮直接重试，不弹错误框。
- [x] 提交仍由既有按钮与 `Enter` 快捷路径触发；需求名输入框吞掉 `Enter`（`.prevent`），不会误触创建或执行。
- [x] 生成中按钮换成 Spinner +「生成中」，宽度写死（`w-22`）—— 状态切换不抖动；
      状态行固定 `min-h-4`，出现/消失不推挤上下内容。

**验证**

- [x] `pnpm verify` 全绿：契约 / 六主题对比度 / `vue-tsc` / 全部前端自检（含新增 branchName）/ `vite build`。
- [x] `git diff --check` 无空白错误。
- [ ] 真实 Tauri 窗口冒烟：需要可配置的 AI 端点（本机无已配置 Key 时可只验未配置分支的行内提示）。

## 全部弹窗布局优化（2026-11-19）

- [x] 共用 `dialog-shell` / `dialog-header` / `dialog-body` / `dialog-footer` 约定落地：纵向 flex、四周屏幕余量、正文主滚动、动作区固定。
- [x] 小表单 / 确认 / 错误、执行与进度 / MR、阅读 / 比较、设置与管理、快速选择、局部模态与菜单、分组管理全部覆盖。
- [x] 三轮独立只读验收提出的缺陷已修（详见 `docs/BUGS.md`）：FileHistory 全屏被标题栏遮挡、MR 生成中按钮文案、页脚挤压主动作、参数标签截断与分支前缀下拉可访问名称、批次进度窗错误文本嵌在折叠按钮内。
- [x] `pnpm verify` 通过：契约 / 六主题对比度 264 项 / vue-tsc / 14 个测试 / 生产构建。
- [x] 真实桌面人工冒烟：见 `docs/design/DIALOG-OPTIMIZATION.md` 的人工清单（短窗口、字号 20、六主题与 Win7/XP 皮肤、Tab 与 IME、危险确认、克隆与更新锁定、进度窗关闭后任务继续）。

## 历史区与分支列表的显示精简（2026-11-19）

- [x] 历史行去掉短 hash（一眼认不出、占宽度），只留作者 + 相对时间；hash 保留在 tooltip 里。
- [x] 分支列表去掉每行重复的 `GitBranch` 图标；当前分支靠加粗 + 选中底色区分（曾试过加主题色圆点，实机认为多余已移除）。
- [x] 相对时间中文化：新增 `src/lib/relDate.ts` 统一处理，覆盖历史、diff 标题与 blame、文件历史、时间线、stash、标签 tooltip 六处。
- [x] 兼容 git 的复合相对格式（`2 years, 6 months ago` → `2 年 6 个月前`）与未来格式（`in the future` → 「未来」）。
- [x] `relFrom` 分档与 git 实测边界对齐，避免同一提交在历史区与 blame 提示里显示不同的月数。
- [x] 新增 `relDate.test.ts`，输入取自真实 git 输出；`pnpm verify` 通过（含 19 个实测边界的两路口径一致性检查）。
- [ ] 真实桌面冒烟：窄窗口下作者名是否被截断过多。

## 分组管理弹窗局部优化

- [x] 弹窗内部布局调整：左侧分组导航；右侧分离“组内仓库 / 添加仓库”；重命名、显示/隐藏、删除操作集中在当前组顶部。
- [x] 仓库名称与路径分两行，保留搜索、当前仓库标记、来源分组、组内仓库拖动与移出操作。
- [x] 固定底部选择数量、跨组移动说明和批量加入按钮；搜索下全选仅修改当前结果，保留其他已选仓库。
- [x] 沿用六套主题 token、复古皮肤、父层分组处理、删除确认与焦点陷阱；新增页签键盘导航、分组方向键排序与操作后焦点归位，不新增依赖。
- [x] `pnpm verify` 与真实组件脚本状态逻辑验证通过。
- [x] 真实桌面人工冒烟：六主题、长组名/路径、分组排序/仓库跨组拖动、空态与批量加入、键盘和窗口缩小。


## M1 骨架

- [x] 技术选型确认（Tauri 2 + Vue 3 + TS）
- [x] 项目骨架：package.json / vite / tsconfig / tauri.conf
- [x] Rust 后端全部 command（git.rs 单文件）
- [x] 前端类型镜像 gitApi.ts
- [x] 文档留存：docs/（DESIGN / NOTES / TASKS）
- [x] pnpm install + cargo check 通过
- [x] vue-tsc 类型检查通过
- [x] graph.test.ts 自检通过
- [x] `pnpm tauri dev` 跑起来，手动冒烟

## M2 核心四件套

- [x] 暂存/取消暂存（单文件 + 全部）
- [x] 提交（Ctrl+Enter 快捷键）
- [x] Push / Pull + ahead/behind 徽标
- [x] 分支列表 / 切换 / 新建
- [x] 泳道历史图（300 条上限）

## M3 打磨

- [x] UI 改版：Tailwind v4 + shadcn-vue 风格组件已落地（Button/Input/Textarea/Badge + lucide 图标）
- [x] 错误 toast 文案美化：humanize 映射（无上游/非快进/认证失败/非仓库/空仓库/冲突/网络）+ 原始 stderr 小字附显
- [x] 正式应用图标：scripts/gen-icon.mjs 生成泳道主题多尺寸 ICO（16-256），可重跑再生成
- [x] 空仓库 / 无上游分支等边界场景提示（随错误映射覆盖；空仓库已有"暂无提交"空态）
- [x] release 构建：`git-zen.exe`（9MB）已产出 ✓；NSIS 安装包被网络阻塞，有网环境重跑 `pnpm tauri build`

## M4 日常可用（已完成）

- [x] **diff 查看**：文件行 hover 出 diff 图标，弹层展示 +/- 行着色；未跟踪文件提示无 diff。后端 `git_diff(repo, path, cached)`
- [x] **checkout 远程分支**：点 origin/x 自动建同名本地跟踪分支（DWIM）
- [x] **历史过滤 + 加载更多**：顶部搜索框按提交信息/作者前端过滤（过滤时隐藏加载按钮）；`--skip` 分页每页 300
- [x] **启动/打开仓库后台 fetch 一次**：静默刷 ahead/behind，失败不打扰
- [x] **rename 显示**：porcelain `old -> new` 拆成删除线+箭头样式

### M4.1 日常可用 - 补充（已完成）

- [x] **commit 级 diff**：点历史行弹窗看整个 commit 的 patch（多文件，文件名分段标题）；后端 `git_show(repo, hash)`，hash 做了十六进制校验
- [x] **分支双击切换**：本地/远程分支都改为双击触发，hover 提示已更新
- [x] **滚动自动加载**：历史区滚到底部距底 60px 自动拉下一页（loading 防抖防重复触发），按钮已移除

### M4.2 日常可用 - 实用内容（已完成）

- [x] **仓库选项卡**：工具栏下方标签行，持久化所有导入过的仓库；单击切换、双击重命名、X 关闭、拖动排序
- [x] **本地分支删除/重命名**：叶子 hover 出 GitMerge/Pencil/Trash2 图标；删除走确认框且用 `-d` 安全删（未合并会拒绝）；重命名行内编辑回车保存
- [x] **分支合并**：非当前分支 hover 合并图标 → 确认框后 `merge --no-edit` 到当前分支；远程分支自动取同名跟踪分支名
- [x] **报错改确认框**：居中卡片展示友好文案 + 可展开的原始 stderr，点「确认」才关，不再自动消失
- [x] **diff 一键展开/收起**：多文件时头部出现两个按钮，操作折叠集合
- [x] **侧边栏拖宽**：两侧把手拖拽调整宽度（左 140-420 / 右 240-520），localStorage 持久化
- [x] **Spinner**：新增 `ui/Spinner.vue`（lucide LoaderCircle + animate-spin），历史区遮罩与 diff 弹窗加载态已换用，后续 loading 统一用它

### M4.3 日常可用 - 实用内容2（已完成）

- [x] **合并当前分支到某分支**：本地非当前分支 hover 出 GitPullRequestArrow 图标；流程=切到目标→merge 当前→成功切回，冲突则停在目标待解决（确认框写明流程）
- [x] **选项卡拖动换库**：改用 vue-draggable-plus（SortableJS），150ms 动画，v-model 自动同步排序；自研鼠标拖拽方案已移除
- [x] **快捷键**：Ctrl+Tab / Ctrl+Shift+Tab 切仓库、Ctrl+1..9 跳第 N 个、F5 刷新；设置弹窗新增「快捷键」页展示全部快捷键（固定绑定，暂不可改）
- [x] **强制删除分支**：确认框带勾选框，勾选后用 `-D` 强删，默认仍 `-d` 安全删
- [x] **diff 一键展/收单按钮**：两个按钮合成一个切换按钮，图标随状态变化

## M5 功能拓展、升级（已完成）

- [x] **设置-用户信息（第一栏）**：名字/邮箱写入当前仓库 git config（`git_get_user`/`git_config_user`），保存时一并写回
- [x] **分支前缀多前缀**：个性化里逗号分隔多个前缀（feat/, fix/…），创建分支弹窗下拉选择
- [x] **分支区模糊搜索**：侧栏输入框改为搜索框，实时过滤本地+远程树（子串匹配，祖先节点自动保留）
- [x] **创建分支独立按钮**：工具栏 GitBranchPlus → 弹窗：前缀下拉 + 分支名，基于当前分支创建并自动切换
- [x] **刷新动画**：刷新中图标 animate-spin，防重复点击
- [x] **选项卡 LRU 缓存**：最多缓存 5 个仓库的 status/log/branches 快照，切回秒开；关闭选项卡即逐出；命中后后台静默刷新轻量数据
- [x] **右键丢弃更改**：未暂存文件右键菜单——已跟踪「丢弃更改」（checkout --）/未跟踪「删除文件」，均二次确认
- [x] **历史区右键菜单**：复制 hash / checkout 该提交（detached HEAD 确认）/ revert（反向提交确认）
- [x] **窗口标题徽标**：有未推送提交时窗口标题显示 `(↑N) git-zen`

## M6 AI 拓展（已完成）

架构前提（先做，后面的功能全靠它）：

### M6.1 基础设施（已完成）

- [x] **tauri-plugin-http 接入**：capabilities 放行 `https://**` 与 `http://**`（兼容本地 Ollama）；
      业务逻辑全部在前端 TS，Rust 零新增 HTTP 代码
- [x] **设置「AI」页**（Bot 图标）：Base URL / API Key / Model 三字段；配了 Key 时保存前用 `/models`
      轻量请求验通，失败不关弹窗展示原因；页面上注明 Key 仅存本机 localStorage
- [x] **通用封装 `src/ai.ts`**：aiComplete() 30s 超时竞态、HTTP 状态→人话映射（401/403/404/429/5xx）、
      clipForAI() 截断 16KB 并标注原文长度；提示词集中在 AI_PROMPTS，功能只许走这里

### M6.2 功能点（已完成，全部只读：仅消费 diff/log 文本，不写工作区）

- [x] **AI 生成提交信息**：提交框右上 Sparkles 按钮（无暂存时禁用），暂存区多文件合并 diff →
      ≤50 字主题+要点正文写入输入框供人工修改后再提交；错误显示在提交框下方
- [x] **AI 解释变更**：DiffViewer 头部 Bot 按钮，对当前文件/commit patch 输出中文要点解读，
      结果面板内嵌弹窗底部（35% 高度上限独立滚动）
- [x] **AI Review 未推送提交**：ahead > 0 时工具栏出现「Review N」按钮；后端新命令
      `git_diff_unpushed`（`@{upstream}..HEAD`）；报告弹窗按【问题/风险/建议】分节输出
- [x] **未配置引导**：三个入口在 aiConfigured() 为 false 时点击 → 自动打开设置并定位到 AI 页

### M6.3 功能优化（已完成）

- [x] **提交信息语言配置**：设置 AI 页新增「提交语言」下拉（中文/English），存 `aiCommitLang`；
      提示词 `AI_PROMPTS.commitMessage.system(lang)` 按语言注入
- [x] **AI 功能开关**：设置 AI 页「功能开关」下拉（开启/关闭，默认开启），存 `aiEnabled`；
      关闭时三个 AI 入口分别提示/引导设置，`aiConfigured()` 一并校验
- [-] ~~流式打字机输出~~（已取消：部分模型/中转不支持 SSE 流式，非流式兼容性最好；
  ai_stream/aiStream 及 reqwest、futures-util 依赖已全部回退，Spinner 非流式方案保留）

## M7 功能拓展

### 7.1（已完成）

- [x] **提交并推送**：提交按钮右侧附加推送按钮（ArrowUpFromLine），一次完成提交+推送；
      复用 git_push 的无上游自动 `-u`，填写了 AI 信息或手写均可
- [x] **远程链接配置 + 打开**：设置-个性化新增「仓库网页链接」（按仓库存 localStorage，留空自动从
      origin URL 推断——支持 git@host:path 与 https 两种形式）；状态栏新增「远程」按钮
      （ExternalLink 图标），点击经 tauri-plugin-opener 在浏览器打开
- [x] **历史视图范围切换**：搜索框左侧下拉「当前分支 / 所有分支」（ui/Select）；
      后端 git_log 加 `--all` 参数；切换走遮罩两段式重载，滚动分页同样生效
- [x] **单文件历史视图**：文件右键 →「查看文件历史」（暂存区/未暂存都支持，rename 取新路径）；
      后端 git_log 加 `--follow -- path`；历史区顶部显示文件 chip（显示短名 + × 退出），
      与视图范围切换互斥（文件历史固定当前分支）

### 7.2（已完成）

- [x] **DiffViewer 双栏改造**：参考 FileHistoryModal 布局——左侧文件列表（短名 + 行数，
      title 显示全路径），右侧只渲染选中文件的 diff；折叠/展开功能随单栏布局退役（双栏下无意义）；
      AI 解释/保存到本地/空态全部保留
- [x] **选中复制 + 行级改动人提示**：diff 内容区加 `select-text`（反制全局 select-none）支持选中复制；
      每行 hover 原生 title 显示改动人信息（commit 模式「修改：作者 · 日期」，工作区文件「路径（模式）」）。
      曾试容器委托组件（LineTooltips），因关闭不可靠/定位错位/复杂度过高回退原生 title——
      diff 逐行场景浏览器原生延迟展示恰好最稳。真正的逐行归属在需求池 blame 视图承接

### 7.3（已完成）

- [x] **DiffViewer 左侧文件列表显示完整路径**：不再只显示短名，列表加宽 w-56→w-64，
      超长截断 + title 兜底全路径
- [x] **合并冲突 diff 展示**：unmerged 文件（UU/AA/DD/AU/UA/DU/UD）双击强制走工作区 diff
      （`git diff --cached` 对未合并路径只输出 `* Unmerged path`，不可用）；lib/patch.ts 解析
      combined diff（`diff --cc` 双状态列，分别是相对 ours/theirs 的增删），冲突标记行
      （<<<<<<< / ======= / >>>>>>>）琥珀色高亮；弹窗头部显示「合并冲突」Badge，
      文件状态图标改 GitMerge；新增 patch.test.ts 自检

### 7.4（已完成）

- [x] **DiffViewer 文件列表可拖宽**：与主界面侧栏同款把手，160-560px，localStorage 持久化（gz.diffListW）
- [x] **diff 长行折行**：原 `whitespace-pre` 不折行，且 flex 布局里 break-word 不影响 min-content
      宽度导致长行溢出容器；改 `whitespace-pre-wrap` + `[overflow-wrap:anywhere]`
      （DiffViewer 与 FileHistoryModal 同步修复）
- [x] **逐行归属（blame）**：新后端命令 `git_blame`（解析 `--porcelain`，sha 的 author/author-time
      元信息只在首块出现、按 sha 缓存）；patch.ts 跟踪 unified hunk 行号（PatchLine.oldLine/newLine）；
      DiffViewer 行级 tip 规则——commit 模式：+ 行归属当前提交作者，context/- 行 blame 父版本
      （`<hash>^`，按旧文件行号查）；文件模式：+ 行=工作区未提交，context 行 blame 工作区。
      按选中的文件段懒加载，失败静默降级为通用提示；合并冲突（combined）无行号跟踪，保持通用提示。
      已知取舍：已暂存 diff 的 context 行按工作区 blame 近似（worktree 有二次编辑时行号可能偏移）

## M8 多仓库效率（已完成）

- [x] **仓库快速切换器（Ctrl+P）**：居中弹窗，按仓库名/路径模糊过滤，最近使用（MRU）排序、
      名称前缀匹配优先；↑↓ 选择、回车打开、Esc 关闭、hover 同步选中；分组名以 Badge 显示；
      busy 时静默忽略（与点选项卡一致）。MRU 记录在 activate/closeTab 维护，启动以当前仓库为种子
- [x] **选项卡分组（书签文件夹模式）**：分组以文件夹常驻标签栏（Folder 图标 + 下载箭头，
      激活仓库在组内时高亮），组内仓库**不占选项卡**，点击文件夹弹出成员下拉（当前仓库带高亮点，
      底部「管理分组…」入口）；管理按钮固定在标签栏最右侧，弹窗内增删改查——新建/重命名/删除分组
      （重名拦截）、展开分组编辑成员（×移出、+添加，展示来源分组），删除分组不关仓库、成员回到标签栏；
      一个仓库只属一个分组。标签栏顺序（文件夹+仓库）持久化于 gz.barOrder，由 syncBar 自愈同步
      （修剪关闭仓库/已删分组条目、追加新仓库/新分组）；barOrder 与渲染 1:1，拖拽排序始终可用；
      Ctrl+Tab / Ctrl+1..9 只在可见仓库间循环/定位（文件夹不占号）；关闭当前仓库优先落到第一个可见
      仓库，全收进分组时落到任一剩余仓库；「关闭其他」不关闭分组内仓库
- [x] **拖拽归组**：仓库 tab 拖到文件夹上松手 = 收进该分组。拖动期间 document.elementFromPoint
      命中检测 + 文件夹高亮（sortable ghost 加 pointer-events:none 防拦截命中）。
      坑：Sortable 默认把文件夹当排序目标，悬停时挤开文件夹、onEnd 里再归组会与库内 model 同步
      竞争夺写坏数组（模板读 item.kind 报 null）→ 修复：onMove 禁止仓库排进文件夹位置
      （悬停不再腾位，落子走库内复位分支），addMember 推迟到 nextTick，syncBar 过滤脏值兜底
- [x] **切换缓存容量可配置**：设置-个性化「性能 → 切换缓存」滑条（1-30，默认 5），
      存 settings.repoCacheSize；调小立即淘汰最旧快照，缓存仍为纯内存不落盘

## M9 实用补全（已完成）

- [x] **提交统计热力图**：设置-用户信息页新增 GitHub 风格 12 个月热力图（列=周、行=周一..周日，
      五档配色随主题 primary，月份/星期标尺 + 图例，超宽横向滚动）。后端 `git_commit_stats`
      （`git log --since --pretty=%ad --date=short`，Rust 侧按天聚合，只回有提交的日期）；
      前端 CommitHeatmap 组件（原生 title tooltip——数百格子不包 Tooltip 组件的既有惯例）；
      空仓库/失败有兜底文案，无仓库时整节隐藏；设置弹窗加宽加高 640x440→880x520 完整容纳
      热力图（窗口过小时 max-w/max-h 回退 95vw/95vh，热力图横向滚动、内容区滚动）；
      **只统计当前提交者**：git_commit_stats 加 author 参数（`--author`，传用户信息页的
      user.email），邮箱边输入边防抖重载（300ms + seq 守卫过期请求）；未配置邮箱时显示
      引导文案（不过滤出全量数据会误导）
- [x] **放弃未推送的提交**：头部 ↑N 徽标可点击（tooltip 说明），确认框明示后果——丢弃 N 个
      未推送提交、重置回上游分支；工作区有未提交改动时一并提示数量（reset --hard 会连带丢弃）；
      注明界面不可撤销、终端 reflog 可找回。后端 `git_reset_unpushed`（`-c alias.reset=reset`
      防别名劫持）；成功后清掉该分支的 AI Review 缓存（未推送的提交已变）
- [x] **amend 追加到上次提交**：提交按钮同一行右侧两个 icon（省纵向空间，Tooltip 说明）——
      「追加到上次提交」：暂存区改动并入上次提交，提交框有内容则同时更新提交信息、
      留空则 `--no-edit` 保留原信息（后端 `git_amend`，`-c alias.commit=commit` 防劫持）。
      确认框按「有上游且 ahead==0 = 上次提交已推送」给出改写历史警告；成功后清空提交框草稿
- [x] **撤销上次提交**：同行的撤销 icon，`reset --soft HEAD~1`（后端
      `git_undo_commit`），全部改动完整回到暂存区、工作区不动；根提交（仅 1 个提交）禁用，
      已推送同样在确认框警告；确认框一并提示「重新推送需强制推送」
- [x] **stash 暂存架**：未暂存区头 Archive 按钮开下拉菜单（懒加载列表）——收纳当前改动
      （可选备注 + 「包含未跟踪文件」勾选，`stash push [-u] -m`）、点记录恢复（apply 保留记录）、
      hover 恢复并删除（pop）/仅删除记录（drop，确认框）；收纳弹窗与菜单在切仓库时自动收起。
      后端 `git_stash_list/push/apply/drop` 四命令（list 用 `%gd%H%ar%gs` 0x1f 分隔解析，
      push 对 git 退出码 0 的 "No local changes to save" 转成明确中文报错）
- [x] **tag 管理（最小集）**：侧栏新增「标签」组（默认收起，行 hover 推送/删除、组头 + 新建），
      历史行右键「新建标签…」可对任意提交打 tag，新建弹窗支持附注信息（填了 = `-a -m` 附注标签，
      留空 = 轻量标签）；后端 `git_tag_list/create/delete/push` 四命令（list 走 for-each-ref，
      `*objectname` 解引用附注标签到真实提交；**for-each-ref 不支持 %x1f 转义，用 tab 分隔**）。
      历史区 refs 徽标剥掉 `tag: ` 前缀并用 muted 配色区分分支；标签列表随 refresh/activate
      一并刷新并纳入 LRU 快照；确认框提示删本地标签不影响远程同名标签
- [x] **从远程克隆仓库**：工具栏「打开」改为弹窗两入口——本地目录（原流程）/ 从远程克隆；
      克隆表单 = 远程 URL + 「选择位置…」目录选择器 + 目录名（从 URL 末段自动推断、可改），
      「克隆并打开」走后端 `git_clone`（cwd 用目标父目录，`--` 防地址被当选项，认证走系统凭据、
      终端密码提示保持禁用即快速失败），成功后自动加入选项卡并打开；错误就地显示在表单内
      （humanize 补「目录已存在」「无法读取远程」「仓库不存在」三条映射），克隆中按钮带 Spinner

## M10 精细暂存与历史检视（已完成）

> 主题：补齐 git 核心操作的零散缺口（.gitignore / cherry-pick / 文件过滤）与 AI 衍生能力。
> M10 做完核心 Git 功能基本齐平，之后里程碑可转向打磨与发布。

### 10.1 精细暂存与提交流

- [-] ~~hunk 级暂存~~（已实现后按用户反馈移除：实际用不到。git_apply_hunks/run_stdin 及
  DiffViewer hunk 按钮已回退；按 hunk 暂存的需求暂时在终端 git add -p 承接）
- [x] **右键「加入 .gitignore」**：未跟踪文件右键 → 追加路径到仓库根 .gitignore（整行已存在
      跳过、文件不存在则创建，后端 `git_ignore_add`），无确认框，成功后刷新文件即从未暂存区消失
- [x] **cherry-pick 单提交**：历史右键「Cherry-pick 到当前分支」（确认框提示空拣选/冲突会失败
      停留）；后端 `git_cherry_pick`（防别名劫持）；humanize 补「改动已在当前分支（空拣选）」映射
- [-] ~~提交信息模板~~（已实现后按用户反馈移除：实际用不到。git_read_commit_template、
  设置字段与预填逻辑已回退）

### 10.2 历史检视与 AI

- [-] ~~任意两提交对比（range diff）~~（已实现后按用户反馈移除：实际用不到。
  git_diff_range、DiffViewer range 模式与对比基准 chip 已回退）
- [x] **历史区按文件路径过滤**：git_log 的 file_path 参数早已支持，文件右键「在历史区按此文件
      过滤」→ 工具栏出现文件 chip（× 退出），watch 两段式重载与视图范围切换共用；
      与搜索框并存、切仓库自动清除
- [x] **AI 生成 Release Notes**：侧栏标签组 Sparkles 入口 → 弹窗选范围（默认「最近标签」=
      `describe --tags --abbrev=0`，可选任意 tag，无 tag 可选全部提交）→ 后端 `git_commits_range`
      取提交清单 → `AI_PROMPTS.releaseNotes` 按新功能/修复/优化分组输出 Markdown，
      复用 Review 弹窗骨架 + 保存到本地；打开即自动生成，可换范围重新生成
- [x] **AI 冲突解读**：冲突文件的 diff 弹窗 Bot 按钮改用 `AI_PROMPTS.conflictExplain`——
      解读 combined diff 双状态列、双方意图与解决方向（只读）

## M11 打磨与手感：UI/UX 细节、交互与体验（已完成）

> 主题：不加新能力，把已有的每个面打磨到"顺手"。四个方向：布局排版、交互手感（键盘/反馈/性能）、
> 阅读细节（diff 与复制）、主题与可及性（含文案精简）。可与 M10 交错排期。

### 11.0 布局与排版走查（已完成）

- [x] **头部按钮重排**：按频率与语义分组、加分隔线——打开（低频，靠左）；右侧 新建分支 / Pull /
      Push / Review ｜ 刷新 / 设置。↑N 徽标点击改为小下拉（AI Review / 放弃未推送提交），
      撤掉独立 Review 按钮：徽标回归"指示 + 汇总入口"，破坏动作藏进菜单且仍有确认框兜底
- [x] **左侧栏交互习惯**：分支双击切换改**单击切换**（对齐 VS Code / GitHub Desktop 惯例，
      当前分支点击无动作）；组头 hover 图标（标签组的 AI/+）迁入右键菜单
- [x] **文件/历史行打开方式**：双击改**单击**打开 diff（hover 图标已 stop 传播不冲突；
      误开成本低 Esc 即关），全应用统一为「单击看内容、右键看操作」
- [x] **三栏与状态栏走查**：左右栏拖宽把手/最小宽度、空态文案位置与措辞、状态栏信息密度、
      提交区复查（M9 已收纳过一轮）

### 11.1 交互手感（已完成）

- [x] **浮层键盘统一**：Esc 关闭一切浮层（右键菜单/stash 菜单/分组下拉/切换器，确认框=取消）；
      确认框打开时焦点落在「取消」键（危险操作的安全默认），Enter 天然触发取消——
      实现取「焦点即取消」而非计划的「Enter 触发主按钮」，破坏操作多一道手动的坎；
      右键菜单项支持 ↑↓ 移动 + 回车执行（ui/ContextMenu 内建，capture 层拦 Esc）
- [x] **共享右键菜单组件 + 左栏操作迁移**：抽 ui/ContextMenu（替换 tab/提交/文件/分组/stash 五处
      手搓 fixed 定位菜单，统一 Esc/键盘/外点关闭，顺带就是浮层键盘统一项的载体）；
      本地分支右键 = 重命名 / 合并到当前 / 合并当前到该 / 删除 / 强制删除 / 复制名称，
      远程分支 = 删除 / 复制名称，标签 = 推送 / 删除 / 复制名称；强制删除做独立菜单项
      （确认框写明后果），替代现有勾选框交互。行主操作（切换分支）保留单击不进菜单；
      **确认框数量不减**——菜单只是换入口，危险操作照旧确认
- [x] **成功反馈 toast**：错误仍是确认框，但成功操作给右下角自动消失的轻提示
      （"已提交 a1b2c3d" / "已暂存 3 个文件"），新 ui/Toast 组件，App.run() 统一触发
- [x] **历史区虚拟滚动**：滚动加载无上限，几千提交时 DOM 行数与徽标爆炸；按 26px 固定行高
      做窗口化渲染（可视区 ± 缓冲行），泳道 SVG 同步偏移。体验债里唯一的性能项
- [x] **侧栏折叠**：左/右栏一键收起（把手双击 + 快捷键），小屏幕给历史区让位，状态持久化
- [x] **空态首屏 + 拖拽打开仓库**：无仓库时展示欢迎页（打开按钮 + 最近仓库列表）；
      文件夹拖进窗口任意位置即打开该仓库（Tauri drag-drop），空态页提示此操作
- [x] **分支快速切换器（Ctrl+B）**：复用 Ctrl+P 弹窗骨架（模糊过滤 + ↑↓ + 回车），分支跳转不再依赖侧栏

### 11.2 阅读细节（已完成）

- [x] **diff 行号栏**：patch.ts 已跟踪 oldLine/newLine，行左侧显示 旧/新 双列行号，便于引用与定位
- [x] **diff 折行开关**：7.4 改为永远折行后加一个 折行/不折行 切换按钮，localStorage 记忆 —— **已于 14.13 移除，回到永远折行**
- [x] **导出 patch**：DiffViewer 头部「导出 .patch」，当前 commit/文件 diff 存盘（复用保存对话框）
- [x] **右键复制补齐**：历史行右键加 复制提交信息/作者/短 hash；文件行右键加 复制路径
- [x] **最近提交信息复用**：提交框为空时出最近 5 条提交信息下拉一键填入 —— **已于 15.3 移除**
- [x] **搜索命中高亮**：历史区过滤时高亮命中关键词（过滤逻辑已有，只差渲染）

### 11.3 主题与可及性（已完成）

- [x] **跟随系统深浅色**：核查发现外观设置早已内置「跟随系统」档（resolvedTheme + prefers-color-scheme 监听），无需改动
- [x] **可及性走查**：头部/选项卡/提交区/diff 弹窗/Stash 图标按钮补 aria-label；:focus-visible
      全局焦点环（Button 去掉 outline-none）；prefers-reduced-motion 全局降动画；浅色主题对比度
      随状态色 token 校准
- [x] **微动效**：弹窗/菜单入场 150ms fade+scale（尊重 reduced-motion），保持克制不上头
- [x] **轻交互反馈**：控件反馈态统一——按钮按压轻微缩放/变暗、行 hover 底色与开关/滑条
      100~150ms 平滑过渡、拖拽 ghost 半透明样式；一律尊重 prefers-reduced-motion
- [x] **收敛过艳的颜色**：状态色与 diff 配色降饱和——emerald/sky/rose/violet/amber-400 系
      在深色底上偏刺眼，收敛为主题 token 并降一档明度与饱和度；浅色主题同步校准，
      语义色对底色对比度过 WCAG AA（4.5:1）

### 11.4 文案精简（已完成）

- [x] **规范**：tooltip/hover 一行、动词开头、只说「动作 + 结果」不说实现细节与后果
      （后果留给确认框讲）；空态必须给出下一步动作；同一动作全应用只用一种说法
- [x] **全量走查**：逐条过 tooltip / 确认框 / 空态 / 右键菜单 / humanize 文案。
      典型改法：拉取远程更新并合并到当前分支 →「拉取并合并远程更新」；
      推送本地提交到远程（无上游时自动建立跟踪）→「推送（无上游自动建立跟踪）」；
      拉取远程并刷新仓库状态（含 fetch，离线时仅刷新本地）→「刷新（含 fetch，离线仅本地）」；
      打开仓库（本地目录 / 从远程克隆）→「打开仓库」；
      分组「x」· N 个仓库 · 点击展开，拖仓库到此处可收进分组 →「x · N 个仓库（拖仓库进来可归组）」


### 11.5 交互复查修复（已完成）

> M11 落地后自查一轮，修掉误触与事件层隐患；清单与用户逐条确认过。

- [x] **IME 组合输入误触**：全局快捷键与 ContextMenu 键盘处理补 `isComposing` 守卫——
      中文输入按 Esc 取候选词不再关弹窗丢输入，按 Enter 确认候选词不再误执行菜单项
- [x] **Esc 通道收敛**：删掉 DiffViewer/SettingsModal 自挂的 window Esc 监听（后者从未清理过），
      diffState/showSettings/fileHistoryModal 收进 closeTopOverlay 分层链——一次 Esc 只关一层，
      FileHistoryModal 此前完全没有 Esc 处理也一并修上
- [x] **分支单击切换加护栏**：工作区有未提交改动时先确认（明示改动数与"git 拒绝时留在原分支"），
      干净时直接切；确认路径不嵌套 run（doSwitch 只做乐观更新+checkout，刷新交给外层 run）
- [x] **文件/历史行回退"单击选中、双击打开"**：单击高亮零代价（bg-primary/10），双击同一行才开
      diff 弹窗；HistoryGraph 与 ChangesPanel 同策略
- [x] **Stash 行单击不再直接 apply**：恢复动作收敛到 hover 图标——RotateCcw=恢复保留记录、
      ArchiveRestore=pop、Trash2=删除记录；行改为非点击态
- [x] **AI 生成/最近信息填入不再静默覆盖草稿**：草稿非空时结果挂起，行内条「覆盖 / 保留原内容」
- [x] **关闭选项卡 toast 提示**（根治方案"关闭保留最近列表"成本高，后议）
- [x] **克隆进行中 Esc 不关表单**（后台完成会自动切仓库，弹窗承担进度与取消入口）
- [x] **右键菜单一步换目标**：遮罩 contextmenu 关闭后按原坐标 elementFromPoint 重派发，
      不再需要先点空白关菜单
- [x] **菜单宽度收敛**（长 subject max-w-[440px] + truncate）；折叠展开箭头补 dblclick.stop

### 观察后推迟

- diff 语法高亮（需选型 + 大 diff 性能风险，单独立项评估）、图片 diff 预览、
  选项卡脏标记（需后台轮询全部仓库）、UI 整体缩放

## M12 工作流：多步 git 操作串联（已完成）

> 主题：把「切分支→拉取→合并→推送→切回」这类固定套路做成可配置的一键执行。
> 定位是**最小工作流引擎**：固定原语 + 顺序执行 + 出错即停，不做条件/循环/变量系统。

### 12.1 引擎（已完成）

- [x] **步骤原语（7 种，全部复用现有命令，零新增 Rust）**：切换分支（固定名 / `$起始分支` /
      运行时输入）、拉取、提交推送（可选 AI 生成信息，复用 M6 提示词；**有改动自动全部暂存**
      （git add . 免解析 rename 路径），干净时**跳过**）、**推送**（规划 6 种不够——发布流程
      在 merge 后需要独立推送，增补第 7 种）、合并（固定名 / `$起始分支`）、新建分支（运行时
      输入 + 可选前缀）、切回起始分支。语义决策：切换目标不存在=报错中止（要建分支就放新建
      原语）；AI 生成失败=步骤中止可重跑，不用固定文本兜底
- [x] **执行语义**：进入时自动记录当前分支为 `$起始分支`；任何一步失败**立即中止**——
      「有冲突停留」由此天然实现（merge 冲突即失败，停在目标分支待解决，后续推送/切回不执行）；
      结尾统一 refresh；执行期间走 busy 锁其它操作
- [x] **执行 UI**：选工作流 → 确认框展示解析后的步骤（`$起始分支` 显示实际分支名、
      运行时输入当场填）→ 进度弹窗逐步打勾、失败标红停住（错误走 humanize）；
      确认框提示「工作区有未提交改动时，pull/merge 可能失败或被带入提交」
- [x] **存储**：`gz.workflows`（localStorage），全局可用；工作流 = 名称 + 有序步骤数组

### 12.2 配置与模板（已完成）

- [x] **工作流管理（设置页）**：设置新增「工作流」导航页承载配置面（首版独立弹窗交互太挤，按反馈重做）——
      宽布局步骤卡（编号徽标 + 类型标签 + 参数行内编辑 + 大号 上移/下移/删除），添加步骤卡随类型出参数，
      删除为两段确认（点一次变「确认删除？」）；工作流状态抽 workflowStore（reactive+持久化，
      App 执行面与设置页管理面共享）；工具栏按钮从 Push 旁挪到工具组（divider 后、刷新前）
- [x] **内置模板**：首次启动种子两个普通工作流（可编辑可删）：
      ①「起新分支」：切 master → 拉取 → 新建分支（运行时输入）
      ②「发布到 dev」：提交推送（AI）→ 切 release/dev → 合并 $起始分支 → 推送 → 切回起始分支
- [x] **入口**：工具栏按钮下拉列出全部工作流，一键执行

### 明确不做

- 条件分支 / 循环 / 变量赋值。引擎级唯一的"智能"就是出错即停与干净时跳过提交，
  再往前一步就是自动化平台，违背「轻」定位

## M13 全面审查修复（已完成）

> 由 4 个并行审查单元（后端 / 前端架构 / UI 交互 / 功能缺口）产出报告，见 [审查报告](review/SUMMARY.md)。
> 本轮只做「最小改动、收益最大」的第一、二批；结构性改造留待单独排期。

### 13.1 正确性与安全（后端）

- [x] `run()` 失败时回退 stdout —— 修掉高频失败路径弹**空白错误框**的问题
- [x] 位置参数统一隔离：`check_positional()` + `--end-of-options`，覆盖 checkout / branch / tag / merge / push / config
      （push 场景 `--` 无效，已单独处理）
- [x] `git_push_force`：`--force-with-lease`，让 amend / 撤销提交的历史改写能闭环
- [x] `git_merge_abort`：冲突态的退出通道
- [x] `git_init`：新项目初始化入口
- [x] `capabilities/default.json` 补 `core:window:allow-set-title` —— 窗口标题此前因 ACL 未授权静默失效

### 13.2 并发与状态（前端）

- [x] `refresh()` / `loadMorePage()` / `execStep()` 补**仓库身份守卫**（快照 + 赋值前比对）
- [x] 工作流执行期锁定仓库，中途切走即中止，避免在错误仓库上 commit/push

### 13.3 交互与可及性

- [x] 组件级 Enter/Esc 统一 IME 守卫（`imeGuard()`，加在 `@keydown` 上）
- [x] 单文件暂存/取消暂存改**常显按钮 + aria-label**（原 hover-only 裸 svg 让键盘与触屏用户无法操作）
- [x] 重命名文件的 path 收敛（暂存/丢弃/diff 三入口此前集体失效）
- [x] 打开仓库先校验再落库（不再产生永久坏选项卡）
- [x] 冲突态横幅 + 「放弃合并」出口；冲突文案不再指向终端
- [x] 图表行补原生 `title`

### 13.4 弹层可及性（19 个模态弹层）

- [x] 新增 `src/lib/focusTrap.ts` 的 `v-trap` 指令（`src/main.ts` 全局注册）：
      打开时移入焦点、Tab/Shift+Tab 在弹层内循环、关闭时焦点归位；**刻意不管 Esc**
      （全局 `closeTopOverlay()` 已有分层关闭链，重复处理会打架）
- [x] 19 个模态弹层补 `v-trap` + `role="dialog"` + `aria-modal="true"` + 可访问名
      （17 个用 `aria-labelledby` 引可见标题、2 个切换器无标题元素故用 `aria-label`）
- [x] 4 个非模态层（`folderDd` / `dragOver` / `stashMenuOpen` / `ContextMenu` 覆盖层）**刻意排除**：
      它们是透明点击层，加陷阱会抢焦点、破坏「点外部关闭」
- [x] `FOCUSABLE_SELECTOR` 补 `summary` —— `<summary>` 默认可聚焦但没有 `tabindex` 属性，
      漏了它会让错误框的「详细信息」键盘不可达（陷阱内只剩「确认」一个元素时 Tab 被永远拦在它身上）

### 13.5 浮层优先级表（拆 App.vue 的第一步）

- [x] 抽出 `src/lib/overlays.ts`：`overlayOrder`（19 层优先级，全项目唯一一处定义）
      + `closeTop(layers)`；`OverlayName` 是由该表推出的联合类型
- [x] `App.vue` 的 `closeTopOverlay()` 从 18 行手写 if 链改为
      `Record<OverlayName, OverlayLayer>` 表 + 一行 `closeTop(overlayLayers)`。
      新增浮层忘了登记会 `error TS2741: Property '…' is missing`，而不是静默失效
- [x] 新增 `src/lib/overlays.test.ts` 自检（已加进 `tsconfig.json` 的 exclude 与 AGENTS.md）：
      逐层单独打开关掉的是它自己、多层同开取最上层、`locked`（克隆进行中）挡住下层不穿透、
      连按 Esc 逐层关到 null、优先级表无重名
- [x] 负向验证：临时删掉 `diff` 一层 → `vue-tsc` 报 `TS2741`（exit=2）；补回 → exit=0
- [x] `App.vue` 拆到只剩编排。已拆出的四块：
      分支树的搜索/远程分组/远程建树三个纯函数 → `branchTree.ts`（配 `branchTree.test.ts`）；
      指针拖拽机 → `composables/useItemDrag.ts`；
      仓库选项卡与分组的**数据层**（repos/groupList/barOrder 三份持久化、标签栏自愈同步、
      `visibleBarOrder` 的隐藏恢复定位、分组增删改、分组命名弹窗草稿）→ `composables/useRepoTabs.ts`，
      配 `useRepoTabs.test.ts`（含「隐藏分组恢复原位」的断言，并做过负向验证：把插入改成追加，测试会红）。
      仓库/分支切换器、AI Review、Release Notes、工作流执行本来就已是组件或 composable，
      留在 App 的只有「谁在什么时候调谁」。
- [x] 未拆的部分有意保留：分组下拉、管理弹窗显隐、拖拽高亮仍在 App —— 它们依赖 `itemDrag`
      实例与 `overlayLayers` 登记，搬走要多绕两层转发，属于为了拆而拆。

### 13.6 清完「已确认但没修」的欠账（第三批）

审查报告里除了第一批（安全/正确性）与第二批（断头路），还留了一批「当时判定该修、但没排上」的项。
这一节把它们逐条清掉。**审查报告本身（[归档](review/SUMMARY.md)）保持原样不改写**，只在这里记录修复。

#### 并发与状态

- [x] 切分支失败后界面停在假分支名（[历史分析](ANALYSIS.md) 真 Bug #1）：`doSwitch` 快照 + catch 回滚 + `throw`
- [x] 历史范围切换与仓库切换竞态（真 Bug #2）：watcher 内快照 `path`，赋值前比对；
      `finally` 里只在 `repo.value === path` 时碰遮罩
- [x] `refresh()` 无互斥：加 `refreshSeq`，只有最新一次刷新允许写状态与 LRU 缓存
- [x] `fetchLog()` 隐式读 `repo.value`（上面两条的共同根因）：改 `fetchLog(skip, path = repo.value)`，调用点全部显式传
- [x] 工作流 `push` 步骤用流程开始时的分支名（本轮新发现）：改现读 `api.status(path)`

#### 健壮性

- [x] 9 处裸 `JSON.parse(localStorage…)` → 新增 `src/lib/safeJson.ts`（+ 自检）；
      `gz.repos` / `gz.groups` / `gz.barOrder` 三处在 setup 期间同步执行，坏数据原本直接白屏
- [x] `settings.ts` 用 `as Settings` 让编译器闭嘴 → 改逐字段类型校验 + 缺省回退，不再读取已废弃历史字段
- [x] 全仓无崩溃兜底 → `src/main.ts` 挂 `errorHandler` + `unhandledrejection` + `error`（只记录，不重复弹 toast）
- [x] AI 请求无法取消、超时只是标志位 → `AbortController` 真取消 + 真超时，
      导出 `abortAi()` / `isAbortError()`；UI 侧用一个 watch 收口（任一 AI 弹层关闭即取消）

#### 交互与可及性

- [x] 关闭仓库选项卡 / 关闭其他：补确认框（判据是「会丢一条持久化记录、重开要再选一次目录」）
- [x] 删除工作流：两段式按钮 → 真确认浮层（初始焦点给「取消」，Esc 自捕获）
- [x] stash pop：补确认浮层
- [x] 侧栏拖宽上限不看窗口宽度 → `maxLeftW()` / `maxRightW()` 按 `innerWidth` 动态收敛；
      `clampSidebars()` 只改 ref 不写回 localStorage（保留用户在大窗口下的偏好）
- [x] 窗口 `focus` / `keydown` 监听从不清理 → `onUnmounted` 里移除并 `endResize()`
- [x] 模板里直接调 `remoteNodes()` → 改 `remoteNodeMap` computed
- [x] `syncBar()` 两次全量 `JSON.stringify` → 改 `sameBar()` 逐项比较
- [x] 对中文无意义的 `uppercase tracking-wider` 全部清掉（对中文不产生任何视觉差异）
- [x] WCAG 2.1 AA 对比度：修 `--muted-foreground` / `--primary` / `--destructive` / `--diff-add-text`
      （light / github-light / catppuccin-latte / one-dark / catppuccin-mocha），
      Badge 半透明底改实心 token 对，泳道连线 `--graph-line` token 化，
      新增 `--btn-danger-*` 让危险按钮与 `--destructive` 文字色解耦，泳道色改用亮度带
- [x] 新增 `scripts/check-contrast.mjs`：改主题时可回归（负向验证过）
- [ ] 「移除分组成员」**刻意不加确认**（决策，非缺陷）：同面板下方一次点击即可加回，
      属完全可逆操作；「危险操作到处确认会让确认失去意义」。只改了 `title` 让可逆性可见

#### 工程化

- [x] `gitApi.ts` ↔ `git.rs` 人工镜像零防护 → 新增 `scripts/check-contract.mjs`
      （双向注册检查 / 同步 command 检查 / struct ↔ interface 字段比对，负向验证 6 组）
- [x] `vite.config.js` 没有 `build` 段 → 补 `manualChunks` 拆包 + `build.target`（按 Tauri 平台注入的
      `TAURI_ENV_PLATFORM` 选 `chrome105` / `safari13`）+ `sourcemap` 说明；
      顺带 `server.watch.ignored: ["**/src-tauri/**"]`
- [x] `package.json` 加 `check:contract` 与 `verify`（契约检查 + 类型检查 + 5 个自检串起来）
- [x] 前端自检脚本从 1 个涨到 5 个，Rust 单测 **12** 个（`cargo test --lib`）

#### 收尾复核（又抓到四条）

把 [审查报告](review/SUMMARY.md) 的 P1/P2 再逐条重读核对时发现的漏项，根因见 `docs/BUGS.md` 同名小节：

- [x] `git_diff_untracked` 的「上限」全在读完之后才生效（`std::fs::read` 整个读进内存）→
      抽 `read_preview()`，只读前 1 MiB 再判二进制/截行；新增单测 `read_preview_caps_bytes_read`
- [x] `git_get_user` 用 `unwrap_or_default()` 把「没配过」和「真失败」一起吞成空串 →
      改 `git config --default ""` + `?` 传播真错误；前端 `SettingsModal.vue` 的静默 catch 补日志；
      新增单测 `git_get_user_distinguishes_unset_from_failure`
- [x] 4 处 `await saveDialog(...)` 写在 `try` 外面（App.vue ×2 / DiffViewer.vue ×2）→
      全部移进 `try`，插件失败不再是一次「点了保存但没反应」的静默 rejection
- [x] `humanize()` 对 non-fast-forward 只给「先 Pull 再 Push」→ 改为按情形分岔并指向
      应用内的「强制推送（--force-with-lease）」，不再与 amend 互相打架
- [x] 全局快捷键不判焦点（`onGlobalKeydown` 只挡 `isComposing`）→ 加 `typing` 判断，
      输入框内只放行 `Esc` / `Ctrl+Tab` / 关掉自己正待着的切换器；`preventDefault()` 挪到确认有事可做之后
- [x] 危险确认框与错误框共用「确认」二字 → `ConfirmState.okText`，11 处危险框把后果写在按钮上，
      错误框改「知道了」
- [x] 分页无任何指示（`loadingMore` / `canLoadMore` 不进模板）→ `HistoryGraph` 增加两个 props，
      列表末尾渲染「正在加载更多…」/「已到底部」
- [x] 6 处组件内联错误直出英文 stderr → `humanize` 搬到 `src/lib/errors.ts`（加一行版 `humanizeMsg`），
      组件统一走它
- [x] 四套反馈机制无明确分工 → 写进 `docs/NOTES.md`「反馈机制的分工」，并把「不加确认也算对」的判据
      （可逆性）落成规则

### 13.7 交互收口（R3 的最后一段）

- [x] AI 输出里的链接会把 WebView 导航走（桌面应用没有后退键，点一下就被困住）→
      `ui/Md.vue` 拦截 `<a>` 点击改走系统浏览器 `openUrl`，只放行 http(s)
- [x] 关掉最后一个仓库时只清了 3 个状态 → 对齐 `activate()` 的完整重置清单
      （tags / canLoadMore / fileHistoryModal / historyFilePath / remoteRaw / remoteLink）
- [x] 错误框只有「确认」一个按钮，网络抖动失败也只能关窗重来 → `run()` 失败时挂 `retryFn`，
      错误框出现「重试」；`showError` 直调处不挂（校验类错误重试没意义）
- [x] `clipForAI()` 按 UTF-16 硬切 16KB，会切在 hunk 中间、可能劈开代理对 →
      退到最近的换行（整段无换行才硬切），并避免切在代理对中间
- [x] `humanize()` 兜底分支不剥 `Error: ` 前缀（用户会看到「Error: 磁盘已满」）→ 统一剥掉

### 明确不做（本轮）

- 拆 `App.vue` 的其余部分（同上）：纯重构、零功能收益，需单独排期并配套回归；
  本轮只先拆了风险最集中的浮层优先级（见 13.5）
- git 调用超时、弹层 `role="dialog"` + focus trap：已完成（见 13.1 / 13.4）
- 弹窗宽度 10 档、字号 8 档的统一尺度：已完成（见 14.1 / 14.4）
- `bg-black/50` 遮罩（19 处）不随主题：已完成，改走 `--scrim`（见 14.1）
- 骨架屏：现有「整块半透明遮罩 + Spinner」在历史区尺寸不变、内容跳变的抖动确实存在，
  但换骨架屏要重做 `HistoryGraph` 的空态分支，收益与风险不成比例；已用分页指示条
  缓解「不知道在不在加载」的核心问题
- `tauri.conf.json` 的 `csp: null`：收紧 CSP 会牵动 Vite dev 的 HMR（ws 与内联脚本），
  而唯一渲染外部文本的 `ui/Md.vue` 已经 `html: false` + `markdown-it` 默认 `validateLink`
  挡掉 `javascript:`/`data:`，本轮改为「链接一律走系统浏览器」后风险面已收窄；
  真要上 CSP 必须能把 `pnpm tauri dev` 跑起来验证，属于需要人工回归的改动
- `-c alias.X=X` 别名劫持防护覆盖不全：实测 `git config alias.log '!echo HIJACKED'` 后
  `git log` 仍走内置实现（`GIT_TRACE=1` 确认），**别名无法影子内置命令**，
  现有覆盖属纵深防御而非必需，不补齐
- `git_commits_range` 的 `from`/`to` 只拦 `-` 开头：rev 语法（`^`、`~`、`..`）是合法用法，
  真正的边界由 git 自己校验，加白名单反而会拦住正常用法
- `humanize()` 漏覆盖 git.rs 自造的中文错误（如「非法的 commit hash」）：那本来就已经是人话，
  再映射一层没有收益
- 4 个 `busy` 守卫缺口（`activate()` / `closeTab()` 可绕过）：刻意保持「仓库切换永远可响应」，
  安全性由 `refresh()` / `loadMorePage()` / 历史 watcher 的**仓库身份守卫 + seq 守卫**保证
  ——守卫加在「写入时」，而不是「入口处」，这样慢操作不会让界面失去响应

## M14 视觉系统：令牌化与现代化

起因：审查发现配色与尺度是「一处一处写出来的」，没有系统 —— 8 档字号（其中 111 处是任意值 px）、
7 档圆角、3 档阴影（24 个弹窗共用一个 `shadow-xl`，等于没有层次）、只有 3 层表面
（浮层与常驻面板同色，弹窗「浮」不起来）、遮罩写死 `bg-black/50` 不随主题、弹窗宽度 8 个写死 px。

**根本问题不是「颜色不好看」，是没有层次。** 一个界面的高级感来自「谁在谁上面」，不是来自色相。

### 14.1 令牌分层（`src/style.css`）

- [x] 表面四层：`--background`（画布）< `--muted`（内嵌区）< `--card`（面板）< `--elevated`（浮层）
- [x] 交互态不占层次：`--hover` / `--active` / `--primary-soft` / `--border-soft` 由 `color-mix()`
      从前景色派生（此前 hover 借用 `bg-muted`，而 `--muted` 是「内嵌区」语义，深色主题下与画布几乎同色）
- [x] 遮罩 `--scrim` 按主题给（深色 62% 黑、浅色 34% 深蓝），不再写死
- [x] 阴影四档 `--elev-1..4`，每档「紧贴投影 + 环境投影」两级并带顶部 1px 高光；
      浅色主题单独把关键色/环境色换成正蓝黑低透明度，否则白底上的黑影会发脏
- [x] 字号 6 档**全部改 rem**，跟随「设置 → 字号」缩放 ——
      此前一半文字用 px 硬写，改字号时只有另一半会变
- [x] 圆角 4 档（3 / 5 / 7 / 10px），按语义分配而非按大小分配
- [x] 时长 3 档 `--dur-fast/base/slow` + `--ease-out` / `--ease-spring` 两条曲线
- [x] 弹窗宽度 4 档 `w-dlg-sm/md/lg/xl`（rem）
- [x] 等宽字体栈自带中文回退（`ui/Md.vue` 原来硬编码 `Consolas`，中文代码块会掉字体）

### 14.2 工具类

- [x] `surface`（弹窗）/ `surface-menu`（菜单、气泡）/ `surface-panel`（卡片）三档浮层表面，
      底 + 描边 + 投影 + 高光一次给全，调用处不再重复写四个类
- [x] `pop-in` 入场动效（`@starting-style`，纯 CSS 无需 JS）；`slide-in-right`；`duration-fast/base/slow`

### 14.3 只往上加一层，不动既有配色

第一版为了让「四层」成立，把各主题画布整体压暗了一档，并把 Catppuccin Mocha / One Dark 的
`background` 与 `card` 对调 —— 用户第一反应是「没之前的背景色好看了」。

改回的做法：**各主题的 `--background` / `--card` / `--muted` 一律保持原值，只新增一个比画布亮的
`--elevated`**。用户唯一看到的差别就是「弹窗比背景亮」。
`--muted` 也不参与层次排名（深色主题里它在卡片之上，浅色主题里在画布之下，两种都对）。

硬约束只剩一条：`--elevated` 必须比它盖住的画布亮。
验收方式：改后与改前的 `style.css` 逐主题逐令牌 diff，**结果里只应出现新增的令牌名，
不能有任何一个既有令牌的值发生变化**。

### 14.4 应用到界面

- [x] 19 个弹窗：`surface rounded-lg p-5` + `pop-in`，宽度归到 4 档，
      标题统一 `text-base font-semibold` + `mb-3`，底部按钮区统一 `mt-5`
- [x] 窗口镶边（header / 选项卡栏 / footer）改 `bg-card`，工作区回落画布色 ——
      这样「激活页签跟内容同色」的连体页签才成立（此前激活页签是 `bg-card` 而背后是画布色，接不上）
- [x] 顶部显示「父目录 › 仓库名」而不是整条路径（完整路径留给 tooltip）
- [x] 空态重做：首屏欢迎页与「这个仓库还没有提交」都配了图标底盘与次级说明
- [x] 刷新 / 加载遮罩加 `backdrop-blur-[2px]`
- [x] `App.vue` 46 处任意值字号清零；`hover:bg-muted` → `hover:bg-hover`；
      所有过渡统一到 `duration-fast`，并给 14 处「有 hover 但颜色硬切」的元素补上过渡

### 14.5 应用到基础组件（`src/components/`）

- [x] 浮层表面：菜单/下拉/气泡 → `surface-menu rounded-sm` + `pop-in`；常驻面板保持 `bg-card` 不加阴影
- [x] 交互态：`hover:bg-muted` → `hover:bg-hover`；`bg-primary/10` → `bg-primary-soft`；补 `transition-colors duration-fast`
- [x] 任意值字号清零；圆角按语义归到 4 档（裸 `rounded` 清零）
- [x] 等宽只给「机器输出」（diff 正文 / hash / 行号 / key chip）——
      **文件路径是 UI 文本，不上等宽**：等宽字形平均字宽比比例字体宽约 19%，
      而文件列表是最窄的版面，上等宽只会少显示三四个字符
- [x] 小标题统一为「比正文更小、更重」：`text-2xs font-semibold tracking-wide text-muted-foreground`
- [x] 弹窗宽度三处漏网补齐（`ChangesPanel` ×2、`SettingsModal` ×1）；
      `SettingsModal` 的 `w-[880px]` 按判断保留（双栏设置页是唯一宽版布局，不为它单开一档）
- [x] `--elev-2` 落地到「整块可点的卡片」的悬停抬起（`hover:shadow-elev-2`）

### 14.6 复核中修掉的三处自埋缺陷

- [x] 弹窗宽度令牌原本写成 rem：默认字号 13px 下 22rem 只有 286px，比原来的 360px 窄两成。
      改回 px（384/448/520/640）——**字号档位是「正文变多大」，弹窗宽度是「一块版面有多宽」，两件事**
- [x] `@theme inline` 尾部残留 `--radius-md: var(--radius)`，把新定义的 `--radius-md: 7px`
      覆盖成 4.875px，整个圆角中档失效。删掉旧 token 与其在 `ui/Md.vue` 的唯一引用
- [x] 「打开仓库」弹窗三张卡片挤在 `grid-cols-2` 里，第三个成孤儿 → 横跨整行（`col-span-2`）；
      顺带把按钮内的 `<div>` 改成 `<span class="block">`（`<button>` 只允许短语内容）
- [x] `ui/Badge.vue` 的 `rounded-xs` 回退 `rounded-full`：**徽标是一颗「药丸」，形状本身就在
      表达「这是个标记」；圆角档位管的是矩形（按钮/卡片/弹窗），不辖制这种独立形状**
- [x] 顶部工具栏统一按钮高度（文字按钮去掉 `size="sm"`）：图标按钮 h-8 而文字按钮 h-7，
      同一行里差 4px，对齐看得很明显

### 14.7 表单控件底色（用户反馈）

用户反馈：「表单的背景色太深了，有点像禁用的颜色」。

根因：输入框 / 文本域 / 下拉沿用 `--background`（画布色）。白色弹窗场景下这没问题，
但深色主题的弹窗底是 `--elevated`，**画布比它暗**，于是输入框成了「比弹窗更黑的洞」——
一个没有边框感（`--border` 对本主题的 `--elevated` 几乎不可见）的暗块，读起来就是禁用态。

修法：新增 `--input-bg`。规则只有一条 —— **不要和它所在的表面拉开明显色差**：
深色主题取比所在表面**亮**一档，浅色主题直接取白。形状交给描边。
`ui/Input.vue` / `ui/Textarea.vue` / `ui/Select.vue` 与设置页的分支前缀输入容器改用它。

- [x] `--input-bg` 六个主题各一个值，`@theme inline` 加 `--color-input-bg` 映射
- [x] **深色取值不是挑好看的，是被对比度定死的**：在所在表面上叠 `--foreground` 的最大比例，
      上限是「输入框里的正文与 placeholder 仍要 ≥4.5:1」。脚本扫出来的最大值是
      dark 4.5% / mocha 8.0% / one-dark 5.0% / github-dark 5.0%
- [x] **浅色主题第一版做反了**：我按「比白弹窗暗一档才看得出是输入框」的思路给了
      light `#efeff0` / latte `#e7e7eb`，比它们原来的画布色（`#fafafa` / `#eff1f5`）**更深**。
      用户截图反馈「还是很深」，采样弹窗底 `#FFFFFF`、输入框 `#E7E7EB` 后确认。
      改为一律 `#ffffff` —— 浅色主题下白底 + 描边就是标准做法，给灰底才会读成「已禁用」
- [x] 顺带把设置页「启用 AI 功能」那行的 `bg-muted/40` 放到 `bg-muted/25`：
      输入框变白之后，它是表单区里唯一还在发灰的块
- [x] `scripts/check-contrast.mjs` 的 `TEXT_PAIRS` 加 `--foreground`/`--input-bg` 与
      `--muted-foreground`/`--input-bg`（182 项 → 196 项），并对新规则做了负向验证
      （把 dark 的输入框调亮到 `#4a4a58` → placeholder 掉到 2.91，脚本 exit 1）

### 14.8 黄褐色太土（用户反馈）

用户指着一个具体的色值：`#a16207`「太丑了，土里土气的，给我换一种」。
这个值当时出现在 `light` / `github-light` / `catppuccin-latte` 三个块里，同一个色值担了两个角色：
`--c-conf`（状态语义色）与 `--badge-warning-bg`（徽标底）。

- [x] **先查它是不是只有审美问题** —— 不是。`--c-conf` 会被当文字渲染
      （侧栏「↓N 落后」计数、分支树同一处），而 `#a16207` 对 catppuccin-latte 的 `--card`
      只有 **4.05:1**，一直没被任何检查覆盖。**顺着一句审美抱怨，翻出一个真实的对比度缺口。**
- [x] `scripts/check-contrast.mjs` 新增第 4 组「状态语义色」（196 项 → **266 项**）：
      `--c-add` / `--c-mod` / `--c-del` / `--c-ren` 只用来给图标上色，走图形阈值 3:1；
      `--c-conf` 会被当文字用，走 4.5:1。负向验证：把 `--c-conf` 改回 `#a16207` →
      `catppuccin-latte | --c-conf | --card | 4.05 | 4.5`，脚本 exit 1
- [x] 第一版换成青铜 `#8f5300` + 金色徽标 `#e5a821` → **被用户第二次否决**：
      「不要大地色系，太土了」。这一版只把一个褐色换成另一个褐色，没意识到问题的结构。
- [x] **找到真正的约束**：`--c-conf` 兼作文字色，所以必须够深（≥4.5:1）；
      而**黄色的深色版必然是橄榄色、橙色的深色版必然是赭石色** —— 那正是大地色系。
      所以「黄/橙」这一族在「不要大地色系」这条约束下**无解**，除非让 `--c-conf` 换色系。
- [x] 做色卡让用户选：`.gz-swatch.mjs` 一次性脚本，**纯 Node 无依赖手写 PNG 编码器**
      （`zlib.deflateSync` + 自写 `crc32` 表 + `IHDR`/`IDAT`/`IEND` chunk + 点阵数字标行号），
      每行依次画「徽标 / `--c-conf` 当文字压在 latte 卡片上 / 冲突标记行 / 纯色块」，
      6 个候选各自先算对比度再画 → **用户选「湖蓝 cyan」**
- [x] 落地湖蓝：`--c-conf: #0b5f77`（对 `--card` 5.92、对 `--background` 6.37）、
      `--badge-warning-bg: #0e7490` + `--badge-warning-fg: #ffffff`（对 5.36）
- [x] 只动浅色主题的这三个值，**深色主题一个字节没碰**（上一次「顺手改配色」已被用户否决过）

### 14.9 徽标从实心药丸改成柔和标签（用户反馈）

用户截了两处：顶栏的 `↑16` 与提交历史里的分支名，说「这种胶囊样式很丑」。两处都是 `ui/Badge.vue`。

- [x] **先分清是「颜色丑」还是「形状丑」** —— 用户说的是「胶囊样式」，形状和颜色都得动。
- [x] 形状：`rounded-full` → `rounded-xs`（尺度表里 chip 那一档）、`px-2` → `px-1.5`。
      **实心药丸读起来像「按钮」，而徽标只是标注，形状该更像一枚标签。**
- [x] 颜色：底色从「饱和实心 + 白字」改成「不透明淡色 tint + 同色系文字」，
      7 套主题 × 4 变体共 **48 个令牌**。深色主题 tint 混入卡片色 24%、浅色主题 19%；
      文字色在同色系里朝黑/朝白走，取刚过 **5.0:1** 的位置（`check-contrast` 的 28 项徽标检查全过）。
- [x] 顶栏 `↑N` 的 hover 从 `hover:bg-primary/30`（会把 chip 底色整个换成紫色）改成
      `hover:ring-1 hover:ring-[var(--badge-info-fg)]/45`（保留底色，只加一圈同色描边）。
- [x] 顺带消掉一个副作用：深色主题的 `--badge-warning-bg` 原是琥珀/赭石 `#a87d2e`，
      正是用户上一轮否定的大地色系 —— 它只因为不在浅色主题里而逃过了那一轮。
      现在跟着 `--c-conf` 一起换成青色系。

### 14.10 提示移出右下角（用户反馈）

用户说「把 app 右下角的提示换个位置，挡着我操作了」。

- [x] 根因不是「提示太靠边」，是**它占着主操作区**：右栏底部依次是提交信息输入框、
      「提交后推送到远程」开关和整宽的「提交」按钮，而 `ui/Toast.vue` 定位在 `right-4 bottom-10`。
      容器虽有 `pointer-events-none`（不吃点击），但**看不见按钮和不能点是一回事**。
- [x] 改到底部居中（`left-1/2 -translate-x-1/2` + `max-w-[420px]` 防长消息横贯全屏）。
      选位依据是把四边都过一遍：左栏底部是标签区、右栏底部是提交区、顶栏和页签栏满是控件，
      **中间列底部是唯一没有常驻控件的区域**。
- [x] 顺带盘了一遍全仓固定定位：26 处里 `Toast.vue` 是**唯一钉在角落**的，其余 25 处都是 `inset-0` 遮罩
      （19 个模态 + 4 个背景层 + 拖拽提示），所以「挡住操作」类问题应当只有这一处。

### 14.11 提交框字号固定 + 字号设置改数字框（用户反馈）

用户说提交信息框的 placeholder「字太大了，不跟随设置里的字体，固定为 14px」，
并要求设置里的字号「改为数字输入框输入，最小 14px」。

- [x] **先确认用户的字号到底是多少** —— 请求有歧义（若当前是 13px，「太大」和「固定 14px」
      就自相矛盾）。从 WebView 的 localStorage（`%LOCALAPPDATA%\com.gitzen.app\EBWebView\
      Default\Local Storage\leveldb`）里读到 `"fontSize":16`，于是 `text-base` = 1rem = 16px，
      14px 确实是**变小**，请求自洽。
- [x] 新增 `--text-fixed: 14px` 令牌（`src/style.css`），**唯一一档不跟随字号的字号**；
      提交信息框用它（`src/components/ChangesPanel.vue`）。
- [x] `src/settings.ts` 新增 `FONT_SIZE_MIN = 14` / `FONT_SIZE_MAX = 17` 与 `clampFontSize()`；
      `DEFAULTS.fontSize` 13 → 14，`load()` 与响应式 watcher 都夹区间（历史值 11-13 会被抬上来）。
- [x] 设置页滑杆 → `<Input type="number" min max step>`，**夹取放在 `change` 而不是 `input`** ——
      边打字边夹会把「1」夹成 14、把「16」打成「146」再夹成 17，根本没法输。
- [x] `clampFontSize` 同时用在 `applySettings()` 上做兜底：手改 localStorage 写进越界值时，
      渲染仍然正常（数字框的 `min`/`max` 只约束箭头，手输照样能提交）。

### 14.12 Diff 面板支持全屏查看（用户需求）

用户提出「diff 框增加一个全屏查看的按钮」。

- [x] `src/components/DiffViewer.vue` 新增 `fullscreen` ref（纯展示状态，关掉弹层即恢复默认尺寸、不持久化），
      header 右侧加一个图标按钮，`Maximize2` / `Minimize2` 随状态互换，带 `aria-pressed` 与跟随状态的 tooltip。
- [x] 尺寸切换走 **`:class` 整组替换**，而不是「静态类 + 动态覆盖类」：
      `fullscreen ? 'h-full w-full' : 'h-[80vh] w-[80vw] rounded-lg'`。
      若写成静态 `rounded-lg` + 动态 `rounded-none`，两个类会同时留在元素上，谁赢由产物 CSS 顺序决定 ——
      这正是 `docs/NOTES.md` 里「`@utility` 定义的类排在核心工具类之后」踩过的那个坑。
- [x] 用 `h-full w-full` 而不是 `h-screen w-screen`：外层遮罩是 `fixed inset-0`，百分比有确定的参照，
      不必依赖 `100vh`（WebView 里 `vh` 与可视区在特定情况下并不一致）。
- [x] **刻意没让 Esc 先退出全屏**：Esc 走全局浮层链（`closeTopOverlay()`）关闭整个弹层，
      这是本应用所有浮层的一致行为。在组件内拦 keydown 会和全局链打架，
      而且焦点不在弹层内时（比如刚点过可选中的 diff 文本）事件根本不经过组件，拦不可靠。
- [x] `pnpm verify` exit 0；clean build（删 `dist` 后）exit 0；产物里 `h-full` / `w-full` / `h-[80vh]` / `w-[80vw]` / `rounded-lg` 均已生成。

### 14.13 移除折行开关（用户反馈）

用户提出「把切换折行的功能给我删掉」。等于回到 7.4 那版「永远折行」的行为。

- [x] 动手前先确认用户的**实际**状态：折行偏好存在 localStorage 的 `gz.diffWrap`，而**只有点过那个按钮才会写入**。
      读 WebView 的 leveldb 取证（键是 UTF-8、值是 `[len][type]` + 字符）得出值是 `"1"` —— 折行是开着的。
      所以做法是「删按钮、保留折行」：用户看到的画面不变。反过来硬编码成不折行，就是替他改掉自己选过的阅读方式。
- [x] `src/components/DiffViewer.vue` 四处清理：`WrapText` import、`wrap` ref 与 `toggleWrap()`、
      header 里的按钮（含 `aria-pressed` 与 tooltip）、`<pre>` 上的条件 `:class`。
- [x] `<pre>` 的条件类收进静态 `class="whitespace-pre-wrap font-mono text-xs leading-5 [overflow-wrap:anywhere]"`。
- [x] `gz.diffWrap` 不再读写（残留在用户机器上不影响任何行为，也不需要清理）。
- [x] `pnpm verify` exit 0；clean build exit 0。

### 14.14 顶栏控件语法统一（用户反馈）

用户发来顶栏截图：「这里的布局有点丑」。逐个控件列出语法后定位到：

顶栏混着**两种控件语法** —— 无边界（打开 / 工作流 / 刷新 / 设置）与实心带框（Pull / Push / 钉住的流程）。
视觉重量全压在中间，读过去是「细细胖胖细细细」；而「打开」和 Pull/Push 都是带标签的按钮却长得不一样。
**根因不是间距或颜色，是同一行里并存两种控件语法。**

- [x] 生成三个方案的对比页（一次性 HTML，无依赖）交付给用户选。用户选**方案 C：统一语法**。
- [x] `src/components/ui/Button.vue` 新增 `quiet` 变体：常态 `text-muted-foreground`、hover 回到前景色。
      **层级用颜色表达而不是用底色**，扁平类控件靠它拉开主次。
- [x] Pull / Push / 钉住的流程**曾试过改 `ghost`（扁平）**，用户反馈「取消扁平化，回复原来的样子」，
      已还原为默认 `secondary`（实心带框）。**带文字标签的按钮保持实心 —— 这条是用户定的。**
- [x] 顶栏的纯图标按钮（新建分支 / 工作流 / 刷新 / 设置）改 `quiet`：**没字的退成 muted、hover 回到前景色**。
- [x] 「新建分支」的位置改了三轮：同步组 → 仓库名一侧 → 移回同步组 → 按用户要求放到「刷新」右边。
      **位置听用户的，`quiet` 变体保留 —— 位置可以商量，语法要统一。**
- [x] 去掉同步组与应用级操作组之间的分隔线，右侧合成一组。
- [x] 只动外观与模板结构，`@click` / `aria-label` / `:disabled` / 图标全部未动。
- [x] `pnpm verify` exit 0（含构建）；产物 CSS 确认 `quiet` 用到的类真的产出。

**留下的规则**：一行工具条里的层级由**有没有文字标签**决定 —— 有字的用实心带框（默认 `secondary`），
没字的用扁平退色（`quiet`）。**两种语法各自统一，整行才读得顺**；不要在同一级里混用。

### 14.15 分支树的层级可见性（用户反馈）

用户发来左栏截图：「层级结构样式看着不太明显，有没有什么好的方案吗，比如说加个缩进？」

诊断：整棵树**只用了一个信号 —— 12px 缩进**。没有引导线、没有形状差异，另外还有两处配套的小毛病：

- 文件夹行 `py-1`、分支行 `py-1.5`，**两种行高交替出现**，扫读时节奏是断的；
- 分支名落在 **36px** 缩进处，左栏默认 208px 宽 —— 四分之一宽度在名字开始之前就没了，长名字更容易被截断。

但比「缩进不够」更根本的是：用户的 4 个「文件夹」（`dla-feature` / `feat` / `rc` / `release`）
**每个只装 1 个分支**，8 行里有 4 行是纯缩进税 —— 它不传达任何分组信息，只是把唯一的孩子往右推。

- [x] 渲染三栏对比图（现状 / 方案 A / 方案 B）交付给用户选。**用户选方案 A（保守）**：加引导线与缩进，
      **不做单子节点压平**（方案 B 会把 `dla-feature/fp1` 串成一行，10 行降 6 行，但用户没选）。
- [x] 缩进步长 **12 → 16px**（`STEP`，模板里三处 `* 12` 全部改走常量）。
- [x] **树整体相对一级栏右移一个步长**（`TREE_BASE = 12 + STEP = 28`）。用户第二轮反馈「红框区域为啥没有缩进？」
      —— 一级栏（`本地`）由 App.vue 用 `px-3` 渲染，树的第一级原先也从 12px 开始，**两者同一条竖线**，
      所以第一级看不出被包含。规则：**chevron 列之间永远相差一个 STEP**。
- [x] 叶子再右移一个 STEP（`LEAF_OFFSET`）去对齐同级文件夹的**文字**（chevron 12 + gap 4 = 16 = STEP）。
- [x] 引导线最上面那条落在 **18**（一级栏 chevron 的中心），不是从半空中开始一截 —— 线因此是「从组标题上长下来」的。
- [x] **每层一条垂直引导线**：深度 `d` 的行画 `d + 1` 条（一级栏一条 + 树内 `d` 条）。
- [x] **两种行高统一**：文件夹行 `py-1` → `py-1.5`（与分支行一致），并给两行同一个**绝对**行高 `1.25rem`。
      文件名比分支名小一档（`text-xs`）**保留** —— 那是层级信号，不该为了齐整把它删掉。
- [x] 引导线是装饰，全部 `aria-hidden="true"`；`pointer-events-none` 保证不吃点击。
- [x] 只改 `src/components/BranchTree.vue`，**不碰 `src/App.vue`**（当时队友正在那儿拆 composable）。
- [x] `pnpm verify` exit 0（含构建）；产物 CSS 确认 `bg-border` / `inset-y-0` / `w-px` / `py-1.5` 真的产出。

**留下的规则**：层级不能只靠缩进 —— **缩进告诉你「更深」，引导线告诉你「属于谁」**。
以及**统一行高要统一绝对值，不能统一倍率**：无单位的 `1.25` 会各自乘自己的字号，13px 与 16px 得到两个高度。

### 14.16 设置页的快捷键清单与实现对齐（用户反馈）

用户指出「设置 → 快捷键」里的内容跟现在的对不上、也不全。查下来确实如此，而且**不符与缺失各占一半**。

根因不是某一条写错，而是**这份清单是手写文案，没有任何东西把它和代码绑在一起** —— 改键位时不会有人
想起来同步它，而它看起来又一直是对的（这也解释了为什么它能同时对两处错、又漏掉五处）。

- [x] 两处**不符**：「双击分支」（分支早已改成**单击**切换，当前分支不响应）；「双击历史行」
      （现在是单击选中、**再点一次**才打开）
- [x] 五处**缺失**：`Ctrl+B` 分支切换器、`Ctrl+Shift+L/R` 折叠左右侧栏、`Ctrl+F` 打开 diff 搜索、
      `Enter`/`Shift+Enter` 跳命中、`Alt+↑/↓` 移动工作流步骤
- [x] 结构从一份平铺列表（8 条）改成五组（`SHORTCUT_GROUPS`）：全局 / 提交 / diff 阅读 / 工作流与设置 / 鼠标
- [x] 补一句现状说明：「光标在输入框里时，全局键让给输入法与文本编辑，只保留 Esc、Ctrl+Tab，
      以及在切换器的搜索框里按 Ctrl+P / Ctrl+B 把它自己关掉」—— 这条不是常识，是 `onGlobalKeydown`
      里真实存在的分支，不写出来用户只能靠试

## M15 工作区操作补全

### 15.1 丢弃暂存区的全部改动（用户需求）

用户提出「需要丢弃掉暂存区所有改动的功能」。此前只能先「全部取消暂存」再「全部丢弃」，
而且中途取消暂存会把新增文件变成未跟踪、反而更难清理。

- [x] **先做真实 git 探针再动手**（5 轮，临时仓库）。结论是三条路里只有一条能用：
      - `git reset --hard HEAD -- <paths>` ❌ `fatal: Cannot do hard reset with paths.`
      - `git restore --source=HEAD --staged --worktree -- <paths>` ✅ 一条命令就够，
        **但空仓库（无 HEAD）报 `fatal: could not resolve HEAD`**；且它不认 `--end-of-options`，认 `--`
      - `reset HEAD -- <paths>` 再 `checkout -- <paths>` ❌ 新增文件在 reset 后变未跟踪，
        `checkout` 对它报 `pathspec ... did not match` 并整体失败
      - **最终采用**：`ls-tree` 把路径分成「在 HEAD 里」和「不在 HEAD 里」，前者 `checkout HEAD --`、
        后者 `git rm`
- [x] 后端 `git_discard_staged(repo, paths, delete_new)`：逐个路径过 `check_repo_path`；
      **单独用 `rev-parse --verify --quiet HEAD` 判有无 HEAD**，而不是靠 `ls-tree` 失败兜底 ——
      后者会把「仓库损坏」也当成「都没提交过」而误删文件。
- [x] `delete_new` 由 UI 让用户勾选：新增文件往往是从未提交过的工作成果，默认**只取消暂存、保留文件**。
- [x] 前端：`ChangesPanel.vue` 的「已暂存」标题行加「丢弃全部」图标按钮；
      **重命名文件要同时传旧名和新名**（`stagedPaths()` 专门处理），只传新名会留下 `D old.txt` 残缺状态。
- [x] 4 个 Rust 单测覆盖：四类改动一起丢 / `delete_new=false` 保留新文件 / 未跟踪文件不受影响 /
      空仓库 / 越界路径拒绝，另有 3 个冲突形态（`UU` / `AA` / `DU`）。

### 15.2 合并冲突的提示与刷新（用户反馈）

用户报「合并代码冲突的时候，不弹出冲突提示，然后 app 界面也不更新，要手动点击刷新按钮才会更新
暂存区的内容」。两个症状其实是**同一个 bug**。

- [x] **确认 bug 真实存在**。根因是 `App.vue` 的 `run()` 只在成功路径 `await refresh()`，
      而 merge 冲突恰好是「命令报错但状态已改变」：`git merge` 冲突时 exit 1 → `git_merge` 返回 Err →
      前端走 catch 只弹错误框、**不刷新** → `status` 停在合并前的快照上。
      **冲突横幅本来就写好了**（`ChangesPanel.vue:340` 的 `conflictFiles`，由 `props.status.files` 驱动），
      只是永远拿不到数据 —— 界面有这个功能，但没人给它数据。
- [x] `run()` 的 catch 里也 `await refresh()`。这条对所有失败操作生效，不只 merge：
      `git pull` 失败但 fetch 已更新远程跟踪分支这类情况同样会留下陈旧界面。
- [x] `askMerge` 把「冲突」与「真失败」分开：冲突是 git 有意停在中途等用户解决，属合并的正常一步，
      不该弹红色错误框 → 刷新后 toast 提示冲突文件数；确实没有未合并文件时才当失败抛出。
      （工作流里的 merge 步骤未受影响：`api.merge` 依旧在冲突时抛错，所以「出错即停」照旧。）
- [x] 冲突判定抽到 `src/lib/conflict.ts`（`ChangesPanel` 与 `App.vue` 共用），
      新增 `src/lib/conflict.test.ts` 守住 7 种未合并状态码（`UU AA DD AU UA DU UD`）。
      **做过负向验证**：故意漏掉「工作区一侧是 U」→ 测试报 `AU 应当判为冲突`；还原后 sha256 一致。
- [x] 后端前提由 `cargo test --lib` 的 `merge_conflict_fails_but_state_changes` 钉住：
      断言「`git_merge` 返回 Err」与「`git_status` 里已出现冲突文件」同时成立。
- [x] **AGENTS.md 硬性规则 4 已改写**：从「任何操作成功后统一重拉」改为
      「任何操作结束后（无论成功还是失败）统一重拉」。

### 15.3 移除「复用最近提交信息」（用户反馈）

用户说「我觉得可以删除：复用最近提交信息 这个功能，完全用不上」。

- [x] `src/components/ChangesPanel.vue`：删掉提交框左上角的 History 按钮、`recentMessages` prop、
      `recentMsgMenu` 与 `recentMsgItems()`、以及那个 `ContextMenu` 选择菜单；
      提交框的 `pl-8`（原本是给按钮让位）一并去掉，`History` 图标 import 也随之删除。
- [x] `src/App.vue:2368` 的 `:recent-messages="[...new Set(commits.slice(0, 8)…)]"` 删除 ——
      这是该 prop 唯一的调用方，删掉后 `App.vue` 也不必在每次刷新时为这个按钮算一遍去重数组。
- [x] **保留 `applyGenerated` / `pendingMsg`（B6 草稿保护）**：那是 AI 生成提交信息在用的路径，
      与本次移除无关，别一起删掉。
- [x] 保留 `ContextMenu` 与 `MenuItem` 的 import：文件右键菜单仍在用。

### 15.4 选项卡点击在操作期间无响应（用户反馈）

用户报「仓库选项卡，有时候点击没有反应」。

- [x] **定位到根因**：`src/App.vue` 的 `switchRepo()` 写的是
      `if (path === repo.value || busy.value) return;` —— **操作进行中（pull/push/fetch/提交/切换分支…）
      点选项卡会被静默丢弃**，连一点视觉反馈都没有。而 Ctrl+Tab / Ctrl+数字 走的是 `activate()` 直连、
      从不检查 busy（代码里三处注释都在说「Ctrl+Tab / Ctrl+数字绕过 busy 检查」）。
      所以这**不是设计如此，是两条路径没对齐**：键盘能切、鼠标不能切。
- [x] 删掉 `switchRepo()` 的 busy 守卫。切仓库是导航不是改动，不该被正在跑的操作挡住。
      「操作期间切走」本来就是这套架构**已经假定会发生**的事 —— 三处仓库身份守卫（`refresh` 的
      `refreshSeq` + path 快照、`fetchLog` 的 path 参数、`loadMorePage` / `activate` 的 seq）
      和 `executeFlow` 的「切走即中止」都是为它写的。
- [x] 顺带修掉这次改动会**更容易踩到**的三处越界（此前只有 Ctrl+Tab 那条路能触发）：
      `ChangesPanel.doCommit` 把仓库与分支在闭包外绑定（原来提交后再读 `props.repo`，
      期间切走就会把改动推到别的仓库）；`App.askMergeInto` 绑定仓库（否则在 A 里 checkout、在 B 里 merge）；
      `App.genReleaseNotes` 绑定仓库（否则把 A 的提交写进 B 的报告）。
      `ChangesPanel.genCommitMsg` 加「生成期间切走就丢弃」守卫。
- [x] `pnpm verify` exit 0；clean build exit 0。（本轮无 Rust 改动，未跑 `cargo test --lib`。）

### 15.5 工作流交互优化：每步独立输入、失败重试、钉住（用户反馈）

用户提「优化工作流模块的交互方式，支持拖拽等，再帮我想想其他的」。动手前先把模块全貌摸了一遍
（数据层 `src/workflow.ts` + `workflowStore.ts`、工具栏入口、管理 UI 在 `SettingsModal.vue` 的
「工作流」页、执行入口在 `App.vue`），再把想到的候选列成问题问用户。用户选择：**不做导入导出 /
不做分享链接 / 不做「执行前预检」**（预检会实打实走一遍 git，又慢又可能改状态）。

**Lead 自己改的（`src/workflow.ts` + `src/App.vue`）**

- [x] `src/workflow.ts` 新增 `pinned?: boolean`，以及 `InputSlot` 与 `flowInputSlots(wf)`：
      把「哪些步骤需要运行时输入」的判定从单个布尔值升级成带标签和占位符的槽位列表。
- [x] **每个需要输入的步骤各占一个输入框**（`wfInputs: Record<步骤下标, string>`）。原来所有步骤
      共用同一个 `wfInput`，「先切到 A、再合并 B」这种流程根本配不出来。
- [x] **工具栏直接显示钉住的工作流**（最多 3 个，走 `pinnedFlows` computed）：常用流程不必每次
      展开下拉再点一次。
- [x] **失败后「从失败处重试」**：`executeFlow(wf, inputs, resume?)` 支持从 `failIndex` 续跑，
      保留已完成步骤的打勾状态。`resume.startBranch` **必须沿用第一次记录的那个** —— 失败的流程
      可能已经切走了分支，重新记录会把「切回起始分支」指到错误的目标上。
- [x] **因切走仓库而中止的不给重试**（`repoChanged` 标记）：起点分支属于另一个仓库，重试没有意义。
- [x] `v-focus` 指令支持值：一个弹层里有多个输入框时只有第一个该自动聚焦。原来每个挂载的输入框
      都调 `.focus()`，最后挂载的那个赢。
- [x] 修掉连带发现的真 Bug：**执行期间点背景关掉进度弹窗，会让循环读到 `wfRun.value === null`
      直接抛错**（`const st = wfRun.value.states[i]!` 在 try 之外），工作流半路崩掉且没有任何提示。
      修法是把「状态」与「弹窗是否可见」拆成两个 ref：`wfRun`（执行期间不清）与 `wfRunOpen`。
      失败时如果弹窗已被关掉会重新打开，让用户看见失败原因。
- [x] `npx vue-tsc --noEmit` exit 0；`pnpm verify` exit 0；clean build exit 0（1889 modules）。

**委派给 fix-components 的（只动 `src/components/SettingsModal.vue`，见共享任务 task-15）**

- [x] 步骤拖拽排序（用项目既有的 vue-draggable-plus，`force-fallback: true`；不用 HTML5 DnD API）
      —— 另补了键盘路径 Alt+↑/↓，并撤掉原来的上移/下移箭头按钮
- [x] 工作流列表拖拽排序；重命名补上了真弹窗（原来的 `wfRename` 是死代码，pencil 点了没反应）
- [x] 步骤参数行内编辑：`ask` 模式补「提示文字」（存 `BranchRef.label` 可选字段）
- [x] 钉住按钮（`Pin` 图标 + `aria-pressed`；已钉满 3 个时其余置灰）
- [x] 添加步骤失败时给出提示（原来点「添加」毫无反应）
- [x] 补上漏做的「复制工作流 / 复制步骤」（Lead 复核委派结果时发现整项没人做，自己补的）
- [x] 附带：步骤卡补类型图标，`merge` / `commitPush` 加危险标记与 tooltip

**复核结论（Lead）**：队友交付方向正确，但**整项漏做了「复制」**；同时**主动上报了一个我们自己的盲区** ——
他中途漏写 `</VueDraggable>` 时 `vue-tsc` 仍 exit 0，只有 `vite build` 才报 `Element is missing end tag`。
已据此把 `vite build` 加进 `pnpm verify`（详见 `docs/NOTES.md` 的「`vue-tsc` 不检查模板结构」）。

### 15.6 分组管理交互补全：拖出/一键移出、右键菜单、反馈（用户反馈）

用户提「分组管理模块我想优化一下交互体验，你有什么想法吗」。先把现状摸了一遍（数据模型
`repos[].group` / `groupList` / `barOrder`、标签栏渲染、下拉浮层、管理弹窗、已有的拖拽归组
`folderUnderPointer`），把发现的问题列成两组选项问用户。用户选择：**做「不对称三件套 + 反馈与线索」，
不动数据模型**（明确不做：管理弹窗的搜索与排序、下拉自动定位当前仓库、文件夹键盘可达、
新建分组时顺带选成员）。

先记下问题（都是读代码确认过的，不是猜的）：

- **拖得进、拖不出**：`onBarEnd` 支持把标签页拖到文件夹上归组，但成员一旦进了组，唯一的出口是
  进管理弹窗展开分组再点 ×；下拉浮层里只有「打开」，没有「移出」。
- 文件夹右键什么都不带（标签页有右键菜单，文件夹没有）。
- 跨组挪动要 4 步（展开 A → 点 × → 展开 B → 在「添加仓库」列表里找）。
- 归组后标签栏上的仓库直接消失，**没有任何提示**，看起来像点坏了。
- 超长分组名会把标签栏挤爆（`{{ item.name }}` 没有截断）。
- 空分组提示写的是「点**右下角**「管理分组」添加仓库」，而那个按钮在**选项卡栏最右侧**。
- 文件夹上不显示成员数（`groupCount` 只用在 title 和管理弹窗里）。

已落地（全部在 `src/App.vue`）：

- [x] **新增通用的指针拖拽** `startItemDrag(e, path, name, hit, commit)`：手写 mousemove/mouseup，
      移动超过 5px 才算拖拽（否则手一抖「点击打开」就变成「拖拽」）。不用 HTML5 DnD（WebView2 里
      不可靠），也不用 Sortable（这两处没有排序语义）。
- [x] **下拉里的成员可拖出**：拖到标签栏空白处 = 移出分组，拖到另一个文件夹 = 换组；拖动期间目标
      文件夹高亮，并有一个跟手的名字标签。
- [x] **下拉里的成员可一键移出**（行尾 hover 出现的 ×，与标签页的关闭 × 同一套显隐方式）。
- [x] **管理弹窗里成员可直接拖到另一个分组**（拖到任意分组区域松手，目标分组整块高亮）。
- [x] **文件夹右键菜单**：重命名… / 管理分组… / 删除分组。
- [x] **归组 / 移出 / 删除分组后给 toast**。toast 放在 `addMember` / `removeMember` 内部而不是各
      调用点，几条入口（拖拽、管理弹窗、下拉）才不会漏。
- [x] 文件夹上显示成员数；分组名超过 140px 截断（`max-w-[140px] truncate`）。
- [x] 修掉指错位置的提示文案。
- [x] `npx vue-tsc --noEmit` exit 0；`pnpm verify` exit 0；clean build exit 0（1889 modules）。

两处判定细节（实现时踩到，详见 `docs/NOTES.md`）：

- 标签栏那边的落点判定**不能用 `elementFromPoint`**：下拉浮层底下压着一层 `fixed inset-0` 的
  背板（职责是接住「点外面关闭」），`elementFromPoint` 只会拿到那层背板。改用元素矩形比较。
- 落点需要**三个**返回值：`null`（没落在任何能放的地方，什么都不做）/ `""`（落在标签栏空白处 =
  移出分组）/ 分组名（换组）。少了 `null` 这一档，「拖到空白处松手」就会变成静默移出分组。

### 15.7 分组管理补全：搜索、拖拽排序、键盘可达、新建时选成员（用户反馈）

15.6 定范围时被划出去的四条，用户随后又都要了：

- [x] **管理弹窗加搜索**：`groupSearch` + `matchRepoSearch`（仓库名或路径，大小写不敏感）+ `mgrCandidates(g)`；
      关弹窗即清空搜索词（`watch(showGroupMgr)`），下次打开是干净的。
- [x] **管理弹窗里分组可拖拽排序**：`VueDraggable v-model="groupList"` + `handle=".mgr-group-handle"`。
      关键在**要写穿到标签栏** —— 只改 `groupList` 不够，`syncBar` 会保留 `barOrder` 里已有的顺序，
      标签栏看不出任何变化。`syncGroupBarOrder(list)` 把 `barOrder` 里的文件夹条目按同一顺序**原地回填**，
      未分组仓库 tab 的位置不动；顺序没变时返回原引用，不触发多余写入。
- [x] **下拉定位当前仓库**：`folderDdEl` + `data-folder-active`，打开后 `nextTick` 里
      `scrollIntoView({ block: "nearest" })`；选中态由只改字色改为 `bg-primary-soft text-primary`。
- [x] **分组文件夹键盘可达**：`tabindex="0"` + `role="button"` + `aria-haspopup="menu"` + `:aria-expanded`，
      `@keydown.enter.prevent` / `@keydown.space.prevent` 走同一条 `toggleFolder`；
      `toggleFolder` 形参放宽为 `MouseEvent | KeyboardEvent`（只用 `ev.currentTarget`，两种事件都能定位）。
- [x] **新建分组时顺带选成员**：`groupPicks` + `toggleGroupPick`，默认一个不选；
      `confirmGroupModal` 先 `createGroup` 再逐个 `addMember`（复用其「移出旧组」语义，不再写一份）。

两处有意为之的取舍：
- 拖拽只能从网格 handle 起拖，整行不可拖 —— 避开卡片内「展开 / 重命名 / 删除」三个按钮抢事件。
- 搜索只过滤「添加仓库」的候选列表，**不过滤组内成员** —— 成员是当前状态，被过滤掉会让人以为仓库丢了。

### 15.8 工作流「新建分支」的前缀改成运行时下拉（用户反馈）

用户原话：工作流的新建分支不需要写分支前缀，在执行工作流填写新建分支名的时候，可以选择个性化里配置的前缀。

- [x] **步骤里的 `prefix` 从「唯一来源」降级为「默认值」**：`InputSlot` 新增 `branch?: { prefix: string }`，
      `flowInputSlots` 给新建分支的槽带上它 —— 界面据此知道这一槽要配一个前缀下拉。
      `workflow.ts` 不 import 设置，候选列表由界面层给（纯逻辑层保持可独立自检）。
- [x] **确认弹窗每槽两件控件**：前缀 `Select`（选项 = 无前缀 + 「个性化 → 分支前缀」）+ 分支名 `Input`。
      占位符跟着选中的前缀走（`slotPlaceholder`），选了 `feat/` 就看到「feat/分支名」。
- [x] **`execStep` 的前缀改从运行时取**：`createBranch` 用弹窗里选的那个，
      「名字已含前缀就不重复加」的守卫保留（完全可能有人直接把全名粘进来）。
- [x] **`defaultBranchPrefix(stepPrefix, configured)` 抽成纯函数并自检**：
      步骤 > 设置第一个 > 无前缀。顺序反了会**悄悄换掉建出来的分支名**，所以钉住它。
- [x] **`parseBranchPrefixes(raw)` 收进 `settings.ts`**：创建分支弹窗、设置里的标签编辑器、
      工作流弹窗原本各写一份 `split(/[,，]/)`，迟早分叉。
- [x] **`prefixes` 为空且步骤也没配前缀时不显示下拉** —— 否则就是一个只有「无前缀」的控件。

一处必须记录的结构改动：这一行原本是 `<label>` **包住**输入框，加了 `Select` 之后必须拆开 ——
`<button>` 也是 labelable 元素，`label` 的关联目标会从输入框变成那个按钮，**点标签文字会误开下拉**。
改成 `<label :for>` + `<input :id>` 显式关联。

## M16 拆分 App.vue

`App.vue` 是状态中枢，M13/M14/M15 的持续改动把它推到了 3500 行以上
（`<script setup>` 2100+、`<template>` 1300+、`<style>` 10），任何改动都要在一个文件里定位。

**架构选择（已与用户确认）：组合式函数 + 显式传依赖**，不用模块级 store。
理由不是洁癖：项目已经把「多窗口展示」判了死刑，判决书正是「状态全是模块级单例」（见「需求池」）。
再堆单例，将来任何「想同时开两份」的念头都会撞同一堵墙。代价是每个 composable 的入参长一点。

分两阶段，**先 script 后 template**：

1. **script → `src/composables/`**：模板不动，行为等价，风险可控。
2. **template → 子组件**：把 `v-if` / `v-model` / `@click` 全改成 props + emits，
   **改错了不是报错而是静默失效**；且 `vue-tsc` 不检查模板结构，只有 `vite build` 能拦住
   缺结束标签那类错。所以这阶段**一轮只拆一块**。

### 16.1 script → composables（进行中）

按耦合度从低到高排，**每抽一个是独立提交 + 一次 `pnpm verify`**。
`App.vue` 起点 3461 行（task-16 交付后），当前 **3326 行**。

- [x] `src/composables/useSidebarResize.ts` 侧栏拖宽 + 持久化（只依赖 window / localStorage）
- [x] `src/composables/useRepoCache.ts` 仓库数据 LRU 缓存（只依赖 `settings.repoCacheSize`；
      另导出 `cachePeek` / `cacheDrop`，前者给刷新流程做不触碰 LRU 顺序的读）
- [x] **接线上述两个**（提交 `b50c43c`，净减 56 行）
- [x] `src/composables/useSwitcher.ts`：Ctrl+P 仓库切换器 + Ctrl+B 分支切换器（提交 `937e5b1`，净减 79 行）
- [x] `useWorkflowRun.ts` / `useAiPanel.ts` / `useRepoSession.ts` —— **task-17** 交付完毕（提交 `7c94a67` 为最后一支）
- [x] **两个共用机制的抽取（16.2 的前置条件）**：`v-focus` → `src/lib/focus.ts` + `main.ts` 全局注册；
      `imeGuard` → `src/lib/imeGuard.ts`。两者原本都是 `App.vue` 的**局部**定义 ——
      浮层一旦拆成子组件，「局部指令只在定义它的那个组件模板里有效」会让 `v-focus` **静默失效**
      （不报错、只是不聚焦），而 IME 守卫各自带一份迟早漂移（漏一处就是「组词期间回车把弹窗提交了」）

**每抽一个都要重跑 `pnpm verify`**，其中 `vite build` 那一步不可省：`vue-tsc` 不检查模板结构，
只有构建能拦住缺结束标签这类错（见 NOTES.md）。

### 16.2 template → 子组件（批 1-9 完成）

底稿行号每批都在变，**派活时一律给 `<!-- 注释 -->` 锚点让队友自己重新定位**，不要沿用上批的行号。
`src/App.vue` 从 16.2 起步的 2931 行降到 **2808 行**（批 1-4 之后）；
批 6 抽完后 **3659 行**，批 8（选项卡栏）抽完 **3462 行**（较批 4 的增长来自同期 M17/M19 新功能），
收尾批（分组下拉）抽完当前 **3420 行**。

- [x] 批 1：`CreateBranchDialog` / `CreateTagDialog` / `TabRenameDialog` / `BranchRenameDialog`（提交 `b16cf35`）
- [x] 批 2：`ErrorDialog` / `ConfirmDialog` / `GroupNameDialog`（提交 `e2d34ee`）
- [x] 批 3：`AiReviewDialog` / `ReleaseNotesDialog`（提交 `fce116b`）
- [x] 批 4：`RepoSwitcher` / `BranchSwitcher`（提交 `794d424`）
- [x] 批 5：工作流确认 + 执行进度两弹窗（提交 `d17a50a`）
- [x] 批 6：`OpenRepoDialog`（打开仓库）（本次工作区改动，未提交，待复核）
- [x] 批 7：`GroupManagerModal`（分组管理弹窗）（本次工作区改动，未提交，待复核）。
      分组顺序仍留 App（`gz.groups` / `syncBar`），子组件用 `v-model:group-list` 桥接；
      拖拽机（`startItemDrag` / `mgrGroupAtPoint` / `dropItem`）留 App，成员行只 emit 原始参数
- [x] 批 9（收尾）：`FolderDropdown`（分组下拉 / 文件夹成员浮层）（本次工作区改动，未提交，待复核；`pnpm verify` 通过）。
      `folderDd` 仍是 App 的 overlay 状态（`overlayLayers.folderDd` 不动），子组件用 `:dd` + `@close` / `@close-force`
      桥接两种关闭语义（左键背板走 `closeFolderDd` 的拖拽守卫，右键直接置 null）；成员列表由子组件按
      `repos + dd.group` 自算；拖拽机（`startItemDrag` / `folderAtPoint` / `dropItem`）留 App，成员行只 emit
      原始参数；打开后 `scrollIntoView` 当前仓库的逻辑随 `[data-folder-active]` 一起搬进子组件（`watch(dd)` + `nextTick`）
- [x] 批 8：`RepoBar`（选项卡栏，含分组文件夹）（本次工作区改动，未提交，待复核；`pnpm verify` 通过）。
      `barOrder` 用 `v-model:bar-order` 桥接（持久化仍由 App 的 deep watch 负责）；
      `groupCount` / `isGroupActive` / `folderHighlighted` 走函数 prop；`@move` 也走函数 prop
      （`@move="(evt) => props.onBarMove(evt)"`），返回值直达 Sortable，保留「悬停文件夹时禁止换位」的守卫；
      拖拽命中判定（`onBarStart` / `onBarEnd` / `dragPointer` / `dragOverGroup`）留 App
- [-] 主棚三栏外壳：明确不做。三栏本身已经是 `BranchTree` / `HistoryGraph` / `ChangesPanel` 三个组件，
      剩下的只是外层 flex 容器与两侧拖宽把手；抽成壳组件要把侧栏宽度、折叠状态、把手指针事件、
      快捷键全部当 props 传进去，多一层转发换不到单一来源，属于「为了拆而拆」。

**每批的硬约束（三批下来没变过）**：`overlayLayers` / `overlayOrder` / `closeTopOverlay` / `onGlobalKeydown`
一个字节不动（AGENTS.md 硬性规则 6，Esc 分层关闭靠它）；open 状态与回调逻辑留在 App，子组件只收 props + emit；
`v-trap`、`role` / `aria-*`、`id`、class、文案、disabled 条件逐字保留；IME 守卫跟着键盘事件走（模板里没有
`@keydown.*` 就不带）；**只改不提交**，由 Lead 逐行对照原文复核 diff 后统一提交。

**目录约定**：`src/composables/` 放「有状态、依赖 Vue 响应式、返回 ref 或函数」的模块；
`src/lib/` 保持「无状态纯函数」（`focusTrap.ts` 是指令，属历史遗留的例外）。

## M17 diff 阅读体验

### 17.1 文件变更历史的 diff 补全屏（用户反馈，bug）

全屏是 14.12 加的功能，但它只加进了 `src/components/DiffViewer.vue`；
`src/components/FileHistoryModal.vue` 里那第二个 diff 面一直没有 —— **同一个功能在两个组件里各写一遍，
就只会改一处**。用户直接指出了这一处。

- [x] `FileHistoryModal.vue` 补全屏按钮（`Maximize2` / `Minimize2`，带 `aria-pressed` 与动态 `aria-label`；
      两者之间 `h-full w-full` ↔ `h-[80vh] w-[85vw] rounded-lg` 整组切换，**圆角跟着一起切**）
- [x] 顺手补上它的关闭按钮缺失的 `aria-label="关闭"` —— 图标按钮没有可访问名，而 `DiffViewer` 那侧本来是有的
- [x] 修掉一处**「同一功能两处实现」真实产生的行为分叉**：`FileHistoryModal` 的滚动 watcher 只盯 `cur`，
      而 `cur` 初值就是 0、`watch(q)` 在第一个字符进来时又把它设回 0 → `Object.is` 比较后不触发 →
      **高亮已经跳到第 1 个命中，视图却停在顶部，回车会「先到第 2 个」**；`DiffViewer` 那侧写的是
      `watch([found, cur])`（`found` 是 computed，查询一变引用就变）所以没这个问题。已对齐。
      这处分叉由队友复核时点出，正是下面那条待办想消灭的东西
- [x] **两套实现已收口**：`useDiffSearch` 与 `DiffSearchBar.vue` 早已抽出（本条描述已过时）。这次再补上
      剩下真正逐字重复的两块 —— `DiffLineText.vue`（命中高亮的两档底色）与 `DiffDialogActions.vue`
      （搜索 / 全屏 / 关闭三个按钮的 Tooltip、aria-label、aria-pressed、图标切换）。留 `before-search`
      与 `before-close` 两个插槽，两侧各自特有的按钮（列表折叠、目录树切换、导出 patch、AI 入口）按原顺序摆。
      动因是这处重复真的漏过一次：FileHistoryModal 的关闭按钮少了 `aria-label`，DiffViewer 那侧有，
      界面上看不出差别，只有读屏和自动检查能发现。

### 17.2 所有 diff 弹窗支持搜索（用户需求，feature）

- [x] 新增 `src/lib/diffSearch.ts`：`buildSegments(text, query)` 把 patch 行切成「命中 / 非命中」片段。
      **纯计算、不碰 DOM 也不持有状态**，所以两个弹窗的高亮行为必然一致。已配 `src/lib/diffSearch.test.ts`，
      并登记进 `package.json` 的 `verify` 与 `tsconfig.json` 的 `exclude`（提交 `ea49d09`）
- [x] `DiffViewer.vue` 接入：header 搜索按钮 + `Ctrl+F`（监听在 `window` 上，但焦点不在本弹窗内就不抢），
      `Enter` / `Shift+Enter` 跳转、`当前/总数` 计数、逐个高亮（当前命中加重底色）、无匹配提示；
      左侧文件列表显示各文件命中数
- [x] 命中跨文件连续编号：跳转时自动切到命中所在的那个文件，`Enter` 才是一条完整的走查路径；
      反过来手动点左列表时把游标挪到该文件的首个命中（否则计数停在一个文件、高亮在另一个）
- [x] 查询为空时 `segments` 返回 `null`，模板走回 `{{ l.text }}` 的纯文本渲染 ——
      搜索是偶尔才用的功能，不该让不搜的时候为每一行白建片段数组
- [x] 命中定位用 `data-hit` + `scrollIntoView({ block: "center" })`，**不手算行高**：
      diff 行开着 `whitespace-pre-wrap`，一行可能折成多行，行高常量一定会错
- [x] `FileHistoryModal.vue` 同款全屏 + 搜索（`fix-components` 交付，116 → 236 行）
- [x] **关搜索后把焦点交还给搜索开关**：输入框随 `v-if` 卸载时浏览器会把焦点丢回 `body`，
      而 `v-trap` 的 Tab 循环是绑在弹层容器上的（`focusTrap.ts` 的 `el.addEventListener`）——
      焦点一旦离开容器，那个「拉回来」分支就收不到事件，下一次 Tab 直接穿透到弹层背后
- [x] **`Ctrl+F` 判归属时要放行 `document.body`**：点过 diff 文本（`select-text`）之后焦点会落回 `body`，
      原先的 `!rootEl.contains(act)` 会把它当成「别处在用」而静默失效 —— 而这个组件挂载期间，
      它自己就是打开着的那个弹窗

**取舍**：搜索栏不常驻，由按钮或 `Ctrl+F` 开关 —— 常驻会白占约 36px 高，而它绝大多数时间是关着的。
**没做成「首次输入就滚过去」的问题**：不存在。`watch([found, cur])` 同时盯着 `found`，
而 `found` 每次查询变化都是新对象，所以第一次输入就会滚（用 Vue 响应式单独跑探针确认过：
打开搜索 `cur=-1` → 敲第一个字符 `cur=0` 且滚动回调触发 1 次）。

## M18 变更列表的目录层级（用户需求）

未暂存 / 已暂存两个列表此前都是**平铺的**：改动一多，路径前缀把每一行都撑开，
真正要看的文件名被挤到 `truncate` 后面（50 个文件里 49 行共享同一个前缀）。
用户提出「像项目目录一样有层级、可展开收起」。**真正的收益不是好看，是能把与本次改动无关的
目录整块收起来** —— 变更列表是有噪声的清单，树让「噪声」变成一次点击就能消失的东西。

- [x] 新增 `src/lib/fileTree.ts`（纯函数，不碰 DOM、不持有状态）：
      `buildFileRows(items, pathOf, { collapsed, filter })` 把一批「有路径的东西」折成 `FileRow<T>[]`
      （目录行 + 文件行，各自带 `key` / `depth` / `label`），`tailName(path)` 取路径末段。
      已配 `src/lib/fileTree.test.ts`，并登记进 `package.json` 的 `verify` 与 `tsconfig.json` 的 `exclude`
- [x] 目录行有自己的折叠箭头、子项计数，折叠状态与分支树同构（`Set<string>`），
      **键用所选区的完整路径**所以两个区互不干扰
- [x] 过滤框（用户点名要的）：**匹配时把命中路径上的目录自动展开** ——
      过滤与折叠是两套状态，不显式协调就会出现「搜到了但看不见」
- [x] 目录行也能暂存 / 取消暂存该目录下的全部文件（用户点名要的）：
      与单文件复用同一个 `stage` / `unstage` 入口，`paths` 是目录下所有文件的路径列表
- [x] 重命名文件（`R  old -> new`）展示新名，与 diff / 暂存路径的既有约定一致
- [x] 顺手修掉一个真实缺陷：两个计数徽标 `<Badge>` 一直没有 import（见 `docs/BUGS.md`）
- [x] 目录树 / 平铺**可切换**（用户反馈）：偏好存在 `settings.changeView`（跨重启保留），
      按钮在过滤框右侧；图标画的是「切过去会变成什么」而不是当前是什么，配 tooltip 读才没有歧义。
      平铺模式的 `key` 与树模式**完全一致**，所以来回切时选中项不会丢（`docs/NOTES.md` 有同名条目）。
      默认**平铺**（用户反馈）：树是可选增强，默认保持大家熟悉的样子。默认值只写在
      `DEFAULTS.changeView`，`load()` 的回退也指向它 —— 在那里写死会让改默认值悄悄不生效
- [x] **diff 弹窗左侧的文件列表也支持切换**（用户反馈）。为此把 `buildFileRows` 改成泛型：
      元素由调用方给 `pathOf` 说明「路径从哪来」，同一套层级逻辑于是同时服务
      `StatusFile[]`（变更列表）与 `PatchSection[]`（diff 弹窗）—— 两边对「文件列表」的期待
      是一样的，第二份实现迟早会分叉。section 用 `"d"`，与 `"s"` / `"u"` 的折叠状态互不影响。
      偏好**共用** `settings.changeView`；只有一个文件时按钮不出现（没有层级可省）
- [ ] 目录树只在变更列表里；`FileHistoryModal` 与提交详情不受影响（本轮范围如此）

**取舍**：默认**全展开**而不是全折叠 —— 折叠是为了收掉不关心的，而第一眼还没看，无从判断谁不关心。

## M19 日常实用补全（用户需求）

用户提出「想不出还能加什么功能了」，于是先做一次实况审计再提建议：后端
`#[tauri::command]` **49 个**、`gitApi.ts` **49 个 invoke**、前端**无一个死命令**。
结论是**缺的不是 git 能力，而是已有能力之间还差几条使用路径** ——
所以本轮不铺功能面，只补「每天都会碰到、但现在只能绕过去」的地方。

- [x] **19.1 推送前预览**：`Push` 是日常操作里唯一「做了就收不回」的一个（普通 push 无撤销），
      却偏偏是工具栏上唯一不看一眼就发出去的按钮（只有强推才有确认框）。
      点推送先列出「这次推哪几条提交 + 增删行数」再推。
      复用已有的 `git_commits_range`（`@{upstream}` 做上下界）与 `git_diff_unpushed`，**零新命令**
- [x] 只在**真会说点什么**的时候拦：有上游且 `ahead === 0` 直接推 —— 给「没内容可推」弹框
      只会把用户训练成闭眼点确认，那种确认框等于没有。**无上游**（首次推送、会在 origin 上
      新建分支并建立跟踪）反而必拦，那是误操作代价最大的一种
- [x] 确认框不再等于「危险」：`ConfirmState` 新增 `okVariant`（默认 `destructive`，向后兼容）、
      `details`（结构化清单）、`note`（一行补充）、`action`（透传给 `run()` 的动作名 ——
      不给它的话，推送成功后「清掉该分支 AI Review 缓存」这个副作用会静默失效）
- [x] 增删行数直接数 diff 文本里的 `+` / `-` 行（排除 `+++` / `---` 文件头），
      且只在 `ahead ≤ 20` 时数：提交一多整段 diff 可能很大，为一行统计拉几兆不值
- [x] 预览期间切了仓库就丢弃，不再弹「要不要推上一个仓库」
- [x] 增删行数渲染成彩色小胶囊（`ConfirmDialog` 新增 `stats`，别拼进 `body` 字符串）：
      用 `--diff-add-bg`+`--diff-add-text` 这组而不是 `--c-add`/`--c-del` —— 后者是**图标色**
      （门槛 3:1），直接当文字在 catppuccin-latte 只有 4.18、one-dark 的 `--c-del` 更低到 3.73，
      而 diff 那组本来就是按文字阈值 4.5 入的门（见 `check-contrast.mjs` 的文字对）
- [x] 可关：`settings.pushPreview`（**缺省 true**，老用户 localStorage 里没这个键也不该少掉预览），
      开关在 设置 › 个性化 › 交互。**「不再询问」式的关法必须留后路**，所以给的是设置项而不是
      弹框里的一次性勾选
- [x] **19.2 reflog 时间线（后悔药）**：应用里有 6 个破坏性出口（丢弃全部改动 / 丢弃暂存 /
      硬重置回上游 / 强推 / 撤销提交 / 放弃合并），每个都有确认框 —— 但确认框只防「点错」，
      防不了「点对了但想错了」。补 `git reflog` 列表 + 回到某一步
- [x] **19.3 冲突的「下一步」引导**：现在冲突后唯一的出口是「放弃合并」（`ChangesPanel.vue` 的
      注释自己写着「这是唯一会把用户踢出应用的高频场景」）。补「未解决 / 已解决」状态与完成合并
- [x] **19.4 多选提交 + 批量操作**：批量 cherry-pick / revert / 压成一条 / 导出 patch / 比较 `A..B`。
      「压成一条」（soft reset + commit）是**interactive rebase 的替代品** —— 覆盖 80% 的整理需求，
      风险低一个量级
      - 批 1（已完成）：Ctrl/Cmd 切换多选、Shift 按 shown 顺序范围选、Esc 清空；底部 sticky 操作条；
        批量 cherry-pick（旧→新）/ revert（新→旧）顺序执行、遇错即停；压成一条走
        `git_squash_range(base_hash, message)`（base = 最早选中项的 `parents[0]`）。
        「连续」按 `props.commits` 真实顺序判定——过滤隐藏了中间提交也算断开，
        否则 soft reset 会把没选中的提交一并压掉
      - 批 2（已完成）：操作条新增「导出 patch」「比较 A..B」。
        导出走 `git_diff_range(base, head)`，base 判定与压条一致（区间内全部选中），
        但放宽到选中 1 个即可；`compareRange` 要求恰好 2 个，a 取更早的提交。
        `RangeDiffDialog` 自己并行拉 diff + 提交清单，diff 用 `lib/patch.ts` 的
        `patchSections` 简化渲染（不嵌 DiffViewer），支持全屏；overlayOrder 新增 `rangeDiff`
- [x] **19.5 全部仓库总览**：`fetchAll` 这个名字有误导性，它其实是「fetch 一个仓库的全部 remote」。
      多仓库只能逐个 tab 点，补一屏总览（落后/领先/脏工作区）+ 全部拉取
- [x] **19.6 重置到干净状态**：「丢弃暂存」「丢弃某个文件的更改」都是按文件来的，缺整体那一下 ——
      想把工作区清成刚 clone 的样子只能一个一个点。补 `git_reset_clean`：
      `reset --hard HEAD` + `clean -fd`，并且先放弃进行中的合并/拣选/撤销/变基（用户拍板：自动放弃）
      - 刻意**不带 `-x`**：`.gitignore` 忽略的（node_modules / target / dist）不动 —— 删了要重装重编，
        那不叫「代码脏」。用户也明确选了这个范围，而不是「零残留」
      - 不预先 stash（用户明确要「直接销毁」），所以确认框必须写清「不可找回」
      - 空仓库没有 HEAD：先 `rev-parse --verify -q HEAD` 探一下，再 `read-tree --empty` 清空索引
        （否则已暂存的文件既回不到 HEAD、也不会被 clean 收走，却报告「丢弃了 N 个改动」）
      - **rebase 的中间态不会因为 `reset --hard` 消失**，必须显式 abort；`detect_op` 还要认
        `rebase-apply/`（`rebase --apply` 与 `git am` 共用，靠 `rebase-apply/applying` 区分该用
        `am --abort` 还是 `rebase --abort`，后者对 am 会直接拒绝）
      - abort 被 git 拒绝（冲突 add 后又改文件 → `MM`）不致命：先 reset 再**重试一次** abort，
        最后复查 `detect_op`，还在才报错 —— 中间态没退出却报成功，比报错更危险
      - 计数带 `-uall`（否则 `status.showUntrackedFiles=no` 时会谎报「本来就是干净的」）
      - **clean 先于 reset**：`reset --hard` 会先把已跟踪的 `.gitignore` 还原成 HEAD 版本，
        顺序反了就删掉用户本地刚加规则保护的目录；HEAD 版本规则并进 `clean -e` 兜住这条
      - 子模块逐个子模块单独推规则（顶层 `-e` 不进 submodule，否则子模块自己的 `.gitignore`
        被删时会连带删掉它的 node_modules）；子目录规则不含斜杠时补 `**/` 才是 gitignore 的
        「任意深度」语义，否则深层目录会被误删；**以 `/` 开头的是锚定规则，不能补 `**/`**
        （否则深层同名目录被过度保护，reset 还原规则后永远清不掉）；子模块路径含空格时
        必须整段切，按空白分词只会拿到第一段
      - clean 失败（文件被占用）不中止整轮：已跟踪改动照丢，原因走 `note` 字段如实上报
      - **`clean` 固定带 `-e .gitignore`**：未提交的 `.gitignore` 本身是未跟踪文件，删掉它等于
        删掉保护规则 —— 第一轮残留提示会让用户点第二次，第二次就把 node_modules 删了
        （真实事故路径，见 `docs/BUGS.md`）
      - 规则超上限被截断、子模块指针漂移两种情形也写进 `note`，别只给笼统的「嵌套仓库、子模块」
      - 前端守卫：确认期间禁 `Ctrl+Tab`/`Ctrl+1..9`/`Ctrl+B`/`Ctrl+P` **以及 OS 拖放**，
        `ok` 里复核仓库路径与分支名
      - 嵌套仓库刻意不删（`-ff` 会把用户自己的 clone 一起删），改为成功后复查 `status`
        并把残留数报成 `leftover`
      - `run()` 用在飞计数清零才复位忙碌态（记「谁最后发起」会提前解锁）

- 实现记录（19.2 / 19.3 / 19.5）：`ReflogModal.vue` 列表 + 「回到这里」（走确认框，硬重置）；
  `ChangesPanel` 新增可选 `op` prop 与 `opContinue` emit，冲突条按 merge / cherry-pick /
  revert / rebase 分派文案与按钮；`git_merge_abort` 改为按 `detect_op` 分派 `--abort`
  （原先只跑 `merge --abort`，在拣选 / 撤销冲突时会报「There is no merge to abort」）；
  `ReposOverviewModal.vue` + 工具栏「时间线」与 tab 栏「所有仓库总览」两个入口；
  `useRepoSession` 的 `refresh()` 与 `activate()` 把 `git_op_state` 并进 `Promise.all` ——
  冲突文件是「暂存即减少」的，不跟着 status 一起刷新就会停在第一次的数字上

**排序理由**：19.2 必须排在 19.4 之前 —— 后者的「压成一条」会改写历史，
后悔药得先到位，再给可能让人后悔的操作。

## 需求池（无需关注，后面排期）

### Git 核心补全

- blame 独立视图（DiffViewer 内逐行 blame 已覆盖主场景，独立视图边际价值待评估）
- 远程配置与多 remote 支持见 [路线图](../ROADMAP.md#未排期候选)。
- tag 补全：重命名、推送全部（--tags）、删除远程同名标签（push origin :refs/tags/）

### 效率

- 文件列表目录树 / 平铺切换已交付，见 [M18](#m18-变更列表的目录层级用户需求)。
- 拖拽文件到暂存区批量 stage（「全部暂存」已覆盖主场景，优先级低）

### AI 拓展（衔接 M6，已完成）

- [x] AI 从 CONTRIBUTING.md/仓库文档学习提交规范（不只靠近期提交推断）
      —— 新增只读命令 `git_read_repo_file`（限仓库内路径、默认 16KB、二进制当不存在、
      截断回退到 UTF-8 边界）+ `src/lib/repoDocs.ts` 按 `CONTRIBUTING.md` →
      `.github/CONTRIBUTING.md` → `docs/CONTRIBUTING.md` → `.gitmessage` 依次找；
      找到就作为「仓库贡献规范」喂给 `AI_PROMPTS.commitMessage.system(lang, convention)`，
      并在提示词里明确它的优先级高于「从历史提交猜风格」
- [x] AI 总结单文件的演进历史（这个文件为什么长成这样）
      —— `FileHistoryModal.vue` 的头像按钮 + 可收起面板；取「首尾 + 均匀取样」最多 5 次
      diff（最早那次改动才是理解现状的钥匙，只看最近几条讲不清）按时间正序喂给
      `AI_PROMPTS.fileEvolution`；结果按 `${repo}::${path}` 进 aiCache，重开直接复用
- [x] AI 设置页「测试连接」按钮：显式测试并在按钮旁就地显示结果（成功/失败原因），
      同时把「保存」从网络验通里解耦 —— 断网时连主题都改不了是本末倒置；本地服务常无 Key，
      所以按钮只要 Base URL 非空即可点（`aiVerify` 本来就按 Key 是否为空决定带不带 Authorization）


### 体验

- i18n 英文界面
- 自定义主题色（目前固定紫罗兰）
- ~~worktree 支持（列出/切换工作树）~~ → 见 M28
- PR 列表和 CI 状态徽标随 PR/MR API 集成暂缓，见 [路线图](../ROADMAP.md#已决定不做或暂不做附重新评估条件)。
- [-] ~~多窗口展示~~（明确不做：状态全是模块级单例——repoCache/activateSeq/settings watcher，
  多窗口=第二份 JS 上下文需 store 重构，且违背「轻」定位；多仓库跳转由 Ctrl+P 切换器 +
  选项卡分组承接，见 M8）

### 实现落点（M12）

- 数据层 `src/workflow.ts`（纯函数可测）：原语类型 / describeStep / flowNeedsInput / 种子模板；
  自检 `node --experimental-strip-types src/workflow.test.ts`（describe 标签、输入判定、种子深拷贝）
- 执行器在 App.vue：起始分支执行时记录，进度弹窗逐步 pending/running/done/skip/fail，
  失败标红停住并保留弹窗（merge 冲突正好停在目标分支处理），成功自动关 + toast
- 管理弹窗：工作流增删重命名；步骤增删 / 上下移 / 参数行内编辑（引用三态、信息来源、前缀）
- 工具栏 Workflow 图标下拉一键执行；Esc 分层链纳入三个工作流浮层

## M20 重置到干净状态（工作区一键回到刚 clone）

一键丢弃当前分支所有改动：已跟踪文件回到 HEAD、未跟踪文件与目录删掉、进行中的
merge / cherry-pick / revert / rebase / am 先放弃。**刻意不带 `clean -x`** ——
被 `.gitignore` 忽略的（node_modules / target / dist）不动，删了要重装重编。

- [x] 后端 `git_reset_clean`（`ResetCleanReport { discarded, removed, aborted, leftover }`）
      —— 仓库根归一化、空仓库先 `read-tree --empty`、abort 失败降级重试、子模块一并清、
      成功后复查 `status` 数 `leftover`；`lib.rs` 注册 + `src/gitApi.ts` 镜像
- [x] 入口：变更面板标题栏的重置图标 → 确认框写清「丢几个改动 / 删几个未跟踪 / 中途操作会被放弃 /
      忽略文件与子模块的处理」，完成后 toast 汇报实际数字与残留
- [x] 测试（`cargo test --lib`，共 18 条 `reset_clean_*` + `head_ignore_patterns` 纯函数用例）：保留 ignore、空仓库（有/无暂存）、
      嵌套仓库残留（且不计入 `removed`）、子模块（含子模块内本地新增忽略规则）、
      merge / rebase / am / cherry-pick / revert 中间态、abort 被拒、一次点击收敛、
      未提交 `.gitignore` 规则仍生效、`.gitignore` 被删掉时 HEAD 规则仍保护 node_modules、
      从子目录打开也能清根、子目录深层 ignored 目录、子模块自己的 `.gitignore` 被删

## M21 Windows 7 主题（Aero 皮肤）

给「设置 › 主题」加一套 `win7`，做全套 Aero 皮肤而不只是换配色。皮肤只作用在应用内容区；
窗口标题栏后来在 M24 改成自绘（`decorations: false`）。

- [x] token 块 `[data-theme="win7"]`：Win7 浅灰蓝画布 + 白面板 + Aero 蓝的 hover/active/选中
      （`--primary-soft` 换蓝，全站 15 处 `bg-primary-soft` 直接跟着变蓝条），
      19 个语义 token + 徽标/危险按钮/开关轨道全套，WCAG AA 由 `check-contrast.mjs` 兜底
- [x] 皮肤层（`src/style.css` 末尾，全部限 `html[data-theme="win7"]`）：2-4px 方角、90ms 动效、
      控件内 1px 虚点焦点框、11px 滚动条；工具条/选项卡栏/侧栏的 Aero 渐变；
      按钮立体皮（玻璃渐变 + 1px 描边 + 内高光 + 悬停泛蓝）、主按钮「浅蓝玻璃 + 深字」、
      输入框白底内凹、弹窗/菜单硬投影
- [x] 对话框标题条：A 型（容器自带 `<header>`）与 B 型（p-5 容器 + 首个 `[id$="-title"]` 子元素，
      靠 1.25rem 负边距贴满整宽）两类都覆盖
- [x] 稳定钩子：`Button.vue` 基础串加 `gz-btn` + `data-variant`（默认值 `secondary`），
      `Input/Textarea/Select` 加 `gz-field`；只加 class/属性，不动组件逻辑
- [x] `settings.ts` THEMES 追加一项；`check-contrast.mjs` 的 `EXPECTED_THEMES` 7 → 8
- [x] 收敛主题清单：移除 One Dark / GitHub Light / GitHub Dark（保留 跟随系统/浅色/深色/
      Catppuccin Latte·Mocha/Windows 7）；`resolvedTheme()` 对已删除的 id 回落到跟随系统，
      旧 localStorage 配置不会落进「没有 token 的空档」；对比度门禁 `EXPECTED_THEMES` 8 → 5

## M22 多仓库工作流（同一流程批量作用于勾选的仓库）

设计见 `docs/design/DESIGN-WORKFLOW-MULTI-REPO.md`。

- [x] 执行器拆内核：`runSteps(path, wf, run, inputs, prefixes, startBranch, fromIndex, guard)`，
      不再读 `repo` / `status`；单仓库入口的「执行期间切走仓库即中止」改为 `guard` 注入，行为不变
- [x] `runFlowBatch`：串行跑多个仓库，每行各记 `startBranch`，失败可继续（默认）或即停
      （确认框勾选）；`retryBatchRow` 只重跑失败的那一行
- [x] 批次进度弹窗 `WorkflowRunBatchDialog.vue`：一行一个仓库，正在跑的行自动展开，
      失败行给「重试」「切到该仓库」；执行期间关窗只是隐藏，流程继续
- [x] 入口：`所有仓库` 总览加勾选框（默认全不选 + 三态全选）与「运行工作流」下拉；
      确认框复用同一份，补「将对 N 个仓库执行」与「失败即停」勾选
- [x] 浮层登记：`overlays.ts` 增 `flowBatch`（Esc 只收起、不置空 `wfBatch`）

## M23 工作流清理原语：删除分支 / 删除远程分支

用户原话：工作流里加一个删除分支和删除远程分支，填写对应的分支名。

- [x] **两种新原语**：`{ kind: "deleteBranch"; name }` / `{ kind: "deleteRemoteBranch"; name }`，
      复用已有命令（`git_branch_delete` / `git_push_delete`），**零新增 Rust**
- [x] **名字在编辑流程时写死**（用户拍板）：`flowInputSlots` 不为它们产槽位 ——
      「跑完删掉 feature/xxx」是固定意图，执行时再问一遍只会点错
- [x] **本地删除固定 `-D`**（用户拍板）：不带「未合并会拒绝」的软删，语义就是「不管有没有合并都删」
- [x] **远程删除固定走 `origin`**：多远程仓库极少见；找不到该远程时 git 直接报错，不会静默成功
- [x] **远程分支名原样传，不剥 `origin/` 前缀**：远程真存在名叫 `origin/foo` 的分支时，剥掉会删掉
      另一个同名分支；git 自己能精确删 `origin/foo`。输入框占位符按原语区分，提示别带前缀
- [x] **删当前分支前置拦截**：先把名字用 `git_branches` 解析成「规范名」再比对 `status.branch` ——
      `-D` 在 Windows 上按大小写不敏感命中同一个 ref 文件（`feature/x` 能删掉 `Feature/X`），
      直接字符串比较会漏；漏掉的后果是 HEAD 变 unborn、后续提交变成 root commit 断历史
- [x] **删起始分支只在后续步骤依赖它时才拦**：后面有「切回起始分支」或某步的分支来源写成
      「起始分支」才拒绝（那时删了会让后续永久失败）；「先 checkout 切走 → 再删」是合法流程，放行
- [x] **`switchBack` 先验存在**：起始分支可能被前面的步骤删掉，`checkout` 只会甩英文 pathspec
- [x] 编辑器：`STEP_ICONS` 加 `Trash2` / `CloudOff`，`KIND_LABELS` 加两项，两者都进 `DANGER_HINTS`
      （强删丢提交、远程删除影响他人）；步骤行与添加表单共用 `newStepName` 输入分支名；
      执行确认框在含删除步骤时补一句「不可逆」
- [x] 错误翻译补规则并修顺序：`does not appear to be a git repository` 提到
      `could not read from remote repository` 之前（否则「没配 origin」被误诊成认证失败）；
      新增 `remote ref does not exist` / `branch '…' not found` / `pathspec … did not match` /
      `used by worktree` / `cannot delete branch`；`branch '…' not found` 提到「认证失败」与
      「合并冲突」之前（分支名本身可能叫 conflict 或含 403），`cannot delete branch` 提到
      「未合并」「worktree 占用」之前（git 2.56 的真实文案是 `cannot delete branch … used by worktree`）
- [x] 自检：`describeStep` 三种情形 + 「删除类不产生运行时输入槽」+ 新增 `src/lib/errors.test.ts`
      钉住上面那组规则的命中顺序（已接进 `pnpm verify`）

## M24 自绘窗口标题栏（Win7 Aero caption）

`decorations: false` 去掉系统边框，标题栏由 `src/components/TitleBar.vue` 自己画：
Win7 主题下是 Aero caption，其它主题是中性样式（`decorations` 是窗口级开关，只能全局换）。

- [x] `tauri.conf.json`：`decorations: false` + `shadow: true`（保留 DWM 投影）；
      无边框窗口的边缘缩放由 Tauri 原生处理（2.0 起），不需要 JS 补 resize
- [x] `capabilities/default.json`：补 `allow-start-dragging` / `allow-minimize` /
      `allow-toggle-maximize` / `allow-close`（`is-maximized` 与 `internal-toggle-maximize`
      已在 `core:window:default` 里）
- [x] `TitleBar.vue`：拖动与双击最大化走 Tauri 内置的 `data-tauri-drag-region="deep"`；
      三键 + `onResized` 节流 120ms 同步最大化图标；标题与任务栏共用 `App.vue` 的 `windowTitle`
- [x] Win7 皮肤：30px 玻璃渐变 caption + 29×22 三键（悬停泛蓝、关闭键转红）；
      普通主题用 `bg-card` + `border-b`；窗口 1px 内描边由组件里的 fixed 覆盖层给
- [x] 让渡：Win11 Snap Layout、标题栏右键系统菜单、还原态圆角（要透明窗口，会丢投影）

## M25 命令面板（Ctrl+K）

仓库 / 分支 / 动作三类条目混排搜索，与 Ctrl+P / Ctrl+B 并存。

- [x] `composables/usePalette.ts`：open/query/index 状态、过滤、上下选（跳过禁用项）、
      IME `isComposing` 守卫与选中项滚进可视区，交互骨架对齐 `useSwitcher`
- [x] `components/CommandPalette.vue`：遮罩 + 顶部输入框 + 结果列表；左侧 lucide 图标、
      右侧小字标注类型；复用 `.surface` / `.pop-in` / `Transition name="dlg"`
- [x] 空查询 = MRU 前 5 个仓库 + 全部动作（分支不展示）；有查询时仓库额外匹配路径，
      分支/动作只匹配名称
- [x] 动作可用性与工具栏一致：无仓库禁用刷新/新建分支/新建标签/时间线/总览，
      busy 时禁用刷新与其它写操作入口；折叠类文案随当前状态切换
- [x] `overlays.ts` 登记 `palette`（紧随 `folderDd`）；`onGlobalKeydown` 加 Ctrl+K 分支，
      输入框内放行「palette 开着时的 Ctrl+K」，确认框开着时不许唤起
- [x] 面板内 Esc 自行消费并 `stopPropagation`，避免冒泡到全局分层关闭链连带关掉下层浮层
- [x] 验证：`npx vue-tsc --noEmit` / `node scripts/check-contract.mjs` / `npx vite build` 全过

## M26 MR / PR 快捷跳转与多条预设

状态栏「远程」右键菜单直达「新建 MR」页；只配源/目标分支，支持一个仓库多条预设。

- [x] `lib/mrUrl.ts` 纯函数 `buildMrUrl`：GitHub / GitLab（含自建与多级 group）/ Gitee /
      Bitbucket 自动推断新建页，未知主机回落到设置里的 `{src} {dst} {repo}` 模板；
      分支名按平台规则编码，缺目标分支时能降级就降级、构造不出就返回 null
- [x] 设置 › 远程：`gz.mrTemplates[repo]` 自定义模板 + `gz.mrPresets[repo]` 预设列表
      （每行 = 源分支[可空=当前分支] + 目标分支[必填] + 删除；底部「+ 添加预设」）
- [x] 预设归一收敛到 `normalizeMrPresets`：读取与保存共用一份过滤规则（非数组→空、trim、
      丢 dst 空行、src 空不存），localStorage 被手改坏也不会把脏数据送进菜单
- [x] 菜单两态：有预设逐条显示「新建 MR → <目标分支>」，点击时 `src` 空则取当前分支；
      无预设保留原「新建 MR / Pull Request…」自动推断项。预设项在无 origin 时灰显
- [x] 写回时机：设置页只在「保存」时统一写回（清空列表 = 删除该仓库的键）；
      App 在 `refresh()` 与设置关闭时重读，保存后右键菜单立即生效
- [x] 自检：`src/lib/mrUrl.test.ts` 覆盖四平台、模板、非法输入与预设归一
- [x] 验证：`pnpm verify` 全绿

## M27 AI 生成 MR 标题与描述

在「远程」右键新建 MR 前，按当前分支相对目标分支的 merge-base diff 生成标题/描述，
弹预览框确认后可编辑，再带参跳转新建页。

- [x] 后端 `git_diff_mr(repo, src, dst)`：先 `merge-base dst src` 取共同祖先，再
      `diff ancestor..src`，只包含源分支独有的变更；merge-base 失败带上下文报错。
      async fn + offload，已注册 `invoke_handler`（check-contract 57 个命令全过）
- [x] `AI_PROMPTS.mrDescription.system(lang, convention?)`：标题跟随仓库近期提交风格
      （不明显时 Conventional Commits），正文 2-5 条讲清 why/what；近期提交与
      CONTRIBUTING 由 App 侧照 `genCommitMsg` 的方式组装
- [x] `buildMrUrl` 返回 `{ url, supportsPrefill }`：GitHub `title/body`、GitLab
      `merge_request[title]/[description]`、Gitee `title/body` 支持预填；Bitbucket 与
      自定义模板不支持（仍返回基础页，前端改为复制标题正文）
- [x] `parseMrDraft`（标题/正文拆分、剥代码块与 # 标记）与 `mrPrefillToClipboard`
      收进 `lib/mrUrl.ts`，`mrUrl.test.ts` 全部用例同步新返回结构
- [x] `components/MrPreviewDialog.vue`：分支只读、标题 Input / 描述 Textarea 可编辑、
      生成中 Spinner、失败就地「重试」；`overlays.ts` 登记 `mrPreview`（紧随 confirm）
- [x] 设置 › AI 新增「生成 MR 标题与描述」开关（默认关；AI 总开关关闭时灰显禁用）；
      开关关时菜单行为与原有直接跳转完全一致
- [x] 仓库切换守卫：diff / log / AI 三步后都校验发起时仓库快照，切走即停止并提示
- [x] 验证：`cargo check`、`check-contract`、`mrUrl.test.ts`、`vue-tsc`、
      `vite build`、`pnpm verify` 全绿

## M28 工作树（worktree）支持

设计见 `docs/design/DESIGN-WORKTREE.md`（已实测 `worktree list --porcelain` 的四种形态）。
核心判断：**worktree 就是另一个仓库 tab**，不新增面板，复用 LRU 缓存、分组、Ctrl+P、
仓库总览与工作流批量执行。

**第一期（已交付，2026-11-17）：只读 + 切换**。本轮没有任何写操作 —— 不建目录、
不删目录、不动分支。

- [x] 后端 `WorktreeEntry` + `parse_worktree_list` 纯函数 + `git_worktree_list`。
      解析覆盖：普通 / detached / locked（带与不带 reason）/ prunable；路径含空格与中文；
      空输出与无结尾空行。3 个 Rust 单测（`cargo test --lib` 68 项全过）
- [x] `git_worktree_list` 额外 `stat` 每个目录填 `missing`：git 的 prunable 只看
      `.git/worktrees/<name>/gitdir` 反向指针，只改名时会漏判
- [x] 命令注册进 `lib.rs` + `gitApi.ts` 镜像（check-contract：61 个命令 / 13 个结构体）
- [x] `src/lib/worktree.ts`：`toRows` / `branchOwners` / `findSelf` / `samePath` /
      `normPath` / `tailName` / `FLAG_LABEL`，配 `worktree.test.ts`（已同步 tsconfig
      exclude 与 package.json verify）。守的三件事：路径判等吃斜杠方向与盘符大小写、
      detached 与空仓库不显示成 0000000 / 分支、branchOwners 撞键不崩
- [x] `components/WorktreeModal.vue`：只读列表（当前 / 主 / 已锁定 / 目录已丢失），
      失效记录单独一栏并说明「它占着的分支需要清理后才能用」
- [x] 入口三处：命令面板「工作树」、选项卡右键「工作树…」（先切到该 tab 再查）、
      后续再加分支右键；浮层 `worktree` 已进 `overlays.ts` 与 `overlayLayers`
- [x] `useRepoSession` 的 `refresh` / `activate` 统一拉 worktree list，
      `RepoCache` 快照加 `worktrees` 字段（切回 tab 不闪空）
- [x] tab 标识：`RepoBar` 从属工作树显示分支图标，tooltip 点明归属主工作树；
      不自动归组（用户亲手排的顺序不该被猜）
- [x] 验证：`cargo test --lib`、`pnpm verify`（契约 + 对比度 + vue-tsc + 13 个前端自检
      + vite build）全绿；另用真实多工作树仓库跑了一遍「真实 git 输出 → toRows →
      branchOwners」的端到端断言

**后续（2026-12-02 已完成 S3 + S4）**

- [x] S3 写操作：`git_worktree_add` / `git_worktree_remove` / `git_worktree_prune`（65 个 command）。
      孤儿分支坑已处理：`create` 时先自己判 `refs/heads/<branch>` 是否存在，失败再兜底回收，
      不给 git「先建分支再失败」的机会
- [x] S3 `suggestWorktreePath`：落在**主工作树同级**（不塞进仓库内部），重名 `-2`/`-3`，
      分支名里的 Windows 非法字符换成 `-`
- [x] S3 `check_worktree_target`：绝对路径 + 无控制字符 + 目标不存在或为空目录，
      上级目录必须已存在（不能复用 `check_repo_path`，那个要求仓库内相对路径）
- [x] S3 `git_worktree_remove` 双重校验：path 必须在 `worktree list` 里、不是主工作树、
      不是当前正在浏览的目录、未被 lock；有未提交改动时确认框升级成「强制移除（丢弃改动）」
- [x] S4 分支占用：分支树对「已在别的目录检出」的分支标 `FolderGit2` + tooltip 给出路径
      （只标别人的，当前目录自己的分支不标）
- [x] S4 `switchBranch` 前置拦截：命中占用直接弹「切到那个目录」，不再等 checkout 抛 fatal
- [x] `lib/errors.ts` 错配已修：新增 `/is already used by worktree at '…'/` 等四条具体规则，
      排在 `/used (as|by) worktree/` 泛匹配之前；`humanize` 支持 `$1..$9` 捕获组插值，
      文案里能直接写出被占用的目录
- [ ] 手工冒烟：主仓库 + 2 个工作树，三边各自 commit / stash / push 不串台；
      新建到非空目录应失败且**分支列表不残留**；移除当前目录要先切走

## M29 逐块暂存、远程地址与冲突收尾（已实现，2026-12-02）

对应 `docs/ROADMAP.md` 的三项「近期候选」。首版范围按路线图收敛，未引入逐行选择、
多 remote 管理、自动选边或三方编辑器。

**逐块暂存**

- [x] 后端 `git_worktree_preview`：重新生成工作区 diff，返回展示文本、FNV-1a64 指纹、
      完整 hunk 标题与不可暂存原因；只接受已跟踪文本文件，未跟踪 / 已暂存视图 /
      重命名 / 二进制 / 冲突 / 子模块 / 新增（工作区 diff 中）等一律 `stageable=false`
- [x] 后端 `git_stage_hunks`：客户端只传 hunk 下标与指纹，补丁始终由后端用本次
      `git diff` 的字节重新拼装；指纹过期、下标越界、`git apply --cached` 失败都返回错误
      且不改索引。`--cached` 只写索引，工作区不变，同文件既有暂存内容保留
- [x] 前端 DiffViewer 仅在工作区 diff 的 hunk 标题行显示「暂存此块」；暂存成功后重取
      预览并走 App `refresh`，保留滚动位置，焦点交回 diff 区域；过期时就地提示并
      提供「刷新预览」
- [x] 路径按字面匹配：`git diff` / `git ls-files` 都用 `:(literal)`，`report[1].txt`
      不会把 `report1.txt` 带进来；预览再核对 diff 实际只含一个文件。文件头的
      mode change 没有独立 hunk，拼补丁时剥掉，暂存内容块不会顺带改索引里的文件模式
- [x] Rust 回归：双 hunk 只暂存所选块、已有暂存保留、过期拒写、`index.lock` 写入失败
      不脏索引、CRLF 工作区、中文与空格路径、`[]` 文件名、混合 mode change、
      未跟踪 / 二进制 / 冲突的入口拦截

**远程配置与首次推送**

- [x] 后端 `git_remote_set`：无 origin 时 `remote add`，已有时 `set-url`；空地址、
      `-` 开头、控制字符、超长地址在进入 git 前拒绝（实测空地址会被 git 写成字面量 origin）
- [x] 设置 › 远程拆成「Git 远程地址（origin）」与「仓库网页链接」两个字段；地址有独立
      保存按钮与就地状态，保存成功后 `remote-changed` 同步 App 并刷新，用户主动重试推送
- [x] 推送不再在开始前无条件检查 origin：先让 `git push` 按分支已有上游路由；
      只有真实错误明确指向 origin（或缺推送目标）时才提供「配置远程」。只有
      upstream 等其他远程且上游有效时直接推送；该远程不可用时错误文案点名它，
      不把用户引去改 origin
- [x] 推送失败归类使用开始时的仓库与 origin 快照；期间切仓库后「配置远程」不会
      作用到新仓库。设置里保存 origin 时保留本次正在编辑的网页链接草稿，Git 地址、
      网页链接与提交者信息都写回打开设置时的仓库；未修改地址（含 `insteadOf`
      展开值）不会触发 `remote set-url`
- [x] 错误提示与原始 stderr、自动推断的网页链接、MR 链接都去掉 URL 的 userinfo；
      scp 写法（git@host:path）保持不变
- [x] Rust 回归：origin 新增与修改、空地址 / 选项形地址拒绝、本地裸仓库首次推送
      建立上游、非 origin 已有上游在无 origin 时直接推送；URL 推断与错误翻译自检

**冲突处理**

- [x] 横幅按实际能力显示：merge / cherry-pick / revert 保留继续与放弃；rebase / am
      隐藏应用内「完成」按钮，明确给出 `git rebase|am --continue/--abort` 的终端路径
- [x] 冲突文件右键菜单新增「用默认应用打开」，后端校验路径必须在仓库内且是已存在文件，
      目录、缺失文件、越界路径给出可操作的中文提示；菜单打开时记录所属仓库，点击用
      该仓库发送请求，切仓库同时关闭旧菜单，避免拿 A 的文件名去 B 打开
- [x] Rust 回归：仓库内文件通过，目录 / 缺失 / `..` 越界拒绝

**验证**

- [x] `pnpm verify`：契约（69 command / 14 struct）、对比度、`vue-tsc`、全部前端自检、
      `vite build` 全绿
- [x] `cd src-tauri && cargo check`、`cargo test --lib`（89 项）全绿
- [x] 手工冒烟：真实 Tauri 窗口内点「暂存此块」、首次推送直达设置、
      冲突文件外部打开三条路径。
- [x] 0.5.4 发布前复验：`pnpm verify`、`cargo check --locked`、`cargo test --locked --lib`（92 项）和 `git diff --check` 均通过。新增逐块暂存的正文误判和文件类型回归用例。

## 后续扩展方向（未排期）

优先级、首版范围和启动条件见 [ROADMAP.md](../ROADMAP.md)。功能排期后，在对应里程碑记录验收项。
