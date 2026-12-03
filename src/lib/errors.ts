// git stderr -> 人话。放在 lib 里而不是 App.vue 内，是因为组件内联的错误提示
// （AI 生成、diff 加载、文件历史、stash 列表……）同样需要它——过去那些地方直出英文原文，
// 用户会看到 `fatal: not a git repository`。匹配不到就原文展示，并在 detail 里保留原始 stderr。
/** 去掉 URL 里的 userinfo（user:token@），保留协议、主机与路径；scp 写法（git@host:path）不受影响。 */
export function stripUrlCredentials(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@?#\s]*@/i, "$1");
}

/** 把任意文本里 URL 的 userinfo 换成 ***，用于错误提示与原样 stderr 展示。 */
export function redactUrlCredentials(text: string): string {
  return text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@?#\s]+@/gi, "$1***@");
}

/** 比较远程地址时忽略 userinfo、尾斜杠、.git 后缀与大小写。 */
function comparableRemote(url: string): string {
  return stripUrlCredentials(url.trim())
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "")
    .toLowerCase();
}

// ---- 仓库 hook（husky / lint-staged / eslint …）拦下提交 ----
// git 把 pre-commit hook 的输出全部重定向进自己的 stderr（实测 2.56），所以 hook 失败的
// 文本里常见的字段恰好是泛匹配的靶子：一个叫 `conflict.ts` 的文件、`✖ 403 problems
// (403 errors…)` 的汇总。光看「出现过 conflict / 403」就下结论，会把「hook 没过」说成
// 「产生合并冲突」或「认证失败」。识别分三步，且都必须**真有失败标记**：
// lint-staged 全通过时也会打 `✔ Preparing lint-staged...` 进度行，那不是错误。
/** hook 署名：husky、git 的 hook 名、.husky 目录 */
const HOOK_SIGN = /\bhusky\b|\b(?:pre-commit|prepare-commit-msg|commit-msg|pre-push|pre-rebase|post-commit)\b|\.husky[\\/]/i;
/** hook 失败标记：husky 的 "... failed (code 1)" / git 的 "hook exited with code 1" / "declined" */
const HOOK_FAIL = /\bhusky\b[^\n]*\b(?:failed|error)\b|hook[^\n]*\b(?:exited with code|failed|declined)\b|script failed \(code \d+\)/i;
/** lint 工具署名 */
const LINT_TOOL =
  /\b(?:eslint|prettier|stylelint|oxlint|biome|tsc|vue-tsc|lint-staged|ruff|flake8|pylint|golangci-lint|ktlint|checkstyle|rubocop)\b/i;
/**
 * 一眼就能认出是 lint 汇总的强标记：`✖` / `✗` / `[FAILED]` / `✖ 403 problems (403 errors…)`
 * / `found 2 errors`。这些形状 git 自己不会打印，可以不看工具署名直接认定。
 */
const LINT_FAIL_STRONG = /✖|✗|\[FAILED\]|\b\d+\s+problems?\s*\(|\bfound \d+ errors?\b/;
/** 弱标记：eslint 单条规则的 `error␣␣<rule>` 行 —— 长得太普通，必须同时认得出工具/hook 才算。 */
const LINT_FAIL_WEAK = /^\s*error\s{2,}\S/im;

/**
 * 这次失败是否由仓库 hook 造成，以及能不能明确归到 lint。
 * 返回 null 表示「看不出来」——调用方要交给后面的 git 原生规则，别硬认。
 */
export function hookFailureKind(s: string): "lint" | "hook" | null {
  // 只有进度行（✔ / [STARTED] / [COMPLETED]）时三条都不成立：那是 hook 跑通了，
  // 真正失败的是其后的 git（例如工作区干净 → nothing to commit）。
  if (LINT_FAIL_STRONG.test(s)) return "lint";
  if ((LINT_TOOL.test(s) || HOOK_SIGN.test(s)) && LINT_FAIL_WEAK.test(s)) return "lint";
  if (HOOK_FAIL.test(s) && HOOK_SIGN.test(s)) return "hook";
  return null;
}

/**
 * 推送失败是否可以直接去「设置 › 远程」解决。
 * 只有错误明确指向 origin（或完全没有推送目标）时才引导改 origin；
 * 非 origin 远程出错时改 origin 只会把用户带偏。
 */
export function needsRemoteConfig(raw: unknown, originUrl = ""): boolean {
  const s = redactUrlCredentials(String(raw).replace(/^Error: /, ""));
  if (/authentication|permission denied|could not read Username|terminal prompts disabled|returned error:?\s*403/i.test(s)) {
    return false;
  }
  const origin = comparableRemote(originUrl);
  // `'origin' does not appear...`；其他远程名（如 upstream）不归「设置 origin」管。
  // 本地路径远程报错时引号里是路径而不是名字，路径等于 origin 才算 origin 的问题。
  const named = s.match(/['"]([^'"]+)['"] does not appear to be a git repository/i);
  if (named) {
    const failed = named[1];
    return failed.toLowerCase() === "origin"
      || (!!origin && comparableRemote(failed) === origin);
  }
  // 完全没有推送目标时，配置 origin 是应用内唯一能提供的出口
  if (/No configured push destination/i.test(s)) return !origin;
  // 地址型报错：只有失败地址就是 origin 时，改 origin 才有意义
  const repo = s.match(/repository ['"]([^'"]+)['"] (?:does not exist|not found)/i);
  if (repo) return !!origin && comparableRemote(repo[1]) === origin;
  return false;
}

export function humanize(raw: unknown): { msg: string; detail?: string } {
  // 剥掉 `String(new Error("x"))` 带出来的 "Error: " 前缀——兜底分支直接展示 msg，
  // 不剥的话用户会看到「Error: 磁盘已满」。命中规则时 detail 仍保留原始 stderr。
  // 同时抹掉 URL 里的账号/令牌：错误框与日志都不该回显凭据。
  const s = redactUrlCredentials(String(raw).replace(/^Error: /, ""));
  // hook 日志可能包含文件名或错误计数，应先于 Git 原生错误的关键词匹配。
  const hookFailure = hookFailureKind(s);
  if (hookFailure) {
    const operation = /^error: failed to push some refs\b/im.test(s) ? "推送" : "提交";
    const check = hookFailure === "lint" ? "代码检查（lint）" : "检查";
    return { msg: `${operation}被仓库的${check}拦下，请按下方日志修复后重试`, detail: s };
  }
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
    // 第三种真实写法是 `nothing added to commit but untracked files present`（暂存区空、只有
    // 未跟踪文件）。hook 跑通后 git 自己失败时正是它 —— 不认这句就会把 hook 的进度行当成错误。
    [/nothing (?:added )?to commit/i, "没有可提交的内容：先暂存文件"],
    [/cherry-pick is now empty|previous cherry-pick/i, "该提交的改动已在当前分支上（空拣选），无需重复 cherry-pick"],
    [/already exists and is not an empty directory/i, "目标目录已存在且非空：换一个目录名或位置"],
    // 「没有配置 origin」时 git 会连打两行：does not appear to be a git repository + could not read
    // from remote repository。必须让前者先命中，否则会把「没配 origin」误诊成认证问题。
    // 只有点名 origin 才指向设置里的 origin 页；其他远程（upstream 等）给出终端改法。
    [
      /['"]origin['"] does not appear to be a git repository/i,
      "远程不可用：还没有配置 origin。打开「设置 › 远程」填入仓库地址，保存后重新点推送",
    ],
    [
      /No configured push destination/i,
      "没有配置推送目标：确认 origin 地址，或给当前分支设置上游（git push -u <远程> <分支>）",
    ],
    [
      /['"]([^'"]+)['"] does not appear to be a git repository/i,
      "远程 $1 不可用：检查该远程的地址与访问权限（可在终端用 git remote set-url $1 <地址> 修改）",
    ],
    // 分支不存在必须排在「认证失败」与「冲突」之前：分支名本身可能叫 conflict 或含 403
    [/branch .* not found/i, "分支不存在：检查名字拼写（大小写也要一致）"],
    // 认证类要排在通用的 could not read 之前：SSH 的 Permission denied 同时带两行，
    // 先命中具体规则才能告诉用户「地址可能没问题，去查凭据」
    [/authentication|permission denied|could not read Username|403/i, "认证失败：地址可能没问题，检查系统 Git 凭据（credential helper / SSH key）"],
    [/could not read from remote repository/i, "无法读取远程仓库：检查该远程的地址、权限与系统 Git 凭据（credential helper / SSH key）"],
    [/repository .* (?:does not exist|not found)/i, "仓库不存在或地址不可用：检查该远程的地址拼写与访问权限"],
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
