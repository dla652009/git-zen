// 错误翻译自检（node --experimental-strip-types src/lib/errors.test.ts）
// 规则是「谁先命中谁说了算」，所以顺序本身就是契约：这里钉的是几个踩过的顺序坑。
import {
  humanize,
  humanizeMsg,
  needsRemoteConfig,
  redactUrlCredentials,
  stripUrlCredentials,
} from "./errors.ts";

// 没配 origin 时 git 会连打两行，第二行更像「认证失败」——必须让「没有配置远程」先命中
const noRemote = `fatal: 'origin' does not appear to be a git repository
fatal: Could not read from remote repository.

Please make sure you have the correct access rights and the repository exists.`;
assert(humanize(noRemote).msg.includes("没有配置 origin"), "没配远程不能被说成认证失败");
assert(humanize(noRemote).msg.includes("设置 › 远程"), "没配远程要指向设置里的远程页");
assert(needsRemoteConfig(noRemote), "缺 origin 应可直接去设置");
assert(
  !needsRemoteConfig("fatal: Authentication failed for 'https://example.com/r.git'"),
  "认证失败不能误判成地址问题",
);
assert(
  !needsRemoteConfig("fatal: unable to access: Failed to connect to example.com port 443"),
  "网络问题不能误判成地址问题",
);
// SSH 的 permission denied 与 could not read 同时出现：具体认证文案必须排在通用规则前
assert(
  humanize("git@example.com: Permission denied (publickey).\nfatal: Could not read from remote repository.").msg.includes(
    "认证失败",
  ),
  "SSH 认证失败不能被说成地址问题",
);
assert(
  needsRemoteConfig(
    "fatal: repository 'https://example.com/nope.git/' not found",
    "https://example.com/nope.git",
  ),
  "仓库不存在且失败地址就是 origin 时属于地址问题",
);
// 非 origin 远程出错：不能引导用户去改 origin（设置页只能改 origin）
const upstreamDown = `fatal: 'upstream' does not appear to be a git repository
fatal: Could not read from remote repository.`;
assert(!needsRemoteConfig(upstreamDown, ""), "upstream 不可用不能提供「配置 origin」");
assert(!humanize(upstreamDown).msg.includes("没有配置 origin"), "upstream 不能误诊成没配 origin");
assert(humanize(upstreamDown).msg.includes("upstream"), "人话要指出是哪个远程");
assert(
  !needsRemoteConfig(
    "fatal: repository 'https://example.com/other.git/' not found",
    "https://example.com/mine.git",
  ),
  "失败地址不是 origin 时不引导改 origin",
);
assert(
  needsRemoteConfig(
    "fatal: repository 'https://example.com/other.git/' not found",
    "https://example.com/other.git",
  ),
  "失败地址就是 origin 时仍可去设置",
);
assert(
  !humanize("fatal: repository 'https://example.com/other.git/' not found").msg.includes(
    "设置 › 远程",
  ),
  "通用地址错误不再提设置里的 origin",
);
assert(
  needsRemoteConfig(
    "fatal: 'C:/gone/origin.git' does not appear to be a git repository",
    "C:/gone/origin.git",
  ),
  "本地路径 origin 不可用也应能去设置",
);
assert(
  !needsRemoteConfig(
    "fatal: 'C:/gone/upstream.git' does not appear to be a git repository",
    "C:/gone/origin.git",
  ),
  "本地路径的其他远程不能误判成 origin",
);
assert(
  humanize("fatal: No configured push destination.").msg.includes("推送目标"),
  "没有推送目标要给出目标/上游两条路",
);

// 远程分支已被别人删掉 / 本地分支名写错：都要是人话，不能漏成英文原文
assert(humanize("error: unable to delete 'x': remote ref does not exist").msg.includes("远程没有这个分支"), "remote ref");
assert(humanize("error: branch 'feat/x' not found.").msg.includes("分支不存在"), "branch not found");
assert(
  humanize("error: pathspec 'feat/x' did not match any file(s) known to git").msg.includes("不存在"),
  "pathspec",
);

// 删当前分支：git 2.56 的真实文案是「cannot delete branch ... used by worktree」——
// 「不能删除这个分支」必须排在「未合并」与「worktree 占用」之前，否则用户看到的是别的建议
assert(
  humanize("error: cannot delete branch 'main' used by worktree at 'C:/repo'").msg.includes(
    "不能删除这个分支",
  ),
  "删当前分支的真实文案",
);
assert(humanize("error: The branch 'feat/x' is not fully merged.").msg.includes("尚未合并"), "not fully merged");
assert(humanize("error: Cannot delete branch 'x' checked out at 'D:/a'").msg.includes("不能删除这个分支"), "旧文案也命中");

// 分支名本身可能叫 conflict 或含 403：「分支不存在」必须先于「冲突」「认证失败」命中
assert(humanize("error: branch 'conflict' not found").msg.includes("分支不存在"), "分支名含 conflict");
assert(humanize("error: branch 'x403y' not found").msg.includes("分支不存在"), "分支名含 403");

// Windows 保留设备名：git 读不出来必然 ENOENT，必须给能照着做的提示而不是原始 stderr。
// 真实报错形如：
//   error: open("CON"): No such file or directory
//   error: unable to index file 'CON'
//   fatal: adding files failed
const reserved = humanize(
  `error: open("CON"): No such file or directory
error: unable to index file 'CON'
fatal: adding files failed`,
);
assert(reserved.msg.includes("保留设备名"), "Windows 保留名给出人话解释");
assert(reserved.detail?.includes("unable to index file"), "保留原始 stderr");
// 带扩展名同样是保留名（CON.txt 在 Win32 层一样被重定向到设备）
assert(humanize(`error: open("src/CON.txt"): No such file or directory`).msg.includes("保留设备名"), "CON.txt 也命中");
assert(humanize(`error: open("NUL"): No such file or directory`).msg.includes("保留设备名"), "NUL 命中");
// 其它原因导致的 index 失败不能被误判成保留名
assert(humanize("error: unable to index file 'a.txt'").msg.includes("保留设备名") === false, "普通 index 失败不误判");

// 兜底：不认识的原样给出，并剥掉 Error: 前缀（组件里 String(new Error(...)) 很常见）
assert(humanizeMsg(new Error("磁盘已满")) === "磁盘已满", "剥 Error: 前缀");
assert(humanize("some unknown git failure").msg === "some unknown git failure", "未知错误原文");
assert(humanize("nothing to commit, working tree clean").detail === "nothing to commit, working tree clean", "命中时保留原始 stderr");

// ---- 工作树：切分支 vs 删分支必须给不同的话 ----
// 同一句 "already used by worktree"，删分支时说「先切到别处再删」是对的；
// 切分支时这么说就是误导 —— 用户要做的恰恰是切过去。所以具体规则排在泛匹配前面。
const switched = humanize(
  "fatal: 'f2' is already used by worktree at 'C:/work/myproj-fix'",
).msg;
assert(switched.includes("已在"), "切分支场景要说明已被检出");
assert(switched.includes("C:/work/myproj-fix"), "要把占用目录原样写进人话里（$1 插值）");
assert(!switched.includes("先切到别的分支再删"), "切分支不能沿用删分支的文案");

// 删分支那条泛匹配还要能兜住没有路径的形态（老版本 git 只给一句话）
const deleted = humanize("error: Cannot delete branch 'x' checked out at 'C:/w'").msg;
assert(deleted.includes("不能删除这个分支"), "删分支仍走自己的文案");

// 非空目录：git 的原话是 "already exists and is not an empty directory"
assert(
  humanize("fatal: 'C:/x' already exists and is not an empty directory").msg.includes("非空"),
  "非空目录要明确说是「非空」",
);
// 但泛化的 "already exists" 不能硬翻成「目录已存在」—— tag / branch / stash 都会这么说
assert(
  humanize("fatal: tag 'v1' already exists").msg.includes("already exists"),
  "tag 的 already exists 不该被说成目录问题",
);
assert(humanize("fatal: 'C:/x' is a main working tree").msg.includes("主工作目录"), "主工作树不能删");
assert(
  humanize("fatal: 'C:/x' contains modified or untracked files, use --force to delete it").msg.includes(
    "未提交的改动",
  ),
  "有未提交改动要提示可强制移除",
);
assert(humanize("fatal: 'C:/x' is not a working tree").msg.includes("不是已登记的工作树"), "非工作树");

// 错误框与 detail 都不能回显 URL 里的账号/令牌；scp 的 git@host:path 不是凭据，不能改
const token = "s3cr3t-token";
const secret = `fatal: unable to access 'https://alice:${token}@example.com/o/r.git/': 403`;
assert(!humanize(secret).msg.includes(token), "人话里不能出现令牌");
assert(!humanize(secret).detail?.includes(token), "原始 stderr 也要抹掉令牌");
assert(redactUrlCredentials(secret).includes("***@example.com"), "保留主机便于定位");
assert(
  redactUrlCredentials("see https://u:p@a.com/x and http://t@b.com/y") ===
    "see https://***@a.com/x and http://***@b.com/y",
  "文本中的多个 URL 都要抹",
);
assert(stripUrlCredentials("https://u:p@example.com/o/r.git") === "https://example.com/o/r.git", "生成网页链接时去掉 userinfo");
assert(stripUrlCredentials("git@github.com:o/r.git") === "git@github.com:o/r.git", "scp 写法保持不变");

console.log("errors tests passed");

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(`errors 自检失败: ${msg}`);
}
