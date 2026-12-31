// 命名空间：App.vue 主界面（顶栏、仓库栏、历史侧栏、状态栏与 App 内联弹窗文案）
import type { Message } from "../types";

export const appZh = {
  // 顶栏
  "app.header.openRepo": "打开仓库",
  "app.header.switchRepo": "切换仓库",
  "app.header.syncChip": "同步状态：待推送 {ahead}，待拉取 {behind}",
  "app.header.pendingPull": {
    one: "待拉取 {count} 个提交",
    other: "待拉取 {count} 个提交",
  },
  "app.header.mainWorktreeTitle": "主工作树：其他工作树与它共享同一个 .git",
  "app.header.worktreeTitle": "工作树：属于 {path}",
  "app.header.mainWorktree": "主工作树",
  "app.header.worktree": "工作树",
  "app.header.noRepo": "未打开仓库",
  "app.header.pullTooltip": "拉取并合并远程更新",
  "app.header.pushTooltip": "推送到远程",
  "app.header.runFlow": "运行 {name}",
  "app.header.workflow": "工作流",
  "app.header.newBranch": "新建分支",
  "app.header.settings": "设置",

  // 分支侧栏
  "app.branch.fetchingRemote": "正在重新获取远程状态",
  "app.branch.fetchFailed": "上次获取远程状态失败，点击重试",
  "app.branch.fetchingShort": "获取中…",
  "app.branch.fetchFailedShort": "获取失败，重试",
  "app.branch.switchToTree": "切换到目录树",
  "app.branch.switchToFlat": "切换到平铺列表",
  "app.branch.searchPlaceholder": "搜索分支名或别名…",
  "app.branch.pinned": "已置顶",
  "app.branch.pinnedChipTitle": "置顶分支 {name}",
  "app.branch.switchChipLabel": "切换分支 {name}",
  "app.branch.currentChipLabel": "当前分支 {name}",
  "app.branch.local": "本地",
  "app.branch.localActions": "本地分支操作",
  "app.branch.remoteActions": "远程分支操作（{remote}）",
  "app.branch.tagsTitle": "右键：新建标签 / AI Release Notes",
  "app.branch.tags": "标签",
  "app.branch.noMatchingTags": "无匹配标签",
  "app.branch.noTags": "暂无标签 · 右键组头新建",
  "app.branch.tagAnnotated": "附注标签",
  "app.branch.tagLightweight": "轻量标签",
  "app.branch.tagTooltipMain": "{kind} · {date} · 指向 {target}",
  "app.branch.tagTooltipMore": "（右键更多操作）",

  // 历史区
  "app.history.currentBranch": "当前分支",
  "app.history.allBranches": "所有分支",
  "app.history.filteredByFile": "历史已按文件过滤：{path}",
  "app.history.searchPlaceholder": "搜索提交信息 / 作者…",
  "app.history.reflogTooltip": "时间线 · 找回被覆盖的提交",
  "app.history.reflog": "时间线",
  "app.history.emptyTitle": "这个仓库还没有提交",
  "app.history.emptyHint": "在右侧暂存改动、写好提交信息，就能创建第一个提交",

  // 欢迎页 / 空态
  "app.welcome.title": "打开一个 Git 仓库开始",
  "app.welcome.hint": "把仓库文件夹拖进窗口，或从下面选择最近打开的",
  "app.welcome.openRepo": "打开仓库…",

  // 侧栏把手
  "app.sidebar.expand": "展开侧栏（{key}）",
  "app.sidebar.resizeHint": "拖宽 · 双击折叠",
  "app.sidebar.expandLeft": "展开左侧栏",
  "app.sidebar.expandRight": "展开右侧栏",

  // 状态栏
  "app.footer.changedFiles": {
    one: "{count} 个变更文件",
    other: "{count} 个变更文件",
  },
  "app.footer.openRemoteTooltip": "打开远程仓库网页（右键更多）",
  "app.footer.readingRemote": "正在读取远程信息…",
  "app.footer.remote": "远程",
  "app.footer.noUpstream": "当前分支尚未推送到远程",

  // 拖拽
  "app.dropHint": "松开打开这个仓库",

  // 通用
  "app.currentBranch": "当前分支",
  "app.listSeparator": "，",

  // 自动更新
  "app.update.foundInstallable": "发现新版本 {version}，可点弹窗安装",
  "app.update.latest": "已是最新版本（{version}）",
  "app.update.found": "发现新版本 {version}",

  // MR
  "app.mr.unknownHostFromMenu": "未能识别该远程主机，暂不支持从分支菜单新建 MR",
  "app.mr.unknownHost": "未能识别该远程主机，暂不支持新建 MR",
  "app.mr.unknownHostWorkflow":
    "认不出这个远程主机，无法新建 MR（支持 GitHub / GitLab / Gitee / Bitbucket）",
  "app.mr.missingBranches": "缺少源分支或目标分支，无法读取 diff",
  "app.mr.aiUnavailable": "AI 未启用或未配置：设置 › AI 开启并填写服务后即可生成",
  "app.mr.repoSwitched": "已切换仓库，生成已停止；切回原仓库重试或手动填写",
  "app.mr.noDiff": "{src} 相对 {dst} 没有差异，无法生成",
  "app.mr.emptyDraft": "标题与描述都是空的",
  "app.mr.copied": "标题与描述已复制",
  "app.mr.copiedPaste": "标题与描述已复制，粘贴到 MR 页",

  // 远程右键菜单
  "app.remoteMenu.openHome": "打开仓库主页",
  "app.remoteMenu.copyOriginUrl": "复制 origin URL",

  // 轻提示
  "app.toast.pulled": "已拉取",
  "app.toast.pushed": "已推送",
  "app.toast.initialized": "已初始化仓库",
  "app.toast.busy": "正在执行其他操作，请稍候",
  "app.toast.workflowRunning": "工作流运行中，稍后再拉取",
  "app.toast.repoSwitchedPush": "仓库已切换：请回到原仓库重新推送",
  "app.toast.configureRemote": "配置远程",

  // 推送预览
  "app.pushPreview.titlePushed": {
    one: "推送 {count} 个提交",
    other: "推送 {count} 个提交",
  },
  "app.pushPreview.titleFirst": "首次推送这个分支",
  "app.pushPreview.ok": "推送",
  "app.pushPreview.bodyNoUpstreamDefault":
    "{branch} 还没有上游分支。推送会在「{remote}」上新建 {remote}/{branch} 并建立跟踪。",
  "app.pushPreview.bodyNoUpstreamNoRemote":
    "{branch} 还没有上游分支，仓库里也没有可用的远程。请先在 设置 › 远程 添加或设置默认远程。",
  "app.pushPreview.note": "可在 设置 › 个性化 关闭推送前预览。",

  "app.repo.notGitRepo": "「{name}」不是 Git 仓库",
  "app.clone.invalidName": "目录名不能包含路径分隔符或特殊字符",

  // 分组
  "app.group.deleteTitle": "删除分组",
  "app.group.deleteOk": "删除分组",
  "app.group.deleteBody": {
    one: "确认删除分组「{group}」？组内 {count} 个仓库将回到标签栏（不会关闭任何仓库）。",
    other: "确认删除分组「{group}」？组内 {count} 个仓库将回到标签栏（不会关闭任何仓库）。",
  },
  "app.group.deletedToast": "已删除分组「{group}」，组内仓库回到标签栏",

  // 选项卡
  "app.tab.closeTitle": "关闭仓库选项卡",
  "app.tab.closeOk": "关闭选项卡",
  "app.tab.closeBody": "将从选项卡列表里移除「{name}」，重新打开需要再选一次目录。磁盘上的仓库不受影响。",
  "app.tab.closedToast": "已关闭「{name}」（可用「打开」重新加入）",
  "app.tab.noOthers": "没有其他选项卡可关闭",
  "app.tab.closeOthersTitle": "关闭其他选项卡",
  "app.tab.closeOthersOk": "关闭其他选项卡",
  "app.tab.closeOthersBody": {
    one: "将关闭 {count} 个仓库选项卡（收在分组里的仓库不受影响）。重新打开需要再选一次目录。",
    other: "将关闭 {count} 个仓库选项卡（收在分组里的仓库不受影响）。重新打开需要再选一次目录。",
  },

  // 批量操作
  "app.batch.cherryTitle": {
    one: "Cherry-pick {count} 个提交",
    other: "Cherry-pick {count} 个提交",
  },
  "app.batch.revertTitle": {
    one: "Revert {count} 个提交",
    other: "Revert {count} 个提交",
  },
  "app.batch.cherryBody": "按从旧到新的顺序拣选到当前分支 {branch}。",
  "app.batch.revertBody": "按从新到旧的顺序在当前分支 {branch} 上生成反向提交。",
  "app.batch.stopOnConflict": "遇到冲突会立即停止，已完成的部分保留。",
  "app.batch.verbCherryPick": "拣选",
  "app.batch.verbRevert": "撤销",
  "app.batch.partial": "已{verb} {done}/{total} 个，后续因冲突停止",
  "app.batch.complete": "已{verb} {count} 个提交",

  // 压成一条
  "app.squash.title": {
    one: "压成一条提交（{count} 个）",
    other: "压成一条提交（{count} 个）",
  },
  "app.squash.ok": "压成一条",
  "app.squash.body": "把 {count} 个提交压成一条，改动回到暂存区后重新提交。",
  "app.squash.inputLabel": "提交信息",
  "app.squash.inputPlaceholder": "压成一条后的提交信息",
  "app.squash.note": "原提交会从当前分支移除（可在时间线里找回）。",

  "app.exportPatch.dialogTitle": "导出 patch",
  "app.exportPatch.toast": "已导出 {count} 个提交的 patch",

  // 标签
  "app.tag.create": "新建标签",
  "app.tag.deleteTitle": "删除标签",
  "app.tag.deleteOk": "删除标签",
  "app.tag.deleteBody": "确认删除标签 {name}？若它已推送过远程，远程上的同名标签不会被删除。",
  "app.tag.pushed": "已推送标签「{name}」",
  "app.tag.pushAllToast": "已推送全部标签给 origin",
  "app.tag.deleteRemoteTitle": "删除远程标签",
  "app.tag.deleteRemoteOk": "删除远程标签",
  "app.tag.deleteRemoteBody":
    "确认从 origin 删除标签「{name}」？只删除远程，本地标签保留。其他人之后拉取时将看不到这个标签。",
  "app.tag.deletedRemote": "已从 origin 删除标签「{name}」",
  "app.tag.renamedRemote":
    "已重命名为「{name}」；origin 上仍是旧名「{oldName}」，请推送新名并删除远程旧名",
  "app.tag.renamed": "已重命名标签为「{name}」",

  // 分支右键菜单
  "app.branchMenu.newMr": "新建 MR / Pull Request…",
  "app.branchMenu.checkoutLocal": "检出到本地",
  "app.branchMenu.copyName": "复制分支名",
  "app.branchMenu.deleteRemote": "删除远程分支",
  "app.branchMenu.unpin": "取消置顶",
  "app.branchMenu.pin": "置顶分支",
  "app.branchMenu.rename": "重命名 Git 分支…",
  "app.branchMenu.mergeIntoCurrent": "合并到当前分支",
  "app.branchMenu.mergeCurrentInto": "把当前分支合并到该分支",
  "app.branchMenu.delete": "删除（未合并会拒绝）",
  "app.branchMenu.forceDelete": "强制删除（-D，未合并的提交将丢失）",
  "app.branchMenu.forceDeleteTitle": "强制删除分支",
  "app.branchMenu.forceDeleteOk": "强制删除",
  "app.branchMenu.forceDeleteBody": "确认强制删除本地分支 {name}？未合并的提交将丢失，界面不可撤销。",
  "app.branchMenu.batchDelete": "批量删除分支…",

  // 标签右键菜单
  "app.tagMenu.copyName": "复制标签名",
  "app.tagMenu.rename": "重命名…",
  "app.tagMenu.pushToOrigin": "推送到 origin",
  "app.tagMenu.pushAll": "推送全部标签（--tags）",
  "app.tagMenu.delete": "删除标签",

  // ↑N 徽标菜单
  "app.ahead.aiReview": {
    one: "AI Review {count} 个未推送提交",
    other: "AI Review {count} 个未推送提交",
  },
  "app.ahead.forcePush": "强制推送（--force-with-lease）",
  "app.ahead.discard": "放弃这些提交（重置回远程）",

  // 工作流
  "app.flow.manage": "管理工作流…",
  "app.flow.busy": "有操作进行中，稍后再运行工作流",

  // 切换分支
  "app.switch.title": "切换分支",
  "app.switch.dirtyBody":
    "工作区有 {count} 个未提交的文件改动，切换到 {branch} 会尝试把它们带过去（与目标分支冲突时 checkout 会被 git 拒绝）。继续切换？",
  "app.switch.worktreeTitle": "这个分支已在另一个目录检出",
  "app.switch.worktreeOk": "切到那个目录",
  "app.switch.worktreeBody":
    "「{branch}」正在 {path} 里检出，所以这里切不过去 —— 同一个分支不能同时在两个目录里检出。",
  "app.switch.worktreeNote": "切过去就能直接用，改动与提交都在那个目录里。",

  // 删除分支
  "app.branchDelete.remoteTitle": "删除远程分支",
  "app.branchDelete.remoteOk": "删除远程分支",
  "app.branchDelete.remoteBody": "确认删除远程分支 {name}？该操作直接作用于远程仓库。",
  "app.branchDelete.localTitle": "删除分支",
  "app.branchDelete.localOk": "删除分支",
  "app.branchDelete.localBody": "确认删除本地分支 {name}？",
  "app.branchDelete.forceCheckbox": "强制删除（-D，未合并的提交将丢失）",

  // 合并
  "app.merge.title": "合并分支",
  "app.merge.body": "将 {target} 合并到当前分支 {branch}？",
  "app.merge.done": "已合并 {target}",
  "app.merge.conflicts": "合并有 {count} 个文件冲突，解决后暂存并提交即完成合并",

  // 放弃未推送
  "app.discard.upstreamFallback": "上游分支",
  "app.discard.title": "放弃未推送的提交",
  "app.discard.ok": "丢弃这些提交",
  "app.discard.body": "将丢弃这 {count} 个未推送的提交，把 {branch} 重置回 {upstream}。",
  "app.discard.dirtySuffix": "工作区 {count} 个未提交的文件改动也会一并丢弃。",
  "app.discard.irreversible": "此操作无法在界面撤销（必要时可在终端用 git reflog 找回）。",

  // 工作树
  "app.worktree.label": "工作树",
  "app.worktree.created": "已创建工作树「{name}」",
  "app.worktree.removeTitle": "移除工作树",
  "app.worktree.removeForce": "强制移除（丢弃改动）",
  "app.worktree.removeOk": "移除工作树",
  "app.worktree.removeBodyDirty":
    "「{name}」里有 {count} 个未提交的文件改动。移除会连目录一起删掉，这些改动无法恢复。",
  "app.worktree.removeBodyClean":
    "将移除工作树「{name}」并删除目录 {path}。已提交的内容在分支上，不受影响。",
  "app.worktree.removed": "已移除工作树「{name}」",
  "app.worktree.pruneTitle": "清理失效的工作树记录",
  "app.worktree.pruneOk": "清理记录",
  "app.worktree.pruneBody":
    "将删除 {count} 条已失效的工作树记录（目录已经不在了）。只删记录，不动任何目录与分支。",
  "app.worktree.pruned": "已清理失效记录",

  // 时间线
  "app.reflog.title": "时间线（reflog）",
  "app.reflog.resetTitle": "回到这个时间点",
  "app.reflog.resetOk": "回到这里",
  "app.reflog.body": "把 {branch} 重置到 {hash}。",
  "app.reflog.dirtySuffix": "工作区 {count} 个未提交的文件改动会一并丢弃。",
  "app.reflog.bodyTail": "被移走的提交仍能在时间线里找回；未提交的改动不在时间线里，丢了找不回。",

  // 命令面板
  "app.palette.remoteDetail": "远程 · {name}",
  "app.palette.localBranch": "本地分支",
  "app.palette.openRepoDetail": "从磁盘选择…",
  "app.palette.reposOverview": "所有仓库总览",
  "app.palette.worktreeDetail": "查看全部工作目录并切换",
  "app.palette.expandLeft": "展开左侧栏",
  "app.palette.collapseLeft": "折叠左侧栏",
  "app.palette.expandRight": "展开右侧栏",
  "app.palette.collapseRight": "折叠右侧栏",

  // 批量拉取
  "app.pullAll.done": "已拉取 {count} 个仓库",

  // 进行中的多步操作
  "app.op.continueTitle": "完成进行中的操作",
  "app.op.continueBody": "冲突都已解决，继续生成这次操作的提交。",
  "app.op.merge": "合并",
  "app.op.rebase": "变基",
  "app.op.cherryPick": "拣选",
  "app.op.revert": "撤销",
  "app.op.am": "补丁应用（git am）",

  // 合并当前分支到目标分支
  "app.mergeInto.title": "合并当前分支到目标分支",
  "app.mergeInto.body":
    "将把当前分支 {current} 合并到 {target}，完成后停留在 {target}。若冲突请在解决后重新提交。",

  // 强制推送
  "app.forcePush.noUpstream": "当前分支没有上游分支，无法强制推送",
  "app.forcePush.title": "强制推送 (--force-with-lease)",
  "app.forcePush.ok": "强制推送",
  "app.forcePush.body": "将用本地 {branch} 覆盖远程 {upstream}，改写远程提交历史。",
  "app.forcePush.bodyTail": "若期间他人推送过新提交，本次推送会失败而不会覆盖他们的工作。",

  // 放弃合并
  "app.abortMerge.title": "放弃合并 (merge --abort)",
  "app.abortMerge.ok": "放弃合并",
  "app.abortMerge.body":
    "将中止本次合并，工作区与 HEAD 回到合并开始前的状态。合并过程中已手动解决的冲突内容会一并丢弃。",

  // 丢弃暂存区
  "app.discardStaged.body": "将丢弃暂存区 {count} 个文件的改动，暂存内容与工作区一起还原到上次提交。",
  "app.discardStaged.newFiles":
    "其中 {count} 个是本次新加的文件（上次提交里没有）：默认只取消暂存、文件保留在磁盘上变成未跟踪。",
  "app.discardStaged.conflicts": "另有 {count} 个合并冲突文件会按当前分支（HEAD）的版本解决。",
  "app.discardStaged.title": "丢弃暂存区的全部改动",
  "app.discardStaged.ok": "丢弃改动",
  "app.discardStaged.checkbox": "同时删除这 {count} 个新文件（不可恢复）",
  "app.discardStaged.kept": "，{count} 个新增文件保留在磁盘上",
  "app.discardStaged.toast": "已丢弃 {count} 个文件的暂存改动{kept}",

  // 重置到干净状态
  "app.reset.title": "重置到干净状态",
  "app.reset.ok": "丢弃并清理",
  "app.reset.noCommits": "「{name}」还没有任何提交，{count} 个文件都会被删除。",
  "app.reset.head": "把「{name}」的 {branch} 恢复到最近一次提交：",
  "app.reset.tracked": "{count} 个文件的改动会被丢弃",
  "app.reset.noTracked": "没有已跟踪的改动",
  "app.reset.untracked": "，{count} 个未跟踪文件/目录会被删除",
  "app.reset.period": "。",
  "app.reset.opAbort": "进行中的{op}会先被放弃。",
  "app.reset.ignored":
    "被 .gitignore 忽略的文件（node_modules、target 等）保持不动，子模块工作区会一并清理（子模块停在别的提交时会保留并提示）。",
  "app.reset.note": "未提交的内容不会留下任何记录，无法在界面里找回。",
  "app.reset.repoSwitched": "仓库已切换，已取消重置",
  "app.reset.branchSwitched": "分支已切换，已取消重置",
  "app.reset.aborted": "已放弃进行中的{op}",
  "app.reset.discarded": "丢弃 {count} 个改动",
  "app.reset.removed": "删除 {count} 个未跟踪文件",
  "app.reset.leftover":
    "仍有 {count} 项没清掉（嵌套仓库、子模块、被删掉的 .gitignore 保护过的目录、被占用的文件）",
  "app.reset.done": "已重置：{parts}",
  "app.reset.alreadyClean": "工作区本来就是干净的",

  // amend / 撤销提交
  "app.amend.title": "追加到上次提交 (amend)",
  "app.amend.withStaged": "把暂存区的 {count} 个文件改动并入上次提交",
  "app.amend.withoutStaged": "不并入新的文件改动，仅重写上次提交",
  "app.amend.messageUpdated": "，提交信息更新为输入框内容。",
  "app.amend.messageKept": "，保留原提交信息。",
  "app.amend.pushedNote":
    "注意：上次提交已推送到远程，amend 会改写历史，之后需强制推送（点顶部 ↑N 徽标里的「强制推送」）才能更新远程分支。",
  "app.undo.title": "撤销上次提交",
  "app.undo.body": "将撤销最近一次提交，其全部改动回到暂存区，工作区文件保持不变。",
  "app.undo.pushedNote":
    "注意：该提交已推送到远程，撤销后本地会落后于远程，重新推送需强制推送（点顶部 ↑N 徽标里的「强制推送」）。",

  // Stash
  "app.stash.deleteTitle": "删除 Stash 记录",
  "app.stash.deleteOk": "删除记录",
  "app.stash.deleteBody": "确认删除「{subject}」？这条记录收纳的改动将无法恢复。",

  // 提交右键菜单
  "app.commitMenu.copyShortHash": "复制短 hash",
  "app.commitMenu.copyFullHash": "复制完整 hash",
  "app.commitMenu.copyMessage": "复制提交信息",
  "app.commitMenu.copyAuthor": "复制作者",
  "app.commitMenu.createTag": "新建标签…",
  "app.commitMenu.checkout": "Checkout 到该提交",
  "app.commitMenu.checkoutTitle": "Checkout 提交",
  "app.commitMenu.checkoutBody": "将进入 detached HEAD 状态（{hash}），后续可切回任意分支。",
  "app.commitMenu.revert": "Revert 该提交",
  "app.commitMenu.revertTitle": "Revert 提交",
  "app.commitMenu.revertBody": "确认 revert「{subject}」？会生成一个反向提交。",
  "app.commitMenu.cherryPick": "Cherry-pick 到当前分支",
  "app.commitMenu.cherryPickTitle": "Cherry-pick 提交",
  "app.commitMenu.cherryPickBody":
    "把「{subject}」拣选到当前分支 {branch}？若该改动已在当前分支（空拣选）或产生冲突会失败停留。",

  // 标签组头右键
  "app.tagHeader.createTag": "新建标签（打在当前 HEAD）",
  "app.tagHeader.releaseNotes": "AI 生成 Release Notes",

  // 选项卡右键
  "app.tabMenu.rename": "重命名…",
  "app.tabMenu.worktree": "工作树…",
  "app.tabMenu.closeOthers": "关闭其他",

  // 分组右键
  "app.folderMenu.rename": "重命名…",
  "app.folderMenu.manage": "管理分组…",
  "app.folderMenu.delete": "删除分组",

  // 变更面板内联确认
  "app.changes.deleteUntrackedTitle": "删除未跟踪文件",
  "app.changes.discardTitle": "丢弃更改",
  "app.changes.deleteFile": "删除文件",
  "app.changes.discard": "丢弃更改",
  "app.changes.deleteUntrackedBody": "确认删除 {path}？此操作不可恢复。",
  "app.changes.discardBody": "确认丢弃 {path}？此操作不可恢复。",
} satisfies Record<string, Message>;

export const appEn: Record<keyof typeof appZh, Message> = {
  // 顶栏
  "app.header.openRepo": "Open repository",
  "app.header.switchRepo": "Switch repository",
  "app.header.syncChip": "Sync status: {ahead} ahead, {behind} behind",
  "app.header.pendingPull": {
    one: "{count} commit to pull",
    other: "{count} commits to pull",
  },
  "app.header.mainWorktreeTitle": "Main worktree: other worktrees share its .git",
  "app.header.worktreeTitle": "Worktree: belongs to {path}",
  "app.header.mainWorktree": "Main worktree",
  "app.header.worktree": "Worktree",
  "app.header.noRepo": "No repository open",
  "app.header.pullTooltip": "Pull and merge remote updates",
  "app.header.pushTooltip": "Push to remote",
  "app.header.runFlow": "Run {name}",
  "app.header.workflow": "Workflows",
  "app.header.newBranch": "New branch",
  "app.header.settings": "Settings",

  // 分支侧栏
  "app.branch.fetchingRemote": "Refreshing remote state",
  "app.branch.fetchFailed": "Last remote fetch failed; click to retry",
  "app.branch.fetchingShort": "Fetching…",
  "app.branch.fetchFailedShort": "Fetch failed, retry",
  "app.branch.switchToTree": "Switch to tree view",
  "app.branch.switchToFlat": "Switch to flat list",
  "app.branch.searchPlaceholder": "Search branch names or aliases…",
  "app.branch.pinned": "Pinned",
  "app.branch.pinnedChipTitle": "Pinned branch {name}",
  "app.branch.switchChipLabel": "Switch to branch {name}",
  "app.branch.currentChipLabel": "Current branch {name}",
  "app.branch.local": "Local",
  "app.branch.localActions": "Local branch actions",
  "app.branch.remoteActions": "Remote branch actions ({remote})",
  "app.branch.tagsTitle": "Right-click: new tag / AI release notes",
  "app.branch.tags": "Tags",
  "app.branch.noMatchingTags": "No matching tags",
  "app.branch.noTags": "No tags · Right-click header to add",
  "app.branch.tagAnnotated": "Annotated tag",
  "app.branch.tagLightweight": "Lightweight tag",
  "app.branch.tagTooltipMain": "{kind} · {date} · points to {target}",
  "app.branch.tagTooltipMore": " (right-click for more actions)",

  // 历史区
  "app.history.currentBranch": "Current branch",
  "app.history.allBranches": "All branches",
  "app.history.filteredByFile": "History filtered by file: {path}",
  "app.history.searchPlaceholder": "Search message / author…",
  "app.history.reflogTooltip": "Timeline · Recover overwritten commits",
  "app.history.reflog": "Timeline",
  "app.history.emptyTitle": "This repository has no commits yet",
  "app.history.emptyHint": "Stage changes and write a message on the right to create the first commit",

  // 欢迎页 / 空态
  "app.welcome.title": "Open a Git repository to get started",
  "app.welcome.hint": "Drag a repository folder into the window, or pick a recent one below",
  "app.welcome.openRepo": "Open repository…",

  // 侧栏把手
  "app.sidebar.expand": "Expand sidebar ({key})",
  "app.sidebar.resizeHint": "Drag to resize · Double-click to collapse",
  "app.sidebar.expandLeft": "Expand left sidebar",
  "app.sidebar.expandRight": "Expand right sidebar",

  // 状态栏
  "app.footer.changedFiles": {
    one: "{count} changed file",
    other: "{count} changed files",
  },
  "app.footer.openRemoteTooltip": "Open remote repository page (right-click for more)",
  "app.footer.readingRemote": "Reading remote info…",
  "app.footer.remote": "Remote",
  "app.footer.noUpstream": "Current branch is not pushed to a remote",

  // 拖拽
  "app.dropHint": "Release to open this repository",

  // 通用
  "app.currentBranch": "current branch",
  "app.listSeparator": ", ",

  // 自动更新
  "app.update.foundInstallable": "Version {version} is available; open the dialog to install",
  "app.update.latest": "You're on the latest version ({version})",
  "app.update.found": "Version {version} is available",

  // MR
  "app.mr.unknownHostFromMenu": "Unrecognized remote host; can't create an MR from the branch menu",
  "app.mr.unknownHost": "Unrecognized remote host; can't create an MR",
  "app.mr.unknownHostWorkflow":
    "Unrecognized remote host; can't create an MR (supports GitHub / GitLab / Gitee / Bitbucket)",
  "app.mr.missingBranches": "Missing source or target branch; can't read the diff",
  "app.mr.aiUnavailable": "AI is off or not configured: enable it and add a provider in Settings › AI",
  "app.mr.repoSwitched": "Repository switched; generation stopped. Switch back and retry or fill it in manually",
  "app.mr.noDiff": "No diff between {src} and {dst}; nothing to generate",
  "app.mr.emptyDraft": "Title and description are both empty",
  "app.mr.copied": "Title and description copied",
  "app.mr.copiedPaste": "Title and description copied; paste them into the MR page",

  // 远程右键菜单
  "app.remoteMenu.openHome": "Open repository home page",
  "app.remoteMenu.copyOriginUrl": "Copy origin URL",

  // 轻提示
  "app.toast.pulled": "Pulled",
  "app.toast.pushed": "Pushed",
  "app.toast.initialized": "Repository initialized",
  "app.toast.busy": "Another operation is running; please wait",
  "app.toast.workflowRunning": "A workflow is running; pull again later",
  "app.toast.repoSwitchedPush": "Repository switched; go back to the original repository to push",
  "app.toast.configureRemote": "Configure remote",

  // 推送预览
  "app.pushPreview.titlePushed": {
    one: "Push {count} commit",
    other: "Push {count} commits",
  },
  "app.pushPreview.titleFirst": "First push of this branch",
  "app.pushPreview.ok": "Push",
  "app.pushPreview.bodyNoUpstreamDefault":
    "{branch} has no upstream branch. Pushing will create {remote}/{branch} on \"{remote}\" and set up tracking.",
  "app.pushPreview.bodyNoUpstreamNoRemote":
    "{branch} has no upstream branch and the repository has no usable remote. Add one or set a default remote in Settings › Remotes.",
  "app.pushPreview.note": "Turn off the push preview in Settings › Personalization.",

  "app.repo.notGitRepo": "\"{name}\" is not a Git repository",
  "app.clone.invalidName": "Directory name can't contain path separators or special characters",

  // 分组
  "app.group.deleteTitle": "Delete group",
  "app.group.deleteOk": "Delete group",
  "app.group.deleteBody": {
    one: "Delete group \"{group}\"? Its {count} repository will return to the tab bar (none will be closed).",
    other: "Delete group \"{group}\"? Its {count} repositories will return to the tab bar (none will be closed).",
  },
  "app.group.deletedToast": "Deleted group \"{group}\"; its repositories are back in the tab bar",

  // 选项卡
  "app.tab.closeTitle": "Close repository tab",
  "app.tab.closeOk": "Close tab",
  "app.tab.closeBody":
    "This removes \"{name}\" from the tab list; reopening requires choosing the folder again. The repository on disk is unaffected.",
  "app.tab.closedToast": "Closed \"{name}\" (reopen it with Open)",
  "app.tab.noOthers": "No other tabs to close",
  "app.tab.closeOthersTitle": "Close other tabs",
  "app.tab.closeOthersOk": "Close other tabs",
  "app.tab.closeOthersBody": {
    one: "This closes {count} repository tab (repositories in groups are unaffected). Reopening requires choosing the folder again.",
    other: "This closes {count} repository tabs (repositories in groups are unaffected). Reopening requires choosing the folder again.",
  },

  // 批量操作
  "app.batch.cherryTitle": {
    one: "Cherry-pick {count} commit",
    other: "Cherry-pick {count} commits",
  },
  "app.batch.revertTitle": {
    one: "Revert {count} commit",
    other: "Revert {count} commits",
  },
  "app.batch.cherryBody": "Cherry-pick onto the current branch {branch}, oldest first.",
  "app.batch.revertBody": "Create reverse commits on the current branch {branch}, newest first.",
  "app.batch.stopOnConflict": "Stops immediately on conflict; completed commits are kept.",
  "app.batch.verbCherryPick": "cherry-picked",
  "app.batch.verbRevert": "reverted",
  "app.batch.partial": "{verb} {done}/{total}; stopped early due to a conflict",
  "app.batch.complete": "{verb} {count} commits",

  // 压成一条
  "app.squash.title": {
    one: "Squash {count} commit into one",
    other: "Squash {count} commits into one",
  },
  "app.squash.ok": "Squash",
  "app.squash.body": "Squash {count} commits into one; the changes return to the staging area for a new commit.",
  "app.squash.inputLabel": "Commit message",
  "app.squash.inputPlaceholder": "Commit message after squashing",
  "app.squash.note": "The original commits are removed from the current branch (recoverable in the timeline).",

  "app.exportPatch.dialogTitle": "Export patch",
  "app.exportPatch.toast": {
    one: "Exported a patch for {count} commit",
    other: "Exported a patch for {count} commits",
  },

  // 标签
  "app.tag.create": "New tag",
  "app.tag.deleteTitle": "Delete tag",
  "app.tag.deleteOk": "Delete tag",
  "app.tag.deleteBody": "Delete tag {name}? If it was pushed, the remote tag with the same name is kept.",
  "app.tag.pushed": "Pushed tag \"{name}\"",
  "app.tag.pushAllToast": "Pushed all tags to origin",
  "app.tag.deleteRemoteTitle": "Delete remote tag",
  "app.tag.deleteRemoteOk": "Delete remote tag",
  "app.tag.deleteRemoteBody":
    "Delete tag \"{name}\" from origin? Only the remote tag is removed; the local tag stays. Others won't see it after their next fetch.",
  "app.tag.deletedRemote": "Deleted tag \"{name}\" from origin",
  "app.tag.renamedRemote":
    "Renamed to \"{name}\"; origin still has the old name \"{oldName}\". Push the new name and delete the old remote tag.",
  "app.tag.renamed": "Renamed tag to \"{name}\"",

  // 分支右键菜单
  "app.branchMenu.newMr": "New MR / Pull Request…",
  "app.branchMenu.checkoutLocal": "Check out locally",
  "app.branchMenu.copyName": "Copy branch name",
  "app.branchMenu.deleteRemote": "Delete remote branch",
  "app.branchMenu.unpin": "Unpin",
  "app.branchMenu.pin": "Pin branch",
  "app.branchMenu.rename": "Rename Git branch…",
  "app.branchMenu.mergeIntoCurrent": "Merge into current branch",
  "app.branchMenu.mergeCurrentInto": "Merge current branch into this one",
  "app.branchMenu.delete": "Delete (refused if unmerged)",
  "app.branchMenu.forceDelete": "Force delete (-D, unmerged commits will be lost)",
  "app.branchMenu.forceDeleteTitle": "Force delete branch",
  "app.branchMenu.forceDeleteOk": "Force delete",
  "app.branchMenu.forceDeleteBody":
    "Force delete local branch {name}? Unmerged commits will be lost and this can't be undone in the app.",
  "app.branchMenu.batchDelete": "Batch delete branches…",

  // 标签右键菜单
  "app.tagMenu.copyName": "Copy tag name",
  "app.tagMenu.rename": "Rename…",
  "app.tagMenu.pushToOrigin": "Push to origin",
  "app.tagMenu.pushAll": "Push all tags (--tags)",
  "app.tagMenu.delete": "Delete tag",

  // ↑N 徽标菜单
  "app.ahead.aiReview": {
    one: "AI Review for {count} unpushed commit",
    other: "AI Review for {count} unpushed commits",
  },
  "app.ahead.forcePush": "Force push (--force-with-lease)",
  "app.ahead.discard": "Discard these commits (reset to remote)",

  // 工作流
  "app.flow.manage": "Manage workflows…",
  "app.flow.busy": "An operation is in progress; run the workflow later",

  // 切换分支
  "app.switch.title": "Switch branch",
  "app.switch.dirtyBody": {
    one: "The working tree has uncommitted changes in {count} file. Switching to {branch} will try to carry them over (git refuses the checkout if they conflict with the target branch). Switch anyway?",
    other:
      "The working tree has uncommitted changes in {count} files. Switching to {branch} will try to carry them over (git refuses the checkout if they conflict with the target branch). Switch anyway?",
  },
  "app.switch.worktreeTitle": "This branch is checked out in another directory",
  "app.switch.worktreeOk": "Go to that directory",
  "app.switch.worktreeBody":
    "\"{branch}\" is checked out in {path}, so it can't be switched here — a branch can't be checked out in two directories at once.",
  "app.switch.worktreeNote": "Switch there to use it directly; changes and commits live in that directory.",

  // 删除分支
  "app.branchDelete.remoteTitle": "Delete remote branch",
  "app.branchDelete.remoteOk": "Delete remote branch",
  "app.branchDelete.remoteBody": "Delete remote branch {name}? This acts directly on the remote repository.",
  "app.branchDelete.localTitle": "Delete branch",
  "app.branchDelete.localOk": "Delete branch",
  "app.branchDelete.localBody": "Delete local branch {name}?",
  "app.branchDelete.forceCheckbox": "Force delete (-D, unmerged commits will be lost)",

  // 合并
  "app.merge.title": "Merge branch",
  "app.merge.body": "Merge {target} into the current branch {branch}?",
  "app.merge.done": "Merged {target}",
  "app.merge.conflicts": {
    one: "The merge has {count} conflicted file; stage and commit to finish the merge",
    other: "The merge has {count} conflicted files; stage and commit to finish the merge",
  },

  // 放弃未推送
  "app.discard.upstreamFallback": "upstream branch",
  "app.discard.title": "Discard unpushed commits",
  "app.discard.ok": "Discard these commits",
  "app.discard.body": {
    one: "This discards {count} unpushed commit and resets {branch} to {upstream}. ",
    other: "This discards {count} unpushed commits and resets {branch} to {upstream}. ",
  },
  "app.discard.dirtySuffix": {
    one: "Uncommitted changes in {count} file will also be discarded. ",
    other: "Uncommitted changes in {count} files will also be discarded. ",
  },
  "app.discard.irreversible": "This can't be undone in the app (use git reflog in a terminal if needed).",

  // 工作树
  "app.worktree.label": "Worktrees",
  "app.worktree.created": "Created worktree \"{name}\"",
  "app.worktree.removeTitle": "Remove worktree",
  "app.worktree.removeForce": "Force remove (discard changes)",
  "app.worktree.removeOk": "Remove worktree",
  "app.worktree.removeBodyDirty": {
    one: "\"{name}\" has uncommitted changes in {count} file. Removing it deletes the directory and those changes can't be recovered.",
    other: "\"{name}\" has uncommitted changes in {count} files. Removing it deletes the directory and those changes can't be recovered.",
  },
  "app.worktree.removeBodyClean":
    "Remove worktree \"{name}\" and delete the directory {path}. Committed content stays on the branch and is unaffected.",
  "app.worktree.removed": "Removed worktree \"{name}\"",
  "app.worktree.pruneTitle": "Prune stale worktree records",
  "app.worktree.pruneOk": "Prune records",
  "app.worktree.pruneBody": {
    one: "This deletes {count} stale worktree record (its directory no longer exists). Only records are removed; no directories or branches are touched.",
    other:
      "This deletes {count} stale worktree records (their directories no longer exist). Only records are removed; no directories or branches are touched.",
  },
  "app.worktree.pruned": "Pruned stale records",

  // 时间线
  "app.reflog.title": "Timeline (reflog)",
  "app.reflog.resetTitle": "Go back to this point",
  "app.reflog.resetOk": "Go here",
  "app.reflog.body": "Reset {branch} to {hash}. ",
  "app.reflog.dirtySuffix": {
    one: "Uncommitted changes in {count} file will also be discarded. ",
    other: "Uncommitted changes in {count} files will also be discarded. ",
  },
  "app.reflog.bodyTail":
    "Moved-away commits can still be found in the timeline; uncommitted changes are not, so they can't be recovered.",

  // 命令面板
  "app.palette.remoteDetail": "Remote · {name}",
  "app.palette.localBranch": "Local branch",
  "app.palette.openRepoDetail": "Choose from disk…",
  "app.palette.reposOverview": "All repositories",
  "app.palette.worktreeDetail": "View all working directories and switch",
  "app.palette.expandLeft": "Expand left sidebar",
  "app.palette.collapseLeft": "Collapse left sidebar",
  "app.palette.expandRight": "Expand right sidebar",
  "app.palette.collapseRight": "Collapse right sidebar",

  // 批量拉取
  "app.pullAll.done": {
    one: "Pulled {count} repository",
    other: "Pulled {count} repositories",
  },

  // 进行中的多步操作
  "app.op.continueTitle": "Finish the in-progress operation",
  "app.op.continueBody": "All conflicts are resolved; continue creating the commit for this operation.",
  "app.op.merge": "merge",
  "app.op.rebase": "rebase",
  "app.op.cherryPick": "cherry-pick",
  "app.op.revert": "revert",
  "app.op.am": "patch apply (git am)",

  // 合并当前分支到目标分支
  "app.mergeInto.title": "Merge current branch into target",
  "app.mergeInto.body":
    "Merge the current branch {current} into {target} and stay on {target} afterwards. Resolve conflicts and commit again if any.",

  // 强制推送
  "app.forcePush.noUpstream": "The current branch has no upstream branch, so it can't be force pushed",
  "app.forcePush.title": "Force push (--force-with-lease)",
  "app.forcePush.ok": "Force push",
  "app.forcePush.body": "Overwrite remote {upstream} with local {branch}, rewriting remote history. ",
  "app.forcePush.bodyTail":
    "If someone pushed new commits in the meantime, this push fails instead of overwriting their work.",

  // 放弃合并
  "app.abortMerge.title": "Abort merge (merge --abort)",
  "app.abortMerge.ok": "Abort merge",
  "app.abortMerge.body":
    "This aborts the merge and restores the working tree and HEAD to their state before it started. Conflicts resolved manually during the merge are discarded too.",

  // 丢弃暂存区
  "app.discardStaged.body":
    "Discard changes in {count} staged files; the staged content and working tree are restored to the last commit. ",
  "app.discardStaged.newFiles":
    "{count} of them are files added in this change (not in the last commit): by default only the staging is undone and the files stay on disk as untracked. ",
  "app.discardStaged.conflicts":
    "{count} conflicted files will be resolved using the current branch (HEAD) version.",
  "app.discardStaged.title": "Discard all staged changes",
  "app.discardStaged.ok": "Discard changes",
  "app.discardStaged.checkbox": "Also delete these {count} new files (cannot be undone)",
  "app.discardStaged.kept": "; {count} new files kept on disk",
  "app.discardStaged.toast": "Discarded staged changes in {count} files{kept}",

  // 重置到干净状态
  "app.reset.title": "Reset to a clean state",
  "app.reset.ok": "Discard and clean",
  "app.reset.noCommits": "\"{name}\" has no commits yet; all {count} files will be deleted. ",
  "app.reset.head": "Restore {branch} of \"{name}\" to the latest commit: ",
  "app.reset.tracked": "changes in {count} files will be discarded",
  "app.reset.noTracked": "no tracked changes to discard",
  "app.reset.untracked": "; {count} untracked files/directories will be deleted",
  "app.reset.period": ". ",
  "app.reset.opAbort": "The in-progress {op} will be aborted first. ",
  "app.reset.ignored":
    "Files ignored by .gitignore (node_modules, target, etc.) are left alone; submodule working trees are cleaned too (submodules parked on another commit are kept with a notice).",
  "app.reset.note": "Uncommitted content leaves no record and can't be recovered in the app.",
  "app.reset.repoSwitched": "Repository switched; reset cancelled",
  "app.reset.branchSwitched": "Branch switched; reset cancelled",
  "app.reset.aborted": "aborted the in-progress {op}",
  "app.reset.discarded": "discarded {count} changes",
  "app.reset.removed": "deleted {count} untracked files",
  "app.reset.leftover":
    "{count} items could not be cleaned (nested repositories, submodules, directories protected by a deleted .gitignore, in-use files)",
  "app.reset.done": "Reset: {parts}",
  "app.reset.alreadyClean": "The working tree was already clean",

  // amend / 撤销提交
  "app.amend.title": "Amend last commit",
  "app.amend.withStaged": "Squash {count} staged file changes into the last commit",
  "app.amend.withoutStaged": "Rewrite the last commit without adding file changes",
  "app.amend.messageUpdated": ", message updated to the input text. ",
  "app.amend.messageKept": ", keeping the original message. ",
  "app.amend.pushedNote":
    "Note: the last commit was pushed. Amending rewrites history; force push (Force push in the ↑N badge menu) is needed to update the remote branch.",
  "app.undo.title": "Undo last commit",
  "app.undo.body":
    "Undo the latest commit, return all its changes to the staging area, and leave working tree files untouched. ",
  "app.undo.pushedNote":
    "Note: this commit was pushed. After undoing, the local branch is behind the remote; pushing again requires a force push (Force push in the ↑N badge menu).",

  // Stash
  "app.stash.deleteTitle": "Delete stash entry",
  "app.stash.deleteOk": "Delete entry",
  "app.stash.deleteBody": "Delete \"{subject}\"? Changes stored in this entry can't be recovered.",

  // 提交右键菜单
  "app.commitMenu.copyShortHash": "Copy short hash",
  "app.commitMenu.copyFullHash": "Copy full hash",
  "app.commitMenu.copyMessage": "Copy commit message",
  "app.commitMenu.copyAuthor": "Copy author",
  "app.commitMenu.createTag": "New tag…",
  "app.commitMenu.checkout": "Check out this commit",
  "app.commitMenu.checkoutTitle": "Checkout commit",
  "app.commitMenu.checkoutBody": "This enters detached HEAD at {hash}; you can switch back to any branch afterwards.",
  "app.commitMenu.revert": "Revert this commit",
  "app.commitMenu.revertTitle": "Revert commit",
  "app.commitMenu.revertBody": "Revert \"{subject}\"? This creates a reverse commit.",
  "app.commitMenu.cherryPick": "Cherry-pick to current branch",
  "app.commitMenu.cherryPickTitle": "Cherry-pick commit",
  "app.commitMenu.cherryPickBody":
    "Cherry-pick \"{subject}\" onto the current branch {branch}? It stops on failure if the change is already there (empty cherry-pick) or conflicts.",

  // 标签组头右键
  "app.tagHeader.createTag": "New tag (at current HEAD)",
  "app.tagHeader.releaseNotes": "Generate release notes with AI",

  // 选项卡右键
  "app.tabMenu.rename": "Rename…",
  "app.tabMenu.worktree": "Worktrees…",
  "app.tabMenu.closeOthers": "Close others",

  // 分组右键
  "app.folderMenu.rename": "Rename…",
  "app.folderMenu.manage": "Manage group…",
  "app.folderMenu.delete": "Delete group",

  // 变更面板内联确认
  "app.changes.deleteUntrackedTitle": "Delete untracked file",
  "app.changes.discardTitle": "Discard changes",
  "app.changes.deleteFile": "Delete file",
  "app.changes.discard": "Discard changes",
  "app.changes.deleteUntrackedBody": "Delete {path}? This cannot be undone.",
  "app.changes.discardBody": "Discard {path}? This cannot be undone.",
};
