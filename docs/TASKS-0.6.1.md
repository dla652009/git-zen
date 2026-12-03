# 0.6.1 版本任务

状态：开发完成，待桌面人工验收与发布。范围与后续版本见 [路线图](ROADMAP.md)。

## 1. 标签管理补全

**状态：开发完成，待人工验收。** 后端命令在 `src-tauri/src/git.rs`（`git_tag_rename` / `git_tag_push_all` / `git_tag_remote_list` / `git_tag_remote_delete`），前端校验与菜单可用性在 `src/lib/tags.ts`、自检 `src/lib/tags.test.ts`，弹窗 `src/components/RenameTagDialog.vue`，接线在 `src/gitApi.ts` 与 `src/App.vue`。

- [x] 重命名本地标签：先校验新名（`git check-ref-format` 规则，前后端各一份）、再确认不与现有标签冲突；通过后「新建新名 → 删除旧名」，任一步失败都不删旧标签。轻量标签保持轻量，附注标签的附注信息随新标签重建（tagger 时间会变成当前时间）。
- [x] 重命名提示：右键菜单打开时按需读取 origin 标签（`ls-remote --tags`），已推送过的标签在弹窗里明确提示「只改本地，需手动推送新名并删除远程旧名」；读取失败时回退为通用提示，不阻塞重命名。
- [x] 推送全部标签：标签右键菜单新增「推送全部标签（--tags）」，复用 `run()` 的刷新与错误出口，不改变任何分支的上游跟踪。
- [x] 删除远程同名标签：先 `ls-remote --tags origin <ref>` 确认存在，存在才 `push origin :refs/tags/<name>`；远程没有时给出「origin 上没有标签」的中文提示。确认框写明「只删除远程，本地标签保留」。
- [x] 菜单可用性：未配置 origin 时禁用推送 / 推送全部；远程检查中、检查失败、远程无此标签时分别禁用「删除远程标签」并把原因写进菜单文案。
- [x] 写操作全部走 `git.rs run()`（quotepath / `GIT_TERMINAL_PROMPT=0` / Windows `CREATE_NO_WINDOW`）；`tag` 与新增的 `push` 调用 prepend `-c alias.X=X` 防别名劫持。
- [x] Rust 解析加单测：`ls-remote` 输出中附注标签的 `^{}` 行去重；本地裸仓库真实跑通「重命名 / `--tags` 全推 / 删除远程标签」三条路径。
- [ ] 桌面人工验收：在真实仓库右键标签，确认重命名弹窗的错误文案、远程已推送提示与键盘操作；对已有 origin 的仓库执行推送全部、删除远程标签，确认确认框文案、成功 toast 与菜单禁用态；在未配置 origin 的仓库确认推送类菜单全部禁用。

## 2. 验收记录

- [x] `pnpm verify`（契约检查、对比度、`vue-tsc`、全部前端自检含新增 `tags.test.ts`、`vite build`）。
- [x] `cargo check --locked`（0 error；1 条既有 `unused_mut` 警告，位于未改动逻辑）。
- [x] `cargo test --locked --lib`（103 项通过、0 失败，含新增标签用例）。
- [x] `git diff --check`。
- [x] 版本号已同步为 0.6.1：`package.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 的 `git-zen` 包、`src-tauri/tauri.conf.json`。

## 3. 范围边界

- 远程标签的重命名不由应用代做：重命名后远程仍是旧名，需要用户确认后推送新名、删除远程旧名。
- 不读取或改写标签签名；附注标签重命名会按原文重建附注信息，原签名不会保留。
