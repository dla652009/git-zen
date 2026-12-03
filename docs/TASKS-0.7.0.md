# 0.7.0 版本任务

状态：开发完成，待桌面人工验收与发布。范围与后续版本见 [路线图](ROADMAP.md)，发布说明见 [RELEASE-0.7.0](archive/releases/RELEASE-0.7.0.md)。

## 1. 自研轻量 i18n

**状态：开发完成。** 核心在 `src/i18n/`：`index.ts`（`locale`、`t()`、回退与复数）、`types.ts`（`Message` / 参数）、`zh.ts` / `en.ts`（汇总并按 `MessageKey` 强制键一致）、`messages/*.ts`（按命名空间分片）。

- [x] 不新增运行时依赖；`locale` 是 `ref`，`t()` 读取它，模板与 computed 随语言切换自动重算。
- [x] 中文为默认与最终回退：当前语言缺键或空串时回退中文；两边都缺返回键名（便于发现漏键，但正常不会出现）。
- [x] 插值 `{name}`；英文简单复数用 `Message = string | { one, other }`，`count === 1` 取 `one`，其余取 `other`。
- [x] `en: Record<MessageKey, Message>` 在 `vue-tsc` 阶段强制键一一对应，少键、错键直接报错。
- [x] 语言存 `settings.language`（`"zh" | "en"`），`applySettings()` 开头 `setLocale()`，设置里切换后立即生效，无需重启。
- [x] 设置页提供「界面语言」选项；切英文后所有经 `t()` 的界面文案、快捷键提示与相对时间一起切换。
- [x] `relDate` 支持英文（如 `3 minutes ago`、`1 year, 1 month ago`），分档边界与 git 输出一致；中文输出逐字不变。
- [x] 单测 `src/i18n/i18n.test.ts`：默认中文、切英文、插值、`1/2/0` 复数、脏语言回退、缺参数保留占位符、英文缺键/空串回退中文、两边都缺返回键名。

## 2. 界面覆盖

- [x] 顶栏 / 仓库栏、仓库标签与分组、命令面板与快捷键提示。
- [x] 分支树、分支切换器、新建/重命名分支、AI 分支名、标签弹窗、子模块组。
- [x] 历史列表与筛选、提交详情、文件变更历史、blame。
- [x] 变更面板、提交区、暂存/取消暂存、多步操作横幅、冲突提示、Stash。
- [x] diff 查看器（含逐块/逐行暂存、diff 内搜索）与 AI 解读。
- [x] 全部弹窗标题/按钮/危险确认：设置、工作流、工作树、分组管理、仓库总览、远程、提交身份等。
- [x] 错误提示 humanize 主干：Git 错误规则、钩子失败、AI 错误、分支/标签/远程/身份校验。
- [x] 纯数据不翻译：分支名、路径、提交 hash、git 原始输出、AI 生成内容、用户输入。
- [x] 长英文标签允许截断并用 `title` 显示全文；按钮文案不因英文变长撑破布局。
- [x] 中文文案逐字保留，中文行为不变。

## 3. 中文残留自检

**状态：开发完成。** 脚本 `scripts/check-i18n.mjs`，接入 `pnpm verify`（`check:i18n`）。

- [x] 扫描 `src/**/*.vue` 与 `src/**/*.ts` 中的中文字面量。
- [x] 白名单仅限：注释、`console.*` 日志、`*.test.ts` 测试期望、`src/i18n/**` 字典本身、`src/ai.ts` 的 `AI_PROMPTS` 提示词块。
- [x] 失败时列出 `文件:行 文本` 并以非零码退出；`pnpm verify` 因此能拦住新增硬编码中文。
- [x] 当前扫描结果为零残留。

## 4. 提示词与扫描边界

- [x] AI 提示词（system/user 脚手架、产品语言要求）不属于界面文案，集中到 `src/ai.ts` 的 `AI_PROMPTS`；新增 `commitMessage.user`、`mrDescription.user`、`fileEvolution.user`、`releaseNotes.user`、`truncated` 构造器，调用点不再手拼中文脚手架。
- [x] 分支名 AI 仍只消费用户主动填写的需求名与命名规则；`AI_PROMPTS` 的扫描豁免不影响只读边界。
- [x] 提交信息 / MR 描述的输出语言由 `settings.aiCommitLang` 决定，与界面语言解耦（用户可英文界面、中文提交）。

## 5. 文档与版本

- [x] 新增 `docs/TASKS-0.7.0.md`、`docs/RELEASE-0.7.0.md`。
- [x] `docs/ROADMAP.md`：英文界面从「未排期候选」移入「已交付」。
- [x] `docs/NOTES.md`：记录 getter 取文案、字典分片、Node 显式 `.ts` 扩展名、AI_PROMPTS 豁免等取舍。
- [x] 版本号同步为 0.7.0：`package.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 的 `git-zen` 包、`src-tauri/tauri.conf.json`。

## 6. 验收记录

- [ ] `pnpm verify`（契约检查、6 套主题对比度、i18n 扫描、`vue-tsc`、全部前端自检、`vite build`）。
- [ ] `cargo check --locked`。
- [ ] `cargo test --locked --lib`。
- [ ] `git diff --check`。
- [ ] 桌面人工验收（真实窗口）：
  - 设置里切到 English，确认主界面、分支/标签/变更/历史、diff/blame 立即变英文，切回中文无残留。
  - 依次打开主要弹窗（设置、新建分支、新建标签、工作流、工作树、分组管理、仓库总览、命令面板），确认标题/按钮/危险确认均为英文且不溢出。
  - 把窗口收窄，确认长英文标签截断并可通过 `title` 看全文；字号 14 与 20 下各看一遍。
  - 六套主题（浅色/深色/跟随系统及强调色）下检查英文文案对比度与换行。
  - 英文界面下查看历史相对时间（`3 minutes ago`）与 blame 相对时间，切回中文确认逐字不变。

## 7. 范围边界

- 只交付中英两套文案；不引入 RTL、地区变体或第三方翻译平台。
- 不翻译 git 原始输出、分支名、路径与 AI 生成内容；不改变 AI 提示词的产品语言。
- 不新增运行时依赖；不推送、不打 tag、不改 main。
