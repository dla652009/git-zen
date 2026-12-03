# 0.6.2 版本任务

状态：开发完成，待桌面人工验收与发布。范围与后续版本见 [路线图](ROADMAP.md)，发布说明见 [RELEASE-0.6.2](archive/releases/RELEASE-0.6.2.md)。

## 1. 多远程：选择默认、重命名、删除

**状态：开发完成，待人工验收。** 后端在 `src-tauri/src/git.rs`（`git_remote_list` / `git_remote_rename` / `git_remote_delete`，并让 `git_push` / `git_pull` 接收默认远程兜底），纯逻辑在 `src/lib/remotes.ts`（自检 `remotes.test.ts`），本机偏好在 `src/remoteOps.ts`，界面在 `src/components/SettingsModal.vue` 的「远程」页。

- [x] 设置 › 远程列出全部远程（名字 + fetch 地址），点圆圈设为「默认远程」，并明确说明：只影响本应用发起、且当前分支没有上游的 push / pull，绝不改写已有上游。
- [x] 默认远程按仓库路径存本机 localStorage（`gz.defaultRemotes`），不进 git 配置；远程重命名时自动跟随，删除远程时清理。
- [x] 重命名远程调用 `git remote rename`：git 会一并更新 `remote.<old>.*`、远程跟踪引用和指向它的分支上游。前端先校验名字（与 `git remote add` 同规则），后端再校验一次。
- [x] 删除远程调用 `git remote remove`，一次只删一个，不做批量；点击后先出示内联确认（焦点默认落「取消」），确认文案写明「远程跟踪分支与上游配置会一并清除，本地分支与提交不受影响」。
- [x] 所有命令走 `git.rs run()`，并 prepend `-c alias.remote=remote`；参数以 `-` 开头、含控制字符等在进 git 前拒绝。
- [x] 推送：已有上游照旧 `git push`；没有上游时才用默认远程 `push -u <remote> <branch>`。默认远程为空时保持旧行为 `origin`。
- [x] 拉取：已有上游照旧 `git pull`；没有上游时报错后改用 `<默认远程> <当前分支>`，只合并这一次，不自动建立上游。
- [x] 顺带修正强制推送：原来的 `push --force-with-lease origin <branch>` 在上游不是 origin 时会推错地方；现在空 branch 交给 git 推已有上游。
- [x] 隔离临时仓库 + 本地裸仓库验证：列表 / 重命名后上游与跟踪引用跟随 / 删除后配置与引用清理 / 首次推送用指定默认远程 / 无上游拉取从默认远程快进且不建立上游（Rust 单测，不依赖外网）。
- [ ] 桌面人工验收：在有两个远程的仓库里切换默认远程，确认说明文案与选中态；重命名远程后确认上游仍在、首次推送按新名字走；删除远程确认二次确认与取消焦点；在没有 origin 的仓库确认默认远程兜底与「未设置默认远程」提示。

## 2. 拖拽文件到暂存区

**状态：开发完成，待人工验收。** 交互在 `src/components/ChangesPanel.vue`，纯判定在 `src/lib/fileDrag.ts`（自检 `fileDrag.test.ts`）。

- [x] 未暂存行拖到「已暂存」区即 stage；已暂存行拖回「未暂存」区即 unstage。使用鼠标事件 + 5px 阈值，不用 HTML5 DnD（WebView2 不可靠）。
- [x] 保持原有交互：单击选中 / 再次单击打开 diff、右键菜单、行内 + / 撤销按钮都不受影响；拖拽结束后浏览器补发的那次 click 被吞掉，不会误开 diff 或折叠目录。
- [x] 拖拽超过阈值后才进入拖拽态；目标区用虚线环 + 半透明遮罩 + 「松开以暂存 / 松开以取消暂存」提示，落点明确。
- [x] 松手不在合法投放区 = 取消，什么都不做；执行失败时不预先改列表，界面状态保持原样并由统一错误出口提示。
- [x] 目录行**按整目录处理**（传目录路径给 `git add` / `git reset`，与现有目录行按钮一致），不单独禁用。
- [x] 切仓库、窗口失焦、拖拽中按 Esc 都会取消本次拖拽，避免松手后落到别的仓库。
- [ ] 桌面人工验收：目录树 / 平铺两种视图各拖一次文件与目录；确认落点高亮、成功后列表刷新、拖回原区无动作；故意在只读文件上松手，确认错误提示且列表未丢行；拖拽结束后确认单击/双击/右键行为与改动前一致。

## 3. 自定义主题色

**状态：开发完成，待人工验收。** 纯逻辑在 `src/lib/accent.ts`（自检 `accent.test.ts`），绘制在 `src/settings.ts` 的 `paintAccent`，界面在设置 › 外观。

- [x] 外观页新增「强调色」：7 个预设色板 + 原生取色器 + 「恢复默认」。默认（空值）完全沿用各主题现有的 `--primary`，不写任何内联变量。
- [x] 只落 `--primary`、`--primary-foreground`、`--primary-soft` 三个变量；`--row-selected-*`、`--focus-ring` 等派生令牌继续引用它们，自动跟随。
- [x] 跟随深浅主题：每次切主题 / 跟随系统变化都按当前主题的 `--background` / `--card` / `--elevated` / `--muted` 重新计算。用户选的颜色若不够 4.5:1，沿 HSL 明度轴取**离原色最近**的可行值（只动明度，不动色相/饱和度）。
- [x] 实心按钮前景在白 / 近黑中取对比更高者，并纳入同一个可行性判定；`accent.test.ts` 断言 7 个预设 × 6 套主题全部 ≥4.5:1。
- [x] 不使用 `oklch()`；`accent.test.ts` 同时断言源码里没有该函数。
- [x] `node scripts/check-contrast.mjs` 通过（6 套主题 264 项，默认主题色未被改动）。
- [ ] 桌面人工验收：在深色 / 浅色 / 跟随系统下分别选预设和取色器颜色，确认图标、开关、焦点环、选中行一起变化；保存后重启仍生效；点「恢复默认」后与改动前完全一致；Win7 / XP 皮肤下确认强调色作用于图标/选中/焦点环（Aero/Luna 按钮皮肤本身保持原样）。

## 4. 验收记录

- [x] `pnpm verify`（契约检查、6 套主题对比度、`vue-tsc`、全部前端自检含新增 `remotes` / `fileDrag` / `accent`、`vite build`）。
- [x] `cargo check --locked`（0 error；1 条既有 `unused_mut` 警告，位于未改动逻辑）。
- [x] `cargo test --locked --lib`（108 项通过、0 失败，含新增多远程用例）。
- [x] `git diff --check`。
- [x] 版本号已同步为 0.6.2：`package.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 的 `git-zen` 包、`src-tauri/tauri.conf.json`。

## 5. 范围边界

- 默认远程只作用于「本应用发起且没有上游」的操作；已有上游永不改写，也不自动替用户 `fetch` 全部远程。
- 删除远程不做批量，也不提供「同时删除远程分支」的合并入口。
- 拖拽不引入排序语义：列表顺序仍由 git status / 目录树决定，拖拽只表达 stage / unstage。
- 强调色只改强调色，不改画布、卡片、语义色（成功/修改/删除/冲突）与 diff 配色；Win7 / XP 的按钮立体皮肤保留原样。
- 不新增运行时依赖；版本号、文档与自检脚本随代码一起提交，不推送、不打 tag、不发版。
