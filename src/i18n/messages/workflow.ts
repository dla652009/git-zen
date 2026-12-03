// 命名空间：工作流配置、确认与执行
import type { Message } from "../types";

export const workflowZh = {
  // ---- 步骤描述（确认框 / 进度 / 管理弹窗共用） ----
  "workflow.step.branchEmpty": "（未填分支名）",
  "workflow.ref.start": "起始分支",
  "workflow.ref.startWith": "起始分支（{branch}）",
  "workflow.ref.runtime": "运行时输入的分支",
  "workflow.step.checkout": "切换到 {ref}",
  "workflow.step.checkoutRemote": "检出远程分支 {name}（先拉取，落后则快进）",
  "workflow.step.pull": "拉取远程更新",
  "workflow.step.push": "推送当前分支",
  "workflow.step.merge": "合并 {ref} 到当前分支",
  "workflow.step.createBranchFixed": "新建分支 {name}",
  "workflow.step.createBranchDynamic": "新建分支（运行时输入名称）",
  "workflow.step.createBranchDynamicPrefix": "新建分支（运行时输入名称，默认前缀 {prefix}）",
  "workflow.step.switchBack": "切回起始分支",
  "workflow.step.switchBackWith": "切回起始分支（{branch}）",
  "workflow.step.deleteBranch": "删除本地分支 {name}（强制 -D，不存在则跳过）",
  "workflow.step.deleteRemoteBranch": "删除远程分支 {name}（不存在则跳过）",
  "workflow.step.createMr": "打开新建 MR 页：{from} → {dst}",
  "workflow.step.createMrCurrent": "当前分支",
  "workflow.step.createMrNoDst": "（未填目标分支）",
  "workflow.step.commitPushAi": "提交并推送（AI 生成信息，无改动跳过）",
  "workflow.step.commitPushFixed": "提交并推送（固定信息：{message}，无改动跳过）",
  "workflow.step.messageEmpty": "未填",

  // ---- 运行时输入槽 ----
  "workflow.slot.stepIndex": "第 {n} 步",
  "workflow.slot.branchName": "{step} 新建分支名",
  "workflow.slot.branchPlaceholder": "{prefix}分支名",
  "workflow.slot.checkout": "{step} 切换到",
  "workflow.slot.merge": "{step} 合并到当前分支",
  "workflow.slot.defaultBranchPlaceholder": "分支名",

  // ---- 种子模板 ----
  "workflow.seed.newBranch": "起新分支",
  "workflow.seed.releaseDev": "发布到 dev",

  // ---- 导入 / 导出 ----
  "workflow.io.invalidJson": "文件不是合法的 JSON",
  "workflow.io.wrongKind": "不是工作流文件（kind：{kind}）",
  "workflow.io.notWorkflow": "文件内容既不是工作流，也不是工作流列表",
  "workflow.io.noneRecognized": "文件里的 {count} 个工作流都无法识别",
  "workflow.io.empty": "文件里没有工作流",
  "workflow.io.unnamed": "未命名工作流",

  // ---- 执行确认 ----
  "workflow.confirm.title": "运行工作流：{name}",
  "workflow.confirm.summary": "{count} 个步骤 · 顺序执行，任一步失败立即中止",
  "workflow.confirm.scopeLabel": "执行范围",
  "workflow.confirm.range": "范围",
  "workflow.confirm.rangeDesc": "对 {count} 个仓库依次执行（串行，一个跑完再跑下一个）",
  "workflow.confirm.stopOnFail": "某个仓库失败就停止后面的仓库",
  "workflow.confirm.aiPerRepo": "流程里若用到 AI（如生成提交信息），每个仓库各调一次。",
  "workflow.confirm.paramsLabel": "运行参数",
  "workflow.confirm.params": "参数",
  "workflow.confirm.prefixLabel": "分支前缀：{label}",
  "workflow.confirm.noPrefix": "无前缀",
  "workflow.confirm.stepsLabel": "执行步骤",
  "workflow.confirm.steps": "步骤",
  "workflow.confirm.emptyFlow": "（空工作流，先到管理里添加步骤）",
  "workflow.confirm.notesLabel": "注意事项",
  "workflow.confirm.notes": "注意",
  "workflow.confirm.commitNote":
    "「提交推送」在有改动时自动全部暂存，无改动时跳过；工作区有未提交改动时拉取/合并可能失败或被带入提交。",
  "workflow.confirm.deleteWarning":
    "「删除分支」用强制 -D，未合并的提交会丢；「删除远程分支」直接作用于远程仓库。",
  "workflow.confirm.fillParams": "填完上面的参数才能执行",
  "workflow.confirm.run": "执行",

  // ---- 执行进度 ----
  "workflow.run.startBranch": "起始分支 {branch}",
  "workflow.run.cancelHint": "执行期间可以关掉这个窗口，流程会继续跑",
  "workflow.run.retry": "从失败处重试",

  // ---- 多仓库批次 ----
  "workflow.batch.state.pending": "等待",
  "workflow.batch.state.running": "进行中",
  "workflow.batch.state.done": "完成",
  "workflow.batch.state.fail": "失败",
  "workflow.batch.state.skipped": "跳过",
  "workflow.batch.repoCount": "{count} 个仓库",
  "workflow.batch.progress": "已完成 {done}/{total}",
  "workflow.batch.failedSuffix": "，失败 {count}",
  "workflow.batch.allDone": "全部结束：成功 {count}",
  "workflow.batch.skippedSuffix": "，跳过 {count}",
  "workflow.batch.stopOnFailHint": "（勾了「失败即停」）",
  "workflow.batch.switchTo": "切换到 {name}",
  "workflow.batch.resume": "继续执行剩余 {count} 个",
  "workflow.batch.okPart": "{count} 个成功",
  "workflow.batch.failPart": "{count} 个失败（{names}）",
  "workflow.batch.moreNames": " 等",
  "workflow.batch.notRunPart": "{count} 个未执行",

  // ---- 执行结果提示 ----
  "workflow.toast.done": "工作流已完成",
  "workflow.toast.batchDone": "「{name}」已在 {count} 个仓库上执行完成",
  "workflow.toast.batchRerun": "「{name}」补跑完成，{count} 个仓库全部通过",
  "workflow.toast.batchSummary": "「{name}」批量执行：{summary}",

  // ---- 执行期错误与备注 ----
  "workflow.err.repoChanged": "执行期间切换了仓库，工作流已中止",
  "workflow.err.askCancelled": "{reason}（已取消手动填写）",
  "workflow.err.detachedHead":
    "仓库处于游离 HEAD（不在任何分支上），取不到「起始分支」：请先切到一个分支，或在流程里把分支写成具体名字",
  "workflow.err.checkoutRemoteEmpty": "检出远程分支：分支名不能为空",
  "workflow.err.createBranchEmpty": "新建分支：分支名为空（流程里没写死名字，也没在确认框里填写）",
  "workflow.err.mrUnavailable": "未接入 MR 入口，无法打开新建页",
  "workflow.err.mrNoDst": "提 MR：目标分支不能为空",
  "workflow.err.mrNoSrc": "提 MR：取不到当前分支（仓库可能处于游离 HEAD）",
  "workflow.note.mrOpened": "已在浏览器打开 MR 页：{src} → {dst}（需手动点 Create）",
  "workflow.err.startBranchGone": "起始分支「{branch}」已不存在（可能被前面的步骤删掉了），无法切回",
  "workflow.err.deleteBranchEmpty": "删除分支：分支名不能为空",
  "workflow.note.branchMissing": "分支「{name}」不存在，跳过",
  "workflow.err.deleteCurrent":
    "不能删除当前所在的分支「{branch}」：请在这之前切到别的分支（或显式加一步「切回起始分支」）",
  "workflow.err.deleteStartNeeded":
    "「{branch}」是本次流程的起始分支，后面的步骤还要用它（「切回起始分支」或「起始分支」分支来源）：先删掉那些步骤，或把它写成具体名字",
  "workflow.err.deleteRemoteEmpty": "删除远程分支：分支名不能为空",
  "workflow.err.deleteRemoteRefspec":
    "删除远程分支：填分支名本身即可（如 feat/x），不要写 refs/…、+…、foo:bar 这类 refspec",
  "workflow.err.originPrefix":
    "远程上没有「{name}」：这一步填远程上的分支名，不要带 origin/ 前缀 —— 要删 {name} 就填 {plain}",
  "workflow.note.remoteMissing": "远程分支「{name}」不存在，跳过",
  "workflow.note.noChanges": "无改动，跳过",
  "workflow.err.aiGenerateFailed": "AI 生成失败：{msg}",
  "workflow.err.emptyMessage": "提交信息为空",
  "workflow.err.unknownStep": "未知的步骤类型：{kind}",

  // ---- 手动填写提交信息 ----
  "workflow.ask.title": "手动填写提交信息",
  "workflow.ask.paused": "工作流已停在这一步，等你回应",
  "workflow.ask.whyLabel": "为什么需要手动填写",
  "workflow.ask.reason": "原因",
  "workflow.ask.commitMessage": "提交信息",
  "workflow.ask.placeholder": "例如：fix: 修复登录页在 Safari 下的白屏",
  "workflow.ask.hint": "填一条提交信息即可继续执行后面的步骤。",
  "workflow.ask.cancel": "取消执行",
  "workflow.ask.cancelEffect":
    "会让本步骤失败、流程停在这里；已跑完的步骤不会回退，之后可以从失败处重试。",
  "workflow.ask.continue": "用这条信息继续",

  // ---- 分隔符 ----
  "workflow.sep.list": "、",
  "workflow.sep.clause": "，",
} satisfies Record<string, Message>;

export const workflowEn: Record<keyof typeof workflowZh, Message> = {
  // ---- 步骤描述 ----
  "workflow.step.branchEmpty": "(branch name not set)",
  "workflow.ref.start": "start branch",
  "workflow.ref.startWith": "start branch ({branch})",
  "workflow.ref.runtime": "branch entered at runtime",
  "workflow.step.checkout": "Check out {ref}",
  "workflow.step.checkoutRemote":
    "Check out remote branch {name} (fetch first, fast-forward if behind)",
  "workflow.step.pull": "Pull remote updates",
  "workflow.step.push": "Push current branch",
  "workflow.step.merge": "Merge {ref} into current branch",
  "workflow.step.createBranchFixed": "Create branch {name}",
  "workflow.step.createBranchDynamic": "Create branch (name entered at runtime)",
  "workflow.step.createBranchDynamicPrefix":
    "Create branch (name entered at runtime, default prefix {prefix})",
  "workflow.step.switchBack": "Switch back to start branch",
  "workflow.step.switchBackWith": "Switch back to start branch ({branch})",
  "workflow.step.deleteBranch": "Delete local branch {name} (force -D, skipped if missing)",
  "workflow.step.deleteRemoteBranch": "Delete remote branch {name} (skipped if missing)",
  "workflow.step.createMr": "Open new MR page: {from} → {dst}",
  "workflow.step.createMrCurrent": "current branch",
  "workflow.step.createMrNoDst": "(target branch not set)",
  "workflow.step.commitPushAi":
    "Commit and push (AI-generated message, skipped if there are no changes)",
  "workflow.step.commitPushFixed":
    "Commit and push (fixed message: {message}, skipped if there are no changes)",
  "workflow.step.messageEmpty": "not set",

  // ---- 运行时输入槽 ----
  "workflow.slot.stepIndex": "Step {n}",
  "workflow.slot.branchName": "{step}: new branch name",
  "workflow.slot.branchPlaceholder": "{prefix}branch name",
  "workflow.slot.checkout": "{step}: check out branch",
  "workflow.slot.merge": "{step}: merge into current branch",
  "workflow.slot.defaultBranchPlaceholder": "branch name",

  // ---- 种子模板 ----
  "workflow.seed.newBranch": "Start new branch",
  "workflow.seed.releaseDev": "Release to dev",

  // ---- 导入 / 导出 ----
  "workflow.io.invalidJson": "The file is not valid JSON",
  "workflow.io.wrongKind": "Not a workflow file (kind: {kind})",
  "workflow.io.notWorkflow": "The file is neither a workflow nor a list of workflows",
  "workflow.io.noneRecognized": {
    one: "None of the {count} workflow in the file could be recognized",
    other: "None of the {count} workflows in the file could be recognized",
  },
  "workflow.io.empty": "The file contains no workflows",
  "workflow.io.unnamed": "Untitled workflow",

  // ---- 执行确认 ----
  "workflow.confirm.title": "Run workflow: {name}",
  "workflow.confirm.summary": {
    one: "{count} step · runs in order and stops on the first failure",
    other: "{count} steps · runs in order and stops on the first failure",
  },
  "workflow.confirm.scopeLabel": "Execution scope",
  "workflow.confirm.range": "Scope",
  "workflow.confirm.rangeDesc": {
    one: "Runs on {count} repository, one at a time",
    other: "Runs on {count} repositories, one at a time",
  },
  "workflow.confirm.stopOnFail": "Stop after the first repository that fails",
  "workflow.confirm.aiPerRepo":
    "If the workflow uses AI (such as generating commit messages), it is called once per repository.",
  "workflow.confirm.paramsLabel": "Run parameters",
  "workflow.confirm.params": "Parameters",
  "workflow.confirm.prefixLabel": "Branch prefix: {label}",
  "workflow.confirm.noPrefix": "No prefix",
  "workflow.confirm.stepsLabel": "Execution steps",
  "workflow.confirm.steps": "Steps",
  "workflow.confirm.emptyFlow": "(Empty workflow — add steps in Manage first)",
  "workflow.confirm.notesLabel": "Notes",
  "workflow.confirm.notes": "Note",
  "workflow.confirm.commitNote":
    "\"Commit and push\" stages all changes automatically and is skipped when there are none. Pull or merge may fail, or pick up uncommitted changes, when the working tree is not clean.",
  "workflow.confirm.deleteWarning":
    "\"Delete branch\" uses force -D and discards unmerged commits; \"Delete remote branch\" acts directly on the remote.",
  "workflow.confirm.fillParams": "Fill in the parameters above to continue",
  "workflow.confirm.run": "Run",

  // ---- 执行进度 ----
  "workflow.run.startBranch": "Start branch: {branch}",
  "workflow.run.cancelHint": "You can close this window while it runs; the workflow continues.",
  "workflow.run.retry": "Retry from failed step",

  // ---- 多仓库批次 ----
  "workflow.batch.state.pending": "Pending",
  "workflow.batch.state.running": "Running",
  "workflow.batch.state.done": "Done",
  "workflow.batch.state.fail": "Failed",
  "workflow.batch.state.skipped": "Skipped",
  "workflow.batch.repoCount": { one: "{count} repository", other: "{count} repositories" },
  "workflow.batch.progress": "Done {done}/{total}",
  "workflow.batch.failedSuffix": ", {count} failed",
  "workflow.batch.allDone": "Finished: {count} succeeded",
  "workflow.batch.skippedSuffix": ", {count} skipped",
  "workflow.batch.stopOnFailHint": "(Stop on failure is on)",
  "workflow.batch.switchTo": "Switch to {name}",
  "workflow.batch.resume": {
    one: "Run remaining {count} repository",
    other: "Run remaining {count} repositories",
  },
  "workflow.batch.okPart": "{count} succeeded",
  "workflow.batch.failPart": "{count} failed ({names})",
  "workflow.batch.moreNames": " etc.",
  "workflow.batch.notRunPart": "{count} not run",

  // ---- 执行结果提示 ----
  "workflow.toast.done": "Workflow completed",
  "workflow.toast.batchDone": {
    one: "\"{name}\" finished on {count} repository",
    other: "\"{name}\" finished on {count} repositories",
  },
  "workflow.toast.batchRerun": {
    one: "\"{name}\" caught up; {count} repository passed",
    other: "\"{name}\" caught up; all {count} repositories passed",
  },
  "workflow.toast.batchSummary": "\"{name}\" batch run: {summary}",

  // ---- 执行期错误与备注 ----
  "workflow.err.repoChanged": "Repository switched during the run; workflow aborted",
  "workflow.err.askCancelled": "{reason} (manual entry cancelled)",
  "workflow.err.detachedHead":
    "The repository is in detached HEAD (not on any branch), so the start branch is unavailable. Switch to a branch first, or use a fixed branch name in the workflow.",
  "workflow.err.checkoutRemoteEmpty": "Check out remote branch: branch name cannot be empty",
  "workflow.err.createBranchEmpty":
    "Create branch: branch name is empty (no fixed name in the workflow, and nothing entered in the confirmation dialog)",
  "workflow.err.mrUnavailable": "MR entry point is not configured; cannot open the new MR page",
  "workflow.err.mrNoDst": "Create MR: target branch cannot be empty",
  "workflow.err.mrNoSrc":
    "Create MR: cannot determine the current branch (the repository may be in detached HEAD)",
  "workflow.note.mrOpened":
    "Opened the MR page in your browser: {src} → {dst} (click Create manually)",
  "workflow.err.startBranchGone":
    "Start branch \"{branch}\" no longer exists (it may have been deleted by an earlier step); cannot switch back",
  "workflow.err.deleteBranchEmpty": "Delete branch: branch name cannot be empty",
  "workflow.note.branchMissing": "Branch \"{name}\" does not exist; skipped",
  "workflow.err.deleteCurrent":
    "Cannot delete the current branch \"{branch}\": switch to another branch first (or add an explicit \"Switch back to start branch\" step)",
  "workflow.err.deleteStartNeeded":
    "\"{branch}\" is the start branch of this workflow and later steps still need it (\"Switch back to start branch\" or a start-branch ref): remove those steps first, or use a fixed branch name",
  "workflow.err.deleteRemoteEmpty": "Delete remote branch: branch name cannot be empty",
  "workflow.err.deleteRemoteRefspec":
    "Delete remote branch: enter the branch name itself (e.g. feat/x), not a refspec such as refs/…, +…, or foo:bar",
  "workflow.err.originPrefix":
    "The remote has no \"{name}\": enter the branch name as it appears on the remote without the origin/ prefix — to delete {name}, enter {plain}",
  "workflow.note.remoteMissing": "Remote branch \"{name}\" does not exist; skipped",
  "workflow.note.noChanges": "No changes; skipped",
  "workflow.err.aiGenerateFailed": "AI generation failed: {msg}",
  "workflow.err.emptyMessage": "Commit message is empty",
  "workflow.err.unknownStep": "Unknown step type: {kind}",

  // ---- 手动填写提交信息 ----
  "workflow.ask.title": "Enter a commit message manually",
  "workflow.ask.paused": "The workflow is paused here waiting for you",
  "workflow.ask.whyLabel": "Why manual input is needed",
  "workflow.ask.reason": "Reason",
  "workflow.ask.commitMessage": "Commit message",
  "workflow.ask.placeholder": "e.g. fix: resolve blank login page in Safari",
  "workflow.ask.hint": "Enter a commit message to continue with the remaining steps.",
  "workflow.ask.cancel": "Cancel run",
  "workflow.ask.cancelEffect":
    "will fail this step and stop the workflow here. Completed steps are not rolled back, and you can retry from the failed step later.",
  "workflow.ask.continue": "Continue with this message",

  // ---- 分隔符 ----
  "workflow.sep.list": ", ",
  "workflow.sep.clause": ", ",
};
