// git stderr -> 人话。放在 lib 里而不是 App.vue 内，是因为组件内联的错误提示
// （AI 生成、diff 加载、文件历史、stash 列表……）同样需要它——过去那些地方直出英文原文，
// 用户会看到 `fatal: not a git repository`。匹配不到就原文展示，并在 detail 里保留原始 stderr。
export function humanize(raw: unknown): { msg: string; detail?: string } {
  // 剥掉 `String(new Error("x"))` 带出来的 "Error: " 前缀——兜底分支直接展示 msg，
  // 不剥的话用户会看到「Error: 磁盘已满」。命中规则时 detail 仍保留原始 stderr。
  const s = String(raw).replace(/^Error: /, "");
  // 第三个元素是可选的附加谓词：有些规则要「两个条件同时成立」才成立（比如
  // 「读文件失败」+「坏的是 Windows 保留名」），用一条正则写会又长又易错。
  const rules: [RegExp, string, ((s: string) => boolean)?][] = [
    [/has no upstream|no tracking information/i, "当前分支没有上游，先在终端执行一次：git push -u origin <分支名>"],
    // 只说「先 Pull 再 Push」会把人引去把远程旧提交合回来、造出多余的合并提交；
    // amend / 撤销提交之后本来就该用 force-with-lease 覆盖自己那一条，两条路都给出来
    [
      /rejected.*fetch first|non-fast-forward/i,
      "推送被拒：远程有本地没有的提交。若这些提交是别人推的，先 Pull 合并再 Push；若只是你刚 amend / 撤销提交改写了历史，用顶部 ↑N 里的「强制推送（--force-with-lease）」",
    ],
    [/nothing to commit/i, "没有可提交的内容：先暂存文件"],
    [/cherry-pick is now empty|previous cherry-pick/i, "该提交的改动已在当前分支上（空拣选），无需重复 cherry-pick"],
    [/already exists and is not an empty directory/i, "目标目录已存在且非空：换一个目录名或位置"],
    // 「没有配置远程」时 git 会连打两行：does not appear to be a git repository + could not read
    // from remote repository。必须让前者先命中，否则会把「没配 origin」误诊成认证问题
    [/does not appear to be a git repository|No configured push destination/i, "远程不可用：没有配置 origin（先在终端 git remote add origin <url>）或地址失效"],
    [/could not read from remote repository/i, "无法读取远程仓库：URL 错误、无权访问或认证失败"],
    [/repository .* does not exist/i, "仓库不存在：检查 URL 拼写与访问权限"],
    // 分支不存在必须排在「认证失败」与「冲突」之前：分支名本身可能叫 conflict 或含 403
    [/branch .* not found/i, "分支不存在：检查名字拼写（大小写也要一致）"],
    [/authentication|permission denied|could not read Username|403/i, "认证失败：请检查系统 git 凭据（credential helper / ssh key）"],
    [/not a git repository/i, "所选目录不是 Git 仓库"],
    [/does not have any commits yet/i, "空仓库：还没有任何提交"],
    [/conflict/i, "产生合并冲突：在左侧解决冲突文件后暂存并提交，或用「放弃合并」退出"],
    [/failed to connect|connection timed out|could not resolve host/i, "网络不通：无法连接远程仓库"],
    [/remote ref does not exist/i, "远程没有这个分支：可能已被别人删除，或名字拼写有误"],
    [/pathspec .* did not match/i, "目标分支或文件不存在：可能已被删除，或名字拼写有误"],
    [
      /cannot delete branch/i,
      "不能删除这个分支：若是当前分支，先切到别的分支再删；若被另一个工作树检出，就到那个工作树里处理",
    ],
    [/not fully merged/i, "该分支尚未合并：强删会丢掉上面的提交，确认后到终端用 -D"],
    // ---- 工作树相关：必须排在下面那条泛匹配之前 ----
    // 泛匹配的文案是给「删分支」写的（先切到别的分支再删）；切分支时看到这句会误导，
    // 因为用户想做的恰恰是「切过去」。这里先按具体场景给准话。
    [
      /is already used by worktree at '?([^'\n]+)'?/i,
      "这个分支已在 $1 检出：切到那个目录即可，同一个分支不能同时在两个目录里检出",
    ],
    // 注意：这里**不**匹配泛化的 "already exists" —— git 的 tag / branch / stash 都会说
    // 「already exists」，映射成「目录已存在」就是错的。目标目录的非空判断在 Rust 侧
    // （`check_worktree_target`）提前做过，正常情况下根本走不到 git 那一步。
    [/is a main working tree/i, "这是主工作目录，不能这样移除 —— 它就是这个仓库本身"],
    [
      /contains modified or untracked files/i,
      "这个工作目录里有未提交的改动：确认丢弃后可以强制移除",
    ],
    [/is not a working tree/i, "这个目录不是已登记的工作树，移除之前先确认路径"],
    [/used (as|by) worktree/i, "这个分支正被某个工作树占用，先切到别的分支再删"],
    [
      /empty string is not a valid pathspec/i,
      "分支名为空：仓库可能处于游离 HEAD（不在任何分支上），先切到一个分支再重试",
    ],
    [
      /not currently on a branch/i,
      "仓库处于游离 HEAD（不在任何分支上），没有分支可推送：先切到一个分支",
    ],
    // Windows 保留设备名（CON / PRN / AUX / NUL / COM1-9 / LPT1-9，含带扩展名的 CON.txt）：
    // 这类文件在资源管理器里看得见，但任何程序都打不开（在 Win32 层被重定向到设备），
    // 于是 git 读它必然 ENOENT。这不是 git 的 bug，也不是本应用的问题，只能改名或删除。
    //
    // 规则表是「正则 → 文案」的一对一形式，两个条件同时成立很难用一条正则表达清楚；
    // 所以这里用两个前后脚的正则拼接：先匹配「读不了文件」，再在同一个字符串里
    // 找「保留名处在路径末段」（前面是行首/引号/斜杠/反斜杠，后面是引号/斜杠/空白/行尾）。
    [
      /(?:unable to index file|No such file or directory)/i,
      "这个文件名是 Windows 的保留设备名（CON / PRN / AUX / NUL / COM1-9 / LPT1-9），Git 无法读取和暂存。请在资源管理器里把它改名（例如 CON.txt → con-data.txt），或直接删除",
      (s) =>
        /(?:^|[\\/"'])(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.[^\\/"'\s]*)?(?:[\\/"'\s]|$)/i.test(s),
    ],
  ];
  const hit = rules.find(([re, , also]) => re.test(s) && (!also || also(s)));
  if (!hit) return { msg: s };
  // 文案里可以写 $1..$9 引用正则捕获组。有些话必须带上「是哪个分支 / 哪个目录」才有用
  // （「已在 <路径> 检出」），否则用户还得回原始 stderr 里自己找。
  const msg = hit[1].includes("$")
    ? hit[1].replace(/\$(\d)/g, (_all, d: string) => s.match(hit[0])?.[Number(d)] ?? "")
    : hit[1];
  return { msg, detail: s };
}

/** 组件内联错误提示用的一行版：拿到人话，不关心原始 stderr */
export function humanizeMsg(raw: unknown): string {
  return humanize(raw).msg;
}
