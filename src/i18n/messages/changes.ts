// 命名空间：变更面板与提交区
import type { Message } from "../types";

export const changesZh = {
  // ---- 提交身份 ----
  "changes.identity.noRepo": "未选择仓库",
  "changes.identity.loadFailed": "读取提交身份失败",
  "changes.identity.loading": "读取中…",
  "changes.identity.missing": "未配置提交身份，提交可能失败",
  "changes.identity.missingName": "（未配置姓名）",
  "changes.identity.missingEmail": "（未配置邮箱）",
  "changes.identity.notFromPreset": "{identity}（不来自预设「{preset}」）",
  "changes.identity.tipLoading": "正在读取当前仓库的 user.name / user.email",
  "changes.identity.tipEffective": "实际生效：{identity}",
  "changes.identity.tipNone":
    "仓库与全局都没有配置 user.name / user.email，提交会失败。请到设置 › 用户信息填写。",
  "changes.identity.tipIncomplete": "姓名或邮箱不完整，提交可能失败。",
  "changes.identity.tipFromPreset": "来自预设「{preset}」。",
  "changes.identity.tipPresetMismatch": "与预设「{preset}」不一致，当前值来自其他配置。",

  // ---- 提交菜单 ----
  "changes.commitMenu.amend": "追加到上次提交（amend）",
  "changes.commitMenu.undo": "撤销上次提交（改动回暂存区）",

  // ---- 操作反馈 ----
  "changes.stash.restoredRemoved": "已恢复并移除记录",
  "changes.stash.restoredKept": "已恢复，记录保留",
  "changes.stash.pushed": "已收纳到 Stash",
  "changes.copyPath.done": "已复制路径",
  "changes.drag.stagedDir": "已暂存目录 {name}",
  "changes.drag.staged": "已暂存 {name}",
  "changes.drag.unstagedDir": "已取消暂存目录 {name}",
  "changes.drag.unstaged": "已取消暂存 {name}",
  "changes.stage.allDone": "已暂存 {count} 个文件",
  "changes.stage.allPartial": "已暂存 {ok} 个，{failed} 个失败：{file} — {msg}",

  // ---- 进行中的多步操作 ----
  "changes.op.merge.title": "正在合并",
  "changes.op.merge.noun": "合并",
  "changes.op.cherryPick.title": "正在拣选提交",
  "changes.op.cherryPick.noun": "拣选",
  "changes.op.revert.title": "正在撤销提交",
  "changes.op.revert.noun": "撤销",
  "changes.op.rebase.title": "正在变基",
  "changes.op.rebase.noun": "变基",
  "changes.op.rebase.guide":
    "收尾运行 git rebase --continue；放弃本次变基运行 git rebase --abort",
  "changes.op.am.title": "正在应用补丁",
  "changes.op.am.noun": "补丁应用",
  "changes.op.am.guide": "收尾运行 git am --continue；放弃本次补丁应用运行 git am --abort",
  "changes.op.remaining": "还剩 {count}",
  "changes.op.finishHint": "解决冲突后暂存，全部暂存完即可收尾",
  "changes.op.manualHint": "解决冲突后暂存，再按下面命令收尾",
  "changes.op.allResolved": "冲突已全部解决",
  "changes.op.abort": "放弃{op}",
  "changes.op.finish": "完成{op}",

  // ---- 冲突横幅 ----
  "changes.conflict.title": "存在未解决的冲突",
  "changes.conflict.hint": "解决后暂存并提交即可完成合并",
  "changes.conflict.abort": "放弃合并",

  // ---- 文件状态说明 ----
  "changes.status.added": "新增",
  "changes.status.modified": "修改",
  "changes.status.deleted": "删除",
  "changes.status.renamed": "重命名",
  "changes.status.untracked": "未跟踪",
  "changes.status.conflict": "合并冲突",
  "changes.status.changed": "变更",

  // ---- 过滤与视图 ----
  "changes.filter.placeholder": "过滤文件路径",
  "changes.filter.clear": "清空过滤",
  "changes.view.toTree": "切换到目录树",
  "changes.view.toFlat": "切换到平铺列表",
  "changes.reset.clean": "重置到干净状态",

  // ---- 暂存区 ----
  "changes.section.staged": "已暂存",
  "changes.section.unstaged": "未暂存",
  "changes.section.stagedEmpty": "暂无暂存改动",
  "changes.section.unstagedEmpty": "没有未暂存的改动",
  "changes.section.toggleStaged": "折叠或展开已暂存",
  "changes.section.toggleUnstaged": "折叠或展开未暂存",
  "changes.action.unstageAll": "全部取消暂存",
  "changes.action.stageAll": "全部暂存",
  "changes.action.unstageCount": "已取消暂存 {count} 个文件",
  "changes.discardStaged.tooltip": "丢弃暂存区的全部改动（还原到上次提交）",
  "changes.discardStaged.aria": "丢弃暂存区的全部改动",
  "changes.dir.pathCount": "{path} · 共 {count} 个文件",
  "changes.dir.unstageAll": "取消暂存此目录下的全部改动",
  "changes.dir.stageAll": "暂存此目录下的全部改动",
  "changes.file.unstage": "取消暂存",
  "changes.file.stage": "暂存",
  "changes.file.unstageAria": "取消暂存 {path}",
  "changes.file.stageAria": "暂存 {path}",
  "changes.empty.noMatch": "没有匹配的文件",
  "changes.drag.releaseToStage": "松开以暂存",
  "changes.drag.releaseToUnstage": "松开以取消暂存",
  "changes.stash.menuTooltip": "Stash：收纳/恢复改动",
  "changes.stash.menuAria": "Stash 菜单",

  // ---- 文件右键菜单 ----
  "changes.ctx.history": "查看文件变更历史",
  "changes.ctx.blame": "查看文件 blame",
  "changes.ctx.filterHistory": "在历史区按此文件过滤",
  "changes.ctx.copyPath": "复制路径",
  "changes.ctx.openExternal": "用默认应用打开",
  "changes.ctx.gitignore": "加入 .gitignore",
  "changes.ctx.deleteFile": "删除文件",
  "changes.ctx.discard": "丢弃更改（不可恢复）",

  // ---- 提交区 ----
  "changes.commit.title": "提交信息",
  "changes.commit.aiTooltip": "AI 生成提交信息",
  "changes.commit.aiButton": "AI 生成",
  "changes.commit.identity": "提交身份",
  "changes.commit.openIdentity": "打开身份预设（{name}）",
  "changes.commit.placeholder": "这次改了什么？",
  "changes.commit.dismiss": "关闭提示",
  "changes.commit.overwritePrompt": "已生成新的提交信息，覆盖已输入的内容？",
  "changes.commit.overwrite": "覆盖",
  "changes.commit.keep": "保留原内容",
  "changes.commit.pushAfter": "提交后推送",
  "changes.commit.more": "更多提交操作",
  "changes.commit.busy": "处理中…",
  "changes.commit.noStaged": "没有暂存改动",
  "changes.commit.needMessage": "请先填写提交信息",
  "changes.commit.submitCountFiles": "提交 {count} 个文件",
  "changes.commit.doneCount": "已提交 {count} 个文件",
  "changes.commit.committed": "已提交",
  "changes.commit.pushed": "已提交并推送",
  "changes.ai.disabled": "AI 功能已关闭：设置 → AI 页可开启",
  "changes.ai.needStaged": "先暂存文件，AI 才有 diff 可读",

  // ---- Stash 菜单 ----
  "changes.stash.menuTitle": "Stash · 暂存架",
  "changes.stash.pushEntry": "收纳当前改动…",
  "changes.stash.entryTitle": "{subject} · {date}\n右侧图标：恢复改动 / 恢复并删除 / 删除记录",
  "changes.stash.restore": "恢复改动",
  "changes.stash.restoreAria": "恢复 stash 记录 {subject}",
  "changes.stash.restoreRemove": "恢复并删除记录",
  "changes.stash.restoreRemoveAria": "恢复并删除 stash 记录 {subject}",
  "changes.stash.drop": "删除记录",
  "changes.stash.dropAria": "删除 stash 记录 {subject}",
  "changes.stash.empty": "暂无 stash 记录",

  // ---- Stash 收纳弹窗 ----
  "changes.stashPush.title": "收纳改动到 Stash",
  "changes.stashPush.note": "备注",
  "changes.stashPush.noteOptional": "（可选）",
  "changes.stashPush.placeholder": "方便下次找回这批改动",
  "changes.stashPush.includeUntracked": "包含未跟踪文件",
  "changes.stashPush.desc":
    "收纳已暂存与未暂存的改动，稍后可从 Stash 菜单恢复。未跟踪文件按上方选项处理。",
  "changes.stashPush.submit": "收纳改动",

  // ---- Stash 恢复并删除确认 ----
  "changes.stashPop.title": "恢复并删除 Stash 记录",
  "changes.stashPop.desc":
    "恢复这条记录的改动，成功后删除记录。改动不会自动回到暂存区，需要重新暂存与提交。",
  "changes.stashPop.hint":
    "如果稍后还要使用这条记录，请取消并选择 Stash 菜单中的“仅恢复（记录保留）”。",
  "changes.stashPop.confirm": "恢复并删除",
} satisfies Record<string, Message>;

export const changesEn: Record<keyof typeof changesZh, Message> = {
  // ---- 提交身份 ----
  "changes.identity.noRepo": "No repository selected",
  "changes.identity.loadFailed": "Failed to read commit identity",
  "changes.identity.loading": "Reading…",
  "changes.identity.missing": "No commit identity; commits may fail",
  "changes.identity.missingName": "(no name configured)",
  "changes.identity.missingEmail": "(no email configured)",
  "changes.identity.notFromPreset": "{identity} (not from preset “{preset}”)",
  "changes.identity.tipLoading": "Reading user.name / user.email for this repository",
  "changes.identity.tipEffective": "Effective: {identity}",
  "changes.identity.tipNone":
    "Neither the repository nor global config sets user.name / user.email, so commits will fail. Set them in Settings › User info.",
  "changes.identity.tipIncomplete": "Name or email is incomplete; commits may fail.",
  "changes.identity.tipFromPreset": "From preset “{preset}”.",
  "changes.identity.tipPresetMismatch":
    "Different from preset “{preset}”; the current value comes from another config.",

  // ---- 提交菜单 ----
  "changes.commitMenu.amend": "Amend last commit",
  "changes.commitMenu.undo": "Undo last commit (changes return to staging)",

  // ---- 操作反馈 ----
  "changes.stash.restoredRemoved": "Restored and removed the record",
  "changes.stash.restoredKept": "Restored; record kept",
  "changes.stash.pushed": "Changes stashed",
  "changes.copyPath.done": "Path copied",
  "changes.drag.stagedDir": "Staged directory {name}",
  "changes.drag.staged": "Staged {name}",
  "changes.drag.unstagedDir": "Unstaged directory {name}",
  "changes.drag.unstaged": "Unstaged {name}",
  "changes.stage.allDone": { one: "Staged {count} file", other: "Staged {count} files" },
  "changes.stage.allPartial": "Staged {ok}, {failed} failed: {file} — {msg}",

  // ---- 进行中的多步操作 ----
  "changes.op.merge.title": "Merging",
  "changes.op.merge.noun": "merge",
  "changes.op.cherryPick.title": "Cherry-picking",
  "changes.op.cherryPick.noun": "cherry-pick",
  "changes.op.revert.title": "Reverting last commit",
  "changes.op.revert.noun": "revert",
  "changes.op.rebase.title": "Rebasing",
  "changes.op.rebase.noun": "rebase",
  "changes.op.rebase.guide":
    "Finish with git rebase --continue; abort this rebase with git rebase --abort",
  "changes.op.am.title": "Applying patch",
  "changes.op.am.noun": "patch application",
  "changes.op.am.guide":
    "Finish with git am --continue; abort this patch application with git am --abort",
  "changes.op.remaining": "{count} remaining",
  "changes.op.finishHint": "Resolve conflicts and stage them; finish when all are staged",
  "changes.op.manualHint":
    "Resolve conflicts and stage them, then finish with the command below",
  "changes.op.allResolved": "All conflicts resolved",
  "changes.op.abort": "Abort {op}",
  "changes.op.finish": "Finish {op}",

  // ---- 冲突横幅 ----
  "changes.conflict.title": "Unresolved conflicts",
  "changes.conflict.hint": "Resolve, stage, and commit to finish the merge",
  "changes.conflict.abort": "Abort merge",

  // ---- 文件状态说明 ----
  "changes.status.added": "Added",
  "changes.status.modified": "Modified",
  "changes.status.deleted": "Deleted",
  "changes.status.renamed": "Renamed",
  "changes.status.untracked": "Untracked",
  "changes.status.conflict": "Merge conflict",
  "changes.status.changed": "Changed",

  // ---- 过滤与视图 ----
  "changes.filter.placeholder": "Filter file paths",
  "changes.filter.clear": "Clear filter",
  "changes.view.toTree": "Switch to tree view",
  "changes.view.toFlat": "Switch to flat list",
  "changes.reset.clean": "Reset to a clean state",

  // ---- 暂存区 ----
  "changes.section.staged": "Staged",
  "changes.section.unstaged": "Unstaged",
  "changes.section.stagedEmpty": "No staged changes yet",
  "changes.section.unstagedEmpty": "No unstaged changes",
  "changes.section.toggleStaged": "Collapse or expand staged changes",
  "changes.section.toggleUnstaged": "Collapse or expand unstaged changes",
  "changes.action.unstageAll": "Unstage all",
  "changes.action.stageAll": "Stage all",
  "changes.action.unstageCount": {
    one: "Unstaged {count} file",
    other: "Unstaged {count} files",
  },
  "changes.discardStaged.tooltip": "Discard all staged changes (restore to last commit)",
  "changes.discardStaged.aria": "Discard all staged changes",
  "changes.dir.pathCount": { one: "{path} · {count} file", other: "{path} · {count} files" },
  "changes.dir.unstageAll": "Unstage all changes under this directory",
  "changes.dir.stageAll": "Stage all changes under this directory",
  "changes.file.unstage": "Unstage",
  "changes.file.stage": "Stage",
  "changes.file.unstageAria": "Unstage {path}",
  "changes.file.stageAria": "Stage {path}",
  "changes.empty.noMatch": "No matching files",
  "changes.drag.releaseToStage": "Release to stage",
  "changes.drag.releaseToUnstage": "Release to unstage",
  "changes.stash.menuTooltip": "Stash: shelve and restore changes",
  "changes.stash.menuAria": "Stash menu",

  // ---- 文件右键菜单 ----
  "changes.ctx.history": "View file change history",
  "changes.ctx.blame": "View file blame",
  "changes.ctx.filterHistory": "Filter history by this file",
  "changes.ctx.copyPath": "Copy path",
  "changes.ctx.openExternal": "Open with default app",
  "changes.ctx.gitignore": "Add to .gitignore",
  "changes.ctx.deleteFile": "Delete file",
  "changes.ctx.discard": "Discard changes (irreversible)",

  // ---- 提交区 ----
  "changes.commit.title": "Commit message",
  "changes.commit.aiTooltip": "Generate commit message with AI",
  "changes.commit.aiButton": "AI generate",
  "changes.commit.identity": "Commit identity",
  "changes.commit.openIdentity": "Open identity presets ({name})",
  "changes.commit.placeholder": "What changed?",
  "changes.commit.dismiss": "Dismiss notice",
  "changes.commit.overwritePrompt": "A new commit message was generated. Overwrite what you entered?",
  "changes.commit.overwrite": "Overwrite",
  "changes.commit.keep": "Keep entered",
  "changes.commit.pushAfter": "Push after commit",
  "changes.commit.more": "More commit actions",
  "changes.commit.busy": "Working…",
  "changes.commit.noStaged": "No staged changes",
  "changes.commit.needMessage": "Enter a commit message first",
  "changes.commit.submitCountFiles": {
    one: "Commit {count} file",
    other: "Commit {count} files",
  },
  "changes.commit.doneCount": {
    one: "Committed {count} file",
    other: "Committed {count} files",
  },
  "changes.commit.committed": "Committed",
  "changes.commit.pushed": "Committed and pushed",
  "changes.ai.disabled": "AI is off: enable it in Settings → AI",
  "changes.ai.needStaged": "Stage files first so AI has a diff to read",

  // ---- Stash 菜单 ----
  "changes.stash.menuTitle": "Stash · shelf",
  "changes.stash.pushEntry": "Stash current changes…",
  "changes.stash.entryTitle":
    "{subject} · {date}\nIcons on the right: restore / restore and remove / remove record",
  "changes.stash.restore": "Restore changes",
  "changes.stash.restoreAria": "Restore stash record {subject}",
  "changes.stash.restoreRemove": "Restore and remove record",
  "changes.stash.restoreRemoveAria": "Restore and remove stash record {subject}",
  "changes.stash.drop": "Remove record",
  "changes.stash.dropAria": "Remove stash record {subject}",
  "changes.stash.empty": "No stash records",

  // ---- Stash 收纳弹窗 ----
  "changes.stashPush.title": "Stash changes",
  "changes.stashPush.note": "Note",
  "changes.stashPush.noteOptional": "(optional)",
  "changes.stashPush.placeholder": "Helps you find these changes later",
  "changes.stashPush.includeUntracked": "Include untracked files",
  "changes.stashPush.desc":
    "Stashes staged and unstaged changes; restore them later from the Stash menu. Untracked files follow the option above.",
  "changes.stashPush.submit": "Stash changes",

  // ---- Stash 恢复并删除确认 ----
  "changes.stashPop.title": "Restore and remove stash record",
  "changes.stashPop.desc":
    "Restores this record's changes and removes the record on success. Changes don't return to staging automatically; stage and commit them again.",
  "changes.stashPop.hint":
    "If you may need this record later, cancel and choose “Restore only (keep record)” from the Stash menu.",
  "changes.stashPop.confirm": "Restore and remove",
};
