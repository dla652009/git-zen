# 0.6.0 版本任务

状态：开发完成，待桌面人工验收与发布。范围与后续版本见 [路线图](ROADMAP.md)。

## 1. 子模块只读状态（首版）

**状态：开发完成，待人工验收。** 后端 `git_submodule_list`；行模型与文案在 `src/lib/submodules.ts`、自检 `src/lib/submodules.test.ts`；界面 `src/components/SubmoduleGroup.vue`，接线在 `src/composables/useRepoSession.ts`、`src/composables/useRepoCache.ts`、`src/gitApi.ts` 与 `src/App.vue`。

- [x] 新增只读 command `git_submodule_list`：`async fn` + `offload()`，已在 `lib.rs` 注册，`gitApi.ts` 字段镜像同步，契约检查通过。
- [x] 一次 `git submodule status --recursive` 取数，解析为 `path / head / recorded / status / depth`；解析写成纯函数并加 Rust 单测，覆盖空输出、未初始化 `-`、有本地改动 `+`、冲突 `U`、嵌套缩进、路径含空格。
- [x] 状态分为未初始化、已同步、提交不一致、有本地改动、冲突、目录缺失六种；中文标签、徽标色与悬停说明集中在 `src/lib/submodules.ts`，侧栏与后续入口共用同一口径。
- [x] 左栏「标签」下方新增可折叠的「子模块」组，仅当仓库有子模块时出现；组头显示数量，行显示相对路径与状态徽标，`title` 给出当前提交与父仓库记录的短 hash。
- [x] 只读：不提供 update / sync / 初始化等写操作，不隐藏危险状态，也不读工作区之外的路径。
- [x] 刷新接入 `App.vue run()` 的统一重拉；读取失败保留已有列表，组内给一行可见说明并提供原地重试；按仓库与 worktree 分别缓存，切库不串台。
- [ ] 桌面人工验收：真实仓库里打开含子模块的项目，确认分组出现、折叠与键盘可达；分别制造未初始化、提交不一致、有本地改动与目录缺失四种状态，确认徽标与 tooltip 正确；断网或让 `git submodule status` 失败后确认组内说明与重试入口。

首版只做只读展示。`submodule update`、`sync`、初始化等写操作另行评估，需要先明确目标提交与对现有改动的影响。

## 2. 版本验收

- [x] 运行 `pnpm verify`（契约、对比度、`vue-tsc`、全部前端自检含新增 `submodules.test.ts`、`vite build`）。
- [x] 运行 `cargo check --locked`（0 error，1 条既有 `unused_mut` 警告，位于未改动逻辑）。
- [x] 运行 `cargo test --locked --lib`（100 项通过、0 失败，含新增子模块解析用例）。
- [x] 运行 `git diff --check`。
- [x] 版本号已同步为 0.6.0：`package.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 的 `git-zen` 包、`src-tauri/tauri.conf.json`。
