// 后端返回结构的镜像（与 src-tauri/src/git.rs 的 serde struct 一一对应）

export interface StatusFile {
  path: string;
  x: string; // 暂存区状态码 M/A/D/R/U/...
  y: string; // 工作区状态码，"?" = 未跟踪
}

export interface Status {
  branch: string;
  ahead: number;
  behind: number;
  files: StatusFile[];
}

export interface LogEntry {
  hash: string;
  parents: string[];
  subject: string;
  author: string;
  date: string;
  refs: string[];
}

export interface Branch {
  name: string;
  current: boolean;
  remote: boolean;
  ahead: number; // 领先上游的提交数（本地分支才有意义）
  behind: number; // 落后上游的提交数
  upstream: string; // 上游短名，空 = 远程还没有这个分支
}

// git blame 单行归属（rev 为空 = 工作区内容）
export interface BlameLine {
  line: number; // 该版本文件中的行号（1-based）
  hash: string; // 最后修改该行的提交（40 位）
  author: string;
  time: number; // author-time（epoch 秒）
}

// 提交热力图：单日提交计数（git_commit_stats 已按天聚合，只含有提交的日期）
export interface CommitDay {
  date: string; // YYYY-MM-DD
  count: number;
}
export const commitStats = (repo: string, since: string, author?: string) =>
  invoke<CommitDay[]>("git_commit_stats", { repo, since, author: author ?? null });

// 独立 blame 视图：连续同提交的行合并为一段
export interface BlameViewLine {
  line: number; // 1-based
  text: string;
}

export interface BlameBlock {
  hash: string;
  author: string;
  time: number; // author-time（epoch 秒）
  subject: string;
  start: number;
  end: number;
  lines: BlameViewLine[];
}

export interface BlameView {
  total_lines: number;
  bytes: number;
  too_large: boolean; // 需要确认后才加载
  blocks: BlameBlock[];
}



import { invoke } from "@tauri-apps/api/core";

export const status = (repo: string) => invoke<Status>("git_status", { repo });
export const log = (
  repo: string,
  skip?: number,
  all?: boolean,
  filePath?: string,
) =>
  invoke<LogEntry[]>("git_log", {
    repo,
    skip: skip ?? null,
    all: all ?? null,
    filePath: filePath ?? null,
  });
export const remoteUrl = (repo: string) =>
  invoke<string>("git_remote_url", { repo });
/** 仓库里的全部远程；url 优先取 fetch 地址 */
export interface RemoteEntry {
  name: string;
  url: string;
}
export const remoteList = (repo: string) =>
  invoke<RemoteEntry[]>("git_remote_list", { repo });
/** 重命名远程：git 同步更新上游配置与远程跟踪引用，不碰提交 */
export const remoteRename = (repo: string, oldName: string, newName: string) =>
  invoke<void>("git_remote_rename", { repo, old: oldName, new: newName });
/** 删除远程（一次一个）：远程跟踪分支与指向它的上游配置一并清掉 */
export const remoteDelete = (repo: string, name: string) =>
  invoke<void>("git_remote_delete", { repo, name });
// 写 origin 地址：没有就 add，有就 set-url；只改配置，不碰上游和网络
export const remoteSet = (repo: string, url: string) =>
  invoke<void>("git_remote_set", { repo, url });
/** 用系统默认关联应用打开仓库内文件（冲突文件等）。路径必须是仓库内已存在的文件 */
export const openRepoPath = (repo: string, path: string) =>
  invoke<void>("git_open_path", { repo, path });
export const branches = (repo: string) =>
  invoke<Branch[]>("git_branches", { repo });
/** 已合并进当前 HEAD 的本地分支短名 */
export const mergedBranches = (repo: string) =>
  invoke<string[]>("git_merged_branches", { repo });
export const diff = (repo: string, paths: string[], cached: boolean) =>
  invoke<string>("git_diff", { repo, paths, cached });
export const diffUnpushed = (repo: string) =>
  invoke<string>("git_diff_unpushed", { repo });
/** MR 标题/描述生成用：src 相对 dst 的 merge-base diff */
export const diffMr = (repo: string, src: string, dst: string) =>
  invoke<string>("git_diff_mr", { repo, src, dst });
/** 两个提交之间的合并 diff（base..head）：多选导出 patch 与「比较 A..B」共用 */
export const diffRange = (repo: string, base: string, head: string) =>
  invoke<string>("git_diff_range", { repo, base, head });
export const showFile = (repo: string, hash: string, path: string) =>
  invoke<string>("git_show_file", { repo, hash, path });
/** 读仓库内文本文件（工作区内容）。文件不存在 / 是二进制时返回 null，不算错误 */
export const readRepoFile = (repo: string, path: string, maxBytes?: number) =>
  invoke<string | null>("git_read_repo_file", {
    repo,
    path,
    maxBytes: maxBytes ?? null,
  });
export const blame = (repo: string, rev: string | null, path: string) =>
  invoke<BlameLine[]>("git_blame", { repo, rev: rev ?? null, path });
/** 独立 blame 视图：rev 为空 = 工作区；force=true 越过「大文件先确认」 */
export const blameView = (repo: string, rev: string | null, path: string, force = false) =>
  invoke<BlameView>("git_blame_view", { repo, rev: rev ?? null, path, force });
export const fetchAll = (repo: string) => invoke<void>("git_fetch", { repo });
export const show = (repo: string, hash: string) =>
  invoke<string>("git_show", { repo, hash });
export const diffUntracked = (repo: string, path: string) =>
  invoke<string>("git_diff_untracked", { repo, path });

// 逐块暂存：预览返回工作区 diff、指纹和可暂存的 hunk 标题；text 只用于展示。
// 不可暂存时 stageable=false，reason 是一句给人看的原因。
export interface HunkPreview {
  text: string;
  token: string;
  stageable: boolean;
  reason: string;
  headers: string[];
}
export const worktreePreview = (repo: string, path: string) =>
  invoke<HunkPreview>("git_worktree_preview", { repo, path });
// indices 是 preview.headers 的下标；token 原样带回，过期会被后端拒绝且不改索引
export const stageHunks = (
  repo: string,
  path: string,
  indices: number[],
  token: string,
) => invoke<void>("git_stage_hunks", { repo, path, indices, token });
/** 逐行暂存：hunks 里是「块下标 + 块内行下标（含上下文行）」，token 来自预览 */
export interface LineSelection {
  hunk: number;
  rows: number[];
}
export const stageLines = (
  repo: string,
  path: string,
  hunks: LineSelection[],
  token: string,
) => invoke<void>("git_stage_lines", { repo, path, hunks, token });
export const stage = (repo: string, paths: string[]) =>
  invoke<void>("git_stage", { repo, paths });
export const unstage = (repo: string, paths: string[]) =>
  invoke<void>("git_unstage", { repo, paths });
export const commit = (repo: string, message: string) =>
  invoke<void>("git_commit", { repo, message });
/** 推送；remote 只在「当前分支没有上游」时作为默认远程使用（已有上游不受影响） */
export const push = (repo: string, branch: string, remote?: string) =>
  invoke<void>("git_push", { repo, branch, remote: remote ?? null });
// 强制推送：后端用 --force-with-lease（远程被别人更新过会拒绝），不是裸 --force。
// branch 为空 = 推当前分支到它的上游
export const pushForce = (repo: string, branch: string) =>
  invoke<void>("git_push_force", { repo, branch });
/** 拉取；没有上游时从 remote（默认远程）拉同名分支，且不建立上游 */
export const pull = (repo: string, remote?: string) =>
  invoke<void>("git_pull", { repo, remote: remote ?? null });
export const checkout = (repo: string, name: string) =>
  invoke<void>("git_checkout", { repo, name });
/** 从 origin 检出分支：本地没有就建跟踪分支，落后就快进，有本地提交只切换。
 *  返回一句人话说明做了什么（「已快进」/「有 N 个未推送提交」）。 */
export const checkoutRemote = (repo: string, name: string) =>
  invoke<string>("git_checkout_remote", { repo, name });
export const branchCreate = (repo: string, name: string) =>
  invoke<void>("git_branch_create", { repo, name });
export const branchDelete = (repo: string, name: string, force: boolean) =>
  invoke<void>("git_branch_delete", { repo, name, force });
export const branchRename = (repo: string, oldName: string, newName: string) =>
  invoke<void>("git_branch_rename", { repo, old: oldName, new: newName });
export const merge = (repo: string, name: string) =>
  invoke<void>("git_merge", { repo, name });
// 放弃进行中的合并（冲突卡住时的退路，等价 git merge --abort）
export const mergeAbort = (repo: string) =>
  invoke<void>("git_merge_abort", { repo });
export const pushDelete = (repo: string, remote: string, name: string) =>
  invoke<void>("git_push_delete", { repo, remote, name });
export const getUser = (repo: string) =>
  invoke<[string, string]>("git_get_user", { repo });
export const configUser = (repo: string, name: string, email: string) =>
  invoke<void>("git_config_user", { repo, name, email });
export const discard = (repo: string, path: string, untracked: boolean) =>
  invoke<void>("git_discard", { repo, path, untracked });
// 丢弃暂存区的全部改动：暂存内容与工作区一起还原到 HEAD，未跟踪文件不受影响。
// paths 由前端从 status 算出（含重命名文件的旧名与新名），未跟踪文件不传。
// deleteNew=false 时新增文件只取消暂存、留在磁盘上（删掉不可恢复，交给用户选）
export const discardStaged = (repo: string, paths: string[], deleteNew: boolean) =>
  invoke<void>("git_discard_staged", { repo, paths, deleteNew });
export const revert = (repo: string, hash: string) =>
  invoke<void>("git_revert", { repo, hash });
export const resetUnpushed = (repo: string) =>
  invoke<void>("git_reset_unpushed", { repo });

// amend 上次提交：message 为空 = 保留原提交信息（--no-edit）
export const amend = (repo: string, message?: string) =>
  invoke<void>("git_amend", { repo, message: message ?? null });
// 撤销最近一次提交（reset --soft HEAD~1，改动回到暂存区）
export const undoCommit = (repo: string) =>
  invoke<void>("git_undo_commit", { repo });

// stash 记录（index 对应 stash@{N}）
export interface StashEntry {
  index: number;
  hash: string;
  date: string; // 相对日期
  subject: string; // WIP on <分支>: … / On <分支>: 备注
}
export const stashList = (repo: string) =>
  invoke<StashEntry[]>("git_stash_list", { repo });
export const stashPush = (
  repo: string,
  message?: string,
  includeUntracked?: boolean,
) =>
  invoke<void>("git_stash_push", {
    repo,
    message: message ?? null,
    includeUntracked: includeUntracked ?? false,
  });
export const stashApply = (repo: string, index: number, pop: boolean) =>
  invoke<void>("git_stash_apply", { repo, index, pop });
export const stashDrop = (repo: string, index: number) =>
  invoke<void>("git_stash_drop", { repo, index });

// 标签（annotated = 附注标签，message 为附注信息；轻量标签 message 为空）
export interface TagEntry {
  name: string;
  annotated: boolean;
  target: string; // 指向的 commit 全 hash
  date: string;
  message: string;
}
export const tagList = (repo: string) =>
  invoke<TagEntry[]>("git_tag_list", { repo });
export const tagCreate = (
  repo: string,
  name: string,
  message?: string,
  target?: string,
) =>
  invoke<void>("git_tag_create", {
    repo,
    name,
    message: message ?? null,
    target: target ?? null,
  });
export const tagDelete = (repo: string, name: string) =>
  invoke<void>("git_tag_delete", { repo, name });
export const tagPush = (repo: string, name: string) =>
  invoke<void>("git_tag_push", { repo, name });
// 推送全部标签（--tags），不改变分支上游
export const tagPushAll = (repo: string) => invoke<void>("git_tag_push_all", { repo });
// 重命名本地标签（新建新名 + 删旧名；远程不会自动跟随）
export const tagRename = (repo: string, oldName: string, newName: string) =>
  invoke<void>("git_tag_rename", { repo, oldName, newName });
// origin 上现有的标签名（ls-remote，网络调用）
export const tagRemoteList = (repo: string) =>
  invoke<string[]>("git_tag_remote_list", { repo });
// 删除 origin 上的同名标签；只删远程，本地保留
export const tagRemoteDelete = (repo: string, name: string) =>
  invoke<void>("git_tag_remote_delete", { repo, name });
// 克隆远程仓库到本地（dest 为完整目标路径，完成后前端 addRepo + 切换打开）
export const clone = (url: string, dest: string) =>
  invoke<void>("git_clone", { url, dest });

// ---- M10 ----

// 路径追加进仓库根 .gitignore（已存在该行则跳过）
export const ignoreAdd = (repo: string, path: string) =>
  invoke<void>("git_ignore_add", { repo, path });
export const cherryPick = (repo: string, hash: string) =>
  invoke<void>("git_cherry_pick", { repo, hash });
// Release Notes 数据：from..to 区间提交清单（from 空 = 全部可达；to 空 = HEAD；from 可为 tag 名）
export interface CommitBrief {
  hash: string;
  author: string;
  date: string;
  subject: string;
}
export const commitsRange = (repo: string, from: string, to?: string) =>
  invoke<CommitBrief[]>("git_commits_range", { repo, from, to: to ?? null });
// HEAD 可达的最近 tag（无 tag 返回空串）
export const latestTag = (repo: string) =>
  invoke<string>("git_latest_tag", { repo });
// 判断路径是否是 git 仓库（拖拽文件夹进窗口打开时校验）
export const checkRepo = (path: string) =>
  invoke<boolean>("git_check_repo", { path });
// 在指定目录 git init（目录还不是仓库，所以只吃 path 不吃 repo）
export const initRepo = (path: string) => invoke<void>("git_init", { path });
export const writeTextFile = (path: string, content: string) =>
  invoke<void>("git_write_file", { path, content });

/** 读取任意路径的文本文件（路径来自系统打开对话框，如导入工作流配置） */
export const readTextFile = (path: string) => invoke<string>("git_read_file", { path });

// ---- M19 ----

// reflog 时间线：selector 是按位置编号的（列表一变就指向别处），回到某一步请用 hash
export interface ReflogEntry {
  hash: string;
  selector: string;
  action: string;
  date: string;
}
export const reflog = (repo: string) =>
  invoke<ReflogEntry[]>("git_reflog", { repo });
// 回到某一步：hard = 工作区一起回去（丢未提交改动），soft = 只挪 HEAD、改动留在暂存区
export const resetTo = (repo: string, hash: string, mode?: "hard" | "soft") =>
  invoke<void>("git_reset_to", { repo, hash, mode: mode ?? null });

// 重置到干净状态：丢弃全部已跟踪改动（工作区 + 暂存）、删掉未跟踪文件，
// 顺带放弃进行中的合并/拣选/撤销/变基。被 .gitignore 忽略的文件不动。
export interface ResetCleanReport {
  /** 被丢弃的已跟踪改动条目数（重命名算一条） */
  discarded: number;
  /** 被删掉的未跟踪条目数（一个文件算一条） */
  removed: number;
  /** 顺手放弃掉的多步操作，没有就是 null */
  aborted: string | null;
  // 因「未提交的 .gitignore 是忽略规则的来源」而被主动保留的数量
  kept_ignores: number;
  /** 重置后仍然存在的条目数（嵌套仓库、超长路径、锁文件等），>0 说明没完全清干净 */
  leftover: number;
  note: string | null;
}
export const resetClean = (repo: string) =>
  invoke<ResetCleanReport>("git_reset_clean", { repo });

// 进行中的多步操作：operation 为空串表示没有；conflicts 是仍未解决的冲突文件
export interface OpState {
  operation: string;
  /** 给人看的名字：am 与 rebase 底层同为 rebase-apply，不能混着说 */
  display: string;
  conflicts: string[];
}
export const opState = (repo: string) =>
  invoke<OpState>("git_op_state", { repo });
// 继续完成 merge / cherry-pick / revert（冲突全部标记为已解决之后才有意义）
export const opContinue = (repo: string) =>
  invoke<void>("git_op_continue", { repo });
// 把最近 count 个提交压成一条（soft reset + commit；interactive rebase 的有界替代品）
export const squashRecent = (repo: string, count: number, message: string) =>
  invoke<void>("git_squash_recent", { repo, count, message });
// 把 base 之上的连续提交压成一条：base 是这批提交的父提交（soft reset 的目标）
export const squashRange = (repo: string, baseHash: string, message: string) =>
  invoke<void>("git_squash_range", { repo, baseHash, message });

// 工作树（worktree）：只读列表。字段与 git.rs 的 WorktreeEntry 一一对应。
// 第一期只有 list —— 新建/移除/prune 见 docs/design/DESIGN-WORKTREE.md 的 S3，尚未实现。
export interface WorktreeEntry {
  /** 工作树目录绝对路径（git 原样输出，Windows 上是正斜杠） */
  path: string;
  /** 该工作树 HEAD 的 40 位 hash；空仓库为全 0 */
  head: string;
  /** 分支短名；空串 = 不在任何分支上（detached 或 unborn） */
  branch: string;
  detached: boolean;
  locked: boolean;
  /** 锁定原因；空串 = 无 */
  lock_reason: string;
  /** git 认为记录已失效（目录被外部删掉等），可 prune */
  prunable: boolean;
  prunable_reason: string;
  /** 主工作树（原始 clone 目录），git 保证是第一条 */
  is_main: boolean;
  /** 目录当前实际不存在 */
  missing: boolean;
}

/** 列出仓库的全部工作树。「分支被哪个目录占用」只有这条命令能回答 */
export const worktreeList = (repo: string) =>
  invoke<WorktreeEntry[]>("git_worktree_list", { repo });

/** 新建工作树。
 *  create=true 用 -b 新建分支（base 为起点，空 = HEAD）；detach=true 不检出任何分支；
 *  两者都不选时：branch 非空则检出该分支，为空则由 git 按目录名推断。 */
export const worktreeAdd = (p: {
  repo: string;
  path: string;
  branch: string;
  create: boolean;
  base: string;
  detach: boolean;
}) => invoke<void>("git_worktree_add", p);

/** 移除工作树。只能移除 git 已登记、且不是主工作树 / 当前目录的那个。 */
export const worktreeRemove = (repo: string, path: string, force: boolean) =>
  invoke<void>("git_worktree_remove", { repo, path, force });

/** 清理已被外部删除的工作树残留记录 */
export const worktreePrune = (repo: string) =>
  invoke<void>("git_worktree_prune", { repo });

// 子模块（只读）：一次命令返回全部子模块及状态，不提供 update / sync 等写操作。
// 字段与 git.rs 的 SubmoduleEntry 一一对应。
export interface SubmoduleEntry {
  /** 相对仓库根的路径（git 原样输出，正斜杠；可能含空格） */
  path: string;
  /** 当前检出的提交；未初始化时是父仓库记录的值 */
  head: string;
  /** 父仓库索引记录的 gitlink；取不到时为空串 */
  recorded: string;
  /** uninitialized / clean / drift / dirty / conflict / missing */
  status: string;
  /** 0 = 顶层；路径里的斜杠数即嵌套层级 */
  depth: number;
}

/** 列出仓库的全部子模块（含嵌套）及其只读状态 */
export const submoduleList = (repo: string) =>
  invoke<SubmoduleEntry[]>("git_submodule_list", { repo });
