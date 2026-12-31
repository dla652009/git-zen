# git-zen 开发笔记

> 决策记录、坑、约定。改代码前先看这里。

## 约定

- **语言**：前端 TypeScript（strict），`pnpm build` 内置 `vue-tsc --noEmit` 检查
- **后端**：所有 git 逻辑集中在 `src-tauri/src/git.rs` 单文件，一个 command 一次 CLI 调用
- **类型镜像**：`src/gitApi.ts` 的 interface 必须与 `git.rs` 的 serde struct 字段一致，改一边要同步另一边（没有代码生成，人工对齐）
- **刷新策略**：任何操作成功后由 `App.vue run()` 统一重拉 status/log/branches，组件只 emit action 不自己刷新
- **UI**：shadcn-vue 风格，自拷源码组件在 `src/components/ui/`（index.ts 转命名导出），暗色 token 在 `style.css`（Tailwind v4 `@theme inline`）。新 UI 组件照 shadcn 源码拷，优先不引 reka-ui
- **测试**：布局算法自检 `node --experimental-strip-types src/graph.test.ts`

## 坑与决策记录

### Windows spawn git 必须加 CREATE_NO_WINDOW

GUI 应用（windows_subsystem="windows"）里 std::process::Command 启动控制台程序
（git.exe）会弹黑框：dev 模式父进程在终端里看不出，打包后每次 git 调用都闪窗。
run() 已统一加 creation_flags(CREATE_NO_WINDOW)。以后任何新增的子进程调用都要带。

### 新增 command 必须注册 lib.rs invoke_handler（已踩三次，血泪）

写了 #[tauri::command] 但忘在 lib.rs `invoke_handler` 列表里登记 → 前端报
`Command xxx not found`，且 **cargo check 不报错**（Rust 侧看是合法代码），
只有运行时才炸。ai_stream、git_remote_url 都栽过。
**自检习惯**：git.rs 加新 pub 命令后，立刻去 lib.rs 加一行；或 grep 对账。

### Tauri command 必须 async + spawn_blocking

Tauri v2 的同步 #[tauri::command] 跑在主线程：任何 git CLI 慢调用（大仓库 log、
网络 push/pull/fetch）都会冻住整个窗口（假死、无响应）。git.rs 已全部改为
`async fn` + `offload()`（内部 spawn_blocking）。**以后新增命令一律照此写**，
直接同步写法就是给 T0 埋雷。

### 为什么不用 libgit2 / git2 crate

CLI 输出即真相：认证走系统 credential helper、ssh 走系统配置，零适配成本。
代价：解析 porcelain 格式。格式稳定，值得。

### GIT_TERMINAL_PROMPT=0

必须设。否则 push/pull 遇到需要输密码的远程会把子进程挂死，UI 卡住。
副作用：纯终端密码认证的远程会直接报错——这是特性不是 bug，快速失败。

### 泳道图不用 --graph ASCII 解析

试过思路就放弃：ASCII 字符画依赖 locale/宽度/版本行为，脆弱。
改拿 `%H%x1f%P` 结构化数据自己算泳道，纯函数可测。
已知天花板：连线交叉不最优（见 DESIGN.md 4.1）。

### Tauri 图标

换图标后必须 `cargo clean`（或删 target/*/build）再重新构建：Windows 图标在编译期
经 tauri-build 嵌进 exe 资源段，增量编译检测不到 .ico 内容变化，dev 窗口和 release
都会是旧图标。另外任务栏/资源管理器还有一层 Windows 图标缓存会撒谎——重建后还显示
旧图的话执行 `ie4uinit.exe -show` 或重启 explorer。cargo clean 若报拒绝访问，先杀掉
残留的 git-zen.exe / rust-analyzer 句柄再清。

`tauri.conf.json` 引用 `icons/icon.ico`，缺文件 Windows 构建会挂。
当前是脚本生成的纯色占位图，出正式包前换真图标。

### Node 版本

`node --experimental-strip-types` 需 Node ≥22.6。本机 22.23 可用。

## 待观察

- porcelain v1 的 rename 行是 `R  old -> new` 整串显示，未拆分。碍事再拆。
- `--max-count=300` 大仓库看不到头，用户反馈再加"加载更多"。

## 踩坑记录

- pnpm v11: 构建脚本批准写在 pnpm-workspace.yaml 的 `allowBuilds: {esbuild: true}`，package.json 的 pnpm 字段已废弃
- pnpm-workspace.yaml 不接受 verify-deps-before-run（schema 校验拒绝）

### 让「忘了登记」变成编译错误

Esc 关闭浮层原来是 `App.vue` 里一条 18 行手写 if 链，优先级就是 if 的顺序——新增浮层时
很容易漏加一行，漏了的后果是 Esc 关不掉它、或者关错了层，而且没有任何提示。

改成 `src/lib/overlays.ts` 的 `overlayOrder`（`as const` 数组）推出 `OverlayName` 联合类型，
`App.vue` 那边用 `Record<OverlayName, OverlayLayer>` 建表。**关键是 Record 的键必须齐全**：
只往 `overlayOrder` 里加名字、忘了补层，`vue-tsc` 直接报
`error TS2741: Property 'diff' is missing in type '{…}' but required in type 'Record<…>'`（已实测）。

一般化：把「藏在控制流顺序里的隐式约定」提成一张有名字的表，再用 `Record<联合类型, …>`
逼调用方补齐。同类场景：新增 command 忘了注册 `lib.rs`（硬性规则 1，那条至今只能靠人记）。

### NSIS 安装包

本机到 GitHub 的下载超时，tauri 拿不到 nsis-3.11.zip，安装包打不出来；exe 本身不受影响。
有网环境重跑 `pnpm tauri build` 即可（bundle targets 已配为 nsis）。WiX/MSI 同理，已弃用。

### merge commit 的 diff

`git show <merge>` 默认输出为空（clean merge 无 combined diff）。必须用 `-m --first-parent`
对比第一父提交。已在临时仓库实测验证。

### %(upstream:track) 的真实格式

输出带方括号：`[ahead 1]`、`[behind 2, ahead 3]`、`[gone]`，无上游时为空串。
解析前必须先剥掉 `[]` 和 `,`（第一版没剥导致徽标永远不显示，已在临时仓库实测拿到真实字节后修复）。
另外注意：`git push` 不会更新 remote-tracking refs，测试上游跟踪要先 fetch。

### core.quotepath 必须 false

git 默认把非 ASCII 路径转成 `ã...` 八进制转义并加引号。run() 已统一 prepend
`-c core.quotepath=false`——不加的话中文文件名展示乱码、回传 pathspec 匹配不到直接报错。
status 解析里还留了一层剥首尾引号的兑底（含特殊字符的路径仍会被 git 加引号）。

### 提交命令要防别名劫持

用户全局配置可能把 `alias.commit` 定义成“commit 后顺便 push”。所有语义敏感的 git 调用
（commit 等）都应 prepend `-c alias.<name>=<name>` 强制走内置命令。post-commit hook
无法用 flag 跳过，属用户仓库自身行为。

### push 无上游自动 -u

git_push 先普通 push，失败且 stderr 含 no upstream/no tracking information 时自动改
`push -u origin <分支>`。分支名由前端从 status.branch 传入。Branch.upstream 为空串
即"远程还没有这个分支"，状态栏据此常驻提示。

### AI 生成提交信息用统一规范（不跟仓库历史风格）

**现行行为（2026-11-16 起）**：固定 Conventional Commits 格式 + 祈使语气无尾句号 +
显式设置的语言，仓库自己写明的规范（CONTRIBUTING.md 等，由 `lib/repoDocs.ts` 探测
7 个候选路径、取前 6KB）优先级最高。

**为什么不再「跟随仓库近期提交风格」**：历史推断本质是照着色子学 —— 仓库里本来就
有不规范的提交（中文英文混着、无 type、带句号）时会被带偏，输出不可预期。
统一规范让每次结果格式一致，代价是失去「贴合老仓库习惯」这一点，仓库想改风格
时写 CONTRIBUTING.md 覆盖更直接。

配套改动：`genCommitMsg`（ChangesPanel）、MR 生成（App.vue）、工作流的「提交推送」
步骤（useWorkflowRun）三处都不再拉 `api.log` 取近期 subject。

### computed setter 背后的存储必须响应式

writable computed 的 setter 写普通 Map/对象不会触发任何失效——请求成功、无报错、
但界面永远不更新（AI 生成提交信息回归就栽在这）。per-key 草稿这类结构用
`reactive(new Map())` + computed get/set。

### 行级 tooltip 用容器委托，别逐行包组件

数百行 diff 若每行包一个 Tooltip 组件 = 数百实例+监听器+Teleport，性能不可接受。
方案 = `ui/LineTooltips.vue`：容器 mouseover 委托 + e.target.closest('[data-tip]') 找行，
500ms 延迟后显示共享浮层；行上只加纯 data-tip 属性（零开销）。

**最终结论（已回退为原生 title）**：委托方案修了两轮仍不够稳（关闭不可靠、
锚定错位、修一处坏一处），复杂度远超收益。diff 逐行场景原生 title 的延迟展示
反而是对的：零代码、零性能开销、浏览器原生定位永不 bug。
按钮类 tooltip 仍用 ui/Tooltip 组件（单实例场景无此问题）。

同时警惕：批量替换时"守卫性 replace"可能误删结构性标签（曾删掉双栏行容器
导致 Invalid end tag，build 才暴露）。

### Vue 模板事件传参的隐坑

@click="fn" 会把 MouseEvent 作为第一参数传入。带布尔形参的处理函数必须写成
@click="fn()" 或在函数内严格判断 === true——否则参数是 truthy 的 event 对象，
AI Review 缓存跳过就是这个原因。

### AI 结果本地缓存

ai.ts 提供 aiCacheRead/Write/Delete（localStorage gz.ai.* bucket，FIFO 上限 30 条）：

- review bucket：键 repo::分支，Push 成功后删除
- explain bucket：commit 用 hash 键永久有效；工作区文件用 路径+暂存模式 键
注意 DiffViewer 缓存命中只预填解释面板，diff 主区照常请求加载。

### AI 流式输出（已取消）

曾实现过 Rust ai_stream SSE 转发方案，因部分模型/中转不支持 SSE 而回退，
统一用非流式 aiComplete + Spinner。若将来重做：plugin-http 的 fetch 会整体缓冲
拿不到 chunk，必须 Rust 侧转发 SSE；且 `tauri_plugin_http::reqwest` re-export
版本必须与显式依赖一致（混装 0.12/0.13 会导致 .json() 等方法丢失）。

**注意**：@click="fn" 会把 MouseEvent 传成首参，处理函数带布尔形参时模板要写
fn() 或函数内严格 === true 判断（AI Review 缓存曾踩过）。

### WebView2 的 HTML5 拖拽（已弃用）

HTML5 DnD 在 WebView2 里不可靠：补了 dataTransfer.setData 后 drop 仍时灵时不灵。
选项卡排序最终方案 = 纯鼠标事件（mousedown → 移动超 5px 激活 → 按 clientX 与各 tab
中点比较实时换位 → mouseup 收尾 + 吞掉补偿 click）。以后需要拖拽一律用这套，别碰 DnD API。

注意两个细节：

- mousedown 要 preventDefault 防止触发文字选中拖拽
- 拖完松手浏览器会补发一次 click，用 suppressClick + setTimeout(0) 吞掉

### vue-draggable-plus：禁止落点的位置要用 onMove 拦，别在 onEnd 里"事后收拾"

标签栏拖 tab 进文件夹的教训：Sortable 默认把列表里每一项都当排序目标——悬停文件夹时
实时把文件夹挤开腾位（DOM 被库搬走），此时在 onEnd 里改自己的数据源（归组 → syncBar
整体替换数组）会与库内部 onUpdate 的 model splice 竞争，barOrder 被写脏，模板读
item.kind 直接报 null TypeError。

正确姿势：**onMove 返回 false 拒绝不合法的落点**（仓库→文件夹位置），让库自己走
"无位移"复位分支；自己的数据变更推迟到 nextTick 等落子流程结束；数据源侧再用
syncBar 过滤脏值兜底。三个都做才稳，只做其一都会偶发复现。

⚠️ **`<VueDraggable @move="fn">` 的返回值能到达 Sortable，别按「emit 会吞返回值」误判**
（vue-draggable-plus 0.6.1 + Vue 3.5 源码核对）：组件把 `move` 声明进 emits 的同时，也把
`onMove` 声明进了 props，Vue 因此把监听器放进 `props` 而不是 attrs；库内部 `toRefs(props)`
后按 `{ ...emit 代理, ...props }` 合并 Sortable options，props 覆盖掉 emit 代理，Sortable
拿到的是原始监听器，返回值（`false` 阻止换位）直接生效。拆 RepoBar 时 `@move` 必须用
**函数 prop + 包装函数**透传（`@move="(evt) => props.onBarMove(evt)"`）：若改成 `emit('bar-move')`
让 App 监听，第二层 emit 才会丢返回值。只有监听器没作为 prop 传入时才会落到 emit 代理。

### for-each-ref 的 format 不支持 %x1f，pretty format 支持

同一台 git（2.47）：`git log --pretty=format:%x1f` 会输出真实的 0x1F 控制字节
（stash list 底层是 log，同样支持，git_stash_list 靠它分隔字段）；但
`git for-each-ref --format=%x1f` 会**原样输出 `%x1f` 四个字符**——它用的是自己的
%(atom) 插值语言，不认 pretty 的 %xNN 转义。for-each-ref 要分隔字段就用真实字符：
tab 安全（ref 名禁止控制字符，contents:subject 恒为单行），git_tag_list 用 tab 分隔。

### git apply 的 --whitespace 没有 nofix 这个值

合法值只有 nowarn / warn / fix / error / error-all（实测 2.47 报
"unrecognized whitespace option 'nofix'"）。**默认行为就是不修正只警告**，
想要"绝不改动补丁内容"直接不加 --whitespace 参数即可。

### stash push 没有改动时退出码是 0

`git stash push` 在工作区干净时不报错，而是输出 "No local changes to save" 并以
退出码 0 结束——run() 按 stderr 判错完全探测不到。git_stash_push 对 stdout 做了
检查并转成明确中文报错；以后包"空操作成功"类命令时记得查 stdout 文案。

### 撤销/改写提交的"已推送"判定

amend 和撤销上次提交都要判断最近一次提交是否已在远程：**分支有上游且 ahead==0**
即本地与远程一致（上次提交就在远程），确认框给出改写历史/需强制推送的警告；
ahead>0 或无上游则操作安全。撤销根提交（仓库唯一提交）时 HEAD~1 不存在会报错，
前端按已加载提交数 ≤1 禁用按钮兜底。

### 隔离位置参数要用 --end-of-options，`--` 不是万能的

用户可控的名字（分支/标签/路径）落在位置参数位时，以 `-` 开头会被 git 当成选项——
`git checkout -f` 会静默丢弃未提交改动，`git branch -m feature -f` 会 exit=0 但静默不生效。
`--end-of-options` 能终止选项解析并保留位置参数语义，已验证对 checkout / branch -D/-m /
tag -d / config / push -u / push --force-with-lease / push --delete / merge / show 全部有效，
且带斜杠分支名、中文分支名、中文用户名**零回归**。

**注意 push 是例外**：`git push ... -- <ref>` 里的 `<ref>` 仍被当作 refspec 解析，
实测 `git push origin -- --mirror` 依然报 `src refspec --mirror does not match any`。
push 的位置参数（远程名、refspec）必须靠 `check_positional()` 自己拦。

### 强制推送用 --force-with-lease，不用 --force

amend / 撤销提交会改写历史，之后普通 push 必被拒（non-fast-forward）。此时给的是
`--force-with-lease`：只在远程分支仍停在本地已知位置时才覆盖，他人推过新提交就失败，
而不是像 `--force` 那样静默覆盖别人的工作。UI 出口放在顶部 ↑N 徽标的下拉菜单里，
amend/撤销的确认框文案也改成指向它（原先写的是「去终端执行」——应用内能做的事不该推给终端）。

### keyup 的 isComposing 已经回 false，IME 守卫必须加在 keydown

中文输入法组词时按 Enter 是「确认候选词」，不该触发提交/建分支/切仓库。全局 `keydown`
监听有 `isComposing` 守卫，但组件级用了 `@keyup.enter` 的地方**守卫加在 keyup 上无效**：
组合期间 keyup 触发时 `isComposing` 已回到 false。统一改用 `@keydown` + `imeGuard()` 包装。

### Path::join 会逃出仓库，校验必须遍历全部 component

`Path::new(&repo).join(user_path)` 不是"拼接"而是**路径解析**：`..` 会往上一级，
绝对路径 / 盘符会**直接替换** base。实测 `repo.join("../IMPORTANT-OUTSIDE")` → `is_dir()==true`，
接着 `remove_dir_all` 真的把仓库外那个目录连文件一起删了。凡是用户可控的 path 进
文件系统操作（读/写/删），一律先过 `check_repo_path()`。

**实现坑**：第一版只看了 `components().next()`（第一个 component），于是 `a/../../x`
这种"以正常目录开头"的逃逸被漏掉——是单测抓出来的。必须 `for c in path.components()`
遍历全部，对 `Prefix`/`RootDir`/`ParentDir` 三类一律拒绝。

### 用 PowerShell 验证「空参数」会得出相反的错误结论

PowerShell 会把空字符串参数**整个吞掉**，于是 `& git show ''` 实际执行的是 `git show`
（不带参数）——而 `git show` 不带参数默认就是 HEAD，exit=0。据此会误判成
「空 hash 会静默作用到 HEAD」，把一个 P3 健壮性问题写成数据安全问题。

真实行为（用 Rust 的 `std::process::Command` 如实传空 argv 元素）：show / revert /
cherry-pick / log / rev-parse **全部 exit=128**（`ambiguous argument ''` / `bad revision ''`）。

**教训**：验证"空参数 / 含空格 / 含特殊字符的参数"时，测试宿主必须如实传递 argv，
不能用会吞参数或做二次解析的 shell。同理适用于验证引号、`$`、反引号。

### 所有外部进程调用都要有超时

`cmd.output()` 会阻塞等到底。git 在认证挂起（凭据弹窗、ssh 卡住）或网络黑洞时不会自己退出，
`spawn_blocking` 的线程会被永久占住，前端遮罩再也消失不了。`run()` 现在**本地 120s / 网络 600s** 超时。

自己实现超时（`git.rs` 的 `output_with_timeout()`）时会撞上三个坑，都已有单测守着：

1. **两个管道必须并发读**。先 `wait()` 再读管道，输出超过管道缓冲区（约 64KB）时子进程阻塞在写、
   我们阻塞在读 → 死锁。std 的 `Command::output()` 内部就是这么做的，自己写容易漏。
2. **不能靠线程 `join()` 收结果**。`kill()` 只杀得掉**直接子进程**；git 会派生孙进程
   （`git-remote-https` / `ssh` / 凭据助手），它们**继承了管道写端**，`join()` 会一直阻塞到孙进程
   自己退出——超时形同虚设。实测 `cmd /C ping -n 30`：kill 掉 `cmd.exe` 后读线程仍阻塞 **29.4 秒**。
   正确做法是读线程把结果 `send` 回来，主线程 `recv_timeout` 限时收集，超时就直接放弃这些字节。
3. **读线程要边读边发，不能读完了再发一次**。`read_to_end` 只在 EOF 时返回，而孙进程可能让管道
   **永不 EOF**——那样这批输出就永远送不回来（成功后静默丢掉整个 diff）。
   改成每读一块就 `send`，并用一个 `None` 消息标记「这个管道 EOF 了」，
   主线程收到两个 EOF 标记才提前结束，否则按预算收尾。
4. **别靠消息到达顺序区分 stdout/stderr**——两个读线程是竞速的，消息必须自带标记。

另外：`wait-timeout` 这类 crate 只解决 wait 的超时，管道还是得自己并发读，省不了几行却多一个依赖，
所以这里选择手写。

### 焦点陷阱的可聚焦选择器：`<summary>` 没有 tabindex 属性

写 focus trap 时用 `[tabindex]:not([tabindex="-1"])` 是匹配不到 `<details>` 的 `<summary>` 的——
它由浏览器**隐式**赋予可聚焦性，DOM 上并没有 `tabindex` 属性，必须把 `summary` 单独写进选择器。

这个漏项会造成**真回归**而不是小瑕疵：陷阱内若只剩一个被匹配到的元素（典型是错误框里
「详细信息」+「确认」，只有「确认」匹配得上），`first === last`，Tab / Shift+Tab 双向都被拦回它自己，
`summary` 彻底键盘不可达。**加焦点陷阱是在改键盘可达性，必须核对陷阱内每个原本可达的元素仍可达。**

### read_to_string().unwrap_or_default() 会把文件清空

`git_ignore_add` 原本 `read_to_string(&f).unwrap_or_default()`：遇到非 UTF-8 的 .gitignore
（中文 Windows 上的 GBK 文件很常见）返回空串，随后把「空串 + 新行」写回 → **原内容全丢**。
读文件失败要报错，不要降级成"当作空文件"，因为下一步往往是写回。

### SVG 表现属性里的 var() 不能赌

`stroke="var(--graph-line)"` 看着和 CSS 里一样，但它是 **SVG 表现属性**，不是 CSS 声明。
表现属性按 CSS 值解析时对 `var()` 的支持在 WebKitGTK 上不可靠；而这个项目要同时跑
Windows(WebView2) / macOS(WKWebView) / Linux(WebKitGTK) 三端。

要命的是它**失效的方式**：变量解析不出来，属性值整体非法 → 该属性被整个忽略，
`stroke` 回到初始值 `none` → **连线直接消失**，而不是退化成灰色或黑色。
一个静默的、只在某个平台上出现的视觉回归。

改法：凡是靠 CSS 变量给色的 SVG 绘制，都走内联样式绑定，
`:style="{ stroke: 'var(--graph-line)' }"`。内联样式是标准 CSS 解析路径，三端都稳。

### 与主题无关的颜色，用「亮度带」而不是 7 套 token

泳道连线色（`src/graph.ts` 的 `LANE_COLORS`）原本是 7 个固定 hex，在浅色主题下有 4 个
低于 3:1。直觉方案是「每个主题各一套 token」，但那要求把颜色提到 CSS 里，
又撞上上一条的表现属性问题，还得给 `graph.ts` 的纯函数塞进主题概念。

更好的做法是算一下**可行区间**：设色的相对亮度为 L。前景比背景亮时
`(L_fg+0.05)/(L_bg+0.05) ≥ 3` → `L_fg ≥ 3·L_bg + 0.10`；前景比背景暗时反过来。
于是对每个背景各得一条界：

| 背景 | L | 给出的界 |
|---|---|---|
| `#101014` dark | 0.0053 | L ≥ 0.1159 |
| `#1e1e2e` mocha | 0.0140 | L ≥ 0.1421 |
| `#282c34` one-dark | 0.0250 | **L ≥ 0.1750** ← 下界 |
| `#0d1117` gh-dark | 0.0055 | L ≥ 0.1164 |
| `#ffffff` light | 1.0000 | L ≤ 0.3000 |
| `#eff1f5` latte | 0.8785 | **L ≤ 0.2595** ← 上界 |

正确带是 **[0.1750, 0.2595]**。

**这里是本人踩过的坑**：第一版我拿「最暗的背景 `#0d1117`」当约束算出了 `L ≥ 0.117`，
但那个方向是反的。对**暗色**背景，紧的那一端是**最亮的**那个（one-dark `#282c34`），
不是最暗的——背景越亮，前景就越得跟着亮才够 3:1。
用 `L ≥ 0.117` 去卡，会放过 L=0.1195 的 `#616161`：它对 dark 3.07 ✓、对 gh-dark 3.06 ✓，
但对 mocha 只有 2.65 ✗、对 one-dark 只有 2.26 ✗。（对手证明完毕。）
**推广：算极值区间时，要问的是「哪一端最紧」，而不是「哪个最极端」。**

有了这个带，只要把 7 个色相各自调明度落进去，一份颜色就够用了——不动主题系统，
不在 SVG 里用变量，还能在 `src/graph.test.ts` 里把这个不等式**断言死**。
本轮实测最差对比从 1.89 提到 3.07，7 个色相一个没丢（只压明度）。

**推广**：需要「在浅色和深色下都成立」的颜色，先别急着做主题变体，
先算可行区间。区间非空就说明一份值够用，把不变量的推导（连同每个背景贡献哪一条界）
写进测试注释。

### `git config` 读不到值时，用 `--default ""` 区分「没配」和「失败」

`git config user.name` 在**键不存在**时返回 exit 1、stdout 空、**stderr 也空**
——注意 stderr 是空的，所以 `run()` 连诊断信息都拿不到。如果这里用
`.unwrap_or_default()` 兜住，就会把「没配过」和「仓库根本打不开」一起吞成空串，
设置页只显示两个空输入框，用户以为是自己的问题。

`git config --default "" user.name` 把「没配」变成 **exit 0 + 空输出**，
而真正的失败（目录不存在 → 进程起不来）仍然是 Err。于是可以用 `?` 正常传播真错误。

> 实测必须用 Node（或 Rust）如实传 argv。用 PowerShell 测这条会得到**相反**的结论：
> `--default ""` 里的空串会被 PowerShell 吞掉，参数错位成 exit 129
> `error: wrong number of arguments`，看起来像是这个选项不存在。见上面那条「空参数」的坑。

### 提交身份预设：关联只表示「上次从哪写入」，实际生效值以 git config 为准

`user.name` / `user.email` 是**合并后**的有效配置：仓库级、全局、系统级都可能参与。
所以预设关联（`gz.commitIdentity` 的 `active[repo] = presetId`）不能当成「当前身份」来展示，
它只表示这个仓库上一次是从哪份预设写入的。提交面板每次都重新跑 `git_get_user` 读实际值，
再与关联预设逐字比对：一致才显示预设来源，不一致就如实显示实际值并标注「不来自预设」。
这样全局配置覆盖仓库配置时不会撒谎。

三条配套规则：

- 保存时只有「实际写入的值恰好等于这份预设」才保留关联，否则解除。手改名字/邮箱也解除关联，
  避免关联指向一份对不上的配置、提交面板长期挂着「不来自预设」。
- 删除预设只清 `active` 里指向它的条目并提示，**不写任何 git config**。已写入的仓库身份
  保持不变；用户随后保存，写入的仍是当前字段值。
- 写入改为 `await`，失败时留在用户信息页并就地报错。原来 `configUser(...).catch(() => {})`
  是 fire-and-forget，失败也关窗，用户会以为保存成功。

坏数据回退在 `lib/commitIdentity.ts`：预设缺名称/名字/合法邮箱、id 重复、关联指向不存在的预设
都逐项丢弃；JSON 解析失败退回空存储。预设库只在本机，不随仓库同步，也不进 git 配置。

### 反馈机制的分工（四套机制各管一段，别混用）

同一个「删除」动作，改造前在四处遇到四种防护：删分支弹 420px 红框、删标签弹红框、
删工作流连点两次同一个按钮、关选项卡什么都不问。用户无法形成稳定预期。
以此为界固定下来：

| 机制 | 管什么 | 判据 |
|---|---|---|
| 居中确认框（`openConfirm`） | **可能丢失工作区改动或已保存记录**的操作 | 丢了要重新做一遍（重选目录、重新合并、重新生成） |
| toast（`ui/toast.ts`） | 操作**成功**的反馈，以及事后补偿式提示 | 只报「已发生」，不要求用户决策 |
| 右键菜单（`ui/ContextMenu.vue`） | 同一对象的**次要操作入口** | 主路径单击、次要路径进菜单 |
| 原生 `title` | 逐行/大量元素上的补充说明 | 数量级在几百，包组件会卡（`ui/Tooltip` 只给按钮类） |

两条由此得出的具体规则：
- **不加确认也算对**：「移出分组」不加确认是刻意的——同一面板下方一次点击就能加回来，
  完全可逆。危险操作到处确认会让确认失去意义。
- **可逆操作要让它看起来可逆**：不加确认时，把「怎么撤销」写进 `title`
  （「移出分组（回到标签栏，可在下方列表点回来）」）。

### 按钮文案要写后果，不要写「确认」

同一个「确认」并排出现在两个弹窗里，意思却相反：危险框里是「**执行这个不可逆操作**」，
错误框里是「**我知道了，关掉**」。用户建立了「看到确认要小心」的直觉后会在错误框里犹豫；
反过来习惯了「确认 = 关窗」之后，会在危险框里形成误点惯性。
现在 `ConfirmState.okText` 让危险框直接写动词（「删除分支」「丢弃这些提交」「放弃合并」），
错误框改成「知道了」，默认回落到「确认执行」。
**把后果写在按钮上，比任何警告文案都有效。**

### 全局快捷键必须先判焦点

`onGlobalKeydown` 原来只挡 `e.isComposing`，于是 `Ctrl+1..9` / `Ctrl+B` / `Ctrl+Shift+L/R` /
`F5` 在**任何输入框里都会生效**。最难受的一例：在设置弹窗的输入框里按 `Ctrl+B`，
分支切换器（z-50）直接盖在设置弹窗（z-30）之上，层级瞬间错乱。

两条断言：
1. 输入框内只放行 `Esc`（要能关弹层）、`Ctrl+Tab`（切标签是全局导航），
   以及「关掉自己正待着的那个切换器」——在切换器搜索框里按 `Ctrl+P` / `Ctrl+B` 得能关。
2. `preventDefault()` 要放在**确认确实有可做的事之后**。过去它在最前面，
   一个仓库都没有时 `Ctrl+P` / `Ctrl+1` 也被吃掉，用户按下去毫无反馈——这叫按键吞噬。

### Tailwind v4 只把「用到的」令牌写进产物

首轮 `@theme` 加完令牌后 grep 产物，`--text-2xs` / `--radius-xs` / `--container-dlg-sm` /
`bg-elevated` / `shadow-elev-1` / `.surface` **全部 MISS**——看着像没注册，其实只是没人用。

验证方法：临时建一个 `src/__twprobe.ts`，内容是一个包含所有新类名的字符串常量，
`vite build` 后 grep 产物，验完删掉。**「产物里没有」不等于「没注册」，
但「产物里有」才等于「真的能用」**，而后者才是要验的。

### `duration-*` 在 v4 里没有命名空间

`tailwindcss/theme.css` 只有 `--default-transition-duration: 150ms` 与 `--ease-*`，
**没有 `--duration-*`**——`duration-150` 这类只吃裸数值。所以
`@theme { --duration-fast: 110ms }` 不会生成 `duration-fast`。
改法：时长变量放 `:root`，再用 `@utility duration-fast { transition-duration: var(--dur-fast); }` 包一层。

### `@utility` 定义的类排在核心工具类**之后**

实测构建产物的字节偏移：`.border-destructive` 17616、`.bg-elevated` 20715、`.text-base` 25337，
而 `.surface` 在 **29129**。同一元素上两者优先级相同（都是单类选择器），**后出现的赢**。

因为 `.surface` 里写的是 `background:` 和 `border:` 简写，于是：

- `class="surface border-destructive/40"` → 红边被还原成 `var(--border)`
- `class="surface bg-primary-soft"` → 底色被还原成 `var(--elevated)`

规则：这类「组合式表面」工具类只能用在**默认描边 + 默认底色**的标准情形；
要改底色或描边色就手写那一组（`bg-elevated border border-<色> shadow-elev-4`）。
抽象掉的东西一旦要破例，破例的成本会立刻暴露出来。

### 加一层要往「上」加，不要往下腾地方
**这一条是踩了坑之后改回来的，前一版的做法是错的。**

为了给浮层腾出第四层，我第一版把各主题的画布整体压暗了一档（默认深色 `#101014` → `#0d0d12`），
并把 Catppuccin Mocha / One Dark 的 `background` 与 `card` 对调。结果用户第一句话就是
「我感觉没之前的背景色好看了」——**因为配色是用户挑的，而层次是新需求；不能为了满足新需求去动用户已经认可的东西。**

正确的做法是**只往上加**：原封不动保留各主题的 `--background` / `--card` / `--muted`，
只新增一个比画布亮的 `--elevated` 给浮层用。用户唯一看到的差别就是「弹窗比背景亮」，其余一切照旧。

同理，`--muted` **不参与层次排名**：它在深色主题里比卡片亮（读作抬起），在浅色主题里比画布暗（读作内嵌），
两种都成立 —— 因为它总是叠在别的表面上，不是一层独立的表面。硬要把它塞进「越靠上越亮」的阶梯里，
就会像我第一版那样被迫去改 `--card` 与 `--background`。

唯一不可让渡的约束只有一条：**`--elevated` 必须比它盖住的画布亮**，否则弹窗显得比背景还凹。
（浅色主题里卡片本来就是 `#ffffff`，浮层到顶了，那层次就靠阴影区分。）

验证方法：把改后的 `style.css` 与改前的逐主题、逐令牌名做一次 diff，**结果里应该只有新增的令牌名，
没有一个既有令牌的值发生变化**。

### 换令牌系统时，旧令牌的「残留引用」比新令牌的缺失更危险

新令牌没生效，通常一眼能看出来（样式是 0）；但旧令牌残留会**静默地把新值改回旧值**，
看起来「设置了但没反应」。这次踩到两处，都是我自己埋的：

1. **`@theme inline` 尾部留了一行旧映射**：`--radius-md: var(--radius)`。Tailwind v4 的 `@theme`
   与 `@theme inline` 写进同一组 CSS 变量，**后写的赢**，于是 `@theme` 里新定义的
   `--radius-md: 7px` 被改回 `var(--radius)`（`0.375rem`）。整个圆角中档失效，而 `grep --radius-md`
   在源码里看到的是 7px —— 只有把**产物**里解析出来的值打出来才发现是 4.875px。
2. **`rem` 在本项目不等于 16px**。`src/settings.ts` 把 `html { font-size: settings.fontSize + "px" }`
   写成用户可调（默认 13px），所以 `22rem = 286px` 而不是 352px。我把弹窗宽度写成 rem 并注释成
   「352px」，实际渲染出来窄了两成。**字号档位是「正文变多大」（该跟 rem），
   弹窗宽度是「一块版面有多宽」（该用 px），两件事。**

规则：**改令牌系统时，先 `grep` 旧令牌名的全部引用（含 `@theme` / `@theme inline` 这类映射），
再在 clean build 之后从产物里核对解析值**——源码里的定义正确，不等于浏览器算出来的正确。

### 输入框的底色不要和它所在的表面拉开色差，形状交给描边

输入框沿用 `--background`（画布色）本来是通的——浅色主题下画布比卡片暗一点点，
看着就是个内嵌的框。问题出在深色主题：新加的浮层 `--elevated` 比画布**亮**，
于是画布色填进去就成了「比弹窗更黑的洞」，加上 `--border` 对这个表面几乎不可见
（描边和底色差值只有 1.1x），整个控件读起来就是**禁用态**——用户的原话。

**但第一版的修法只对了一半。** 我按「比所在表面差一档才看得出是输入框」的思路，
深色往上抬、浅色往下压（light `#efeff0` / latte `#e7e7eb`）。用户截图回了一句
「还是很深」——采样发现弹窗底是 `#FFFFFF`、输入框是 `#E7E7EB`，
而他原来的输入框是画布色 `#EFF1F5`。**我把它改得更深了。**

三条结论：

1. **控件的底色要相对于「它所在的表面」定，不是相对于画布定。** 输入框几乎都出现在弹窗
   （`--elevated`）里，所以该和 `--elevated` 比。这也解释了为什么 `--muted` 在这里不好用：
   它在深色主题里比 `--elevated` 还暗。
2. **方向是「靠近所在表面」，不是「拉开一档」。** 深色主题取比所在表面**亮**一档
   （不亮就是个更黑的洞）；浅色主题**直接取白**——白底 + 描边就是标准做法，
   给灰底才会读成「已禁用」。**「差一档才看得出是输入框」是我自己编的规则，
   而真实的形状线索是描边，不是底色。**
3. **亮多少不是审美问题，是可测量的上限。** 底色越亮，浅色文字（placeholder 用
   `--muted-foreground`）的对比度越低。扫一遍「在所在表面上叠 `--foreground` 百分之几」
   就能求出深色主题的最大值：dark 4.5% / mocha 8.0% / one-dark 5.0% / github-dark 5.0%。
   注意 one-dark 只能抬 1.10x —— 它的 `--foreground` 本来对比度就低，没有余量。
   **这就是为什么这类值要写进 `check-contrast.mjs`，光靠眼睛调会调出可达性回归。**

教训一句话：**用户说「太深」的时候，先确认你要改的那个值现在是多少、原来是多少——
我当时的「修」是把浅色主题从 `#EFF1F5` 改到 `#E7E7EB`，方向正好相反。**

### 「土」是有成因的：低明度 + 高饱和度的褐色，而它通常还兼着另一个角色

用户指着一个色值说 `#a16207`「太丑了，土里土气的」。`#a16207` 是 HSL(35°, 92%, 33%) ——
**色相落在橙褐之间、饱和度拉满、明度只有三分之一**，这三个数凑一起就是「土」的配方：
它既不够暗到像深棕那样沉稳，也不够亮到像金色那样有光彩，卡在中间成了芥末黄。

三条可复用的结论：

1. **同一个色值担两个角色时，先问「哪个角色在限制它」。** `#a16207` 既是 `--c-conf`
   （当文字渲染）又是 `--badge-warning-bg`（徽标底）。徽标底其实完全可以变亮，
   是文字角色把它摁在了低明度上 —— **于是两个角色一起丑。** 拆开赋值，徽标立刻能变成金色。
2. **有些色族在约束下无解，换色值解决不了，只能换色系。** 我第一轮换成青铜 `#8f5300` +
   金色徽标 `#e5a821`，**被用户当场否决：「不要大地色系，太土了」** —— 只把一个褐色换成
   另一个褐色，说明我没看到问题的结构。真正的约束是：`--c-conf` 兼作文字色就必须够深
   （≥4.5:1），而**黄色的深色版必然是橄榄色、橙色的深色版必然是赭石色**，那正是大地色系。
   所以「黄/橙」这一族在「不要大地色系」下**根本没有解**。
   **该问的不是「换成哪个色值」，而是「这一族还能不能用」。** 换掉整个色系之后一次就过
   （湖蓝 cyan：`--c-conf #0b5f77`、`--badge-warning-bg #0e7490`）。
3. **顺着审美抱怨去查，经常会翻出一个可测量的缺口。** 这次查下去发现 `--c-conf`
   在 catppuccin-latte 的 `--card` 上只有 **4.05:1** —— `check-contrast.mjs` 从来没检查过
   任何 `--c-*` 语义色，因为**它们被当成了「只给图标上色」**（图标只要 3:1）。
   而 `--c-conf` 恰好被当文字用了（侧栏「↓N 落后」计数）。
   **「这一族 token 只用来做 X」是个需要核实的假设，不是事实。**

补记：修完把 `--c-conf` 明确列为「当文字用」并写进 `check-contrast.mjs` 的第 4 组检查。
**一条规则只要没进脚本，它就只是一句注释。**

附：**给用户挑色，做色卡比描述色值有效得多。** 色卡用一次性 Node 脚本手写 PNG 编码器生成
（`zlib.deflateSync` + 自写 `crc32` 表 + `IHDR`/`IDAT`/`IEND` chunk，纯内置模块无依赖），
行内画出「徽标 / 文字压在实际卡片色上 / 冲突标记行 / 纯色块」，**每个候选都先算对比度再画**。
用户看到的是「这个颜色在我的界面里长什么样」，不是 `#0e7490` 这样的字符串。

### 一个「徽标」不该长成「按钮」

用户指着顶栏的 `↑16` 和提交历史里的分支名说「这种胶囊样式很丑」。
两处的共同点是：**饱和实心底 + 白字 + 全圆角** —— 那是按钮的配方，不是标注的配方。

三条结论：

1. **形状和颜色要一起问。** 用户抱怨的是「样式」，只改颜色不改形状（或反过来）都只解决一半。
   实心填充 + 全圆角 = 药丸 = 读起来像按钮；淡底 + 小圆角 = 标签 = 读起来是标注。
2. **对比度不是越高越好，高于需要的部分全是噪音。** 实心底为了压住白字，文字对比必然被拉到
   12:1 以上；改成「淡底 + 同色系文字」后只要 4.5:1 就够，可读性一样而安静得多。
   一排提交里最吵的不该是标签。
3. **顺手牵出来的：** 改徽标底色时发现深色主题的 `--badge-warning-bg` 是琥珀 `#a87d2e`，
   正是用户上一轮否定的大地色系 —— 它只因为不在浅色主题里而逃过了那一轮。
   **同一个语义色在多套主题里要一起看，不然会漏。**

### 选中态统一走 --row-selected-*，文字回到前景色

列表行 / 分支行 / 文件行原先各自写 `bg-primary/10`、`bg-primary/15`、`bg-primary-soft`，
深浅不一；更麻烦的是选中时常用 `text-primary`，而主色文字压在 16% 主色底上，
在 light / latte / xp 上只有 3.7–4.2:1 —— 选中反而比未选中更难读。

现在的规则只有两条：

1. **底色走 `--row-selected-bg`（弱选中）/ `--row-selected-strong`（多选强选中）。**
   弱档直接引用 `--primary-soft`，Win7 / XP 在各自 token 块里把它覆盖成 Aero / Luna 的淡蓝，
   因此选中色自动跟随皮肤，不需要任何 `[data-theme]` 专用选择器。
2. **选中文字用 `--foreground`，主色只留给图标、左侧条、顶部条。**
   层级靠字号与字重表达，不拿对比度换；`check-contrast.mjs` 已按合成后的选中底色
   检查前景色 ≥4.5:1。

改选中态时先 `grep` 旧的 `bg-primary/xx` / `text-primary` 组合，别只改当前组件；
同一语义在不同弹窗里各写一套，迟早漏掉某个浅色主题。

### 选中底色不能盖住泳道，嵌套辅助文字也要跟随选中状态

历史行的点击区域可以覆盖整行，底色只能从泳道右侧开始。SVG 在行元素之前绘制，
直接给整行加背景会把连线一起染色；Win7 / XP 的不透明选中底甚至会完全遮掉泳道。
现在用独立背景层限定绘制范围，整行鼠标命中与原来的内容起点均保留。

此前对比度检查只测前景色与选中背景，没有覆盖绘制顺序，也漏了重命名旧名称这样的
嵌套 muted 文案。旧名称选中时改用前景色，删除线仍表达旧文件身份；检查扩充到
画布、卡片、浮层三类选中底。该静态检查不覆盖实际绘制，应保留以下人工复现步骤：
Win7 / XP 选中历史行确认节点与连线不断裂；light 选中重命名行确认旧名称仍清楚。

历史元信息不能固定挤占主题宽度：限制在行宽的 35%，按历史区容器宽度在窄栏收起
hash，仅保留作者与时间；标题、完整 hash 和完整日期仍可通过原生 title 查看。

### 减少动态效果时，保留「状态反馈」但去掉位移与延迟

`prefers-reduced-motion: reduce` 下全局把 transition / animation 压到 0.01ms，
但仓库切换的三栏入场如果连淡入都没了，用户会失去「已经切过去了」的反馈。
所以单独把 `.repo-in-*` 的 `animation-duration` 放回 `--dur-fast`，只保留透明度；
stagger 延迟归零，位移改走 `repo-in-fade`，按钮按压缩放也一并取消。
**「减少动态效果」不等于「什么都不能动」，它针对的是位移、缩放和延迟，不是状态变化本身。**

### PowerShell 的 `.Split()` 是按字符切，不是按子串切

`"...--c-conf: #8f5300;...".Split("--c-conf: #8f5300;")` 会按 `-`、`c`、`o`… 每个**字符**切开，
于是「替换前先断言命中数」这种守卫报出 `x6305` 的荒唐数字 —— 守卫等于失效。
（`String.Replace(string, string)` 本身是对的，所以替换结果没错，**错的是计数**。）
**改 CSS 这类多值替换，用 Node 脚本 + `split(...).length - 1` 断言行数，别用 PowerShell 的 `.Split()`。**

### 丢弃暂存改动：三条路里只有一条能用

做「丢弃暂存区全部改动」时，直觉上最合适的是 `git restore --source=HEAD --staged --worktree -- <paths>`
—— 一条命令就同时把暂存区和工作区还原。**但它在空仓库（还没有 HEAD）下报 `fatal: could not resolve HEAD`**，
而「刚 `git init`、只 add 过、还没提交」恰恰是最需要这个功能的时候。
`git reset --hard HEAD -- <paths>` 也不行（`fatal: Cannot do hard reset with paths.`）；
`reset HEAD -- <paths>` 之后再 `checkout -- <paths>` 会在新增文件上失败（reset 后它成了未跟踪，
`checkout` 对它报 `pathspec ... did not match` 并整体失败）。

最终用两步分区：`ls-tree -r --name-only HEAD -- <paths>` 分出「在 HEAD 里」和「不在 HEAD 里」，
前者 `checkout HEAD --`、后者 `git rm`。

顺带记两条反直觉的：

- **`git rm` 不认 `--end-of-options`**（`checkout` 和 `ls-tree` 反过来认）。
  `git rm -q -f --end-of-options -- c.txt` 会报 `fatal: pathspec '--' did not match any files` 整个失败，
  只能用 `git rm -q -f -- <paths>` 靠 `--` 挡。
- **`git checkout -- <path>` 是从「暂存区」取内容**，不是从 HEAD。对已经暂存的改动写这条等于什么都没做，
  必须写成 `checkout HEAD -- <path>`。这个错误不会报错，只会静默不生效。

还有一个设计上的取舍：判「有没有 HEAD」要**单独用 `rev-parse --verify --quiet HEAD`**，
不能靠 `ls-tree` 失败兜底 —— 那会把「仓库损坏」也当成「都没提交过」，然后把文件删掉。

### 测试真正的价值是逼你走那条没探过的路径

这个功能我先跑了 5 轮真实 git 探针，把修改/删除/重命名/新增/空仓库/`-` 开头的文件名全测了一遍，
自认为覆盖够了。补单测时顺手加了合并冲突，结果 **AA 冲突那条断言是错的**：
我以为「两边都新增 = 这个路径不在 HEAD 里」，其实 **HEAD 就是其中一边，所以它确实在 HEAD 里**，
走的是 `checkout HEAD` 而不是 `rm` 分支。

修正断言之后才想到去问：**那到底哪种冲突形态会走到 `rm` 分支？** —— 是 `DU`（我方删除、对方修改），
而这条路径我从来没探过。补上之后它通过了，说明实现是对的，但**如果它没通过，我原先那 5 轮探针一个都发现不了**。

教训：探针覆盖的是「我想到的输入」，测试覆盖的是「我没想到的分支」。
写完实现要专门问一句：**哪条分支是我从没跑过的？**

### 想知道用户实际在用什么设置，去读 WebView 的 localStorage

用户说「提交信息框的字太大了，不跟随设置里的字体，固定为 14px」——
这话有歧义：如果他的字号是默认的 13px，那「太大」和「固定 14px」就自相矛盾。
与其猜或者反问，不如直接查：

```
%LOCALAPPDATA%\com.gitzen.app\EBWebView\Default\Local Storage\leveldb\
```

里面存着 `gz.settings` 的 JSON。两个要点：

- **应用在跑的时候这些文件是锁住的**（`EBUSY: resource busy or locked`），先 `Copy-Item` 到临时目录再读。
- 值按 origin 分开存（`http://tauri.localhost` 是打包版、`http://localhost:5173` 是 dev），
  而且字符串可能跨 leveldb 块存放、中间混进二进制字节。
  最稳的是把整个文件按 `utf16le` 解出字符串再正则找 `fontSize`，**不要试图解析整段 JSON**。

查出 `"fontSize":16` —— 于是 `text-base` = 1rem = 16px，14px 确实是变小，请求自洽，可以放心动手。
**一个含糊的需求，往往能用一次取证变成明确的。**

### `cn` 会合并冲突的类，但只认它认识的类

`src/lib/utils.ts` 的 `cn` = `twMerge(clsx(...))`，而 `twMerge` 懂得 Tailwind 的类组，
所以组件基类里的 `h-8 w-full text-base` 会被传进来的 `class="h-7 w-16 text-sm"` 覆盖掉 —— **后写的赢**。

但**自定义 `@theme` 键生成的类它不认识**。`text-fixed` 不在 `tailwind-merge` 的知识库里，
于是 `text-base` 和 `text-fixed` 会**同时留在 class 上**，谁生效由产物 CSS 的顺序决定。

实测产物字节偏移：`.text-base` 26073 → `.text-fixed` 26171 → `.text-sm` 26364。
同一个 `--text-*` 命名空间里按**字母序**排（base < fixed < lg < sm < xl），所以 `text-fixed` 赢 `text-base`。

教训：给自定义令牌起的名字，**字母序决定了它会盖住谁**；拿不准就去产物里量偏移，别猜。

### 「操作失败」不等于「状态没变」

`App.vue` 的 `run()` 原本只在成功路径刷新，隐含假设是「失败了就什么都没发生」。
这个假设是错的，而错得最明显的地方正是**合并冲突**：`git merge` 因为冲突 exit 1，
但冲突文件已经写进索引了——**命令报错和状态改变同时成立**。

同类的地方还有：`git pull` 失败但 fetch 已经更新了远程跟踪分支、`git checkout` 中途失败……
所以规则应该是 **操作结束后一律重拉，不看成功与否**。刷新只走本地 git 调用（不含网络），
成本远低于「界面撒谎」的代价。

配套的一条：**冲突不是错误**。用户没做错什么，git 只是停在中途等人解决，
弹红色错误框会让人以为整个操作失败了。判断方法是从 `status.files` 里找未合并文件
（`src/lib/conflict.ts`）：有冲突就正常提示「N 个文件冲突」，没有才当失败抛出去。

顺带记一个**为什么测试没覆盖它**：这个 bug 在 `App.vue` 里，而 `run()` 不是纯函数，
`*.test.ts` 那套自检脚本够不着它。能钉住的只有后端前提——
`merge_conflict_fails_but_state_changes` 断言「命令返回 Err」与「status 出现冲突文件」同时成立，
把「失败即无变化」这个错误假设从根上否掉。**前端逻辑越是长在组件里，越容易整类漏测。**

### 别让「关闭弹窗」顺手清掉业务状态

工作流进度弹窗原来用一个 `wfRun` ref 同时承担两件事：**执行的进度数据**，以及**这个弹窗开着吗**。
于是 `@click.self="wfRun = null"` 关掉弹窗，等于把执行进度也抹掉了——而循环下一步就要读它。
更糟的是崩得悄无声息：`const st = wfRun.value.states[i]!` 写在 `try` 之外（内层 try 只包住
`execStep` 那一次调用），抛出的 TypeError 直接穿透，`busy` 在 `finally` 里照常复位，
用户看到的现象只是「弹窗没了，流程也不动了」。

修法是把两件事拆开：`wfRun`（状态，执行期间不清空）+ `wfRunOpen`（可见性）。关闭只是
`wfRunOpen = false`；失败时如果弹窗已被关掉，再把它重新打开，让用户看见原因。

推广一句：**只要一个 ref 既表示「数据」又表示「界面可见性」，它的关闭路径就具备了清空业务状态的能力。**
多步操作、上传、长任务这类「关掉窗口但事情还在跑」的场景都会踩到。

### 重试要从失败处续跑，起点必须沿用第一次记录的

按顺序跑的流程失败后，前面的步骤（checkout / merge / 暂存）**已经生效了**，从头重跑不但慢，
还会把已经切走的分支再切一遍。所以重试要带 `fromIndex = 失败下标`，并保留已完成步骤的状态。

一个反直觉的点：**续跑时的「起始分支」不能重新记录**。`executeFlow` 一开始会记下
`status.branch` 作为「最后切回哪里」的依据，但失败的流程很可能已经切到别的分支上了——
重试时重新记录，就把「切回起始分支」指到了错误的目标。做法是让 `executeFlow` 接一个
`resume?: { fromIndex, startBranch }`，续跑时把第一次的值原样传回去。

配套的：**「因切走仓库而中止」这种失败不该给重试按钮**。起点分支属于另一个仓库，重试没有意义。
用一个 `repoChanged` 标记区分开，比让用户点了按钮再看到一条莫名其妙的错误要好。

### 一个「全部为否」的检查结果，先怀疑检查本身

我核对构建产物里有没有新生成的工具类时，用 PowerShell 写成
`(Select-String -Path $css -Pattern $k -SimpleMatch -AllMatches).Matches.Count`，
结果**连 `.truncate` 这种满屏都在用的类都报 0**。差点据此判定「新类没生成」而去改样式文件。

换成 `Get-Content -Raw` + `.Contains('.w-28{')` 立刻全为 true；再用 node 打印上下文，
能直接看到 `.max-w-\[7rem\]{max-width:7rem}` 就在产物里。

规则：**当一个检查对「你知道必然存在」的样本也返回否，先验证检查本身**。
尤其是一次性验证脚本——它没被任何人 review 过，出错时你怀疑的却是被它检查的代码。
（同一个道理在 `docs/NOTES.md` 的「PowerShell 的 `.Split()` 是按字符切」那条里已经出现过一次。）

### `vue-tsc` 不检查模板结构，只有构建会

「TypeScript 类型检查」很容易被当成「语法检查」，它不是：组件**少写一个结束标签**，
`vue-tsc --noEmit` 照样 exit 0 —— 它检查模板里**表达式**的类型，不检查元素是否配对。

写工作流拖拽时漏了一个 `</VueDraggable>`，`vue-tsc` 全程绿灯，是 `vite build` 报
`[vite:vue] Element is missing end tag` 才暴露的。实测复现（临时探针组件 + 临时 import）：
`vue-tsc` exit 0、`vite build` **exit 1**。

规则：**`pnpm verify` 末尾必须有一步 `vite build`**。它是目前唯一能拦住模板结构错误的关卡，
而这类错误的后果恰好最严重——SFC 编译失败是白屏，不是「某个功能不好用」。
代价只有约 7 秒。

### 拖拽结束后，浏览器会把 click 补在「最近共同祖先」上

`mousedown` 与 `mouseup` 不在同一个元素上时，浏览器把 `click` 派发到两者的**最近共同祖先**。
这一条同时解释了两件看起来无关的事：

- 从分组下拉里把成员拖到标签栏，松手后下拉会被关掉 —— mouseup 落在下拉那层 `fixed inset-0`
  的背板上，click 的最近共同祖先是背板，而背板上的 `@click` 正是「点外面关闭」。
- 拖完会「顺手」执行一次点击（把仓库切走、把分组折叠）。所以可拖的列表项，它的 `@click`
  必须挡掉刚结束的那次拖拽（本项目用 `itemDragged()` 读一个标记，标记用 `setTimeout(..., 0)`
  复位 —— click 在 mouseup 之后、定时器之前派发）。

**只要一个元素既能拖又能点，就要同时处理这两个后果**：点击该不该补执行、以及那个冒泡到祖先的
click 会不会触发别的动作。只处理一半，就会出现「拖完莫名其妙切走了」或「拖完浮层自己关了」。

### 浮层底下那层背板会吃掉 `elementFromPoint`

浮层的背板（`fixed inset-0`，职责是接住「点外面关闭」）盖在所有可见内容之上，于是拖动时的
`document.elementFromPoint(x, y)` **只会拿到背板**，`closest()` 找不到任何真正的落点。

两条出路：把被拖动的那一层抬高（会连带改变点击行为，得再补几个守卫），或者**用元素矩形自己算**
（`getBoundingClientRect()` 比坐标）。本项目选后者：落点矩形在拖动期间是稳定的，而且不动
z-index 就不会误伤「点外面关闭」。

另一个坑是**落点需要三个返回值，不是两个**：

- `null` = 没落在任何能放的地方 → 什么都不做
- `""` = 落在目标容器的空白处 → 执行「取消归属」这个动作
- `"名字"` = 落在某个具体目标上 → 移到那里

只有 `null` 和名字两档时，「拖到空白处松手」会被当成「落在容器上」，于是静默执行了取消归属 ——
用户以为拖丢了，其实东西已经被移出去了。

### 绝对定位的居中基准是「定位父级」，不是「要居中的那个东西」

`absolute top-1/2 -translate-y-1/2` 居中的是**定位父级的 padding box**，不是它下面的那个控件。
所以父级只要带**不对称**的上下内边距，图标就会偏，偏的量恰好是上下内边距之差的一半。

分支搜索框踩的就是这个：父级是 `relative px-2.5 pb-2`（只有下边距 8px），
图标因此比输入框中心低 4px。另外三处同款写法没事**纯属巧合** —— 它们的父级恰好没有内边距，
或者上下对称（`p-2`）。

规则：**想让图标相对某个控件居中，就让定位父级恰好是那个控件**，别把 `relative` 加在带内边距的
外层上。写死的 `top-3.5` 也能「对上」，但它固化的是计算结果 —— 下次改内边距、或者改字号导致
控件高度变化，就又错了。

### 树形层级：缩进只说明「更深」，不说明「属于谁」

分支树此前只用 12px 缩进表达层级。问题不在数值小，而在**缩进是单维信号**：它让每一行知道自己比
上一行深，却不告诉读者这一行归谁 —— 层数一多，视线就得往上回溯去找父节点。**引导线补的正是这条
回程路。** 用户否掉了「把单子文件夹压平」的方案（那是另一种解法：不表达层级，而是消除无信息的层级），
所以这次只做可视化，不动数据。

三条实现要点：

- **chevron 列之间永远相差一个 STEP。** 第一版我只把步长从 12 加到 16，用户立刻问「红框区域为啥没有缩进？」
  —— 一级栏由 `App.vue` 用 `px-3` 渲染（起点 12），树的第一级原先也从 12 开始，**两者共用一条竖线**，
  于是「第一级」看着和组标题平级。树的起点必须是 `12 + STEP`。**层级要能被读出来，参照物得先在位。**
- **引导线的 x 要落在上一层 chevron 的中心**，而不是按缩进等距排。落在 chevron 中心，线才像是从
  那个节点「长下来」的；最上面那条还要一路连到一级栏的 chevron 中心，否则它就是半空中的一截。
- **统一行高要统一绝对值，不能统一倍率。** 文件夹名比分支名小一档（`text-xs` vs 继承的正文），
  行高若写无单位的 `1.25`，会各自乘自己的字号（13×1.25 ≠ 16×1.25），两种行高交替出现，节奏就是断的。
  这里用 `lineHeight: '1.25rem'` 内联赋值，而**不用 `leading-*` 工具类** —— 工具类与 `text-xs` 自带的
  `line-height` 谁生效，取决于产物 CSS 里的先后顺序（见上面 `@utility` 那条），不该赌。
- **引导线是装饰**：`aria-hidden="true"` 别让读屏念出来，`pointer-events-none` 别吃点击。

### `<label>` 里放 `<button>` 会顶掉它关联的那个输入框

`App.vue` 的工作流确认弹窗原来用一个 `<label>` 直接包住输入框，靠隐式关联给输入框取可访问名
（标签文字就是名字）。后来这一行要加一个前缀下拉，而 `ui/Select.vue` 的触发器是 `<button type="button">`，
于是结构变成 `<label>` 里依次是 `<span>`、`<button>`、`<input>`。

**`<button>` 也是 labelable 元素。** 规范取「tree order 里第一个 labelable 后代」当 label 的关联目标，
所以关联从输入框变成了那个按钮 —— 点标签文字会去激活按钮（把下拉打开），而不是聚焦输入框。
页面不报错，类型检查也全绿，只有人去点那行文字才会发现。

改法是拆开：`<label :for="id">` + `<Input :id="id">`。

一句话记住：**「能包就包」的隐式关联，只在被包住的都是纯文本时才安全。**
一行里一旦多出第二个可交互元素，就该换成显式的 `for`/`id`。
labelable 元素 = `button` / `input`（非 hidden）/ `meter` / `output` / `progress` / `select` / `textarea` ——
往一个 `<label>` 里加这类元素之前，先问一句「这一行是不是还有个 label 包着」。

### 切分字符串时，空查询必须提前返回

`src/lib/diffSearch.ts` 的 `buildSegments` 第一版没处理查询为空。看着像不可能发生（调用方都是
`q.trim()` 之后才用），但 `text` 是 `" "` 这种纯空白行时，`indexOf("")` **恒返回 0** ——
切片循环要么一步不前进，要么切出一串空片段。

`src/lib/diffSearch.test.ts` 把它抓出来了。值得注意的是：**这条用例写的是 diff 里的空行与纯空白行，
也就是最常见的一种输入，不是边角料** —— 写测试时以为自己在下饵，抓到的是主干。

一句话记住：**`indexOf("")` 返回 0，是真值不是「没找到」**。切分循环进之前先 `if (!query) return null;`。

### 多文件 diff 的命中要跨文件连续编号

只搜「当前打开的那个文件」写起来更简单，但 `Enter` 的语义会变成「当前文件里的下一个命中」：
走到文件末尾就停住，用户以为「就这么多」，其实别的文件里还有。命中编号改成跨文件连续、
走完环形回到第一个之后，`Enter` 才是一条完整的走查路径。

代价是**跳转会顺手改掉左列表的选中项**（命中在别的文件就先切过去）。这是有意的：搜索期间
「选中的文件」由命中位置决定。反过来说，用户手动点左列表时必须把游标挪到该文件的第一个命中
（`DiffViewer.vue` 的 `pickFile`），否则会出现「计数停在 A 文件、高亮却在 B 文件」。

一句话记住：**跨文件的功能，编号和游标的定义域也要跨文件**，只改渲染不改游标会得到
「看起来在工作、其实半途而废」的交互。

### diff 内搜索合并为 useDiffSearch（DiffViewer / FileHistoryModal 共用）

两处搜索状态机（DV 多文件分段、FH 单段）原先逐字复制，现收敛到
`src/composables/useDiffSearch.ts`，搜索栏 UI 收敛到 `components/DiffSearchBar.vue`。
差异只经 opts 注入：`activeSection`（当前渲染段）、`onHitInOtherSection`（DV 切 selectedFile）、
`root`（焦点/DOM 查找范围，避免两个弹层同时存在时选错）、`focusBackSelector`（关搜索后焦点交还）。

- **`cur` 无命中统一为 -1**（FH 原来用 0）；`hitRow` 统一为「当前段内的命中行号，不在当前段就是 -1」。
- **FH 搜索栏补上上一个/下一个 Tooltip，header 搜索按钮改用 `[data-search-toggle]`**（原组件 ref）。
- composable 对 `lib/diffSearch` 用显式 `.ts` 扩展名 import：自检脚本用 Node strip-types 直跑，
  ESM 不做无扩展名解析；tsconfig 因此开启 `allowImportingTsExtensions`（源码里仅此一处显式 `.ts`，其余仍走 bundler 解析）。

### 给「偶尔才用」的功能加开销，先问不用的时候付多少

diff 行的渲染原本是纯文本。加搜索最直接的做法是每行都切一遍片段，命中就包 `<span>`。
但**绝大多数时间没人开着搜索**，为每一行白建一个片段数组是拿常驻成本换偶发收益。

做法是查询为空时 `segments` 返回 `null`，模板走回 `{{ l.text }}` 的纯文本分支；有查询才建片段。

一句话记住：**常驻路径的成本和功能路径的成本不是一回事** —— 前者乘上「每次渲染」，
后者只乘「真的在用」。

### 命中定位交给浏览器，不要自己算行高

滚动定位用的是 `data-hit="1"` + `scrollIntoView({ block: "center" })`。

不手算 `top = rowIndex * 行高` 的理由：diff 行开着 `whitespace-pre-wrap`，**一行内容可能折成多行**，
行高常量在这里一定会错，而且错得难查 —— 表现是「跳过去了，但偏了半屏」，不像崩溃那样有个报错指路。

`scrollIntoView` 会自己找最近的可滚动祖先（这里是 diff 那块 `overflow-auto`），
所以不需要知道容器是谁，也不需要监听它的大小变化。

### 固定高度的控件里必须禁掉换行，截断交给 `truncate`

`ui/Select.vue` 的触发器是 `h-8`（写死）的 `flex items-center` 行。它遇到
`dla-feature/` 就折成两行、撑破按钮 —— 因为**高度钉死了、换行却没禁掉**，
文本会在连字符这类软换行点折叠。固定高度的行要同时满足两件事：
`whitespace-nowrap`（不折）+ 值那一侧 `truncate`（折不下时省略）。

`truncate` 用在 flex 子项上能生效，靠的是它自带的 `overflow: hidden`：flex 子项的
自动最小尺寸默认是 `min-width: auto`（不肯缩到内容宽度以下），而 `overflow` 不是
`visible` 时这条会自动解析成 0 —— 省略号真的会出现，不必再补 `min-w-0`。

两条推论：

- **截断必须同时给一条读全值的路**。这里给触发器加了原生 `title`，下拉面板本身也
  列着全部选项。只截断不给出路，用户就只能靠猜。
- **下拉面板的宽度别跟着触发器走**（`w-full`）。触发器为了排版往往很窄（这里 96px），
  而面板是用来**读**的：`w-max min-w-full` 让它至少与触发器同宽、选项更长时按内容撑开。

### 异步循环里，别每一轮去读一个「界面能改」的 ref

`executeFlow` 的循环每轮都要写「这一步的状态」，原来写的是 `wfRun.value.states[i]`。
而 `wfRun` 是个界面能置空的 ref（关弹窗就是 `wfRun.value = null`），于是**界面上一个动作
就能让后台正在跑的循环抛 TypeError** —— 而且是在 `await` 之后，堆栈里完全看不出跟「关弹窗」
有关，表现是「流程无声无息地停在半路」。

改法：进循环前 `const run = wfRun.value`，循环里一律用 `run`。它是同一个响应式代理，
界面照常更新；唯一的区别是**这个引用没有别人能改**。收尾时再决定要不要挂回 `wfRun.value`。

判断标准一句话：**这个 ref 在循环期间会被界面写过吗？** 会，就先取局部引用。

### 模板里用了没 import 的组件，不报错，只静默退化成普通元素

`ChangesPanel.vue` 里的 `<Badge variant="default">{{ staged.length }}</Badge>` 用了很久，
而 `<script setup>` **从来没有 import 过 `Badge`**。没有报错：`vue-tsc` 把未知标签按原生元素处理
（这是合法用法，自定义元素就是这么用的），`vite build` 更不会管。于是它被渲染成一个无名元素，
`variant` 整个属性被丢掉，两个计数一直只是**没有样式的纯文本**。

两条防线都不拦，所以这类问题的症状极轻 —— 「少了一层颜色」。靠看很难发现，
因为裸文本和一枚小徽标只差几像素的底色。**改一个长期存在的组件时，顺手核一遍它的 import 清单
里有没有它自己用到的每个 `components/ui` 组件**；模板里的标签名不参与 TS 的标识符解析，
IDE 不一定会提示。

### 给同一个列表加第二种视图时，行的「身份」必须不变

变更列表现在有目录树与平铺两种视图。切换视图时选中项不该丢，所以两种模式生成的 `key`
用的是同一套构造（`${section}f:${完整路径}`）—— 树模式虽然只显示文件名，
但 key 从一开始就取全路径，加平铺时不需要为此改任何既有代码。

反过来看：**如果当初 key 用的是「显示出来的那个字符串」，加第二种视图就会让选中项在两个模式之间对不上。**
把身份绑在数据上、而不是绑在渲染出来的样子上，多出来的视图才是免费的。

### `stash@{n}` 的 n 是位置，不是身份

暂存架列表在 `ChangesPanel` 里是**打开菜单时才拉**的懒加载（stash 不在 `run()` 重拉的
status/log/branches 里）。删掉一条记录后 git 把后面的记录整体前移，屏幕上那份旧列表就**每一条都错位**：
点「恢复」拿到的可能是另一条 stash 的内容。**这类列表过期不是显示问题，是操作会落到别人头上。**

两条结论：

1. **位置型索引（`stash@{n}`、行号、`HEAD~n`）的列表，在删除/插入之后必须重取**，不能在旧列表上做局部更新。
2. **懒加载的状态要有一条被通知的渠道**。这里的做法是 `App.vue` 维护一个自增的 `stashRev`，
   删成功后自增、经 prop 传下去，面板监听到且「菜单还开着」时重拉 —— 菜单是有意不关的（方便连续删）。

顺带一条：菜单项 `@click.stop` 让浮层不关，是双刃的 —— 它换来了连续操作，
代价是**浮层背后的数据必须在原地保持有效**。

### 「两个地方都要这个功能」时，先把逻辑变成泛型，再复制 UI

diff 弹窗的左侧文件列表要和变更列表一样支持目录树。看着是两件事，其实是**同一件事**：
把一批有路径的东西按 `/` 折成层级。所以改的是 `fileTree.ts` —— 把
`buildFileRows(files, opts)` 变成 `buildFileRows(items, pathOf, opts)`，元素类型交给调用方说明，
层级、压平、折叠、过滤、拍平一份都不用动。**加一个泛型参数，比复制 179 行便宜得多，
也比「先复制、以后有空再合并」可靠得多**（后者从来没发生过）。

两个具体的坑：

1. **「落到树里的路径」和「用来过滤的串」不一定是同一个**。变更列表的过滤一直匹配 porcelain
   的原始串（重命名是 `old -> new`），所以**用旧名也能搜到**；而树里落位必须只认新名。
   泛型化时如果图省事只留一个 `pathOf`，这条既有行为就悄悄没了。所以额外留了 `matchOf`，
   并且两条用例分别钉住「给 matchOf 能搜到旧名」与「不给就搜不到」—— **差别是有意的，不是漏写**。
2. **`section` 命名空间要跟着场景走**。变更列表用 `s` / `u`（同一个文件可能两边各有一行），
   diff 弹窗用 `d`。共用一份实现时，这个参数是唯一需要新想的东西；不分开的话，
   在变更列表里折叠一个目录会连带把 diff 弹窗里的同名目录也收起来。

顺带一条 Vue 相关的：左列表从 `v-for` 一个数组换成「一个 `<ul>` + 两种行」之后，
**用来取命中数的下标 `si` 就没有了**（行里拿到的是 section 对象而不是下标）。
原本 `hitsOf(si)` 直接按下标读 `found.sections[si]`，改为按文件路径建一张 `Map` ——
按下标读的前提是「渲染顺序 === 数据顺序」，而这个前提在树模式下本来就不成立。

### 报错位要分清「前置条件」与「操作失败」

`ChangesPanel` 提交框下那一行，原先两种语义共用一个 `aiErr` 字符串：

- **前置条件提示**（「AI 功能已关闭」/「先暂存文件」）= 回答「你点了但什么都没发生」。
  它反映的是**状态**，所以应当**跟随条件**：条件一成立就自己退场。
  **不要给它关闭按钮** —— 关掉它等于把「没做的事」说成做了。
- **操作失败**（`AI 请求失败（HTTP 402）…`）= 一个**事件**，而且常常带着可执行的解决办法
  （换模型代号）。所以交给用户点 × 收起，**不要猜秒数自动消失**：读到一半就没了比一直挂着更糟。

两者的生命周期正好相反，混在一个变量里的结果就是「报错一直赖着不走」——只在下次点击时才被清掉。
判断方法是一句话：**这条话在条件变化时还成立吗**？成立的是状态（跟随条件），不成立的是事件（由用户或下一次操作终结）。

顺带：切仓库也要清 —— 上一个仓库那次失败的提示，对新仓库没有任何意义。




### 「保存」不该顺手做网络验通

AI 设置原先在 `save()` 里调 `/models` 验通，验不过就**不关弹窗、也不保存**。这条捷径把两件事绑死了：
用户想改的是字号，却因为网断而改不动。连通性是**「想知道就问」**的问题，不是保存的前置条件。

现在：`save()` 只管落盘；AI 页放一个「测试连接」按钮，结果就地显示（成功 → 前景色 + ✓，
失败 → `humanizeMsg` 的原因）。按钮只要求 Base URL 非空即可点 —— 本地服务（Ollama / vLLM / LM Studio）
通常没有 Key，而 `aiVerify` 本来就按 Key 是否为空决定带不带 `Authorization`。

顺带修掉一个自己引入的回归：改「浅粉底深字」时亮色主题的 `--btn-danger-fg` 漏改，仍留着 `#ffffff`，
对 `#ee6273` 只有 **3.17**。`check-contrast` 抓到了 —— 这类跨主题色对**必须**由脚本兜住，
人眼在浅色主题下看不出 3.17 与 5.94 的差别。

### AI 的「仓库约定」要去读文档，不要从提交历史里猜

提交信息风格靠近期 10 条提交推断，遇到「历史提交很随意」或「中途换了规范」的仓库就会跟着学错。
`CONTRIBUTING.md` 这类文档是**明文规范**，比统计意义上的多数派权威得多。

`git_read_repo_file` 为此而生，但它是「把任意路径的内容送回前端」，所以要设三道闸：
`check_repo_path`（必须落在仓库内，逐 component 检查）、大小上限（默认 16KB，clamp 256–64K）、
二进制当不存在（含 NUL 即返回 `None`）。返回 `Option` 是刻意的：**文件不存在是正常情况**
（绝大多数仓库没有 CONTRIBUTING），不该让调用方按错误处理。

截断点必须回退到 UTF-8 字符边界（最多退 3 字节），否则中文文档末尾会多一个 U+FFFD 方块 ——
`text_prefix` 的边界单测就是钉这个。

### 单文件的「演进史」取样：首尾 + 中间均匀

讲清「这个文件为什么长成现在这样」，靠的是**变化幅度大的时刻**，而不是最近几次改动。
所以取首条（通常是创建）、次新、最新，再在中间均匀补点，最多 5 次 diff，按**时间正序**喂给模型
（倒着给，模型就会把因果讲反）。全部提交的 diff 塞不进上下文，只给最近几条又会漏掉「为什么引入这层兼容」。

单个提交取不到 diff（改名前的路径差异等）就跳过，不要整体失败 —— 部分材料也能讲出主线。
### 提示条放在顶部，并且必须带图标

底部居中的 toast 落在中间列的说明文字与状态栏之间，视觉上「沉」进背景 —— 用户的原话是
「容易被忽略，展示的也不清楚」。有两条不是审美偏好，是可用性问题：

- **位置跟着注意力走**：Pull / Push / 刷新 / 提交这些动作都在顶栏，做完之后视线还在上面，
  提示就该出现在那儿（选项卡栏下方 116px = 标题栏 32 + 工具条 48 + 选项卡栏 36，
  容器 `pointer-events-none`，2.6 秒后消失）。
- **纯文字胶囊在满屏等宽字体里和正文长得太像**，所以必须给图标：success / info / warn
  三档图标色都取自 `--c-add` / `--c-mod` / `--c-conf`（图形令牌，实测对 `--elevated` ≥4.1，
  one-dark 最紧）。**不要**改用 `--diff-*-text` 那类文字令牌 —— 它们只在各自的 diff 底色上达标。

顺带把 `toast()` 加了第二个参数 `kind`：`info` 用来解释「什么也没发生」（如没有可关闭的选项卡），
`warn` 用来提示「完成了但结果要留意」（如合并留下了冲突）。这两类原来都是绿色的成功语气。

多条并存时**叠成一摞**（最新在前，旧的压到后面缩 5%、下移 6px、递减透明度），不竖排平铺 ——
竖排会把顶部的历史区挡掉一大片，而用户此刻只关心「刚刚那一下」。两个实现细节：

- 位移/缩放/透明度都走 **CSS 变量**（`--ty` / `--sc` / `--op`），不写内联 `transform`：
  进入与离开动画也要写这些属性，内联样式会把动画起点直接覆盖掉（层一多就看出来只有一个在动）。
- 容器用 `w-fit`：后层是 `absolute inset-x-0`，宽度要跟着前卡走，否则会撑满 560px 露边。
  离开的那条加 `position: absolute`，免得它在 0.18 秒里和新来的一条叠成两行、容器高度跳一下。

悬停展开同理：展开是为了把「有几条」读成「分别是什么」，那就必须同时**暂停倒计时**，
否则读到一半被自己触发的超时收走，展开等于摆设。因此倒计时不能是裸 `setTimeout`，
要按条记 `remaining`，暂停时结算已用时间、恢复时按剩余时间续上（不是重新计满）。

另外单条时保持 `pointer-events-none`：只有多条并存（需要展开）时才让卡片可交互，
平时不吞掉下方历史区的点击。

提示条的宽度：**定宽**量尺子的 `scrollWidth`，**冻结**由整批提示的生命周期决定。两次踩坑：
① `w-fit` 时宽度由文档流里唯一那个元素（最前面一张）决定，那张一走，第二张就从「被容器拉宽」
变成「按自己文案排版」，宽度骤减、长句一行一个字，看着像竖排；
② 改成 JS 量容器 `offsetWidth` 取 max —— **循环依赖**：量的时候容器宽度本身就受上一轮结果约束，
只能量出「已经被挤窄的宽度」，越量越窄，连短文案都被迫折行。

所以两件事分开：定宽读尺子（`whitespace:nowrap` 子元素的 `scrollWidth` 是固有宽度，不受容器当前
宽度影响，没有循环依赖）；冻结则是「整批存活期间只增不减」—— 一条消失时容器宽度一像素都不变，
剩下的卡片不会被重新排版，只是渐渐淡出。

**教训：尺寸不能既由内容决定、又反过来限制内容。** 量宽要用「不受当前布局约束」的那份宽度
（固有宽度 / scrollWidth），并且想清楚它该随生命周期怎么变。

**最终做法**：容器 `width:max-content` 交给浏览器定宽，JS 读尺子的固有宽度只写 `min-width`
（下限 160px、上限 `min(560px, 80vw)`），高度等宽度落定后再量。JS 不参与定宽，
只做「别比之前更窄」的兜底 —— 定宽和限宽两件事必须分给两个角色，否则就是上面那个循环依赖。

### `git clean` 默认不要带 `-x`

「重置到干净状态」= `reset --hard HEAD` + `clean -fd`。`-x` 会把 `.gitignore` 忽略的
（node_modules / target / dist）一起删掉 —— 那些是构建产物，不是「代码脏」，删了要重装重编。
另外 **rebase 的中间态不吃 `reset --hard`**：`rebase-merge/` 目录还在，必须显式 abort；
merge / cherry-pick / revert 会被 reset 顺带清掉，但统一走 `detect_op` 分派更好读。

四个坑，都是实测踩出来的：

- **`detect_op` 只探 `rebase-merge` 会漏掉一半变基**：`git rebase --apply` 与 `git am` 用的是
  `rebase-apply/`。漏了它，`reset --hard` 之后中间态还在、函数却报成功。
- **`rebase-apply` 不能一律用 `rebase --abort`**：对 `git am` 跑会报
  `It looks like 'git am' is in progress. Cannot rebase.`。两者靠 `rebase-apply/applying`
  区分（am 写它，rebase 不写），分别用 `am --abort` / `rebase --abort`。
- **abort 被拒绝不该让整个重置失败**：冲突 add 之后又改了该文件（status `MM`）时
  `merge --abort` 会拒绝执行（`Entry 'c.txt' not uptodate`），但紧随其后的 `reset --hard`
  照样清掉 `MERGE_HEAD`。所以 abort 失败先记下、继续走 reset，最后**复查** `detect_op`，
  还在才报错 —— 报「成功」比报错更危险，报错但不是真失败也同样糟。
- **空仓库（没有 HEAD）跳过 reset 会留下索引**：已暂存的文件既没回到 HEAD（没有 HEAD）、
  `clean -fd` 也不动索引，结果文件还在却报「丢弃了 N 个改动」。先 `read-tree --empty`
  把索引清空，它们就变成未跟踪、被 clean 收走。

计数别解析 `clean -n` 的英文文案（`Would remove`）—— git 本地化一改就静默变 0，
直接数 `status --porcelain` 的 `??` 行。

还有四个「报告成功但其实没清干净」的坑：

- **`status` 计数必须带 `-uall`**：`status.showUntrackedFiles=no` 时默认输出为空，
  会出现「文件被删光了、提示却说工作区本来就是干净的」。`-uall` 也让计数变成文件数，
  与确认框（前端按文件算）口径一致。
- **`clean -fd` 不删嵌套仓库、也不保证删得掉超长路径/被锁文件**：它 exit 0 却把目录留着。
  要 `-ff` 才删嵌套仓库，但那会把用户自己的 clone 一起删 —— 所以刻意不用 `-ff`，
  改成**成功后复查 `status`，把残留数如实报出来**（`leftover`），不谎报「干净」。
- **submodule 要单独清**：`reset --hard` 与 `clean` 都不进子模块，不清的话顶层永远显示
  ` M sub`，再点多少次都清不掉。一次 `git submodule foreach --recursive --quiet
  'git reset --hard -q HEAD && git clean -fdq'` 解决；没有子模块时它静默 exit 0。
- **abort 失败要重试，不是直接放弃**：`am --abort` 在 `MM` 下同样会被拒（`failed to clean index`），
  但只要先 `reset --hard`，索引就等于 HEAD、abort 立刻能跑。所以顺序是
  abort → reset → 仍有中间态就再 abort 一次 → 复查。少了这一步，用户会看到「改动已销毁 +
  报错 + 状态还卡着」，还得点第二次。

### 重置到干净状态：三个「顺序」决定正确性

- **clean 必须在 reset 之前**：`git reset --hard` 会把已跟踪的 `.gitignore` 还原成 HEAD 版本，
  用户本地新加的忽略规则（比如刚加了 `cache/`）在那一刻失效，紧接着的 `clean -fd`
  就把它本来在保护的目录删了 —— 而确认框承诺的正是「被 .gitignore 忽略的不动」。
  顺序改成 abort → **clean** → reset → 重试 abort → 子模块 → 复查，规则在 clean 时还有效。
  代价是规则还原后那些目录变成未跟踪，由 `leftover` 如实报出来（不谎报干净）。
- **一律在仓库根执行**：仓库可以以子目录身份打开（用户选了 `repo/dir`），而 `clean` 的生效范围
  跟着 cwd 走 —— 在 `dir/` 里跑只清 `dir/`，根上的未跟踪文件永远清不掉，表现是「怎么点都不干净」。
  开头先 `rev-parse --show-toplevel` 归一化，后续所有命令都在 root 上跑。
- **`removed` 用「clean 前后未跟踪之差」算**，不要直接数清理前的状态：嵌套仓库这类 clean 会跳过的
  条目会被重复计入 `removed` 与 `leftover`，报「删了 1 个」而它其实还在。
  差值必须在 **reset 之前**取，reset 之后会产生新的未跟踪条目（见上一条），差值就失真了。

`git am` 停在冲突时，`git_op_state` 报的是 `rebase`（两者共用 `rebase-apply`），但用户看到
「正在变基」会一头雾水。`display_op()` 用 `rebase-apply/applying` 这个只有 am 才写的标记
把显示名改成 `am`，前端再映射成「补丁应用（git am）」。

已知不修的一处：子模块 HEAD 与 gitlink 不一致时清不掉（清的是子模块自己的 HEAD 上的文件），
要 `submodule update --force` 才对齐，但那会销毁子模块内的本地提交 —— 宁可留在 `leftover` 里报出来，
同时在 `note` 里点名「子模块 X 停在 a，与父仓库记录的 b 不一致」，别让用户只看到「嵌套仓库、子模块等」。

**但「clean 先于 reset」只解决了一半**：clean 只认**工作区**的 `.gitignore`。用户若把
`.gitignore` 删掉、或删掉里面 `node_modules/` 那一行，这些目录在 clean 眼里就是未跟踪，
会被连根删掉 —— 而确认框承诺的正是「被忽略的文件不动」。所以还要把 **HEAD 版本的规则**
一起交给 clean（`head_ignore_patterns()`：`ls-tree` 找出所有 `.gitignore` → `show` 出内容 →
去掉注释/空行、保留 `!` 取反，子目录的规则补上目录前缀）。两套规则同时生效，多留下来的由 `leftover` 报出来。

**规则不能再走 `clean -e`，要写成临时 excludes 文件挂 `core.excludesFile`**（`write_excludes()`）：
- `-e` 的优先级高于 `.gitignore` 里的 `!取反`。只把 `*.log` 交给 `-e`、把 `!keep.log` 扔掉，
  被放行的 `keep.log` 会被当忽略文件保下来，而 `reset --hard` 又把 `.gitignore` 还原成带 `!` 的样子
  —— 那个文件**永远清不掉**、`leftover` 恒为 1，用户点多少次都一样。写进同一个 excludes 文件后，
  顺序就是规则顺序，取反由 git 自己解释。
- 每条规则要占两个 argv，400 条长规则能超过 Windows 的 32767 上限（`os error 206`，
  clean **根本没 spawn**）—— 现象是「什么都没删，却报可能被占用」。文件没有这个限制。
- 用户全局配的 `core.excludesFile` 优先级最低，要原样垫在文件最前面，否则被我们遮蔽后会多删文件。
  拿这个路径有三个坑，缺一个就会**静默多删**：①必须 `git config --path --get`（`--path` 才会
  把 `~/gi` 和相对路径展开，直接 `--get` 读到字面 `~`，Windows 上 `read_to_string` 必失败）；
  ②没配的时候要回退到 git 的默认值 `$XDG_CONFIG_HOME/git/ignore`（空则
  `~/.config/git/ignore`）—— `-c core.excludesFile` 是**整体覆盖**，不回退就等于把默认全局规则
  整份关掉；③读不出来（非 NotFound）要**报错中止**，不能当成「没有规则」。
- **多个 `.gitignore` 拼进同一个文件时，顺序必须按目录深度升序**（越深越靠后）。同一个 excludes
  文件里「后匹配者胜」，而 `ls-tree -r` 是**字典序**：`.devcontainer/.gitignore` 排在根
  `.gitignore` **之前**，于是根上的 `*.log` 会压过深层 `!keep.log` 的放行 —— 那个文件永远
  清不掉、不收敛。`sub/` 这种字母序恰好靠后的目录反而没事，所以只在「点开头的目录」上暴露。

规则的近似要记住三条边界（都是实测出来的）：
- **子目录 `.gitignore` 里不含斜杠的规则是「任意深度」语义**，直接拼目录前缀会把它变成锚定：
  `sub/.gitignore: out/` 拼成 `sub/out/` 只护住第一层，`sub/deep/out/f` 照删。补 `**/`
  （`sub/**/out/`）才对；含斜杠的规则本来就该锚定，不能再加 `**/`（`sub/anchored/dir/` 是对的）。
- **以 `/` 开头的规则本来就锚定在子目录根，绝不能补 `**/`**：`sub/.gitignore: /out/` 扩成
  `sub/**/out/` 是**过度保护** —— `sub/deep/out/g.js` 被跳过不删，紧接着 `reset --hard` 又把
  `.gitignore` 还原成只锚定第一层的 `/out/`，于是那个文件成了永远清不掉的未跟踪项，用户再点
  多少次都一样，toast 只能归咎于「嵌套仓库、子模块等」。判据是**原始字符串有没有以 `/` 开头** ——
  这个信息在 `trim_start_matches('/')` 里会丢，必须先取。
- **相对的 `core.excludesFile` 有两个基准**：git 按它自己的 cwd（= 仓库根，因为 `run()` 用
  `current_dir`）解析，Rust 的 `read_to_string` 按**应用进程 cwd**（GUI 下是 exe 目录）解析 ——
  不显式拼仓库根就必然 NotFound，用户规则被当成「没有规则」。而且那个配置文件本身也要 `-e`
  保住：`clean` 先删掉它，下一轮一条全局规则都不剩。它留在 status 里是我们主动留的，不能算
  `leftover`，否则每次点都报「仍有 1 项」并把原因错归给嵌套仓库/子模块。
- **`.gitignore` 的「有没有被改过」要按「非 ??/!! 状态」判，不能只认 ` M`/`M `/`MM`**：只 `git add` 还没提交（`A `）的 `.gitignore` 一样会被 `reset --hard` 从工作区删掉，规则随之消失。子模块里的也要单独检测（父仓库只看到一条 ` M sub`）。
- **`-e` 的模式会被当 gitignore 通配符**：`/my[1]ignore` 匹配不到字面文件名，要转义 `* ? [ ] \`。
- **已跟踪的 `.gitignore` 被本地改「宽」时，重置会把它改回去**：这一轮目录保得住（工作区规则
  还在），但用户照 leftover 提示再点一次就会真删掉它保护的目录 —— 所以 `ignore_touched` 要在
  **reset 之前**用 reset 前的 status 判断（reset 之后 `.gitignore` 已还原，看什么都干净）。
- **未初始化（deinit）的子模块要整段跳过**：`-C sub` 在空目录里不会失败，`rev-parse HEAD`
  会向上落到**父仓库**上，于是每次都报「子模块指针漂移」且 note 指错；`clean` 也会跑在父仓库
  上下文里。判据是 `sub/.git` 是否存在（子模块的 `.git` 可能是文件）。
- **子模块要单独走一遍，而且规则也得单独推**：顶层 `clean -e` 不进 submodule，子模块自己的
  `.gitignore` 被删时它的 `node_modules`/`target` 会被删、顶层 `leftover` 还是 0。
  现在按 `submodule status --recursive` 枚举路径，逐个子模块用**它自己的** HEAD 规则
  `clean` 再 `reset --hard`（顺序同样是 clean 在前），失败不影响其它子模块。
- **`.gitignore` 本身必须永远带 `-e .gitignore` 保住**：未提交的 `.gitignore` 也是「未跟踪文件」，
  clean 会把它连同里面的规则一起删掉。第一轮它还在替 node_modules 挡着，删完之后第二轮
  就只剩 HEAD 规则（空的），于是用户照着「仍有残留」的提示再点一次，目录连根消失。
  `.gitignore` 是唯一的元数据，删除它等于删除保护规则 —— 这件事不能交给人眼。
- **规则数有上限**（400 条）：超出部分不参与保护、也不会出现在 `leftover` 里（截断时给 `note`）。
  `.gitignore` 极多的大 monorepo 才可能撞上，撞上时删掉的是「本来被忽略的未跟踪目录」。
  子模块里的规则**同样**会截断，所以截断标记要跟每个子模块的规则一起取 —— 只看顶层的话，
  子模块的 node_modules 被删了顶层一句都不提。判「是否真截断」用「装满之后还有新规则」，
  刚好 400 条不能算（否则每点一次都提示规则太多）。
- **保留下来的未提交 `.gitignore` 不计入 `leftover`**：它是我们主动留下的（保护规则的来源），
  会一直出现在 `status` 里。把它算成残留，用户每次点完都看到「仍有 1 项没清掉」，还会被
  归因到「嵌套仓库、子模块」上去 —— 于是在一个其实已经干净了的仓库里反复点。
  实现是重置后把 `??` 开头且以 `.gitignore` 结尾的行扣掉，并在 note 里说明保留了几个。
- **子模块只因未跟踪内容变脏时不算 `discarded`**：父仓库看到的是 ` M sub`，但子模块里没有
  「已跟踪的改动」可丢，清掉的只是未跟踪文件。用「路径下有 `.git/.git` 文件 且
  `status --porcelain -uno` 为空」判定并跳过计数。
- `!` 取反规则必须保留并**排在它覆盖的规则之后**（同一文件内顺序即优先级）；
  跨目录时按「浅层在前」拼（`ls-tree` 输出顺序天然满足），深层 `.gitignore` 才能覆盖浅层。

前台侧还有两条同源的坑（都源于「确认框是模态的，但键盘不是」）：
- `askResetClean` 必须**捕获** `repo.value` 再进闭包。`activate()` 不清 `confirmState`，
  而 `Ctrl+Tab` / `Ctrl+1..9` 原本没有守卫 —— 框里写着 A 的数字，点下去销毁的可能是 B。
- `Ctrl+B` / `Ctrl+P` 也得拦：分支切换器是 `z-50`、确认框是 `z-40`，不拦就能盖在框上切分支，
  而 `git reset --hard` 作用在切过去的分支上（脏改动会跟着 checkout 走）。兜底是在 `ok` 里
  再核一次分支名。
- 重置按钮要 `:disabled="busy"`、`confirmOk` 要拦忙态、`run()` 的 `finally` 数**在飞的数量**
  （`inflight`）清零才复位忙碌态 —— 记「谁最后发起」是错的：后发起的先完成会提前解锁，
  双跑照样撞上 `fatal: Cannot lstat` 并停在「未跟踪删了、已跟踪没 reset」的半成品。

## Windows XP / Luna 主题：加了第二套带皮肤层的主题

2026-11-13 新增 `xp` 主题（5 套变 6 套），完全照 Win7 的路子：token 块 `[data-theme="xp"]` +
文件末尾 `html[data-theme="xp"]` 皮肤层，钩子同那三种约定。

- **「win7 是唯一带皮肤层的主题」的描述已过时**，现在是 xp 和 win7 两套；新皮肤仍只认那三种钩子。
- **Luna 原版深蓝 #0a246a 用不了**：作为 `--primary` 时浅色变体全部过不了 4.5:1，统一改用
  提亮一档的钢蓝 #2a4fbd（标题条/焦点色用更深的 #1a2450 补 XP 的味）。
- **泳道亮度带的上界变了**：xp 画布 #e3e5e9 比 catppuccin-latte #eff1f5 更暗，成为新的
  「最暗浅色背景」，LANE_COLORS 里 3 个色对它掉到 3:1 以下。按既有约定（保色相饱和度、只压
  明度）压了 `#3b8aaf` / `#76829a` / `#94803a`，`graph.test.ts` 的 `WORST_LIGHT_BG` 同步改成
  #e3e5e9。**以后再加浅色主题，先看画布是不是比 #e3e5e9 更暗 —— 是就得再压泳道色并更新上界**。
- 皮肤层结构（负边距标题条、caption 三键、两处刻意不处理）与 Win7 层逐条对应，两处不处理的
  弹窗同理沿用，没有重新逐个看。

## Windows 7 主题：皮肤层只认三种钩子

Win7 主题曾经是唯一「token 之外还有一层样式」的主题，那层在 `src/style.css` 末尾，全部限定
`html[data-theme="win7"]`（xp 加入后有了第二套，结构照抄）。之所以不能放宽到不带主题前缀，
是因为那层里的渐变、描边、硬投影都是
按 Aero 的观感手调的，混进别的主题会直接毁掉它们已经调好的层次。

- **钩子只有三种**：自有工具类（`.surface` / `.surface-menu` / `.surface-panel`）、`data-*` 属性
  （`[data-tab-bar]`、Button 的 `data-variant`）、组件里显式加的 `.gz-btn` / `.gz-field`。
  不要拿 `bg-secondary` 这类样式类去匹配 —— 那是随手写的 Tailwind，改一次皮肤就静默失效。
- **主按钮刻意不做「蓝实心 + 白字」**：Win7 的默认按钮本来就是浅蓝玻璃 + 深字；顺带这档浅蓝上
  白字过不了 4.5:1（`--primary` 白字实测 5.39，但玻璃渐变的高光段不行）。
- **B 型标题条靠负边距贴边**：14 个对话框的标题是 `.surface.p-5` 里的第一个直接子元素且带
  `id="dlg-…-title"`，所以 `margin: -1.25rem -1.25rem .75rem` 就能贴满整宽，不需要逐个组件加皮。
  哪天有人把某处的 `p-5` 改成别的值，那条负边距就得跟着改 —— 宁可漏一处也不要给每个组件加 prop。
- **两处刻意不处理**：「所有仓库」弹窗的标题包在一行按钮里（强行贴边会把按钮拉进标题条）、
  分支切换器本来没有标题；`ErrorDialog` 不用 `.surface`（红描边是刻意的）。
- `check-contrast.mjs` 的 `EXPECTED_THEMES` 是「解析到的主题块数量」下限而不是清单，
  加主题必须同时改它，否则新主题整块解析失败也是绿的。

## 主题清单收敛：删主题不是只删一行数组

2026-11-13 下线 One Dark / GitHub Light / GitHub Dark，主题从 8 套变 5 套（dark/light/
catppuccin-mocha/catppuccin-latte/win7）。删一套主题要动四处，漏一处就是静默错：

- `src/settings.ts` 的 `THEMES`（设置面板的列表）
- `src/style.css` 的 `[data-theme="…"]` 块，以及**共用块的选择器**（`light` 和 `github-light`
  原先写在同一块里，删名字时要留下另一个）和基础层的 `color-scheme: dark` 选择器列表
- `scripts/check-contrast.mjs` 的 `EXPECTED_THEMES`（它是「解析到的主题块数」下限，不是清单；
  改漏了就是假绿）
- 注释里的「8 套主题」这类描述：`graph.ts` / `graph.test.ts` 的泳道亮度带推导仍按已下线的
  One Dark #282c34 取保守下界 —— 它曾是暗色背景里最亮的那个，剩下两套暗色都更暗，留着只会更宽松

另外 `resolvedTheme()` 加了兜底：主题下线后旧配置可能还停在已删除的 id 上，认不出就按跟随系统走，
否则 `dataset.theme` 会落在一个没有任何 token 块的名字上。

## 工作流批量化：三个坑（M22）

- **重试不能重新现取起始分支**。批次每行在开跑前现取一次 `startBranch` 是对的（总览里的
  分支可能过时），但**重试时不能再取**：那时流程已经把仓库切走了，现取到的是「失败现场
  所在的分支」，`$起始分支` 与末尾 `switchBack` 都会跟着错，仓库静默停在别的分支上。
  单仓库 `retryFlow` 一直是沿用首轮值的，两条路径要同一条规矩。
- **浮层的 `open` 判「可见」而不是「状态存在」**。工作流进度弹窗允许运行中关掉但状态继续
  更新，于是 `open: () => !!wfRun.value` 会在隐藏期间恒真：Esc 每次都命中它，而它已经关了，
  `closeTop` 不会穿透 → 设置页/总览/diff 一律 Esc 关不掉。判 `wfRunOpen` / `wfBatchOpen`。
- **「全部拉取」是唯一绕过 `busy` 的多仓库写操作**。其它写路径都经 `confirmOk` 或按钮
  `:disabled="busy"`，只有它直接开跑；批次进行中再点它，就是对同一批仓库两边同时 spawn
  `git pull`。多仓库动作都要在入口先判 `busy`。
- **空串不能当作「还没取过」的哨兵**。游离 HEAD 的仓库 `status.branch` 就是 `""`，
  用 `if (!startBranch)` 判「未取」会把这个合法值当成未取，于是每次重试都重新现取，
  「重试沿用首轮起始分支」的修复在这个场景失效，还会把 `checkout("")` 打出去。
  用 `null` 显式区分；`humanize` 里给 `empty string is not a valid pathspec` 补了中文提示。
- **同一个 flush 里的两个 watch 按注册顺序执行**。批次弹窗「换批次就重置展开」的 watch
  注册在「自动展开当前行」之后，于是在新批次的首行上先展开、后清空 —— 首行永远不展开，
  从第二行起才正常。合并成一个 watch（先按对象身份重置，再展开）比调 flush 更省事。
- **后端的参数校验会把前端的语义线索吃掉**。游离 HEAD 时 `checkout("")` 在 `git.rs`
  的 `check_positional` 就被拦成「分支名不能为空」——那本该是「你不在任何分支上」，
  用户照着提示也修不好。涉及「空的含义」这类错误，要么前端先拦（知道为什么空），
  要么后端分开报。另外 `humanize` 的规则别跨场景共用：`needed a single revision`
  在负数 ref、空 revision 等路径也会出现，套上「游离 HEAD」会误导。
- **`git branch -D` 在 Windows 上大小写不敏感**。`feature/x` 能删掉 `Feature/X` 的同一个 ref 文件，
  而 `status.branch` 给的是原始大小写 —— 拿它和新填的名字做 `===` 比较，「删当前分支」这道拦截
  就会被绕过：HEAD 变 unborn，后续「提交推送」产出 root commit，历史从这里断开。做法是先把名字
  拿去 `git_branches` 里解析成规范名（精确优先、忽略大小写只在唯一命中时采用），再用规范名比对与删除。
- **删分支的步骤必须检查「这是不是起始分支」**。删掉 `$起始分支` 之后，「切回起始分支」的
  `checkout` 只会给一句英文 pathspec；更糟的是删除已经生效、而重试永远停在那一步（重试沿用同一个
  startBranch），既不回滚也没有收尾提示。`switchBack` 自己也应先验存在，报「已不存在（可能被前面的步骤删掉）」。
- **humanize 的规则顺序在「一条 stderr 里叠着多句 fatal」时才是关键**。没配 origin 时 git 连打两行，
  `could not read from remote repository` 排在前面就会被判成「认证失败」，而真正的原因是「没有远程」。
  凡是 git 可能连打「根因 + 后果」两行的规则，都要让根因那条排在前面；新加的规则用自检文件钉住顺序
  （`src/lib/errors.test.ts`），否则下一次插入就会悄悄改掉命中结果。
- **`decorations: false` 之后，窗口控制是「静默失效」型的坑**。拖动和三键都走 Tauri 的窗口权限
  （`allow-start-dragging` / `allow-minimize` / `allow-toggle-maximize` / `allow-close`），
  漏授权不报编译错、也不进契约检查，只在运行时点了没反应。反过来 `is-maximized` 和
  `internal-toggle-maximize` 已经在 `core:window:default` 里，双击最大化不用额外授权。
  另外**别自己写 mousedown 拖窗口**：Tauri 注入的 `window/scripts/drag.js` 已经用
  `e.detail === 2` 区分单击拖动/双击最大化，还顺手拦掉了可点元素与文字选中，两套并存会互相吞事件。
  用它的话注意属性取值：裸写 `data-tauri-drag-region` 只认「点在元素自身」，
  标题栏里还有子元素（图标、标题文字）就得写 `="deep"`。
- **无边框窗口的「圆角」是有代价的**。窗口本身是矩形，CSS 圆角必须配 `transparent: true`，
  而透明窗口在 Windows 上会丢 DWM 投影、拖动时偶发残影。所以标题栏做成不透明矩形 + 1px 内描边
  （`pointer-events-none fixed inset-0 ring-1 ring-inset`），把 Win7 还原态的圆角让渡掉——
  最大化时 Win7 本来也是直角。
- **全屏浮层要从标题栏下方开始（`top-8`）**。标题栏是常驻 z-[90]，任何 `fixed inset-0` 的全屏 surface（如 DiffViewer 的全屏模式 `h-full`）会顶到 y=0 被盖掉 32px 头部；浮层改成 `fixed inset-x-0 top-8 bottom-0`。居中弹窗（最高点离窗口顶 ≥52px，minHeight 520）不受影响，不用跟着改。
- **浮层退场用 `<Transition name="dlg">`，不要给 `.pop-in` 加退场**。`pop-in` 是 `@starting-style` 入场工具类，`v-if` 卸载时它管不到。`style.css` 里的 `.dlg-leave-*` 对根元素只做 opacity（根通常是 `fixed inset-0` 遮罩，缩放会在窗口四边露画布），内部 `.pop-in` 面板才做 `scale(0.97) translateY(-4px)`。两个例外：① 组件自己在使用处 `v-if`（ContextMenu、DiffViewer、SettingsModal 等）时 Transition 必须包在**使用处**，包在组件根部不会触发退场；② 有些浮层根是透明全屏点击层（右键菜单、下拉），同样靠上面的 opacity + 面板 scale，不要改成整层缩放。
- **Tooltip 有 400ms 延迟 + 快速链路**。模块级 `activeCount` / `lastActiveAt` 记「刚有 tooltip 显示过」，任一 tooltip 在显示或 500ms 内显示过时，下一个立即出现，这样沿工具栏扫过去不重复等待；单独悬停仍等 400ms。定时器在 leave / click / scroll / unmount 全部清理，卸载时若正在显示还要把计数减回去。

### 同一份 localStorage 数据的「读」和「写」要共用同一个收敛函数

`gz.mrPresets` 是一个 `Record<repoPath, {src?, dst}[]>`，有两个入口：设置页保存时写入、
App 刷新/设置关闭时读出并拼进右键菜单。如果「保存时过滤空 dst」和「读取时兜底脏数据」
各写一份，两边迟早会漂移（改了一边、另一边把被过滤掉的行又放回菜单）。

做法是把 `normalizeMrPresets(raw: unknown)` 放进纯函数模块 `lib/mrUrl.ts`：非数组→空、
trim、丢 dst 空行、src 空不存。**读取与保存都调它**，过滤规则只有一处；
纯函数也让 `mrUrl.test.ts` 能直接钉住（不依赖 localStorage）。

### MR 标题/描述预填：链接与「能不能预填」必须一起返回

各平台支持面不一样：GitHub / GitLab / Gitee 能用 URL 参数预填标题正文，Bitbucket 的新建页
不接受预填，用户自定义模板也不认识 title/body 占位符。所以 `buildMrUrl` 的返回值是
`{ url, supportsPrefill }` 而不是单个字符串——**链接总是能打开**，是否退化为「复制到剪贴板」
只看这个标志，前端不要再按 host 判一次（判两处迟早分叉）。

AI 读的 diff 必须是 `merge-base(dst, src)..src`。直接 `dst..src` 会把目标分支上别人后来的
提交也算进来，生成的描述与本次 MR 对不上；`git merge-base` 两次调用虽然多一次进程，
但语义正确。生成链路（diff → log → AI）每一步之后都要校验发起时的仓库快照，
用户切走选项卡就停止，避免把 A 的 diff 填进 B 的预览框。

## 历史区多选：单选、多选、批量顺序是三条独立约定

- **单选 `selected` 完全不动**：单击同一行仍打开 diff；多选只是叠加状态，无修饰键单击
  先清多选再走原逻辑。Ctrl/Cmd 只改多选，不碰单选。
- **Shift 的锚点在上一次无修饰/Ctrl 单击处，不随 Shift 移动**：连续 Shift 始终从同一起点扩展，
  这是文件管理器的通行语义。范围按 `shown`（当前过滤后的可见顺序）铺；锚点被过滤掉时
  退化为只选当前行。过滤/刷新时把不可见的 hash 从选择里摘掉，避免「已选 N」含看不见的提交。
- **批量顺序由依赖方向决定**：cherry-pick 旧→新（先拣祖先），revert 新→旧（先撤最近）。
  循环里不刷新，遇错立即停并把「已完成 i/N」写进 toast；外层 `run()` 无论成败统一刷新，
  半路冲突状态因此能立刻显示。
- **「压成一条」的连续性按 `props.commits` 的真实顺序判定，而不是 `shown`**：过滤隐藏的中间
  提交也算断开，否则 soft reset 到 base 会把用户没选中的提交一起压掉。base 取最早选中项的
  `parents[0]`，根提交没有父提交，按钮禁用。
- **导出 patch 沿用压条的 base 判定，但不要求 ≥2**：`git diff base..head` 会把区间内所有提交
  都算进去，所以区间内必须全部选中（否则混进没选的提交）；单个提交导出同样成立。
  操作条因此从「≥2 才显示」放宽到「≥1 显示」，批量按钮仍从 2 个起出现。
- **比较 `A..B` 的 a/b 也按 `props.commits` 下标定**（新→旧，下标大为旧），不看选中顺序或
  `shown` 顺序；区间内容用 `git_commits_range(a, b)` + `git_diff_range(a, b)` 并行拉。
- **`RangeDiffDialog` 不嵌 `DiffViewer`**：区间浏览不需要双栏文件列表/搜索/AI，重组件反而拖慢。
  直接复用 `lib/patch.ts` 的 `patchSections`（解析器只有一份），只渲染文件名 + 增删着色。

## tauri build 与 CI 环境变量

Alma 的 shell 环境里带着 `CI=1`，tauri-cli 会把它透传给 NSIS 构建参数（`--ci 1`），
而 CLI 只认 `true/false` → 直接报 `invalid value '1' for '--ci'`。**本地发版构建必须
`CI=false pnpm tauri build` 覆盖掉**。同样的问题未来可能影响任何读 CI 变量的构建工具。

## 点选项卡「没反应」的排查：historyLoading 竞态泄漏

用户报告「有时候点击选项卡没反应」。排查路径与结论：

- **真 bug（已修）**：`activate()` 无缓存路径先把 `historyLoading=true` 再 `await nextTick`，
  若这期间用户又切到另一个仓库且后者走 LRU 秒开路径（提前 return），旧 activate 被
  seq 作废，它的 `finally` 因 `seq !== activateSeq` 不复位遮罩，而新 activate 也没人开
  —— 历史区被遮罩永久盖住，看起来像「应用卡死」。修法：activate 入口统一先
  `historyLoading=false`，让每次激活自己决定是否再开；这一处复位同时覆盖了
  App 的 historyMode watcher 的同类泄漏面。
- **排除项**（防以后重查）：Sortable 全局 click 吞噬标志只对 touch 拖拽生效（桌面鼠标
  不触发）；`dragJustEnded` 守卫只拦分组下拉/管理弹窗的成员行点击，不拦选项卡；
  批次弹窗收尾三路径（reportBatch 全成功早退 / 有失败重开 / closeWfBatch）都不会让
  `wfBatchOpen` 残留 true；浮层栈 v-if 与 z 层无覆盖标签栏的残留。
- **观感项**：点当前已激活的选项卡，`switchRepo` 静默早退（`path===repo`）——这是合理
  行为，但在 activate 数据未到时反复点击会让人以为「点了没反应」。若要更明确的反馈，
  可给选项卡加「切换中」状态，未做（避免过度设计）。

## 下拉面板必须 Teleport + fixed，不能用 absolute

`ui/Select.vue` 原来是 `position:absolute` 挂在按钮下方的相对容器里。设置页的内容区是
`overflow-y-auto`、弹窗外壳是 `overflow-hidden` —— absolute 面板会被这两层祖先裁掉，
表现就是「列表在容器底部被切断、尾部选项点不到」（字体下拉在设置页里最容易看到）。

修法与 Tooltip / ContextMenu / FolderDropdown 统一：**面板 Teleport 到 body + `position:fixed`**。
fixed 相对视口，不受任何祖先裁剪影响。代价是锚点要自己算：
`getBoundingClientRect()` 取按钮位置 → 面板实测宽高 → 右溢出收敛、底部放不下翻到上方
（与 Tooltip 同款策略）。另外两个配套点：
- 滚动/缩放要收起面板（capture 监听的 scroll 才能覆盖任意滚动容器）——锚点会跑位置；
- 面板在 body 下，Esc 得自己 `stopPropagation`，否则连下层浮层一起关。

以后再写「挂在按钮上的浮层」，先确认是不是 fixed/Teleport —— 这是本项目第二次栽在
祖先裁剪上（第一次是 tooltip 被 overflow 裁掉改用 Teleport）。

## 浮层组件一律 Teleport 到 body（space-y 会选中它）

`ui/ContextMenu` 原来直接渲染在调用处。变更面板的提交区是 `div.space-y-2`，菜单挂进去后：

`space-y-*` 展开是 `.space-y-2 > :not([hidden]) ~ :not([hidden]) { margin-top: .5rem }`
—— 菜单虽然是 `position:fixed` 不占空间，**但它仍会被 `~` 兄弟选择器选中**，
于是它前面那个元素（提交按钮）凭空多拿一条 8px 的 `margin-top`。
表现：点「⋯」→ 提交按钮下移 → 关掉又弹回，即用户说的「展开弹框界面会跳动」。

修法与其它浮层统一：**Teleport 到 body**。顺带解决两类隐患：
`overflow-y-auto` 容器里的滚动区/滚动条状态变化，以及祖先的 `transform`/`contain`
把 fixed 元素做成包含块导致定位错乱。

这是同一个坑的第三次（tooltip、select、contextmenu）—— 新写浮层先 Teleport，再谈定位。

## 分组管理弹窗改双栏（按分组看成员）

旧版是单栏「分组折叠 + 展开后一长列候选仓库」，仓库一多就得先展开分组、
再在候选列表里逐个找 —— 搜索框还只过滤候选、不影响分组，语义很含糊。

新版改为双栏，与数据模型对齐（一个仓库只属一个分组）：
- **左栏**：分组列表，直接承载 CRUD 与拖拽排序（hover 出现重命名/删除，
  不再每行常驻两个按钮）；默认选中第一个分组，以一个分组入口进来时选中它。
- **右栏**：当前分组的成员 + 可加入候选（复选框 + 全选 + 「加入 N 个」批量提交）。
  搜索框现在只作用于右栏两个列表，语义明确。
- **批量提交走新事件 `add-members`**：逐个 `addMember` 会刷一串 toast，
  批量一次性写完只报一条，并在文案里点名「其中 K 个来自其它分组」
  （从别的组抢人不弹二次确认 —— 完全可逆，再移出即可）。
- 换分组清空勾选与搜索词：勾了 A 组的候选、切到 B 组还留着，提交时会归错组。

配套：`openGroupMgr(focus)` 接受分组名，文件夹右键与下拉里的「管理分组…」
都会把当前分组传进去，省掉「打开弹窗再在左栏找它」的一步。

## flex 列布局里，固定行必须 shrink-0

右栏 `flex h-full flex-col` 里列表区是 `flex-1`，也就是 `flex: 1 1 0%`，
**basis 是 0**。内容超出容器高度时，负空间按 `flex-shrink × flex-basis` 分配，
basis=0 的列表吸收不了任何收缩 —— 压缩全落在 `basis: auto` 的固定行上。

症状：冲突横幅被压到 13px，`overflow-hidden` 再把文字全裁掉，
看起来就是一条「淡蓝空条」。文件越多压得越扁（58 个暂存文件时最明显）。

判据：`flex-1` + `overflow-y-auto` 的滚动区，其兄弟固定行一律 `shrink-0`。
实测同构布局：不加 36px / 加了 93px（同样内容量）。

## 提交行三段争宽度的优先级

历史行是 `flex` 一行三段：主题 / refs 徽标 / 作者·时间。原先只给主题
`flex-1 truncate`，结果长远程分支名（`origin/feat/unify-deduction-failure-handling`）
把主题挤到几十像素甚至 0。

三条约束缺一不可：
1. **`min-w-0`**：`whitespace-nowrap` 的徽标默认 `min-width: auto` = 自身内容宽，
   不给 `min-w-0` 它永远不会收缩。
2. **refs 区 `max-w-[45%]`**：只给 `flex-1` 不够 —— 主题会吃掉「剩余」，但 refs
   仍按内容宽优先分配。实测 420px 行宽下：无上限 refs=228/主题=93，
   有了上限 refs=183/主题=139。
3. **作者列 `shrink-0` + `max-w-[9.5rem]`**：固定窄列，不参与争夺。

配套瘦身：
- 远程分支徽标去掉 `origin/`（蓝色徽标已是远程的视觉编码），全名留在 tooltip。
- 最多显示 2 枚 refs，其余折成 `+N`，tooltip 里列全。
- 日期 `5 days ago` → `5d`（`month` 用 `mo` 与 `minute` 区分）。

## 新建 MR 的入口与语义（定稿）

入口只有一处：**分支右键菜单 → 新建 MR / Pull Request…**
- 源分支 = 当前检出的分支
- 目标分支 = 被右键的那个分支（远程分支剥掉 `origin/` 前缀）

右键当前分支自己时禁用（等于合到自己）。没有 origin 时也禁用。

随之删掉的三层配置面（都是为「入口在状态栏、目标分支需要猜」而存在的）：
1. 状态栏「远程」右键里的 MR 项 —— 那里拿不到目标分支，只能猜 upstream
2. MR 预设（`gz.mrPresets`）—— 目标分支现在由右键动作直接指定，不需要预设多套
3. MR URL 模板（`gz.mrTemplates`）—— 只支持 GitHub / GitLab / Gitee / Bitbucket，
   其余主机直接给「暂不支持」提示

`buildMrUrl` 因此收敛：`dstBranch` 由可选变必填，`template` 参数删除，
所有平台分支里 `dst &&` 的降级判断一并去掉。

## Windows 保留设备名文件无法被 git 暂存

`CON` / `PRN` / `AUX` / `NUL` / `COM1-9` / `LPT1-9`（含带扩展名的 `CON.txt`）在资源管理器里
看得见、能双击打开，但 Win32 层会把它们重定向到设备，任何程序都读不到内容。
git 试图写入索引时必然 ENOENT：

```
error: open("CON"): No such file or directory
error: unable to index file 'CON'
fatal: adding files failed
```

这类文件**不可能**被 git 管理，只能改名或删除。两个配套处理：

1. **错误本地化**（`lib/errors.ts`）：命中「读不了文件 + 路径末段是保留名」时给中文可执行建议
   （改名或删除），而不是甩原始 stderr。
   规则表新增可选的第三个元素（附加谓词）——「两个条件同时成立」用一条正则写会又长又易错。
2. **批量暂存改为逐个 `git add`**：一次全传时，任何一个坏文件都会让整批失败，
   正常的文件一个都进不去。逐个跑则坏文件只影响自己，失败的在 toast 里点名。

diff 面板对这个文件显示空内容，是因为读不出来——不是 diff 计算的 bug。

## 工作流：固定分支名 + 清理步骤可跳过

### 新建分支支持写死名字
`createBranch` 增加可选 `name`。填了就：
- 不再产生运行时输入槽（确认弹窗少一个空输入框）
- `describeStep` 展示完整分支名（`新建分支 hotfix/1.2`），不再说「运行时输入」
- 执行器直接用写死的名字，**不再补 `prefix`** —— 写死名字时前缀视为名字的一部分，
  `describeStep` 也按 `prefix + name` 展示，两处要一致，否则用户看到的和建出来的不是一个分支

### 删除步骤「不存在时跳过」
`deleteBranch` / `deleteRemoteBranch` 增加可选 `skipIfMissing`。
清理类步骤常常是「有就删」的意图：第一次跑已经删掉了，重跑、或换个仓库再跑时
不该卡住整条流程。

跳过复用已有机制 —— `execStep` 返回字符串就是「跳过 + 备注」，`undefined` 才是「完成」，
状态栏早就有 `skip` 这一档，不用新增状态。

两处判断的位置不同：
- 本地：先查分支列表（本来就要查，为了照大小写规范名），没有就跳过
- 远程：没有本地列表可查，靠 `push --delete` 的错误判断（`remote ref does not exist`）

**例外**：远程删除时如果填的是 `origin/foo` 且远程没有它，仍然报错而不是跳过 ——
那是名字写错，静默跳过会让用户以为删成功了。

## 仓库总览支持分组 / 平铺

总览（所有仓库）现在有两种视图，切换按钮在统计行右侧，状态存 `settings.repoView`
（跨重启保留，与 `changeView` / `branchView` 同理）。

分组切分抽到 `lib/repoGroups.ts`（纯函数，带自检），三条规则都容易写错：
1. **组顺序照抄选项卡的 `groupList`** —— 那是用户亲手排的，总览另排一套会让人对不上号
2. **组名不在 `groupList` 里的按字母接在后面** —— 刚在别处改过分组、数据还没同步时
   不能丢行；丢行比顺序不对严重得多
3. **未分组放最后一节**，且只在真的存在未分组仓库时才出现

未分组那一节的折叠键用 `UNGROUPED_KEY`（`"\u0000ungrouped"`）而不是普通字符串，
组名来自用户输入，理论上可能撞上 `"__ungrouped__"` 这种看着像哨兵的名字。

分组行头部带「N 变更 / N 落后」汇总徽标：折叠着也能看出哪组有活要干。
折叠状态按组名存，刷新重排不会把已展开的组收起来。

「全选」仍是全局的（勾的是 `rows` 全部），分组只是显示层，不改选择语义。

## 工作流配置的导入 / 导出

设置 › 工作流：每条右侧有「导出为文件」，区块头部有「导入…」与「导出全部」。
格式是 JSON，人打开也能读：

```json
{ "kind": "git-zen/workflows", "version": 1, "workflows": [ … ] }
```

`lib/workflowIO.ts`（纯函数，带自检）里的三条关键决策：

1. **导入时 id 一律重新生成**。两个不同来源的流程很可能是同一个 id（都从种子模板
   复制出去的），撞了之后 App 侧按 id 找流程会拿到错的。
2. **名字冲突加后缀而不是覆盖**（`uniqueName`）。导入是「加东西进来」，不该动到已有的；
   同一文件里两条同名也要各自区分。
3. **步骤有坏项就整条流程不要**。少一步会跑出「少做了某事」的静默错误，而工作流的
   价值恰恰是「完整地跑完一套固定动作」。未知 `kind`、`fixed` 引用无名字、
   `commitPush` 固定信息为空——这些在执行时必失败，导入时就挡掉。

导入接受三种形状：完整导出文档 / 裸数组 / 单个工作流对象。手写一个或从别处抠出来
都能直接喂进来。带 `kind` 且不是 `git-zen/workflows` 的明确拒绝（"不是工作流文件"），
不硬导入。

数组里混了坏条目时，好的保留、坏的计入 `skipped` 并在提示里说明，
而不是因为一条坏的就整批拒绝。

配套 Rust 命令 `git_read_file(path)`：与 `git_write_file` 对称，只处理系统对话框给的
路径，非 UTF-8 内容直接判错（配置文件不可能是二进制，静默当乱码解析会生成一堆
看似合法实则错误的流程）。契约检查的 command 数因此 59 → 60。

## 仓库总览：按组勾选

分组视图里每个组头左侧加勾选框，三态（全选 / 部分 / 未选），点一下整组选中或取消。
顶部「全选」与组头共用同一套判定（`lib/repoGroups.ts` 的 `pickState` / `togglePaths`）——
两套实现迟早会分叉：一个按数量比、一个按覆盖判断，就会在「有已关闭仓库残留在
picked 里」时给出不同结论。

两个容易写错的点，都有自检钉住：
1. **空组恒为 `none`**，不是 `all`。否则空的组头会显示成 indeterminate。
2. **`all` 按「集合是否覆盖全部」判断，不比数量**。`picked` 里可能有已不存在的 path
   （仓库被关掉、props.rows 还没过滤），按数量比会误判成全选。

`togglePaths` 只动这一批 path，其余原样保留；传 `order` 时按它重排，
让批量执行的派发顺序与界面一致。`order` 里没有的 path 接在末尾而不是丢掉。

DOM 结构上：组头从 `<button>` 拆成 `<div>`，里面并排放勾选框和折叠按钮 ——
按钮里嵌 `<input>` 不合法。

## 远程分支改为双击检出

远程分支是「别人那边的」参照物，单击就 checkout 走代价太大（手滑一下当前分支就没了）。
改成：**单击不动作，双击才检出到本地**；本地分支保持原来的单击切换（那是最高频操作）。

配套：右键菜单第一项加「检出到本地」，与双击同一行为。用「检出」而不是「拉取」——
中文 git 语境里「拉取」明确指 `pull`（会顺带 fetch + merge），而这一步只做 checkout
并自动建立同名本地跟踪分支，说「拉取」会让人以为它先把远程更新 fetch 下来了。

实现上的一个坑：双击会先触发两次 click 再触发 dblclick。远程分支的 click handler
必须显式 `if (b.remote) return`，否则双击会切两次（第一次建分支、第二次可能报错）。
实测四种组合：远程双击=1 次切换、远程单击=0、本地单击=1、当前分支=0。

## 工作流「AI 生成提交信息」失效时的处置

原来 AI 一失败就整步中止，连前面已经生效的 checkout / merge 也白跑了。
现在分两种情况，都不判死整条流程：

1. **压根不可用**（开关关着 / 没配 Base URL / 没配 Key）
   `aiUnavailableReason()` 在 `lib` 层统一判定并返回原因。命中就直接弹手填框，
   **不先暂存**——没必要先去撞墙再回来问。
2. **调用失败**（网络断 / 配额耗尽 / 模型下线）
   这时 diff 已经读出来了、文件也暂存好了，弹手填框问一句，填完继续提交推送。

手填框取消 = 步骤失败、流程停住，可「从失败处重试」（与其它失败一致）。
不用「跳过这一步继续」：commitPush 跳过等于改动没提交，后面的 push 只会推旧状态。

### 几个实现要点

- **`wfAsk` 是一个显式挂起的 Promise**（`askCommitMessage` 返回它）。执行器就地
  await 在这一步，不重跑整条流程。
- **必须能被外部撤销**：`answerAsk(null)` 同时清状态和 resolve。Esc 关框、切仓库都要走它，
  否则那个 await 永远不返回、`busy` 不复位，后续所有操作被锁死。
- **overlay 顺序**：`flowAsk` 排在 `flowRun` **之前**（`overlayOrder` 是从前往后遍历，
  越靠前越上层），Esc 才能先命中手填框。
- **提交前重取分支名**：手填可能等几分钟，开头取的分支快照可能已经过期。
  改成 commit 前重新 `status()` 拿分支，再 `push`。
- `aiReady()` 在 App 里收敛成 `aiUnavailableReason() === null`，判定只有一处。

## 「删除分支不存在则跳过」改为默认语义

原来这是个勾选项（`skipIfMissing`）。去掉配置，写死成默认行为 ——
一个「有就删」的清理动作，没有「不存在就报错」的合理场景：
第一次跑已经删掉了，重跑或换个仓库再跑时不该卡住整条流程。

连带删掉：设置页两处勾选框（添加步骤区 + 已添加步骤行）、数据模型字段。

保留的行为：
- **描述里写明**「（强制 -D，不存在则跳过）」。确认弹窗是用户唯一一次通读整套动作的机会，
  提前知道这条不会因为分支已删而失败。
- **远程删除填 `origin/foo` 且不存在时仍报错**。那不是「不存在」而是「名字写错了」，
  静默跳过会让用户以为删成功了 —— 这条提示比跳过有用得多。

兼容处理（两处，都是「别让旧数据把人绊倒」）：
1. `workflowIO.ts` 导入时忽略旧文件里的 `skipIfMissing` 字段，不因此拒绝导入。
2. `workflowStore.ts` 加载时把该字段从老配置里剥掉 —— 留着不执行无害，但会跟着
   「导出」跑到别人的文件里，让人以为那是个还能配的东西。

## 工作流新增「检出远程分支」节点

与「切换分支」的区别是关键：`git checkout feat/x` 在**本地已有同名分支时只切换、不更新**，
用户以为拿到了最新的，其实停在旧提交上（实测确认）。这个节点保证「拿到远程那份」。

执行序（`git_checkout_remote`，Rust 侧一次做完）：
1. 调用方先 `fetch origin`（fetch 失败单独报错，别让用户以为分支有问题）
2. 校验 `origin/<name>` 存在 —— 不存在时明确说「远程上没有分支 x」，
   而不是让用户看 pathspec 的英文报错
3. 本地没有 → `checkout -b <name> --track --end-of-options origin/<name>`
4. 本地有且无本地新提交 → `merge --ff-only`（快进）
5. 本地有本地新提交 → 只切换，返回「有 N 个未推送的提交，未与远程同步」

第 5 条是刻意的：快进会丢掉别人（也可能是自己另一台机器上）的提交，
而 `--ff-only` 本来也会被 git 拒绝，这里提前判断只为给一句人话。

### 顺带修掉一个语义 bug

`execStep` 原来用「返回字符串 = 跳过」表达结局，把两件事混成一个：
**跳过**（没做事：无改动、分支本来就不存在）与**成功但有话要说**（已快进到远程）。
后者被标成 `skip` 会让整条流程看起来什么都没做。

改成返回 `StepOutcome { note?, skipped? }`，语义分开。七个 return 点全部改过。

## 分组支持在标签栏隐藏 / 显示

分组管理左栏每行 hover 出现眼睛图标（隐藏着的则常驻，因为那正是恢复入口），
点一下切「在标签栏显示 / 隐藏」。隐藏只影响**标签栏是否显示那个文件夹** ——
分组本身、组内仓库、总览和下拉里的可见性全都不变。

### 两个数据结构的取舍

隐藏状态存 `gz.hiddenGroups`（`string[]`），**不并进 `groupList` 的结构**。
理由是「顺序」这件事只能有一个来源：拖拽排序全按 `groupList` 走，
给它加隐藏标记会让排序逻辑跟着复杂。读取时与 `groupList` 求交集。

`barOrder` 里**保留隐藏分组的条目**，只在渲染时过滤（`visibleBarOrder`）。
反过来做（从 barOrder 删掉隐藏项）试过：位置是用户拖出来的，删掉再补回只能靠猜 ——
连续隐藏两个相邻分组后，恢复时再也猜不准原位。

### 拖拽与隐藏项的交互

RepoBar 用的是 `v-model:bar-order`，Sortable 直接读写这个数组。所以不能只传过滤后的
副本（索引会错位），而是 `visibleBarOrder` 做成 computed 的 get/set 桥：
- get：过滤掉隐藏项
- set：把隐藏项按 **groupList 顺序**重新安置 —— 找拖拽结果里最后一个「在 groupList 中
  排在它前面」的可见分组，插到那之后

不能用「原本在几个可见项之后」定位：实测隐藏 G2、把 R1 拖到最前，
那种算法会把 G2 丢到 R1 后面（看起来像凭空跑到最前面）。

纯隐藏/恢复不会触发 set，隐藏项一直待在原位 —— 那是最理想的情况。

### 连带处理

- 删除分组时清掉隐藏标记：否则以后新建同名分组会一出生就是隐藏的
- 重命名分组时迁移隐藏标记：否则正在隐藏的分组改名后会突然现身
- 隐藏的分组里含当前仓库时给一句 toast：组内仓库不占标签栏，隐藏文件夹等于
  连当前仓库的入口一起没了

## 工作流新增「提 MR」节点（打开预填页，不是创建）

**能力边界必须先说清**：平台创建 MR 要走 REST API + OAuth/PAT 授权，
而本应用只用系统 git 凭据（SSH key / credential helper），拿不到 API token。
所以这一步是「打开预填好的新建页」，最后那下 Create 仍由用户点。

`createMr { dst, src?, title? }`：
- `dst` 必填（没有目标的 MR 页没意义），`src` 留空 = 当前分支
- `src` 现读 `status()` 而不是用 `status.value`：流程里前面的 checkout 已经切走了，
  那个 ref 还停在流程开始时的分支（与 push 步骤同一个坑）
- `title` 可选，留空由 MR 页自己取默认（通常就是分支名或首个提交）

### 为什么 openMr 是注入的回调

`buildMrUrl` 和 origin 都在 App 侧（`gitApi.remoteUrl`），执行器只该知道
「拿哪个仓库、哪两个分支、什么标题」。所以 `useWorkflowRun` 收一个
`openMr({repo, src, dst, title})`，异步、可抛错。

**不能复用 `remoteRaw`**：那只是当前仓库的 origin。批量跑别的仓库时会拼错地址，
所以按 `p === repo.value` 才走缓存，否则现读 `api.remoteUrl(p)`。

认不出的主机（自建 Gitea 等）→ `buildMrUrl` 返回 null → 抛错让步骤如实失败，
不静默打开一个仓库首页（那看起来像成功了）。

### 指派人：暂不做

各平台 URL 预填指派人的支持都很差（GitHub 官方明确没有 assignee 参数；
GitLab 要数字 ID）。要么接 API，要么只能复制到剪贴板 + 提示 —— 都留到接了
API 之后再说。

## 外观设置：点击即预览，保存才生效

主题 / 字体 / 字号改动立刻画到 DOM，但**不写 `settings`**。

为什么不能直接写 `settings`：它挂着一个 deep watch，任何字段变更都会
`persist()` + `applySettings()` —— 点错一个主题就进了 localStorage，取消也回不去。

所以拆成两个函数（`settings.ts`）：
- `previewAppearance({theme, fontFamily, fontSize})` —— 只改 `documentElement` 的
  `dataset.theme` / `style.fontFamily` / `style.fontSize`
- `restoreSettings()` —— 用已保存的 `settings` 覆盖回去

预览的 `theme` 判定要和 `resolvedTheme()` 一致：`system` 与「不认识的 id」都取
`matchMedia("(prefers-color-scheme: dark)")` 的结果。

### 关闭的三条路都得还原

取消按钮、右上角 X、点遮罩 → 组件内统一走 `closeWithoutSaving()`。
**Esc 走的是 App 的 overlay 链**，不经过组件，所以在 `overlayLayers.settings.close`
里也调 `restoreSettings()` —— 漏了这一条，按 Esc 会留下一个不会被持久化的样式，
看起来像「改了又自己变回去」。

### 保存时再画一次

`Object.assign(settings, draft)` 之后显式 `restoreSettings()`：settings 的 watcher 只在
「值真的变了」时触发，而预览场景下它可能认为没变（预览成 A → 点回 B → 保存时
`settings` 本来就是 B，watcher 不触发，但 DOM 上还留着 A 的痕迹）。

## 外观：主题拆成「模式 × 配色方案」两维

原来是 6 个平铺选项（浅色/深色/Catppuccin×2/Win7/XP），用户得在混排里找「那个深色的」。
改成两维，与挑主题的实际动作一致：**先定深浅，再挑风格**。卡片上画 6 个核心色块
（画布/卡片/主色/前景/成功/修改），因为选主题本来就是看颜色决定的。

### 数据模型

`theme: string` → `themeMode: "light"|"dark"|"system"` + `themeScheme: string`。

拆开的原因：`theme` 一个字符串没法表达「跟随系统，但用 Mocha」。
迁移逻辑在 `load()` 里：旧 `theme` 能对上方案就按它的 `mode` 归位，认不出就整组退回默认。

### 两个必须有的兜底

1. **`resolveScheme(mode, id)`**：存的方案若不属于生效模式（选了 XP 又切深色），
   退回该模式第一个方案。不做这层，深色界面会用 XP 的浅色令牌渲染 —— 对比度全崩。
2. **切模式时顺手换方案**（`pickMode`）：让选中态与真实生效的方案一致，
   而不是靠 `resolveScheme` 在运行时默默兜底、卡片上却没有任何一张高亮。

「跟随系统」保留用户原来选的方案，运行时按系统明暗解析。

### 色块必须与 CSS 一致（已加自动校验）

`check-contrast.mjs` 新增一条：解析 `THEME_SCHEMES` 的 `swatches`，与 `style.css` 里
该主题的真实变量逐个比对。不一致就报「卡片与真实主题不一致」。
这条不能靠肉眼 —— 卡片画错只会让用户困惑「为什么选中后变了」，不会报任何错。
（实测：故意把 light 的 background 改成 #000000，脚本立刻点名报错。）

## 游离 HEAD 事故：`heads/feature/0.1` 那层多余嵌套

症状：分支树里出现 `HEAD (detached at refs 1) → heads 1 → feature 1 → 0.1`，
分支短名从 `feature/0.1` 变成 `heads/feature/0.1`，HEAD 不在任何分支上。

### 两个叠加的成因

1. **`workflow_dispatch` 会留下与分支同名的 tag**。手动触发 Release workflow 时
   `github.ref_name` 是分支名（`feature/0.1`），而 `tauri-action` 拿它当 `tagName`
   去建 Release —— 本地就有了 `refs/tags/feature/0.1`，与 `refs/heads/feature/0.1` 同名。
   于是 `git checkout feature/0.1` 报 `refname is ambiguous`，解析到错误对象就可能游离。
2. **完整引用名 checkout**。`git checkout refs/heads/feat/x` 不会切到分支，
   而是把 HEAD 指向那个提交（游离）。之后 `git branch --format=%(refname:short)`
   把它显示成 `heads/feat/x`，按 `/` 切就多一层。

### 修复（三处）

- 本地删掉同名垃圾 tag，`git checkout feature/0.1` 恢复符号引用
- **workflow 去掉 `workflow_dispatch`**：只认 tag 推送。手动触发的代价（留下同名 tag
  并引发歧义）远大于「先验证一遍流程」的便利
- **Rust 侧 `reject_full_ref()`**：`git_checkout` 拒绝 `refs/` 开头的输入，
  并提示改用短名。这类输入只可能来自脚本或手滑粘贴

## 安装包：中文界面 + 应用图标

`bundle.windows.nsis` 原本没有任何配置，走的是 Tauri 默认值 —— 语言只有 English。

```json
"windows": {
  "nsis": {
    "languages": ["SimpChinese"],
    "displayLanguageSelector": false,
    "installerIcon": "icons/icon.ico",
    "uninstallerIcon": "icons/icon.ico"
  }
}
```

三点说明：

- **不用自己写翻译**。Tauri 自带 `SimpChinese.nsh`（含「已安装」「选择你想要安装的方式」等
  自定义文案），bundler 会按 `languages` 自动 include。
- **`displayLanguageSelector: false`**：只有一种语言时不弹选择框。实测生成的
  `installer.nsi` 里 `DISPLAYLANGUAGESELECTOR "false"`，`MUI_LANGDLL_DISPLAY` 被 `!if` 包住不生效。
- **图标**：`installerIcon` / `uninstallerIcon` 指到同一个 `icon.ico`（内含 16→256 共 7 档），
  NSIS 会挑合适尺寸。安装包 exe 自身的图标与安装器窗口图标都用它。

验证方式：本地跑 `tauri build --bundles nsis`，然后检查 bundler 产出的
`target/release/nsis/x64/installer.nsi`（这才是真正交给 makensis 的脚本）——
看 `MUI_LANGUAGE` 只 insert 了 SimpChinese、`MUI_ICON` 指对路径。
直接 grep exe 二进制找不到字符串，NSIS 的字符串段是压缩的。

## Release 说明的两处细节（0.5.2 踩到）

### 重复标题

发布说明首行是 `# git-zen 0.5.2`，剥掉井号后变成 `git-zen 0.5.2`，
而更新弹窗的标题已经显示版本号 —— 正文再重复一遍很啰嗦。

删它有个顺序要求：**必须先剥井号，再判断首行**。反过来 awk 匹配 `^git-zen`
永远不命中（原文开头是 `#`）。处理的管道是：

    sed 剥标记 → awk 跳过重复首行 → cat -s 压空行 → sed 去前导空行

最后那步不能省：awk `next` 掉首行后会留下一个空行开头，`cat -s` 只压连续空行，
管不到开头这一个。

### 垃圾 tag 会从远程复活

本地 `git tag -d feature/0.1` 删掉后，下次 `git fetch --tags` 又会拉回来 ——
因为 0.5.0 那次 `workflow_dispatch` 产生的 tag 早已推到远程了。
彻底清除要连远程一起删（API `DELETE /git/refs/tags/<name>`），否则它会一直
让 `feature/0.1` 这个 refname 歧义。

## 禁用 WebView 默认右键菜单

桌面应用弹出「重新加载 / 检查元素 / 另存为」是明显的浏览器感。

Tauri 2.12 没有把这个开关透出来（`wry` 有 `with_default_context_menus`，
但 `tauri` crate 里搜不到对应字段），所以只能在 `main.ts` 里全局拦。

### 必须放行输入框

无条件 `preventDefault` 会让提交信息框、搜索框、设置里的输入项全部失去
剪切/复制/粘贴/全选 —— 尤其**右键粘贴**是很多人的习惯操作。
所以按 `composedPath()` 判断链路上有没有 `input` / `textarea` / `contenteditable`，
命中就放行，保留原生编辑菜单。

用 `composedPath()` 而非 `e.target`：元素在 Shadow DOM 里时 `target` 会被重定向到宿主，
拿不到真实的焦点元素。

### 不影响应用自己的右键菜单

在 `window` 上用 `{ capture: true }` 拦，但 `preventDefault()` **不阻止事件继续传播** ——
组件上的 `@contextmenu.prevent="openMenu()"` 照样会执行（冒泡阶段）。
实测顺序：`window捕获: preventDefault → 组件处理: 打开自定义菜单`。

验证用一个同构页面跑真实事件（普通 div / input / textarea / contenteditable / body），
五种目标的结果与预期一致。

## 改图标后 `tauri dev` 不生效（已修）

`tauri-build` 只把 `tauri.conf.json` 登记成重编触发条件，**图标文件本身不会**。
换掉 `icons/icon.ico` 之后 cargo 认为什么都没变，压根不重编 ——
`tauri dev` 跑的还是旧 exe，图标自然没变（debug exe 里还是旧资源）。

`build.rs` 里补上声明即可：

```rust
println!("cargo:rerun-if-changed=icons/icon.ico");
println!("cargo:rerun-if-changed=tauri.conf.json");
```

验证方式：`touch icons/icon.ico` 后跑 `cargo build`，应当看到 `Compiling git-zen`
而不是直接 `Finished`；再从 debug exe 的 `.rsrc` 段里逐档比对图标字节。

另外 Windows 有图标缓存，换图标后任务栏可能仍显示旧的。清缓存：
停 explorer → 删 `%LOCALAPPDATA%\IconCache.db` 与 `Microsoft\Windows\Explorer\iconcache_*.db`
→ 重启 explorer。

## 逐块暂存：补丁只由后端生成（2026-12-02）

客户端不传补丁，只传 hunk 下标和预览指纹。后端每次重新跑 `git diff`，校验指纹后
用同一份字节拼出「文件头 + 所选 hunk」，交给 `git apply --cached --whitespace=nowarn`。
这样工作区不动、同文件既有暂存保留，预览过期或 apply 失败时索引也不会变成半成品。

- 全程按**字节**拆 hunk：非 UTF-8 文本（GBK 等）先经 `String::from_utf8_lossy`
  再写回，会把 U+FFFD 落进补丁，必然对不上。
- 指纹只用于过期检测，不是安全边界；安全性来自「补丁内容永远由本次 git 输出组装」。
- `git diff` 是相对索引算的，所以工作区 diff 天然只含未暂存块；同文件 `MM` 状态正常。
- 不支持：未跟踪、已暂存视图、重命名、二进制（含 NUL 探测）、冲突、子模块、整文件新增/删除。
- 传目录一律拒绝：`git diff -- <dir>` 会返回多个文件，文件头与所选 hunk 对不上。

## 远程地址：空值与非选项保护（2026-12-02）

`git remote set-url origin ''` **退出码 0**，会把 URL 写成字面量 `origin`；`origin` 已存在时
`remote add` 同理不会纠正。因此空地址必须在进 git 之前拒绝。

`--end-of-options` 也不能保护以 `-` 开头的 URL（它会被当成选项）。`git_remote_set` 在
调用前自行拒绝空值、前导 `-`、控制字符与超长地址；只写 origin，不改上游跟踪。

## 外部打开仓库内文件（2026-12-02）

冲突文件用系统默认应用打开时，路径要过两层：`check_repo_path` 挡绝对路径与 `..`，
`canonicalize` 后必须仍在仓库根内（挡指向仓库外的符号链接），且最终必须是文件。
失败给「文件已被删除 / 不能打开目录 / 只能打开当前仓库内的文件」这类可操作提示。

## 分支名 AI 生成：需求名是「可选增强」，不是新流程（2026-12-03）

两个「新建分支」入口（工具栏弹窗、工作流执行确认里的 `createBranch` 槽）共用
`components/AiBranchNameField.vue`。不填需求名、不点生成时，行为与以前逐字节一致。

### 预览必须与创建同一个函数

`lib/branchName.ts` 的 `composeBranchName(prefix, name)` 是唯一的拼接实现：
两端 `trim`、名字已以该前缀开头就不再补（整段粘全名很常见）。界面预览、工具栏
`confirmCreateBranch`、工作流 `createBranch` 步骤三处都调它。

早前「工具栏创建」与「工作流步骤」两处各写一遍 `p && !raw.startsWith(p) ? p + raw : raw`，
其中工作流那份**没 trim** 输入值。两份逻辑看着一样，但只要有人改一处，用户就会看到
`feat/x` 却建出 `featfeat/x` 或带尾随空格的分支名 —— 这种偏差肉眼比不上，只能靠共用函数。

### AI 输出只收最小包裹，不做宽容纠错

`cleanAiBranchSuffix` 只剥「模型习惯性加的东西」：代码块围栏、行内反引号、成对引号、
末尾句号、多行时只认第一行；大小写统一转小写。之后严格校验
`^[a-z0-9]+(-[a-z0-9]+)*$` 与长度上限 40，不合格直接抛。

刻意**不**做的：剥掉 `feat/` 前缀、把下划线换成连字符、把中文音译。每多一条宽容规则，
就多一种「模型没按要求来但我们假装没事」的情形 —— 那个信号应该变成行内报错 + 重试。

长度上限 40 是唯一非格式类拒绝：超长分支名在分支列表、`git log --graph`、MR 标题里
都会直接毁掉可读性，宁可让用户重试一次。

### 自定义命名规则只覆盖格式，不绕过 Git 校验（2026-12-03）

AI 生成区新增选填的「命名规则」，存 `settings.aiBranchRule`（全局共用、随 `gz.settings`
自动落盘；旧存储缺这个键或值不是字符串时回退空串）。需求名仍只是组件内草稿，不持久化。
留空时提示词与解析路径和以前逐字节一致；填写后 system prompt 切到「按用户规则决定大小写、
分隔符、段数」的版本，`cleanAiBranchSuffix(raw, rule)` 也不再统一转小写，而是按 Git 合法性兜底：
允许 Unicode 字母（含中文）、数字、`-`、`_`、`.`，拒绝 `-`/`.` 开头、`.` 或 `.lock`
结尾、连续点等。

斜杠刻意不放开：前缀由界面下拉单独选择，`composeBranchName` 仍负责拼接与「已含前缀
不重复」；名字里再带 `/` 只会让这两件事打架。两个入口（工具栏弹窗、工作流 `createBranch`
槽）继续共用 `AiBranchNameField.vue`，并读写同一个全局值：重开弹窗或重启应用都会回填，
清空输入即保存空串、恢复默认生成规则。

`SettingsModal` 的 `draft` 是打开设置时的整对象快照，而命名规则由 AI 面板直接写
`settings`。保存时若直接 `Object.assign(settings, draft)`，会把期间在其他入口改过的规则
覆盖回旧值 —— 因此 `save()` 显式保留保存瞬间的实时 `aiBranchRule`。以后若给设置页加
这个字段，需要改成按草稿写并去掉这条保护。

### 竞态用「改动计数」，不用值比较

在途请求回来时，若需求名、命名规则或目标分支名在这期间被改过，结果丢弃 —— 判断依据是
`editSeq`（需求名、命名规则、分支名三者各挂一个 watch，每次变化 +1），**不是**「值是否与开始时相同」。
值比较会在「改了一下又改回原值」时把早已过期（甚至语义已变）的结果盖回去，
而这恰恰是用户最不希望被覆盖的时刻。

同一份计数还顺手解决了「关弹窗 / 切工作流」：组件卸载后 `disposed = true`，
回来的一律不写回填。工作流槽的 `v-for` key 额外带流程 id，防止不同流程的同序号槽
被当成同一实例复用（key 只按 `slot.index` 时，换流程会命中同一个组件实例）。

**没有**在这里调 `abortAi()`：它是全局取消，会把用户同时在跑的 AI Review / 提交信息
一起掐掉。这个组件只是「结果没人要了就丢掉」，请求让它自然超时（30s）。

### 回车与按钮抖动

- 需求名是中文输入框，填完顺手回车是本能动作。它必须 `.prevent` 吞掉 Enter，
  否则会顺着父层既有绑定把「创建分支 / 执行」点了。
- 「AI 生成」按钮宽度写死（`w-22`），生成中换成 Spinner + 「生成中」时宽度不变；
  状态行 `min-h-4` 固定高度。状态切换时按钮和下方内容都不许跳 —— 一跳就会让人
  怀疑自己点错了。
- 工作流里这块整行独占（`flex-basis: 100%`），宽容器下按标签列宽缩进；
  窄容器（`@container (max-width: 22rem)`）跟着本文档既有的纵排规则走。

### 未配置时不去撞墙

先过 `aiUnavailableReason()`（与工作流「AI 生成提交信息」同一个判定），命中就直接把
「已关闭 / 未配置 Base URL / 缺 Key」写在行内，不发请求。失败一律留在行内、
草稿不清、同一个按钮重试：这个控件在弹窗里，弹一个错误框会盖掉用户正在填的表单。

### hook 的 stdout 被 git 塞进自己的 stderr；commit/amend 两个流都要留

实测（git 2.56 / Windows，临时仓库 + 真实 `pre-commit` 脚本）：

- hook 自己的 **stdout 与 stderr 都进 git 的 stderr**（`run_hooks_opt.stdout_to_stderr = 1`），
  所以 lint 报告确实在 stderr —— 但前提是 hook **失败**。
- hook **通过**后 git 自己失败时（工作区干净 → `nothing to commit, working tree clean`），
  stderr 里只剩 lint-staged 的 `✔ Preparing lint-staged...` 进度行，结论只在 **stdout**。

于是「stderr 非空就用 stderr」对 commit/amend 是错的：错误框正文会变成一行 `✔` 进度。
`output_error_full` 两个流都保留（stderr 在前 = 实际发生的先后），只给 `git_commit` /
`git_amend` 用（`run_keep_both`）；`run()` 保持原样 —— 其它命令的 stderr 多是进度/警告噪音，
拼进来只会让提示变长变糊。

配套的前端判定同理：**不能只看「文本里出现过 lint-staged / conflict / 403」**，
`✔` 进度行不是失败，泛匹配会把它后面的结论抢成「合并冲突」「认证失败」。
`lib/errors.ts` 的 `hookFailureKind()` 要求真有失败标记，两条 hook 规则排在
`/403/` 与 `/conflict/` 之前；判定写在谓词里、规则正则恒真，避免「正则看着匹配、
结论却是另一条规则给的」这种漂移。

## 分支侧栏按 v4 视觉稿收紧：行高、缩进、选中底色是一层

侧栏原来是「行自己画选中底色 + 每层一条垂直引导线」。v4 稿两条都改了，改完顺手发现
三层东西其实是一件事，写成规则备查。

- **行高要用令牌，不能用 px。** 稿里是 29px 分支 / 30px 组，
  但「设置 → 字号」能到 20px：写死 29px 会把 12.7px 的行文挤出两行。
  `style.css` 的 `--row-h-branch` / `--row-h-group` 是按默认根字号 14px
  折算的 rem（29/14 = 2.0714rem），字号一变整体跟着长。
- **同步提示不占常驻宽度。** 旧胶囊（36×18、带数字）会随数字变化，且实心药丸读起来像按钮；
  现在改成小箭头（↑/↓）+ 右上角 5px 通知点，整体约 26px。颜色复用
  `--badge-info-fg`（待推送）/ `--badge-warning-fg`（待拉取），完整方向与数量只留在
  `title` 与 `aria-label` 里。
- **选中底色必须只有一份。** 行自己画底色时，跨行切换只能是「两团色块交叉淡入」；
  要「只有底层滑动」，底色就得独立成一层（`.branch-indicator`），行只留字重与文字色。
  底色层要 `inset-x-2` 而不是 `inset-x-0`：绝对定位的包含块是**内边距框**，`inset-x-0` 会让底色
  连容器 `px-2` 的留白一起铺满（比行宽 16px，圆角探到侧栏边框上）。
  **层高与行高必须共用同一个令牌** —— 差 1px，滑动结束时那块底色就和行错开，
  而这种错位只在滑完之后才看得见，调试时特别像「量错了位置」。
- **缩进是单维信号，所以要靠 chevron 列当第二维。** 组内分支行起点 40px（文字 x=48，即稿里的分支名起点）、
  目录起点 24px —— 目录行自带 chevron 12 + gap 4 共 16px，退够之后**同层的目录名与分支名同列**
  （8+24+12+4 = 8+40 = 48）；每深一层两者都 +10px，于是「谁在谁里面」由两列对齐读出来，
  不再需要垂直引导线 —— 线在收紧之后会和行的圆角底色打架，所以这次整组删掉。
  层级的起点仍是**一级栏的 chevron 在最左**（`pl-1.5` + 12px chevron，中心 12），
  组内第一层目录的 chevron 在 24 —— 正是一级栏**图标**那一列（8 + 6 + 12 + 6 = 32 起），
  组标题的图标就是这一层目录的路标，再深一层的 chevron 才往右挪一格。
- **数量只在折叠时显示，但要用 `visibility` 留位。** 展开态「有几个」已经一目了然，
  收起态它才是唯一信息；`hidden` 会让组名的右边缘在展开/收起时跳一格，
  `invisible` 保住列宽 —— 这条和「同右边缘」是同一个诉求：一列数字不跟着内容抖。

## 分支高亮层的动效：谁来滑、什么时候滑

实现在 `composables/useBranchHighlight.ts`，规则来自 v4 的交互要求，四条都写进了代码注释。
概括成一句：**只有「手在屏幕上」的那一次才滑，而且切换一被接受就滑。**

- **鼠标切换在接受的那一刻就滑，不等 checkout。** `beginSlide()` 在乐观更新之前发许可，
  紧接着 `nextTick(placeBranchHighlight)` 在同一轮 DOM 落地后量位置 —— 高亮与加粗同时起步
  （曾经的实现是「先加粗，等 checkout 成功 + 仓库状态重拉完才滑」）。
  `beginSlide → endSlide` 之间锁住落位：checkout 还在飞时，任何陈旧刷新（窗口重新获得焦点的
  静默刷新、别的操作的 refresh）都不许把层拉回旧行。结算放在 `doSwitch` 的 `finally`：
  成功与失败都解除锁定且不留许可 —— 成功后的刷新落在同一位置是空操作，
  失败回滚后位置变回旧行、直接落回，不播第二次滑动。
  脏改动确认框的「取消」不会走到 `doSwitch`，所以取消 / 被 worktree 占用拦下都不会误移。
- **远程独有分支要「延迟滑」。** 远程叶子是剥前缀的浅拷贝，本地没有同名分支时，乐观更新
  标不出任何真正渲染的当前行（checkout 会 DWIM 新建本地跟踪分支）。这时若照常落位，
  `place()` 会按「行不渲染」把高亮藏掉，成功后也没有起点可滑。所以 `beginSlide(defer)` 只锁定、
  不滑，原地保留旧位置；`endSlide(true)` 在成功后补一次许可，让最终 refresh 从旧行滑到新建的本地行。
- **`place()` 要能早退，但不能把过期的坐标留着。** 搜到 0 条、所属组收起、行被折叠容器裁住
  （`closest(".collapse-enter-active, .collapse-leave-active")`）时先藏，并且 `lastY` 一起清掉：
  行重新出现时没有起点可滑，直接落位。留着旧坐标就会从「上一次的位置」滑过来，
  看起来像高亮自己在动。这条在 pending 期间也生效 —— 行没了就藏，不留幽灵底色。
- **折叠动画期间行位一直在动，所以要跟量。** 用 rAF 跟 240ms（`--dur-base` 是 170ms）重新量、
  不滑；被 `overflow: hidden` 裁住的行整层藏起来，否则会留下一块悬在空中的幽灵底色。
  被裁掉的判断用过渡类名，不量祖先的 `overflow` —— 一帧几次 `getComputedStyle` 不值得。

## AI 请求的提供方特例：只给 OpenCode Go 加会话头

OpenCode Go 的生成接口要求 `x-opencode-session` 与自有 `User-Agent`，否则报
`400 … missing x-opencode-session`。这类差异集中放在 `src/lib/aiProvider.ts`（纯函数），
不要散在 `aiFetch` 里按 URL 判断。

- **判定必须精确。** 只认 `https://opencode.ai/inference/go/openai/v1`（结尾斜杠放行）；
  HTTP、子域、相似域、额外路径/端口/查询串一律不认 —— 会话 ID 是标识，不能发给别的端点。
- **会话 ID 只存内存。** 应用会话内稳定，重启换新，不落 localStorage；User-Agent 用运行时
  `getVersion()` 拼成 `git-zen/<版本>`，不伪装成 OpenCode。
- **Go 请求禁止重定向。** 会话头只属于官方端点；用 tauri-plugin-http 的 `maxRedirections: 0`
  防止 3xx 把请求带到别的 origin 后仍带着 `x-opencode-session`。普通提供方不设此限制。
- **Tauri HTTP 插件会尊重显式 User-Agent。** 2.5.9 只在请求头没有 `User-Agent` 时补默认的
  `tauri-plugin-http/<版本>`（见插件 `commands.rs`），所以 `git-zen/...` 会原样发出。
- **普通提供方保持原样。** OpenAI/DeepSeek/本地 Ollama 等仍只有 `Content-Type` / `Authorization`；
  验连仍是 `GET /models`。只有 Go 改用草稿配置发极短生成 —— `/models` 通过不代表生成接口可用。

### 分支置顶：身份、清理与重复 DOM 行

**存储按「主工作树路径」分组**（`gz.pinnedBranches` → `{ 仓库身份: [分支名…] }`）。
身份取 `git worktree list` 里 `is_main` 那一条的归一化路径，因此主目录与它的 worktree
自然共用一份置顶，不同仓库互相隔离。工作树列表在切仓库时会被清空，此时身份为空 ——
调用方只读不写，**不能把「加载中 / 读取失败」当成「分支都被删了」**。
还要校验「当前目录属于这份工作树列表」（等于某个工作树或位于其子目录）：关闭选项卡后
`repo` 先切走、工作树列表要等刷新才更新，不校验就会把旧仓库的置顶算到新目录头上。

**不在刷新时自动修剪存储**：置顶项只在应用内重命名 / 删除成功后显式迁移或清理；
外部删除的分支由 `visiblePinned` 过滤掉（刷新后不显示），但存储保留，分支回来时置顶还在。
这个取舍是因为 LRU 缓存可能比另一个 worktree 的磁盘状态旧：拿缓存里的分支列表去修剪，
会把刚在别处创建、尚未刷到本目录的置顶分支误删。

**同一分支会同时出现在置顶区和原树里**（普通浏览有意保留原树位置），
于是有两个 `[data-branch-current]` 锚点。0.7.1 起置顶区是胶囊带：锚点由 chip 自己打，
`pinMarkerName` 决定这一下归谁 —— 点 chip 时 chip 抢到（`pinCurrentName`），切换失败回滚后
点击名不再等于 current，锚点自动落回当前分支实际渲染的位置（原树优先，原树不渲染时用 chip）。
`BranchTree` 不再有 `currentName` prop（旧实现为重复行加的），本地/远程树只按 `b.current` 打标记。
搜索时置顶结果从原树剔除（`treeBranches`），保证一次搜索只出现一次。
**补一条回落**：原树因为搜索去重、组收起或目录折叠不渲染当前分支时，锚点要交给仍在显示的
置顶 chip（`branchVisibleInTree` + `pinHighlightName`），否则用户会看到选中底色整块消失。

### 远程状态新鲜度：只记成功时刻，失败留就地重试

**只存内存、按归一化路径分组**（`src/lib/fetchFreshness.ts`）。这是「本次运行看到的远程状态有多新」，
不是跨重启的业务数据；键走 `worktree.ts` 的 `normPath`，所以主目录与各 worktree 各记各的，
切库/切 worktree 不会把 A 的成功时间显示到 B 上。心里要清楚：同一仓库的 worktree 其实共享
remote-tracking refs，但用户切到哪一份目录，就应该看到「从这份目录发起过的成功获取」，
跨目录借用会让时间看起来比实际新。

**失败只标 failed，不覆盖 lastSuccessAt**。把时间抹掉会让用户以为从未获取过；保留时间 + 注明
「本次获取失败」更准确。成功才推进时间，这也让同步提示里的相对时间和实际 refs 新鲜度对得上。

**重试入口放在分支侧栏标题行，不放到列表上方**。列表上方插一行会挤动分支行、违反「不要布局跳动」；
标题行在失败时出现「获取失败，重试」，成功后整块消失，且按钮在标题与视图切换钮之间，不推走别的东西。
重试必须复用 `fetchOnce()`，走同一条「fetch → 成功才重拉 status/branches」路径，不能另写一条。

**时间只进同步提示的 tooltip 与 aria-label**（两处同文），不常驻渲染数字：箭头+通知点本身已经
表达方向，再塞一段文字会让每行宽度随文案抖动。空态写「尚未获取」，不要拿当前时间冒充「刚刚」。
相对时间由 `relFrom` 提供，另用一个 30 秒的本地时钟推进文案——**这不是网络轮询**，
它只驱动文字从「刚刚」走到「1 分钟前」，不发任何请求。

**重叠 Fetch 不能让旧失败盖掉新成功**。后台 `fetchOnce` 与手动刷新可能对同一仓库并发；
若先发起的请求晚返回失败，会把后发起、已经成功的状态误标成「本次获取失败」。所以成功总是记录
（refs 确实更新了），失败只在它仍是该仓库最新一次尝试时记录；`fetchOnce` 的 status/branches
回写也校验自己的 `seq`，旧请求晚返回不能覆盖新快照。

### 标签重命名：先建后删，远程永远只是提示

`git tag` 没有 rename 子命令，重命名只能是「建新 + 删旧」。顺序必须先建后删：
新名非法或与现有标签冲突时 `git tag` 会失败，此时旧标签还没动；反过来先删后建，
中途失败就把标签弄丢了。`git_tag_rename` 在执行前还自己查一次新名是否已存在，
为的是给出「已存在同名标签」的中文提示，而不是等 git 报错。

轻量 / 附注要分别复刻：`rev-parse` 拿到对象，`cat-file -t` 区分类型。附注标签用
`cat-file -p` 读 tag 对象的 `object` 头与正文，再用 `git tag -a 新名 -m 正文 目标` 重建。
代价是 tagger 时间与签名不会保留（签名文本会变成普通正文，引用前需留意）；
这一点写进了 `TASKS-0.6.1.md` 的范围边界。

远程重命名不由应用代做：用户可能只想改本地，也可能要删别人的远程标签，自动跟随远程
既需要网络又可能影响协作者。右键菜单打开时顺手 `ls-remote --tags origin` 查一次，
弹窗里明确「远程仍是旧名」，后续推送 / 删除由用户主动点。

远程存在性判断不能只看 `ls-remote` 有没有输出：模式可能是前缀匹配，附注标签还会多一行
`^{}`。`parse_ls_remote_tags` 统一剥前缀、去 `^{}`、去重，再按名字**精确比较**；
删除前用它确认存在，不存在时返回中文提示而不是 git 原文。

`ls-remote` 是网络命令，菜单打开才查、结果按仓库序号守卫；切库立即清空远程标签集合，
否则会拿上一个仓库的远程状态判断新仓库的菜单。检查失败只禁用「删除远程标签」并写明原因，
不干扰本地重命名与推送。

### 多远程：默认远程是「无上游时的兜底」，不是「覆盖上游」

需求原话是「切换默认远程只影响本应用发起且没有上游的操作」，实现上必须让 git 自己的路由先跑：
`git_push` / `git_pull` 先执行不带远程的普通命令，只有 stderr 出现 `no upstream` /
`no tracking information` 时才改用默认远程。反过来「先判断有没有上游再选命令」很容易在
workflow / 批量拉取这类调用点漏掉一个，而且会把「已有上游」的判断分散到前端各处。

默认远程存 `gz.defaultRemotes`（按仓库路径的本机偏好），不写 git 配置：它不是仓库语义的一部分，
换台机器也不该跟着走。解析规则是「存的名字仍存在 → 否则 origin → 否则空」；
**不退回「第一个 remote」** —— 删掉 origin 后静默改推另一个远程，比让首次推送失败更危险。

`git remote rename` 会自动改 `remote.<old>.*`、`refs/remotes/<old>/*` 和
`branch.<name>.remote`，所以应用只需要同步自己的本机偏好；`git remote remove` 会连
`branch.<name>.remote` 一起清掉（实测），删除确认文案因此要写明「上游配置也一并清除」。

顺带修了强制推送的旧 bug：原先 `push --force-with-lease origin <branch>` 写死 origin，
上游在别的远程时会推错地方。现在 branch 传空，交给 git 推已有上游。

### 强调色：枚举明度找「最近的可行点」，而不是往亮/往暗猜

用户选的颜色要同时满足两件事：当图标/文字压在 `--background`、`--card`、`--elevated`、
`--muted` 上都 ≥4.5:1；当实心按钮底色时，白字或近黑字也 ≥4.5:1。

「浅色就压暗、深色就提亮」看着对，但色相不同、表面明度不同时并不总成立，而且容易把颜色
推得比需要的更远。做法是保持 HSL 的 H/S 不变，枚举 L（0.5% 一步），取**离原色最近**的
可行解；原色已经达标就直接原样返回（HSL 往返可能差 1/255，不能把用户选的颜色改掉）。

两个容易假绿的点：
- 候选色要先量化成最终 `#rrggbb` 再算对比度，不能拿浮点 RGB 判过、输出时四舍五入掉到 4.49。
- 前景色不能只试 `#ffffff` / `#12101c` 后取较大值就完事：中间明度的颜色对两者都可能 <4.5，
  所以「前景也达标」必须和「表面也达标」一起进可行性判定。`accent.test.ts` 用 7 个预设 ×
  6 套主题的真实表面断言死，`check-contrast.mjs` 继续守主题默认色。

清空强调色时移除三个内联变量（`--primary` / `--primary-foreground` / `--primary-soft`），
交还给主题自带的紫罗兰；Win7 / XP 的 Aero/Luna 按钮渐变皮肤保留原样，强调色作用在图标、
选中、开关与焦点环上。

### 变更列表拖拽：两个投放区、一个阈值、一次补偿 click

不用 HTML5 DnD（WebView2 不可靠），沿用项目的鼠标事件方案：mousedown 记录起点，
移动超过 5px 才进入拖拽态；mousemove 用两个投放区的 `getBoundingClientRect()` 判定落点；
mouseup 时只有落在**另一个**区才执行 stage / unstage。

三个必须同时处理的后果：
1. `mousedown` 要 `preventDefault()` 防止文字选中，但目录行靠 `tabindex` 聚焦，
   所以要手动 `focus()` 补回来。
2. 松手后浏览器补发一次 click（mousedown/mouseup 不同元素时派发到最近共同祖先），
   用 `suppressClick` + `setTimeout(0)` 吞掉；目录行和文件行都要包一层，不能只改文件行。
3. 不预先从列表里删行：失败时状态本来就没动，由统一错误出口提示；成功则等 `run()` 刷新。

目录行选择「按整目录处理」而不是禁用：git pathspec 本来就认目录，与现有目录行的 + / 撤销
按钮语义一致。拖拽状态里记下拖拽开始时的仓库路径，切仓库 / 窗口失焦 / Esc 立即取消，
避免松手后操作到新仓库。

### 逐行暂存：行下标就是后端 hunk body 的下标

前端把「选中的行」交给后端时，传的不是行号，而是**块内行下标**。它必须与 Rust
`split_hunks` 拆出的 hunk body 下标逐一相等，否则补丁会把选中的行搬到别的位置。
两个容易错的地方：

- **`\ No newline at end of file` 占一个下标**。它既不是上下文也不可选，但后端遍历 body 时
  会计入序号，前端 `buildStageHunks` 也必须把它算进去（`kind: "meta"`）。
- **`text.split("\n")` 末尾会多一个空串**。块体只认以 ` ` / `+` / `-` / `\` 开头的行，
  空串、下一个 hunk 标题、`diff --git` 都会让当前块收尾，否则尾部空行会让下标整体偏一位。

组装补丁仍在 Rust 侧（`build_line_patch`），客户端只传「哪些块的第几行」，沿用 0.5.4
「不能注入任意补丁」的不变量。三条重算规则：

1. 未选中的删除行改写成上下文行（它在新文件里仍然存在），旧侧与新侧都计数。
2. 未选中的新增行整行丢弃，**新侧行数减一**；后续 hunk 的 `+` 起始行按**净增删**推导：
   `新起始行 = 旧起始行 + 之前已输出 hunk 的（选中新增 − 选中删除）`。
   **不能只减丢弃的新增行**——未选的删除行被保留为上下文时，相对工作区版本是多了一行
   （它本来已被删掉），只减丢弃数会让后序 hunk 的起始行整体偏小（这条被单测抓过）。
3. 整个块没有任何选中行时不输出该块，它的净增删为 0（新增全丢、删除全转上下文）。

文件末尾没有换行时，只选新增行、不选被替换的删除行无法表达（等于给未选的行补了换行）。
现在直接拒绝并提示「连同被替换的行一起选择」，而不是让 `git apply` 悄悄改掉那一行
（实测 git 会接受并给未选行补换行，这种「成功」比失败更危险）。

### blame 视图：`--line-porcelain` 不认 pathspec magic

`git blame --line-porcelain -- ':(literal)文件 [1].txt'` 会报 `no such path` —— blame 按
**字面路径**在版本树里查找，不走 pathspec 匹配。所以这里不能复用 `literal_pathspec()`，
`--` 之后直接给原始路径即可，`[ ]`、中文、空格都按字面处理（已实测）。

其他要点：

- 元信息（author / author-time / summary）按 sha 缓存：`--porcelain` 只在首次出现时给，
  `--line-porcelain` 每行都重复，缓存让两种格式都能解析。
- 连续「同 sha 且行号相邻」才合并为一段；同一提交在文件里出现两次（被别的提交隔开）时
  必须是两段，否则行区间会撒谎。
- 大文件先返回 `too_large`，确认后才跑 blame；硬上限 32 MB。确认前的行数/大小来自
  工作区文件或 `cat-file -s` + `show <rev>:./path`（`./` 让路径相对仓库根，避免文件名
  含冒号时被当成额外的 `<tree>:<path>` 分隔）。
- 渲染选**分段加载**而不是虚拟滚动：分组标题让行高不连续，虚拟滚动要为每组标题单独补偿
  spacer；分段加载只需按行数截断首屏（800 行），实现小、没有行高假设。代价是「继续加载」
  之前读不到后面的行，对只读浏览足够。

### i18n：一个 ref 驱动，字典按命名空间分片

没有引 vue-i18n：需求只有中英两套文案、插值与英文简单复数。`locale` 是 `ref`，`t()` 每次读取它，
模板和 computed 自然把它记为依赖，切换语言即重算；`settings.language` 只负责持久化，
`applySettings()` 开头同步到 `locale`，所以设置页改完立刻生效。

字典拆在 `src/i18n/messages/*.ts`，每个命名空间一个 `*Zh` / `*En` 对，`zh.ts` 汇总并导出
`MessageKey`，`en.ts` 用 `Record<MessageKey, Message>` 汇总。这样少一个键、拼错一个键都是类型错误，
不必等运行时报；单文件也不会长到无法 review。`Message` 为 `string | { one, other }`，
`count === 1` 取 `one`，其余取 `other`，只覆盖英文需要的简单复数。

回退规则：当前语言缺键或值为空串 → 中文；两边都没有 → 返回键名。空串也算缺失，
否则英文漏填时会出现「有键但空白」的界面，比显示中文更难发现。

### 模块级常量标签用 getter，不要改成函数或 Proxy

主题、强调色、子模块状态、工作树标识这类标签原先在模块加载时求值一次，`t()` 引入后会永久定格在
启动语言。改成对象 getter（`get label() { return t("theme.light"); }`）后，访问时才求值，
既保留组件原有的 `item.label` 写法，也让 `t()` 的 `locale` 依赖进入调用方的 computed / 渲染。
不要为此把常量改成 `label()` 函数——调用点散落且容易漏改。

### Node 自检脚本不解析目录与别名

`node --experimental-strip-types` 直接跑 `.ts` 时不会做目录导入（`../i18n` → `index.ts`）也不会认
`@/` 别名。因此 `lib/`、`composables/`、`workflow.ts` 里引用 `i18n` 必须写显式 `../i18n/index.ts`；
Vue 组件走 Vite，仍可用 `@/i18n`。i18n 内部的运行时导入同样补 `.ts` 扩展名，否则
`i18n.test.ts` 一跑就报 `ERR_UNSUPPORTED_DIR_IMPORT`。

### AI 提示词不是界面文案

提示词里的中文脚手架（`【暂存区 diff】`、`【仓库贡献规范】` 等）和「输出中文/英文」是给模型看的，
不属于界面语言，也不应随界面切换。它们集中到 `src/ai.ts` 的 `AI_PROMPTS`，调用点改用
`AI_PROMPTS.commitMessage.user(...)` 这类构造器；`check-i18n.mjs` 整块豁免 `AI_PROMPTS`。
界面语言与 AI 输出语言解耦：英文界面仍可让 AI 生成中文提交信息（由 `aiCommitLang` 决定）。

### 中文残留扫描是行级的

`check-i18n.mjs` 先抹掉 HTML 注释，再按行剥离块注释与行尾注释（避开 `https://`），跳过
`console.*` 行、`*.test.ts`、`src/i18n/**` 与 `AI_PROMPTS` 块。按行而不是完整 tokenizer，
是因为早先的 tokenizer 会被正则字面量里的引号带进字符串状态，把后续注释误判成代码；
行级方案对现有代码足够，误报的处置是改写文案或补白名单，不扩大豁免。

### 「预览已过期」是协议标记，不是界面文案

逐行/逐块暂存需要判断后端是否返回了「预览已过期」错误，这个字符串只用于 `includes` 匹配、
不直接展示。它放在 `src/i18n/messages/diff.ts` 并导出为 `STALE_PREVIEW_MARKER`：
参数文案本身由 `diff.lines.stale` 提供，匹配标记留在字典文件里可以避免扫描器误报，
也提醒后来者不要把它当 UI 文案改语言。

### 置顶胶囊带：高亮要量几何，不只是 y

0.7.1 把置顶区从「组头 + 复用分支树的行」换成胶囊带（设计稿方案 A）。旧实现里高亮层只量
纵向偏移、横向固定 `inset-x-2`，因为锚点永远是整行；胶囊比行矮、也比行窄，只量 y 会让底色
拖着一条整行色块压在 22px 的 chip 上。所以 `useBranchHighlight` 现在同时量
`left / top / width / height`，树行量到整行、chip 量到胶囊本身，过渡也覆盖宽高与圆角
（120ms，`cubic-bezier(0.2, 0, 0, 1)`）。滑动许可、pending 锁与折叠跟量的状态机不变。

**当前 chip 的底色归高亮层画**：chip 自己是 `--primary-soft`，但作为锚点时会设成透明，
让同一位置的 `.branch-indicator` 提供底色。否则两层半透明主色叠加会比设计稿深，切换时也
看不到「一块色块滑过去」。当锚点落在原树行上时，chip 仍保留自己的 `--primary-soft` 底色，
所以两处都能表示「当前分支」。

**chip 文字没有照抄设计稿的 82% 主色**：在 catppuccin-latte 的当前项淡底上只有 3.97:1，
低于 4.5:1。`--pin-chip-on-fg` 收到 45% 主色 + 55% 前景，是六套主题 × 背景/卡片两种底都
达标的最高主色比例；`check-contrast.mjs` 因此新增了 24 项胶囊检查，防止以后调色只看了深色。

**尺寸用 rem**：chip 高 22px、圆角、间距在 14px 字号下按设计稿折算成 rem；设置把根字号调到
20px 时整体等比放大，不会出现固定 px 高度装不下变大的文字。窄侧栏靠 `min-width:0` 与
`truncate` 截断，长名不横向溢出。

**旧 prop 一起删**：`BranchTree` 的 `ordered` / `currentName` 只服务旧置顶行，胶囊带不再复用它，
两个 prop 及递归透传都已删除；`treeBranches` 的 `dedupePinned` 参数也随「置顶组可收起」一起消失
（胶囊带没有折叠态，搜索去重始终生效）。

### 右栏改版：一条滚动区 + 胶囊化提交区

0.7.1 第二部分按 `docs/design/mocks/changes-panel-redesign.html`（G2）重排右栏。两个区块不再各自
滚动（旧实现给已暂存 `max-h-34%`、未暂存 `flex-1`），而是共用一条滚动区：区块头降成 26px，
空态收成一行 26px，提交区继续钉在底部。这样做的好处是区块折叠可以复用 `.collapse` 的
`grid-template-rows` 过渡，不必和 `flex-1` 抢高度；代价是已暂存不再有独立滚动条，文件很多时
两个区块一起滚——这正是稿里「把真正要看的未暂存挤下去」的意图。

**状态色点沿用现有语义令牌，不照抄稿里的琥珀/蓝**：稿中「修改=琥珀、重命名=蓝」与
`src/style.css` 的 `--c-mod`（蓝）/`--c-ren`（紫）冲突，而约束是不新造 hex。色点因此与状态
图标使用同一批令牌（新增 `--c-add`、修改 `--c-mod`、删除 `--c-del`、重命名 `--c-ren`、
冲突 `--c-conf`），`check-contrast.mjs` 原有的「语义色对卡片/画布 ≥3:1」继续覆盖它们。
0.7.1 收尾时 6px 色点换回按状态换的文件图标（A→`FilePlus`、M→`FilePen`、D→`FileMinus`、
R→`FileSymlink`、?→`FileQuestion`、U→`GitMerge`，颜色走原 `--c-*` 令牌，未知回退 `FilePen` +
muted）；图标比色点宽，文件行 gap 收成 6px、行首缩进减 0.3036rem，文件名起始 x 与改版前逐像素一致。
状态文字仍由原生 `title` 与 `.sr-only` 保留，不只靠颜色。

**身份胶囊没有单独的「预设弹窗」**：预设入口一直在设置 › 用户信息。点胶囊触发
`openIdentity`，App 打开设置并落到 `user` 页，不复制一份弹窗；身份缺失 / 读取失败 /
与预设不一致时，胶囊下方保留 10.5px 的警告行（颜色 `--c-conf`，完整原因进 `title`）。

**提交按钮保留「可点」语义**：没有暂存时不再 `disabled`，而是描边空态；点击后由
`onSubmitClick` 给出 `changes.commit.noStaged` / `needMessage` 的 toast，空输入不会被送到 git。
键盘 `Ctrl+Enter` 仍走原校验，且不触发成功动效（只有鼠标点主按钮才闪 600ms 文案与 300ms 分隔线）。

**动效只动颜色与透明度**：hover / 按下不缩放；区块折叠与 chevron 旋转共用 `--dur-base` +
`--ease-out`；行进出场改用 `--dur-fast` 的 ±6px 位移；计数 0→1 闪一次 `--primary-soft`；
`prefers-reduced-motion` 下去掉所有位移。所有新尺寸按 14px 根字号折算成 rem，字号 20 时等比放大。

### 顶栏改版：同步 chip 的点击语义

0.7.1 把原来并排的 ↑N / ↓N 两个徽标合成一颗 chip（`docs/design/mocks/topbar-redesign.html` 方案 A）。
取舍是：同一颗 chip 承担两种动作——`ahead > 0` 打开未推送提交菜单，`ahead == 0 && behind > 0`
直接调用 `doPull`。没有为「待拉取」另造按钮或新菜单组件：待拉取只有拉的语义，多一层菜单只是
多一次点击；待推送则仍有 Review / 强推 / 放弃三种操作，必须进列表。两者同时存在时 chip 的
主动作是「看未推送」，待拉取数量作为菜单里一行只读信息露出。

**菜单坐标从按钮量，不读鼠标坐标**：chip 是原生按钮，键盘 Enter 触发的 click 事件
`clientX/clientY` 为 0，直接拿会弹到窗口左上角；`onSyncChipClick` 用 `currentTarget` 的
`getBoundingClientRect()` 锚定，鼠标与键盘落在同一位置。

**激活选项卡不再用背景接回内容区**：标签栏本身是卡片色，激活 tab 改为「卡片底 + 1px 边框 +
顶部 2px 主色线」，靠边框与主色线表达选中，而不是整块提亮或主色填充。底色不使用新变量，
六套主题各自 token 直接生效；2px 主色线对卡片底的对比由现有 `--primary` 分布保证。

### 右栏区块头：hairline + 排版层级，不用色块

A2 版本先去掉了通栏浅底。上一版用过 `--foreground` 4% 的底条（6–9 级 ΔRGB），数值上「看得见」，
但 32px 通栏一铺，它就变成了第二层表面：标题被包进一条「表头」里，窄栏下显得廉价。编辑式排版的
层级应该由字号 / 字重 / 字距 / 透明度建立，分隔只留一条线——所以最终只保留 0.5px hairline，
标题 12px / 500 / 0.04em，计数 10.5px / 1，操作键 24px，空态 48px 留白（0.7.1 打磨统一刻度后的
最终值；11 / 10 / 20 / 52 是 A2 初版数值，已被替换）。

**hairline 用 `--border`，不用 `--border-soft`**：`--border-soft` 是 55% 边框，压在画布上后
六套主题的色差只剩 12–28 级；0.5px 线在 1x 屏上还会被像素覆盖再打一次折，浅色主题会直接「消失」。
`--border` 是各主题已有的描边色，不新造变量，0.5px 下仍是一条细线。各主题 hairline 实色与
对画布的对比度：

- dark `#2a2a34`（1.34）
- light `#e4e4ea`（1.21）
- catppuccin-mocha `#45475a`（1.80）
- catppuccin-latte `#bcc0cc`（1.61）
- win7 `#bcc7d2`（1.53）
- xp `#a8adb8`（1.78）

装饰性分隔线不适用 WCAG 的非文本 3:1（那是给可操作控件 / 有意义图形的），所以没有把它加进
`check-contrast.mjs`；但 light 的 1.21 是六套里最弱的一档，桌面验收要重点看。

**两条线不相邻**：已暂存画 `border-bottom`，未暂存画 `border-top`。已暂存收起后两块 header 直接
相邻，模板在 `!stagedCollapsed` 时才给未暂存加顶线，否则两条 0.5px 会合成 1px 实线。

**降透明后的可读性**：A2 初版给计数 10px × `--muted-foreground` × 0.7（约 2.78–3.66:1）、
空态文案 10.5px × 0.75（约 3.04–4.05:1），低于小字 4.5:1 的 AA 底线（light / win7 / xp 最低）。
0.7.1 打磨改为：计数 10.5px 不降透明度（纯 `--muted-foreground`，六主题 ≥4.5:1），空态文案 12px
× 0.6，空态图标 20px 不降透明度（图形 ≥3:1）。层级仍靠字号与字重，不再靠把辅助信息压到看不清。

**空态不再跟文件行一起滑动**：空态仍是 `<TransitionGroup>` 的子节点，但 scoped CSS 用
`.changes-empty.row-enter-*` / `.row-leave-*` 覆盖掉全局的 ±6px 位移，只留 `opacity`。
空块出现/消失本来就没有「移动」语义，上下滑反而像列表在抖。

### 0.7.1 打磨：刻度收敛与焦点环

- 字号 10.5 / 12 / 13，图标 12 / 14 / 16 / 20，高度 40 / 32 / 30 / 28 / 24 / 22 / 48，间距 4 / 6 / 8 / 12，
  圆角 3 / 5 / 7 / 999，透明度 .4 / .6 / 1，表面叠加 4% / 12%。新组件直接取刻度，别再引入 11px、26px、
  5px 这类中间值。
- **Tailwind v4 的 `outline-none` 会把 `--tw-outline-style` 设成 `none`**，后续
  `focus-visible:outline-2` 因此看不到焦点环。需要可见焦点的元素不要写 `outline-none` / `outline-hidden`；
  统一 `focus-visible:outline-2 focus-visible:outline-primary/60 focus-visible:outline-offset-1`。
- 分支备注在 180px 侧栏 + ahead/behind 双徽标时会挤分支名，所以备注 `min-width: min(3em, 45%)`、
  `max-width: 45%`、`shrink-0`；宁可少显示两个字，也不让行溢出。常规宽度下仍能显示 3 个字。

### 分支备注：存 localStorage，不写 git notes / config

本地分支备注（0.7.1）只保存「这个分支在做什么」这类界面偏好，落在 `gz.branchNotes`
（`{ [仓库身份]: { [分支名]: 备注 } }`），仓库身份复用置顶的 `repoPinKey`。没有用
`git notes` 或 `git config`，原因有三个：

- **不污染仓库**：notes 会写进 `refs/notes/*`、config 会写进 `.git/config`，两者都跟仓库走；
  备注只是本机阅读辅助，不该成为仓库历史或配置的一部分。
- **不参与协作**：notes 一旦推送，别人会看到并可能改动；分支备注是「我的理解」，不同人
  对同一分支的备注本来就可以不同。
- **切换成本低**：localStorage 与其他界面偏好同一套读写路径，失败也不影响 git 操作。

代价是备注不跨机器同步、清空应用数据会丢。这是明确取舍：需要跨机器共享的信息应写进分支名、
提交信息或文档，而不是备注。

**0.7.1 的历史编辑入口**：行内编辑同时支持右键菜单和双击备注文字。分支行本身是「单击切换」，
如果让第一次点击直接落到行上，双击编辑会先把分支切走，所以备注文字自己 `stop` click；
单击备注文字不切换分支，空白区域仍按整行切换。备注保存/取消后输入框换回文本，行高不变。

### 分支别名：展示与 Git 身份分开

- 别名另存于 `gz.branchAliases`，用独立的 `repoAliasKey` 按主工作树归属，不复用置顶/旧备注的归一化。
  POSIX 路径保留字面反斜杠和尾空格；Windows 盘符和 UNC 路径兼容斜杠方向及大小写差异。
  工作树列表 API 用 `--porcelain -z` 保留原路径，UTF-8 解码失败直接报错，不用替换字符猜路径。
  同主工作树共享别名，但不同标签不共享草稿；切库立即取消。提交前重新读取目标仓库的分支列表，避免把缓存里的分支当作仍存在。
- 旧 `gz.branchNotes` 不批量迁移、不截断。旧备注只在编辑框显示全文；「用作别名」只复制草稿，
  必须显式保存。没别名时旧备注仍可搜索，快速切换器里排在真名和别名之后；移除别名不会删旧备注。
- 别名校验用 trim 后的 Unicode code point 个数，冲突比较统一大小写和 NFC；禁止换行与控制字符。
  使用单行外观的文本域，是为了保留粘贴或复制进草稿的换行供校验，不让单行 input 静默吞掉。
- 先持久化再更新显示。Git 操作只有成功后才迁移或清理别名，写本机存储失败不将 Git 成功误报成失败；
  外部改名、删除仅影响哪些行出现，不推断别名归属。危险操作及工作流一直使用真实 Git 分支名。
- 侧栏以自身容器宽度隐藏次要 Git 名，状态图标不收缩。真名仍可在 title、编辑框和快速切换器中核对。

### 批量删除分支：勾选清单而不是树内多选

0.7.1 的批量删除没有在分支树上加多选态，而是单独弹一个勾选清单对话框。原因：

- 分支树行单击是切分支、右键是菜单，行上再加 checkbox 会和单击切换、双击备注、拖拽等既有交互抢手势；
- 树里混着置顶胶囊、目录折叠、远程组折叠与搜索，跨折叠区选择时「到底选了什么」不直观；独立清单只分本地 / 远程两个页签，底部始终显示已选数与将执行的动作；
- 远程删除不可撤销，受保护名单（`main` / `master` / `release/*`）、当前分支与 worktree 占用需要显式禁用并写明原因，独立列表行才放得下状态与提示；
- 批量执行还需要进度、逐项失败原因与重试入口，这些本就属于对话框，不该塞回分支树。

代价是多一次点击，换来明确的勾选集合与确认摘要。

0.7.2 的组头菜单绑定打开时的仓库，切库同步作废；批删入口仍要求当前仓库已发布自己的分支快照。
别名只在创建批删会话时复制一次，供清单、执行进度和结果展示，
不因成功后的本机存储清理或失败重试而更新。远程项不查本地别名，操作始终使用真实 ref。

### 批量删除分支：未合并必须显式勾 -D

批量删除默认对每个本地分支走 `git branch -d`（安全删），只有用户勾选「同时删除未合并分支 (-D)」且该分支未合并时才传 force。原因：

- `-d` 会拒绝未合并分支，避免批量误删尚未合并的提交；批量一次作用多个分支，默认强删会把「点错一个」放大成「丢一批提交」；
- 复选框是一次显式 opt-in，确认摘要还会说明未勾 -D 时未合并项会被拒绝并记为失败，而不是静默跳过；
- 已合并分支即使勾了 -D 也仍走 `-d`，收窄强删的作用面；
- 未勾 -D 导致的未合并失败不会阻断其他分支；结果视图保留失败项，用户确认后可勾选 -D 重试。
