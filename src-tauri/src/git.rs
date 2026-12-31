use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::process::{Command, Output, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

/// 本地命令超时。git 在认证挂起、网络黑洞、或等一个不存在的锁时会**永远不退出**，
/// 而调用方是 spawn_blocking 线程——被占住就再也回不来，前端的加载遮罩永远不消失。
/// 120 秒足够任何正常本地操作（大仓库的 status/blame 也就几秒）。
const TIMEOUT_LOCAL: Duration = Duration::from_secs(120);
/// 网络命令（clone/fetch/pull/push/ls-remote）给足传输时间，只用来兜住「永久挂起」。
/// 取 10 分钟：克隆大仓库可能真的要几分钟，但卡死时用户最多等 10 分钟而不是无限。
const TIMEOUT_NETWORK: Duration = Duration::from_secs(600);

/// 判断是否网络类命令（决定用哪个超时）。只看 args 里有没有网络子命令——
/// 万一某个分支正好叫 `push` 而命令其实是 `checkout push`，也只会让超时从 120s 变成
/// 600s，无害；所以不必精确解析 `-c alias.x=x` 这类前置参数。
fn is_network(args: &[&str]) -> bool {
    args.iter()
        .any(|a| matches!(*a, "clone" | "fetch" | "pull" | "push" | "ls-remote"))
}

/// 读线程发回的消息：`Some(bytes)` 是数据块，`None` 是「这个管道读到 EOF 了」。
/// 用 EOF 标记而不是靠消息个数推断，是因为孙进程可能让管道永不 EOF。
type PipeMsg = (bool, Option<Vec<u8>>);

/// 把管道**边读边发**，而不是读完了再发一次。
/// 读完了再发要求 read_to_end 返回，而它只在 EOF 时返回——若孙进程持着管道写端，
/// 这批输出就永远送不回来（成功后静默丢失 diff）。边读边发则总能拿到已产生的部分。
/// 泛型是因为 `ChildStdout` 与 `ChildStderr` 是不同类型，但都实现 `Read`。
fn spawn_reader<R: Read + Send + 'static>(
    mut p: R,
    is_err: bool,
    tx: mpsc::Sender<PipeMsg>,
) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        loop {
            match p.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if tx.send((is_err, Some(buf[..n].to_vec()))).is_err() {
                        return; // 接收端已放弃等待
                    }
                }
                Err(_) => break,
            }
        }
        let _ = tx.send((is_err, None));
    })
}

/// 带超时的 `Command::output()`。
///
/// 为什么不用 std 的 `output()`：它没有超时，会一直阻塞到进程退出。
/// 为什么不用 wait-timeout crate：它只解决 `wait` 的超时，管道还是得自己并发读，
/// 省不了几行，却要多一个依赖（这个项目刻意保持轻）。
///
/// 关键点：**两个管道必须并发读**。等进程退出再读，输出一旦超过管道缓冲区（约 64KB）
/// 子进程就会阻塞在写、我们阻塞在读 → 死锁。std 的 `output()` 内部也是这么做的，
/// 这里只是补上超时。
fn output_with_timeout(cmd: Command, limit: Duration) -> Result<Output, String> {
    output_with_timeout_stdin(cmd, limit, None)
}

/// 同 `output_with_timeout`，但可向子进程 stdin 写入一段字节。
/// 写入放在独立线程：补丁可能有几 MB，`git apply` 边读边处理时若主线程先写满管道再等输出，
/// 两边就会互相阻塞。写失败（超时 kill 后管道关闭）直接忽略。
fn output_with_timeout_stdin(
    mut cmd: Command,
    limit: Duration,
    input: Option<Vec<u8>>,
) -> Result<Output, String> {
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    if input.is_some() {
        cmd.stdin(Stdio::piped());
    }
    let mut child = cmd.spawn().map_err(|e| format!("无法启动 git: {e}"))?;
    if let Some(data) = input {
        if let Some(mut si) = child.stdin.take() {
            std::thread::spawn(move || {
                let _ = si.write_all(&data);
            });
        }
    }

    // 读线程把结果送回主线程，而不是靠 join() 等待。
    // 原因：kill 只杀得掉直接子进程。git 常派生孙进程（git-remote-https / ssh /
    // 凭据助手），孙进程继承了管道写端，join() 会一直阻塞到它自己退出——超时形同虚设。
    // 用 recv_timeout 限时收集，超时就放弃这些字节。
    // 消息带 is_err 标记，不能靠到达顺序区分（两个读线程是竞速的）。
    let (tx, rx) = mpsc::channel();
    let _h_out = child.stdout.take().map(|p| spawn_reader(p, false, tx.clone()));
    let _h_err = child.stderr.take().map(|p| spawn_reader(p, true, tx.clone()));
    // 没接管到的管道视作已 EOF，否则会白等到超时
    let (mut out_eof, mut err_eof) = (_h_out.is_none(), _h_err.is_none());
    drop(tx);

    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break Some(s),
            Ok(None) => {
                if start.elapsed() >= limit {
                    // 先杀再 wait 回收，避免留下僵尸进程
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => return Err(format!("等待 git 退出失败: {e}")),
        }
    };

    // 进程已退出，正常情况下管道立刻 EOF；给 2 秒总预算收尾，之后不再等
    // （孙进程可能仍持有管道写端，见上）。超时被 kill 的分支本来就要报错，丢字节无妨。
    // 两个 EOF 标记都收到才提前结束；只收到一个也要把另一个的数据收完。
    let deadline = Instant::now() + Duration::from_secs(2);
    let (mut stdout, mut stderr) = (Vec::new(), Vec::new());
    while !(out_eof && err_eof) {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            break;
        }
        match rx.recv_timeout(left) {
            Ok((true, Some(buf))) => stderr.extend_from_slice(&buf),
            Ok((false, Some(buf))) => stdout.extend_from_slice(&buf),
            Ok((true, None)) => err_eof = true,
            Ok((false, None)) => out_eof = true,
            Err(_) => break,
        }
    }

    let Some(status) = status else {
        return Err(format!(
            "git 操作超时（{} 秒未完成），已终止。可能是网络不通、凭据卡住或仓库被锁。",
            limit.as_secs()
        ));
    };
    Ok(Output { status, stdout, stderr })
}

/// 统一的 git 子进程构造：路径不转义、快速失败、Windows 不弹黑框。
/// 返回 String 的 run 与需要原始字节的 diff/apply 共用同一份环境设置。
fn git_command(repo: &str, args: &[&str]) -> Command {
    let mut cmd = Command::new("git");
    cmd.current_dir(repo)
        // 中文等非 ASCII 路径不转成八进制转义，否则展示和回传 pathspec 都会坏
        .args(["-c", "core.quotepath=false"])
        .args(args)
        // fail fast instead of hanging on credential prompt; system credential helper still works
        .env("GIT_TERMINAL_PROMPT", "0");

    // GUI 应用（windows_subsystem="windows"）里 spawn 控制台程序会弹黑框，
    // 打包后尤其明显（dev 模式父进程在终端里看不出）。必须禁止创建控制台窗口。
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// 失败时的诊断文本。commit 无内容、merge 冲突这类诊断只写在 stdout，
/// 只取 stderr 会让前端弹空白错误框。
fn output_error(out: &Output) -> String {
    let err = String::from_utf8_lossy(&out.stderr);
    let err = err.trim();
    if !err.is_empty() {
        return err.to_string();
    }
    let sout = String::from_utf8_lossy(&out.stdout);
    let sout = sout.trim();
    if !sout.is_empty() {
        return sout.to_string();
    }
    format!("git 退出码 {}", out.status.code().unwrap_or(-1))
}

/// 失败时的诊断文本（**两个流都保留**），只给 commit / amend 用。
///
/// 为什么这两个命令不能只取 stderr：hook（husky / lint-staged）与 git 自己的结论天然分处
/// 两边。实测 git 2.56 / Windows：
///   - hook 的 stdout 与 stderr 都被 git 重定向进**自己的 stderr**（`stdout_to_stderr = 1`），
///     所以 lint 报告确实在 stderr；
///   - 但 hook 全通过、git 自己失败时（工作区干净 → `nothing to commit`），stderr 里只剩
///     lint-staged 的 `✔` 进度行，结论只在 stdout。
/// 只取 stderr 就会把几行 `✔ Preparing lint-staged...` 当成错误弹给用户。顺序按实际发生
/// 的先后：hook 输出（stderr）在前，git 自己的结论（stdout）在后。
///
/// 刻意不推广到 run()：其他命令的 stderr 往往是进度/警告噪音，拼进来只会让提示变长变糊。
fn output_error_full(out: &Output) -> String {
    let err = String::from_utf8_lossy(&out.stderr);
    let err = err.trim();
    let sout = String::from_utf8_lossy(&out.stdout);
    let sout = sout.trim();
    match (err.is_empty(), sout.is_empty()) {
        (false, false) => format!("{err}\n{sout}"),
        (false, true) => err.to_string(),
        (true, false) => sout.to_string(),
        (true, true) => format!("git 退出码 {}", out.status.code().unwrap_or(-1)),
    }
}

fn run(repo: &str, args: &[&str]) -> Result<String, String> {
    run_with(repo, args, output_error)
}

/// 同 `run`，但失败时保留两个流的诊断（见 `output_error_full`）。
fn run_keep_both(repo: &str, args: &[&str]) -> Result<String, String> {
    run_with(repo, args, output_error_full)
}

fn run_with(
    repo: &str,
    args: &[&str],
    on_fail: fn(&Output) -> String,
) -> Result<String, String> {
    let limit = if is_network(args) { TIMEOUT_NETWORK } else { TIMEOUT_LOCAL };
    let out = output_with_timeout(git_command(repo, args), limit)?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(on_fail(&out))
    }
}

/// 需要**原始字节**的执行（diff → apply）：UTF-8 lossy 会把非 UTF-8 文本文件
/// 的 hunk 内容换成 U+FFFD，再喂给 `git apply` 必然对不上。暂存补丁全程走字节。
fn run_bytes(repo: &str, args: &[&str]) -> Result<Vec<u8>, String> {
    let limit = if is_network(args) { TIMEOUT_NETWORK } else { TIMEOUT_LOCAL };
    let out = output_with_timeout(git_command(repo, args), limit)?;
    if out.status.success() {
        Ok(out.stdout)
    } else {
        Err(output_error(&out))
    }
}

fn run_bytes_stdin(repo: &str, args: &[&str], input: &[u8]) -> Result<Vec<u8>, String> {
    let limit = if is_network(args) { TIMEOUT_NETWORK } else { TIMEOUT_LOCAL };
    let out = output_with_timeout_stdin(git_command(repo, args), limit, Some(input.to_vec()))?;
    if out.status.success() {
        Ok(out.stdout)
    } else {
        Err(output_error(&out))
    }
}

/// 位置参数隔离：用户可控字符串要作为位置参数进 argv 时先过这里。挡掉空串、以 - 开头
/// （会被 git 当成选项）、含 ".."（会被当成范围）、含控制字符/换行。支持 --end-of-options
/// 的命令再叠一层 git 自己的隔离。what = 报错里的字段名（如 "分支名"）
fn check_positional(what: &str, s: &str) -> Result<(), String> {
    if s.is_empty() {
        return Err(format!("{what}不能为空"));
    }
    if s.starts_with('-') {
        return Err(format!("非法的{what}：不能以 - 开头"));
    }
    if s.contains("..") {
        return Err(format!("非法的{what}：不能包含 .."));
    }
    if s.chars().any(char::is_control) {
        return Err(format!("非法的{what}：不能包含控制字符"));
    }
    Ok(())
}

/// 仓库内相对路径校验：挡掉空串、控制字符、绝对路径与 `..` 越级。
///
/// 为什么不复用 check_positional：它按**子串**拒绝 `..`，那对分支名正确（git ref 本就
/// 禁止 `..`），但文件路径里 `a..b.txt` 是合法名字，按子串判会误杀。这里改成按
/// **路径组件**判断。
///
/// 危害实证：`Path::new(repo).join(path)` 在 path 是绝对路径时会**直接丢掉 base**，
/// 而 `../x` 会逃出仓库——`git_discard(untracked=true)` 会 remove_dir_all 掉仓库外的
/// 任意目录，`git_diff_untracked` 会读出仓库外文件内容。日常 `git status` 不会输出
/// 这种路径，所以这是纵深防御而非当前可利用漏洞，但成本极低。
fn check_repo_path(p: &str) -> Result<(), String> {
    if p.trim().is_empty() {
        return Err("路径不能为空".into());
    }
    if p.chars().any(char::is_control) {
        return Err("非法路径：不能包含控制字符".into());
    }
    let path = std::path::Path::new(p);
    // 注意：Windows 下 `/x` 与 `\x` 的 is_absolute() 是 **false**（有 RootDir 但没有盘符），
    // 而 join 会替换掉除盘符外的全部路径 → 照样逃出仓库。所以不能只看 is_absolute()。
    // 逐个组件判：Prefix（盘符/UNC）或 RootDir 出现即非相对路径，ParentDir 出现即越级。
    // 别写成「先 next() 取首组件、再扫其余」——首组件本身就是 `..` 时会漏过去（实测踩过）。
    for c in path.components() {
        match c {
            std::path::Component::Prefix(_) | std::path::Component::RootDir => {
                return Err("非法路径：必须是仓库内的相对路径".into())
            }
            std::path::Component::ParentDir => return Err("非法路径：不能包含 ..".into()),
            _ => {}
        }
    }
    Ok(())
}

/// commit hash 校验。`"".chars().all(..)` 恒为 true —— 原来的写法会放行空串。
///
/// 定级说明（别夸大）：实测把空串作为**真实 argv 元素**传给 show / revert / cherry-pick /
/// log / rev-parse，git **全部 exit=128**（`fatal: ambiguous argument ''` / `bad revision ''`），
/// 并不会静默作用到 HEAD。所以这是健壮性问题（提前给出明确的中文报错，而不是把 git 的
/// ambiguous argument 抛给用户），不是静默改错目标的缺陷。
///
/// 踩坑提醒：用 PowerShell 验证这条会得出**错误结论**——PS 会把空串参数整个吞掉，
/// 于是实际执行的是「不带该参数」，而 `git show` 不带参数默认就是 HEAD（exit=0）。
/// 要测空 argv 必须用 Rust/Node 这类如实传递参数的宿主。
fn check_hex(hash: &str) -> Result<(), String> {
    let h = hash.trim();
    if h.is_empty() || !h.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("非法的 commit hash".into());
    }
    Ok(())
}

// 同步 command 会阻塞 Tauri 主线程，git CLI 一慢整个窗口就无响应。
// 所有命令一律 async + spawn_blocking 扔到线程池，主线程只管 UI。
async fn offload<T, F>(f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    match tauri::async_runtime::spawn_blocking(f).await {
        Ok(r) => r,
        Err(e) => Err(format!("后台任务失败: {e}")),
    }
}

// ---------- status ----------

#[derive(Serialize)]
pub struct StatusFile {
    path: String,
    x: char, // index/staged 状态码
    y: char, // worktree/unstaged 状态码
}

#[derive(Serialize)]
pub struct Status {
    branch: String,
    ahead: u32,
    behind: u32,
    files: Vec<StatusFile>,
}

#[tauri::command]
pub async fn git_status(repo: String) -> Result<Status, String> {
    offload(move || {
        // -uall：未跟踪目录展开成逐个文件（默认会把整个目录折叠成 src/ 导致无法 diff）
        let out = run(&repo, &["status", "--porcelain=v1", "-b", "-uall"])?;
        let mut st = Status {
            branch: String::new(),
            ahead: 0,
            behind: 0,
            files: vec![],
        };
        for line in out.lines() {
            if let Some(rest) = line.strip_prefix("## ") {
                // porcelain 首行实测有四种形态：
                //   `master...origin/master [ahead 1]`  正常有上游
                //   `master`                            有分支但无上游
                //   `No commits yet on master`          空仓库（还没提交）
                //   `HEAD (no branch)`                  游离 HEAD
                // 只按 "..." 切会在后两种形态下把整句描述当成分支名，而 branch 不只是显示——
                // 它会作为 push 的参数（→ `push -u origin "No commits yet on master"`，
                // 实测 exit=128 invalid refspec）和 AI 缓存键，必须剥干净。
                let head = rest.split("...").next().unwrap_or("").trim();
                st.branch = if let Some(b) = head.strip_prefix("No commits yet on ") {
                    b.trim().to_string()
                } else if let Some(b) = head.strip_prefix("Initial commit on ") {
                    b.trim().to_string()
                } else if head == "HEAD (no branch)" {
                    // 游离 HEAD 没有分支名，留空交给前端显示占位符
                    String::new()
                } else {
                    head.to_string()
                };
                if let Some(a) = line.split("ahead ").nth(1) {
                    st.ahead = a
                        .chars()
                        .take_while(|c| c.is_ascii_digit())
                        .collect::<String>()
                        .parse()
                        .unwrap_or(0);
                }
                if let Some(b) = line.split("behind ").nth(1) {
                    st.behind = b
                        .chars()
                        .take_while(|c| c.is_ascii_digit())
                        .collect::<String>()
                        .parse()
                        .unwrap_or(0);
                }
            } else if line.len() >= 3 {
                let mut chars = line.chars();
                let x = chars.next().unwrap_or(' ');
                let y = chars.next().unwrap_or(' ');
                // quotepath=false 后 CJK 不再转义；含特殊字符的路径仍可能带引号，兑底剥掉
                let mut path = line[3..].to_string();
                if path.starts_with('"') && path.ends_with('"') && path.len() > 1 {
                    path = path[1..path.len() - 1].to_string();
                }
                st.files.push(StatusFile { path, x, y });
            }
        }
        Ok(st)
    })
    .await
}

// ---------- log ----------

#[derive(Serialize)]
pub struct LogEntry {
    hash: String,
    parents: Vec<String>,
    subject: String,
    author: String,
    date: String,
    refs: Vec<String>,
}

#[tauri::command]
pub async fn git_log(
    repo: String,
    skip: Option<u32>,
    all: Option<bool>,
    file_path: Option<String>,
) -> Result<Vec<LogEntry>, String> {
    offload(move || {
        let mut args = vec![
            "log".to_string(),
            format!("--skip={}", skip.unwrap_or(0)),
            "--max-count=300".to_string(),
            "--date=relative".to_string(),
            // --pretty 必须在 -- pathspec 之前，否则会被当成第二个路径（--follow 报 exactly one pathspec）
            "--pretty=format:%H%x1f%P%x1f%s%x1f%an%x1f%ad%x1f%D".to_string(),
        ];
        if all.unwrap_or(false) {
            args.push("--all".to_string());
        }
        if let Some(fp) = file_path {
            // --follow 追踪重命名前的历史；与 --all 互斥（文件历史固定当前分支）
            args.push("--follow".to_string());
            args.push("--".to_string());
            args.push(fp);
        }
        let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
        let out = match run(&repo, &arg_refs) {
            Ok(o) => o,
            Err(e) if e.contains("does not have any commits yet") => return Ok(vec![]),
            Err(e) => return Err(e),
        };
        Ok(out
            .lines()
            .filter_map(|l| {
                let f: Vec<&str> = l.split('\x1f').collect();
                (f.len() == 6).then(|| LogEntry {
                    hash: f[0].into(),
                    parents: f[1].split_whitespace().map(String::from).collect(),
                    subject: f[2].into(),
                    author: f[3].into(),
                    date: f[4].into(),
                    refs: f[5]
                        .replace("HEAD -> ", "")
                        .split(", ")
                        .filter(|s| !s.is_empty())
                        .map(String::from)
                        .collect(),
                })
            })
            .collect())
    })
    .await
}

// ---------- branches ----------

#[derive(Serialize)]
pub struct Branch {
    name: String,
    current: bool,
    remote: bool,
    ahead: u32,
    behind: u32,
    upstream: String, // 空 = 远程还没有这个分支
}

// 解析 %(upstream:track) 形如 "[ahead 1]" / "[behind 2, ahead 3]" / "[gone]"
fn parse_track(s: &str) -> (u32, u32) {
    let cleaned = s.replace(['[', ']', ','], " ");
    let toks: Vec<&str> = cleaned.split_whitespace().collect();
    let (mut a, mut b) = (0, 0);
    let mut i = 0;
    while i < toks.len() {
        match toks[i] {
            "ahead" if i + 1 < toks.len() => {
                a = toks[i + 1].parse().unwrap_or(0);
                i += 2;
            }
            "behind" if i + 1 < toks.len() => {
                b = toks[i + 1].parse().unwrap_or(0);
                i += 2;
            }
            _ => i += 1,
        }
    }
    (a, b)
}

#[tauri::command]
pub async fn git_branches(repo: String) -> Result<Vec<Branch>, String> {
    offload(move || {
        let out = run(
            &repo,
            &[
                "branch",
                "--all",
                "--format=%(HEAD)%00%(refname:short)%00%(refname)%00%(upstream:track)%00%(upstream:short)",
            ],
        )?;
        Ok(out
            .lines()
            .filter_map(|l| {
                let f: Vec<&str> = l.split('\u{0}').collect();
                (f.len() == 5).then(|| {
                    let (ahead, behind) = parse_track(f[3]);
                    Branch {
                        current: f[0] == "*",
                        name: f[1].into(),
                        remote: f[2].starts_with("refs/remotes/"),
                        ahead,
                        behind,
                        upstream: f[4].into(),
                    }
                })
            })
            .collect())
    })
    .await
}

/// 解析 `git branch --merged HEAD --format=%(refname:short)` 输出：一行一个本地分支名。
fn parse_merged_branches(out: &str) -> Vec<String> {
    out.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(str::to_string)
        .collect()
}

/// 已合并进当前 HEAD 的本地分支名（批量删除对话框标记「已合并 / 未合并」用）。
#[tauri::command]
pub async fn git_merged_branches(repo: String) -> Result<Vec<String>, String> {
    offload(move || {
        let out = run(&repo, &["branch", "--merged", "HEAD", "--format=%(refname:short)"])?;
        Ok(parse_merged_branches(&out))
    })
    .await
}

// ---------- diff / fetch ----------

#[tauri::command]
pub async fn git_diff(repo: String, paths: Vec<String>, cached: bool) -> Result<String, String> {
    offload(move || {
        let mut args = vec!["diff", "--no-color"];
        if cached {
            args.push("--cached");
        }
        args.push("--");
        args.extend(paths.iter().map(|s| s.as_str()));
        run(&repo, &args)
    })
    .await
}

// ---------- 逐块暂存：工作区 diff → 只把选中的完整 hunk 应用到暂存区 ----------

/// 逐块暂存的预览。`text` 给界面展示，`token` 是这份 diff 的指纹（工作区 + 暂存区共同决定），
/// 点「暂存此块」时原样带回；后端会重新取 diff 比对，过期就拒绝。
/// `headers` 是各 hunk 的 `@@ … @@` 原行，界面据此把按钮挂到对应的 hunk 标题上。
#[derive(Serialize)]
pub struct HunkPreview {
    text: String,
    token: String,
    stageable: bool,
    /// 不可按块暂存的原因（stageable=false 时给界面一行说明）
    reason: String,
    headers: Vec<String>,
}

struct Hunk {
    header: String,
    bytes: Vec<u8>,
}

/// pathspec 默认把 `[ ] * ?` 当通配符，而它们在 Windows 文件名里完全合法。
/// 必须显式按字面匹配，否则 `report[1].txt` 会连带 `report1.txt` 一起进 diff。
fn literal_pathspec(path: &str) -> String {
    format!(":(literal){path}")
}

/// diff 里实际包含几个文件。逐块暂存的补丁头与 hunk 下标都只按单文件设计，
/// 多文件时不能让用户点「暂存此块」——那会把别的文件一起带进索引。
fn diff_file_count(diff: &[u8]) -> usize {
    diff.split_inclusive(|b| *b == b'\n')
        .filter(|line| line.starts_with(b"diff --git ") || line.starts_with(b"diff --cc "))
        .count()
}

/// 文件模式变化没有对应的 hunk，无法单独勾选。拼补丁时去掉 mode 行，
/// 暂存内容块就不会顺手把未选的模式变化写进索引。
fn without_mode_change(header: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(header.len());
    for line in header.split_inclusive(|b| *b == b'\n') {
        if line.starts_with(b"old mode ") || line.starts_with(b"new mode ") {
            continue;
        }
        out.extend_from_slice(line);
    }
    out
}

/// 把 unified diff 拆成「文件头 + 各个完整 hunk」。按字节处理，不经过 UTF-8 解码——
/// 非 UTF-8 文本（GBK 等）解成 U+FFFD 后再交给 git apply 必然对不上。
fn split_hunks(diff: &[u8]) -> (Vec<u8>, Vec<Hunk>) {
    let mut header = Vec::new();
    let mut hunks: Vec<Hunk> = Vec::new();
    for line in diff.split_inclusive(|b| *b == b'\n') {
        // 未匹配的 `@@` 行（比如未跟踪文件合成预览的「@@ 新文件 @@」）不会走到这里：
        // 这个命令只用于 `git diff` 的真实 unified 输出
        if line.starts_with(b"@@ ") {
            hunks.push(Hunk {
                header: String::from_utf8_lossy(line).trim_end().to_string(),
                bytes: line.to_vec(),
            });
        } else if let Some(last) = hunks.last_mut() {
            last.bytes.extend_from_slice(line);
        } else {
            header.extend_from_slice(line);
        }
    }
    (header, hunks)
}

/// 用 FNV-1a 64 + 长度做 diff 指纹。这里只用于「预览是否过期」，
/// 不是安全边界：补丁内容始终由后端重新生成的 diff 组装，客户端无法注入任意补丁。
fn diff_token(bytes: &[u8]) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{h:016x}:{}", bytes.len())
}

fn file_has_nul(p: &std::path::Path) -> bool {
    let Ok(mut f) = std::fs::File::open(p) else {
        return false;
    };
    let mut buf = [0u8; 8192];
    let n = f.read(&mut buf).unwrap_or(0);
    buf[..n].contains(&0)
}

/// 从 diff 的**元数据头部**（第一个 hunk 之前）识别变更类型。
/// 不能对整个 diff 做 `text.contains`：正文里完全可能出现 `rename from`、
/// `Binary files` 这类字样，那是文件内容，不是 Git 的变更语义。
#[derive(Default)]
struct DiffHeaderFlags {
    rename_or_copy: bool,
    binary: bool,
    new_file: bool,
    deleted_file: bool,
    combined: bool,
}

fn diff_header_flags(header: &[u8]) -> DiffHeaderFlags {
    let mut flags = DiffHeaderFlags::default();
    for line in header.split_inclusive(|b| *b == b'\n') {
        if line.starts_with(b"diff --cc ") {
            flags.combined = true;
        } else if line.starts_with(b"rename from ")
            || line.starts_with(b"rename to ")
            || line.starts_with(b"copy from ")
            || line.starts_with(b"copy to ")
        {
            flags.rename_or_copy = true;
        } else if line.starts_with(b"Binary files ") || line.starts_with(b"GIT binary patch") {
            flags.binary = true;
        } else if line.starts_with(b"new file mode ") {
            flags.new_file = true;
        } else if line.starts_with(b"deleted file mode ") {
            flags.deleted_file = true;
        }
    }
    flags
}

fn worktree_preview_impl(repo: &str, path: &str) -> Result<(Vec<u8>, HunkPreview), String> {
    check_repo_path(path)?;
    // 文件名里的 []*? 是字面字符，不是 pathspec 通配符
    let spec = literal_pathspec(path);
    let diff = run_bytes(
        repo,
        &[
            "diff",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--",
            &spec,
        ],
    )?;
    let (header, hunks) = split_hunks(&diff);
    let flags = diff_header_flags(&header);
    let text = String::from_utf8_lossy(&diff).into_owned();

    // 是否已跟踪 / 是否子模块 / 是否处于未合并多阶段
    let ls = run(repo, &["ls-files", "--stage", "--", &spec]).unwrap_or_default();
    let (mut tracked, mut submodule, mut unmerged) = (false, false, false);
    for line in ls.lines() {
        let mut it = line.split_whitespace();
        let Some(mode) = it.next() else { continue };
        let _ = it.next(); // object hash
        let stage = it.next().unwrap_or("0");
        tracked = true;
        if mode == "160000" {
            submodule = true;
        }
        if stage != "0" {
            unmerged = true;
        }
    }

    let reason = if !tracked {
        "未跟踪文件请整文件暂存".to_string()
    } else if diff.is_empty() {
        "没有未暂存的改动".to_string()
    } else if unmerged || flags.combined {
        "合并冲突文件暂不支持逐块暂存".to_string()
    } else if (std::path::Path::new(repo).join(path).is_dir() && !submodule)
        || diff_file_count(&diff) != 1
    {
        // 传目录或 pathspec 意外匹配多个文件时，补丁头与所选 hunk 对不上，直接拒绝
        "逐块暂存只支持单个文件".to_string()
    } else if flags.rename_or_copy {
        "重命名或复制文件暂不支持逐块暂存".to_string()
    } else if submodule {
        "子模块变更暂不支持逐块暂存".to_string()
    } else if flags.binary || file_has_nul(&std::path::Path::new(repo).join(path)) {
        "二进制文件暂不支持逐块暂存".to_string()
    } else if flags.new_file {
        "新增文件请整文件暂存".to_string()
    } else if flags.deleted_file {
        "删除文件请整文件暂存".to_string()
    } else if hunks.is_empty() {
        "只有文件模式变化，没有可按块暂存的改动".to_string()
    } else {
        String::new()
    };

    let preview = HunkPreview {
        text,
        token: diff_token(&diff),
        stageable: reason.is_empty(),
        reason,
        headers: hunks.into_iter().map(|h| h.header).collect(),
    };
    Ok((diff, preview))
}

/// 工作区 diff 预览 + 指纹 + 可暂存的 hunk 标题。已暂存视图、commit 视图不走这里。
#[tauri::command]
pub async fn git_worktree_preview(repo: String, path: String) -> Result<HunkPreview, String> {
    offload(move || worktree_preview_impl(&repo, &path).map(|(_, p)| p)).await
}

/// 只暂存选中的完整 hunk。`indices` 是 `headers` 的下标，`token` 来自预览。
///
/// 安全性：客户端不传补丁，只传「哪几块」。后端重新取 diff、校验 token 与下标，
/// 用 git 本次生成的字节拼出补丁，再 `git apply --cached`。因此：
/// - 工作区不动（--cached 只写索引）；
/// - 同文件已暂存的内容保留（diff 本来就是相对索引算的）；
/// - 预览过期 / 应用失败时索引不变。
#[tauri::command]
pub async fn git_stage_hunks(
    repo: String,
    path: String,
    indices: Vec<u32>,
    token: String,
) -> Result<(), String> {
    offload(move || {
        let (diff, preview) = worktree_preview_impl(&repo, &path)?;
        if !preview.stageable {
            return Err(format!("这个文件不支持逐块暂存：{}", preview.reason));
        }
        if token != preview.token {
            return Err("预览已过期：文件或暂存区已变化，暂存区未改变。请刷新后重试。".into());
        }
        let (header, hunks) = split_hunks(&diff);
        let mut sel: Vec<usize> = indices.iter().map(|&i| i as usize).collect();
        sel.sort_unstable();
        sel.dedup();
        if sel.is_empty() {
            return Err("没有选择要暂存的块".into());
        }
        if sel.iter().any(|&i| i >= hunks.len()) {
            return Err("预览已过期：块编号超出范围，暂存区未改变。请刷新后重试。".into());
        }
        let mut patch = without_mode_change(&header);
        for i in sel {
            patch.extend_from_slice(&hunks[i].bytes);
        }
        run_bytes_stdin(
            &repo,
            &["apply", "--cached", "--whitespace=nowarn"],
            &patch,
        )
        .map(|_| ())
        .map_err(|e| format!("暂存失败，暂存区未改变：{e}。请刷新预览后重试。"))
    })
    .await
}

// ---------- 逐行暂存：只把选中的行组装成补丁应用到暂存区 ----------
//
// 与逐块暂存同一套安全模型：客户端只传「哪一块的第几行」（块内行下标，0-based，
// 含上下文行），补丁始终由后端用本次重新取到的 diff 字节组装，客户端无法注入补丁。
// 未选中的删除行**保留为上下文**（它仍存在于新文件里），未选中的新增行整行丢弃；
// hunk 头的行数/起始行按结果重算，前序 hunk 丢掉的新增行会让后序 hunk 的 + 起始行前移。

#[derive(Deserialize)]
pub struct LineSelection {
    hunk: u32,
    rows: Vec<u32>,
}

/// 解析 `@@ -a,b +c,d @@suffix`，返回旧侧起始行、新侧起始行与 `@@` 之后的函数上下文。
fn parse_hunk_range(header: &str) -> Option<(u32, u32, String)> {
    let body = header.strip_prefix("@@ -")?;
    let (old_spec, rest) = body.split_once(" +")?;
    let (new_spec, suffix) = rest.split_once(" @@")?;
    let old_start = old_spec.split(',').next()?.parse().ok()?;
    let new_start = new_spec.split(',').next()?.parse().ok()?;
    Some((old_start, new_start, suffix.to_string()))
}

fn hunk_body_lines(bytes: &[u8]) -> Vec<&[u8]> {
    bytes.split_inclusive(|b| *b == b'\n').skip(1).collect()
}

/// 按选中行组装补丁。`selected[hi]` 是第 hi 个 hunk 内选中的行下标集合。
fn build_line_patch(
    header: &[u8],
    hunks: &[Hunk],
    selected: &std::collections::HashMap<usize, std::collections::HashSet<u32>>,
) -> Result<Vec<u8>, String> {
    let mut patch = without_mode_change(header);
    // 已输出 hunk 的净增删：新侧起始行 = 旧侧起始行 + 之前的净增删。
    // 不能只减「丢弃的新增行」——未选的删除行被保留为上下文时，相对工作区版本是
    // **多**了一行（它本来已被删掉），只减丢弃数会让后序 hunk 的 + 起始行整体偏小。
    let mut net_before: i64 = 0;
    let mut any_change = false;

    for (hi, hunk) in hunks.iter().enumerate() {
        let Some((old_start, _new_start, suffix)) = parse_hunk_range(&hunk.header) else {
            return Err("无法解析补丁块标题，暂存区未改变".into());
        };
        let rows = selected.get(&hi);
        let mut body = Vec::new();
        let mut old_count: i64 = 0;
        let mut new_count: i64 = 0;
        let mut net_here: i64 = 0;
        let mut changed = false;
        // `\ No newline at end of file` 只对它前面的那一行有效：前一行被丢弃时标记也要丢
        let mut last_kept = false;
        let mut last_converted_del = false;
        // 未选的删除行本身没有末尾换行，却在它之后插入了新增行：
        // 这等于偷偷给那一行补换行（改动了没选的行），直接拒绝。
        let mut converted_no_newline = false;

        for (ri, line) in hunk_body_lines(&hunk.bytes).into_iter().enumerate() {
            match line.first().copied() {
                Some(b' ') => {
                    body.extend_from_slice(line);
                    old_count += 1;
                    new_count += 1;
                    last_kept = true;
                    last_converted_del = false;
                }
                Some(b'-') => {
                    old_count += 1;
                    if rows.is_some_and(|r| r.contains(&(ri as u32))) {
                        body.extend_from_slice(line);
                        changed = true;
                        net_here -= 1;
                        last_converted_del = false;
                    } else {
                        // 未选中的删除行：在新文件里仍然存在，改写成上下文行
                        let mut ctx = line.to_vec();
                        ctx[0] = b' ';
                        body.extend_from_slice(&ctx);
                        new_count += 1;
                        last_converted_del = true;
                    }
                    last_kept = true;
                }
                Some(b'+') => {
                    if rows.is_some_and(|r| r.contains(&(ri as u32))) {
                        if converted_no_newline {
                            return Err(
                                "文件末尾没有换行：这一行之后无法单独插入新行，请连同被替换的行一起选择"
                                    .into(),
                            );
                        }
                        body.extend_from_slice(line);
                        new_count += 1;
                        net_here += 1;
                        changed = true;
                        last_kept = true;
                    } else {
                        last_kept = false;
                    }
                    last_converted_del = false;
                }
                Some(b'\\') => {
                    if last_kept {
                        body.extend_from_slice(line);
                    }
                    if last_converted_del {
                        converted_no_newline = true;
                    }
                    last_converted_del = false;
                }
                _ => {
                    body.extend_from_slice(line);
                    last_kept = true;
                    last_converted_del = false;
                }
            }
        }

        if changed {
            let new_start = old_start as i64 + net_before;
            let h = format!("@@ -{old_start},{old_count} +{new_start},{new_count} @@{suffix}\n");
            patch.extend_from_slice(h.as_bytes());
            patch.extend_from_slice(&body);
            any_change = true;
        }
        net_before += net_here;
    }

    if !any_change {
        return Err("没有选择要暂存的行".into());
    }
    Ok(patch)
}

/// 只暂存选中的行。`token` 来自 `git_worktree_preview`，行下标按该预览的 hunk 顺序对齐。
#[tauri::command]
pub async fn git_stage_lines(
    repo: String,
    path: String,
    hunks: Vec<LineSelection>,
    token: String,
) -> Result<(), String> {
    offload(move || {
        let (diff, preview) = worktree_preview_impl(&repo, &path)?;
        if !preview.stageable {
            return Err(format!("这个文件不支持逐行暂存：{}", preview.reason));
        }
        if token != preview.token {
            return Err("预览已过期：文件或暂存区已变化，暂存区未改变。请刷新后重试。".into());
        }
        let (header, parsed) = split_hunks(&diff);
        let mut selected: std::collections::HashMap<usize, std::collections::HashSet<u32>> =
            std::collections::HashMap::new();
        for sel in hunks {
            let hi = sel.hunk as usize;
            let Some(hunk) = parsed.get(hi) else {
                return Err("预览已过期：块编号超出范围，暂存区未改变。请刷新后重试。".into());
            };
            for row in sel.rows {
                let line = hunk_body_lines(&hunk.bytes).get(row as usize).copied();
                match line.and_then(|l| l.first()).copied() {
                    Some(b'+') | Some(b'-') => {
                        selected.entry(hi).or_default().insert(row);
                    }
                    Some(_) => return Err("只能选择新增或删除行".into()),
                    None => {
                        return Err(
                            "预览已过期：行编号超出范围，暂存区未改变。请刷新后重试。".into()
                        )
                    }
                }
            }
        }
        if selected.is_empty() {
            return Err("没有选择要暂存的行".into());
        }
        let patch = build_line_patch(&header, &parsed, &selected)?;
        run_bytes_stdin(&repo, &["apply", "--cached", "--whitespace=nowarn"], &patch)
            .map(|_| ())
            .map_err(|e| format!("暂存失败，暂存区未改变：{e}。请刷新预览后重试。"))
    })
    .await
}

#[tauri::command]
pub async fn git_fetch(repo: String) -> Result<(), String> {
    offload(move || run(&repo, &["fetch", "--all"]).map(|_| ())).await
}

/// 单个 commit 的完整 patch（多文件）
/// -m --first-parent：普通 commit 同默认；merge commit 对比第一父提交，否则合并提交无输出
#[tauri::command]
pub async fn git_show(repo: String, hash: String) -> Result<String, String> {
    offload(move || {
        check_hex(&hash)?;
        run(
            &repo,
            &[
                "show",
                "--no-color",
                "--format=",
                "-m",
                "--first-parent",
                "--end-of-options",
                &hash,
            ],
        )
    })
    .await
}

/// 预览读取上限。这个命令只用于「看一眼」，却一度用 std::fs::read 把整个文件读进内存，
/// 再判二进制、再截 2000 行——一个 GB 级的未跟踪文件（镜像、数据库转储）足以把内存打满。
const MAX_PREVIEW: u64 = 1024 * 1024;

/// 只读文件前 MAX_PREVIEW 字节；调用方据此预览。
fn read_preview(p: &std::path::Path) -> Result<Vec<u8>, String> {
    let f = std::fs::File::open(p).map_err(|e| format!("读取文件失败: {e}"))?;
    let mut bytes = Vec::new();
    f.take(MAX_PREVIEW)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("读取文件失败: {e}"))?;
    Ok(bytes)
}

/// 未跟踪文件的合成 diff：读文件内容，每行当新增行展示（上限 2000 行，二进制文件提示）
#[tauri::command]
pub async fn git_diff_untracked(repo: String, path: String) -> Result<String, String> {
    offload(move || {
        check_repo_path(&path)?;
        use std::path::Path;
        let p = Path::new(&repo).join(&path);
        let bytes = read_preview(&p)?;
        if bytes.contains(&0) {
            return Ok(format!(
                "diff --git a/{path} b/{path}\n（二进制文件，无法预览内容）"
            ));
        }
        let content = String::from_utf8_lossy(&bytes);
        let mut out = format!("diff --git a/{path} b/{path}\n@@ 新文件 @@\n");
        for line in content.lines().take(2000) {
            out.push('+');
            out.push_str(line);
            out.push('\n');
        }
        Ok(out)
    })
    .await
}

/// 读取当前仓库的提交者信息（仓库级 + 全局 git config）
#[tauri::command]
pub async fn git_get_user(repo: String) -> Result<(String, String), String> {
    offload(move || {
        // --default "" 让「没配过」变成 exit 0 + 空输出，与真正的失败（找不到 git、
        // 目录不存在）区分开。原来用 unwrap_or_default() 把两种都吞成空串，
        // 于是仓库打不开时设置页只显示两个空框，用户以为是自己没配。
        let n = run(&repo, &["config", "--default", "", "user.name"])?;
        let e = run(&repo, &["config", "--default", "", "user.email"])?;
        Ok((n.trim().to_string(), e.trim().to_string()))
    })
    .await
}

#[tauri::command]
pub async fn git_config_user(repo: String, name: String, email: String) -> Result<(), String> {
    offload(move || {
        // --end-of-options 让值即使写成 --global 也只当普通字符串（实测 2.47）
        if !name.trim().is_empty() {
            run(&repo, &["config", "--end-of-options", "user.name", name.trim()])?;
        }
        if !email.trim().is_empty() {
            run(&repo, &["config", "--end-of-options", "user.email", email.trim()])?;
        }
        Ok(())
    })
    .await
}

/// 丢弃更改：已跟踪文件 checkout -- 恢复；未跟踪文件直接删除（目录递归）
#[tauri::command]
pub async fn git_discard(repo: String, path: String, untracked: bool) -> Result<(), String> {
    offload(move || {
        check_repo_path(&path)?;
        if untracked {
            use std::path::Path;
            let p = Path::new(&repo).join(&path);
            if p.is_dir() {
                std::fs::remove_dir_all(&p).map_err(|e| format!("删除失败: {e}"))?
            } else {
                std::fs::remove_file(&p).map_err(|e| format!("删除失败: {e}"))?
            }
            Ok(())
        } else {
            run(&repo, &["checkout", "--", &path]).map(|_| ())
        }
    })
    .await
}

/// 丢弃暂存区的全部改动：暂存内容与工作区一起还原到 HEAD。
///
/// 不能用 `reset --hard HEAD -- <paths>`（git 直接拒绝：`fatal: Cannot do hard reset with paths.`），
/// 也不能先 `reset -q HEAD -- <paths>` 再 `checkout -- <paths>`（新增文件在 reset 后变成未跟踪，
/// checkout 会对它报 `pathspec ... did not match` 并整体失败）。
/// 正确做法是按「HEAD 里有没有这个路径」分区：
/// 有的走 `checkout HEAD --`（还原），没有的走 `rm`（新加进来的）。
///
/// 注意 `checkout -- <path>` 是**从暂存区**取内容，对已暂存的改动等于什么都没做，
/// 必须写成 `checkout HEAD -- <path>` 才是从 HEAD 取。
///
/// 路径由前端从 status 计算：重命名文件必须**同时传旧名和新名** ——
/// 旧名在 HEAD 里会被还原，新名不在 HEAD 里会被删除，只传一个会留下残缺状态。
/// 未跟踪文件不在暂存区，前端不会传进来。
///
/// `delete_new` 决定「HEAD 里没有的路径」怎么处理：true 连文件一起删（真正的丢弃），
/// false 只 `rm --cached` 取消暂存、文件留在磁盘上变成未跟踪。默认该由 UI 让用户选 ——
/// 新增文件往往是从未提交过的工作成果，删掉不可恢复。
#[tauri::command]
pub async fn git_discard_staged(
    repo: String,
    paths: Vec<String>,
    delete_new: bool,
) -> Result<(), String> {
    offload(move || {
        if paths.is_empty() {
            return Ok(());
        }
        for p in &paths {
            check_repo_path(p)?;
        }
        // 空仓库（无 HEAD）时把全部路径都当「不在 HEAD 里」。这里单独判 HEAD 而不是靠
        // ls-tree 失败兜底 —— 后者会把「仓库损坏」之类真错误也当成「都没提交过」，
        // 于是本该还原的文件被 rm 删掉。
        let has_head = run(&repo, &["rev-parse", "--verify", "--quiet", "HEAD"]).is_ok();
        let tracked: Vec<String> = if has_head {
            // --end-of-options 之后全部当路径，防止以 - 开头的文件名被当成选项
            let mut ls = vec!["ls-tree", "-r", "--name-only", "HEAD", "--end-of-options", "--"];
            ls.extend(paths.iter().map(|s| s.as_str()));
            run(&repo, &ls)?
                .lines()
                .map(|s| s.to_string())
                .collect()
        } else {
            Vec::new()
        };
        let (in_head, not_in_head): (Vec<&String>, Vec<&String>) =
            paths.iter().partition(|p| tracked.iter().any(|t| t == *p));

        if !in_head.is_empty() {
            let mut args = vec!["checkout", "HEAD", "--end-of-options", "--"];
            args.extend(in_head.iter().map(|s| s.as_str()));
            run(&repo, &args)?;
        }
        if !not_in_head.is_empty() {
            // git rm **不认** `--end-of-options`（会把它后面的 `--` 当 pathspec 报
            // `did not match any files`），只能用 `--` 分隔
            let mut args = if delete_new {
                vec!["rm", "-q", "-f", "--"]
            } else {
                vec!["rm", "--cached", "-q", "-f", "--"]
            };
            args.extend(not_in_head.iter().map(|s| s.as_str()));
            run(&repo, &args)?;
        }
        Ok(())
    })
    .await
}

/// revert 指定提交（生成反向提交）
#[tauri::command]
pub async fn git_revert(repo: String, hash: String) -> Result<(), String> {
    offload(move || {
        check_hex(&hash)?;
        run(
            &repo,
            &[
                "-c",
                "alias.revert=revert",
                "revert",
                "--no-edit",
                "--end-of-options",
                &hash,
            ],
        )
        .map(|_| ())
    })
    .await
}

/// 未推送提交的合并 diff（upstream..HEAD）；ahead=0 时按钮不出现，无需处理无上游错误分支
#[tauri::command]
pub async fn git_diff_unpushed(repo: String) -> Result<String, String> {
    offload(move || run(&repo, &["diff", "--no-color", "@{upstream}..HEAD"]))
    .await
}

/// 生成 MR 标题/描述用：源分支相对目标分支的 merge-base diff。
/// 分两次调用——先 merge-base 拿共同祖先，再 diff ancestor..src，避免把目标分支上
/// 别人后来的提交也算进本次变更。分支名走参数数组，含 `/` 也无需转义。
#[tauri::command]
pub async fn git_diff_mr(repo: String, src: String, dst: String) -> Result<String, String> {
    offload(move || {
        check_positional("源分支", &src)?;
        check_positional("目标分支", &dst)?;
        let base = run(&repo, &["merge-base", &dst, &src]).map_err(|e| {
            format!("无法计算 {src} 与 {dst} 的共同祖先（目标分支不存在或没有共同历史）：{e}")
        })?;
        // merge-base 正常只输出一行 hash；取首行并校验，拒绝把异常输出拼进 revision
        let base = base.lines().next().unwrap_or("").trim();
        if base.is_empty() {
            return Err(format!("无法计算 {src} 与 {dst} 的共同祖先"));
        }
        check_hex(base)?;
        run(&repo, &["diff", "--no-color", &format!("{base}..{src}")])
    })
    .await
}

/// 两个提交之间的合并 diff（base..head）：多选导出 patch 与「比较 A..B」共用。
/// 只接受 commit hash（过 check_hex），不接受分支名，避免把用户输入拼进 revision。
#[tauri::command]
pub async fn git_diff_range(repo: String, base: String, head: String) -> Result<String, String> {
    offload(move || {
        check_hex(&base)?;
        check_hex(&head)?;
        run(
            &repo,
            &["diff", "--no-color", &format!("{}..{}", base.trim(), head.trim())],
        )
    })
    .await
}

/// 放弃未推送的提交：硬重置回上游（未提交的工作区改动一并丢弃，确认框负责明示；
/// reflog 在 git 默认 gc 期内仍可找回）。ahead>0 才有入口，无上游由 git 报错兜底
#[tauri::command]
pub async fn git_reset_unpushed(repo: String) -> Result<(), String> {
    offload(move || {
        run(
            &repo,
            &["-c", "alias.reset=reset", "reset", "--hard", "@{upstream}"],
        )
        .map(|_| ())
    })
    .await
}

/// 提交热力图数据：since（YYYY-MM-DD）以来的提交按天计数（作者日期）。
/// author 非空时按作者过滤（--author，传 user.email 即"只看当前提交者"）。
/// Rust 侧聚合，只返回有提交的日期，避免大仓库传几万行原始日志
#[derive(Serialize)]
pub struct CommitDay {
    date: String, // YYYY-MM-DD
    count: u32,
}

#[tauri::command]
pub async fn git_commit_stats(
    repo: String,
    since: String,
    author: Option<String>,
) -> Result<Vec<CommitDay>, String> {
    offload(move || {
        let mut args = vec![
            "log".to_string(),
            format!("--since={}", since),
            "--pretty=format:%ad".to_string(),
            "--date=short".to_string(),
        ];
        if let Some(a) = author.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            args.push(format!("--author={}", a));
        }
        let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
        let out = match run(&repo, &arg_refs) {
            Ok(o) => o,
            Err(e) if e.contains("does not have any commits yet") => return Ok(vec![]),
            Err(e) => return Err(e),
        };
        let mut counts: std::collections::HashMap<&str, u32> = std::collections::HashMap::new();
        for l in out.lines() {
            let d = l.trim();
            if !d.is_empty() {
                *counts.entry(d).or_insert(0) += 1;
            }
        }
        let mut days: Vec<CommitDay> = counts
            .into_iter()
            .map(|(date, count)| CommitDay {
                date: date.to_string(),
                count,
            })
            .collect();
        days.sort_by(|a, b| a.date.cmp(&b.date));
        Ok(days)
    })
    .await
}

/// 仓库里的一个远程（`git remote -v` 的 fetch 地址；只有 pushurl 时退回 push 地址）
#[derive(Serialize)]
pub struct RemoteEntry {
    pub name: String,
    pub url: String,
}

/// 远程名校验：与 `git remote add` 实测规则一致（不能有空白/控制字符/`~^:?*[\`、
/// 不能以 - 或 / 开头、不能以 / 或 . 结尾、不能有 `..`/`@{`/连续斜杠，
/// 路径分段不能为空、不能以 . 开头或 .lock 结尾）。前端 `lib/remotes.ts` 有一份同样的规则。
fn check_remote_name(name: &str) -> Result<(), String> {
    check_positional("远程名", name)?;
    if name.starts_with('/') {
        return Err("远程名不能以 / 开头".into());
    }
    if name.ends_with('/') {
        return Err("远程名不能以 / 结尾".into());
    }
    if name.ends_with('.') {
        return Err("远程名不能以 . 结尾".into());
    }
    if name.contains("//") {
        return Err("远程名不能包含连续斜杠".into());
    }
    if name.contains("@{") {
        return Err("远程名不能包含 @{".into());
    }
    if name
        .chars()
        .any(|c| c.is_whitespace() || "~^:?*[\\".contains(c))
    {
        return Err("远程名不能包含空白或 ~ ^ : ? * [ \\ 等字符".into());
    }
    for seg in name.split('/') {
        if seg.is_empty() {
            return Err("远程名的路径分段不能为空".into());
        }
        if seg.starts_with('.') {
            return Err("远程名的路径分段不能以 . 开头".into());
        }
        if seg.ends_with(".lock") {
            return Err("远程名的路径分段不能以 .lock 结尾".into());
        }
    }
    Ok(())
}

/// 解析 `git remote -v`。同一远程有 fetch/push 两行，优先 fetch 地址；
/// URL 与标记之间固定是空格，名字与 URL 之间是 tab（URL 里可能有空格，不能按空白切）。
fn parse_remote_verbose(out: &str) -> Vec<RemoteEntry> {
    let mut entries: Vec<(String, String, bool)> = Vec::new(); // (name, url, has_fetch)
    for line in out.lines() {
        let Some((name, rest)) = line.split_once('\t') else {
            continue;
        };
        let (url, is_fetch) = if let Some(u) = rest.strip_suffix(" (fetch)") {
            (u, true)
        } else if let Some(u) = rest.strip_suffix(" (push)") {
            (u, false)
        } else {
            continue;
        };
        if let Some(e) = entries.iter_mut().find(|e| e.0 == name) {
            if is_fetch && !e.2 {
                e.1 = url.to_string();
                e.2 = true;
            }
        } else {
            entries.push((name.to_string(), url.to_string(), is_fetch));
        }
    }
    entries
        .into_iter()
        .map(|(name, url, _)| RemoteEntry { name, url })
        .collect()
}

/// 列出全部远程（名字 + fetch 地址），供仓库设置里的远程列表使用
#[tauri::command]
pub async fn git_remote_list(repo: String) -> Result<Vec<RemoteEntry>, String> {
    offload(move || {
        let out = run(&repo, &["-c", "alias.remote=remote", "remote", "-v"])?;
        Ok(parse_remote_verbose(&out))
    })
    .await
}

/// 重命名远程。git 会自己更新 `remote.<old>.*` 配置与远程跟踪引用；
/// 已有分支上游指向旧名时也会一并改到新名 —— 这一步不碰任何提交。
#[tauri::command]
pub async fn git_remote_rename(repo: String, old: String, new: String) -> Result<(), String> {
    offload(move || {
        let old = old.trim();
        let new = new.trim();
        check_remote_name(old)?;
        check_remote_name(new)?;
        if old == new {
            return Err("新远程名与原名称相同".into());
        }
        if run(&repo, &["remote", "get-url", old]).is_err() {
            return Err(format!("远程「{old}」不存在"));
        }
        if run(&repo, &["remote", "get-url", new]).is_ok() {
            return Err(format!("已存在远程「{new}」，请换一个名字"));
        }
        run(
            &repo,
            &["-c", "alias.remote=remote", "remote", "rename", old, new],
        )
        .map(|_| ())
    })
    .await
}

/// 删除远程（一次只删一个）。远程跟踪分支由 git 一并清理，本地分支与提交不受影响。
/// 默认不提供批量入口 —— 误删多个远程的恢复成本远高于多点几次。
#[tauri::command]
pub async fn git_remote_delete(repo: String, name: String) -> Result<(), String> {
    offload(move || {
        let name = name.trim();
        check_remote_name(name)?;
        if run(&repo, &["remote", "get-url", name]).is_err() {
            return Err(format!("远程「{name}」不存在"));
        }
        run(
            &repo,
            &["-c", "alias.remote=remote", "remote", "remove", name],
        )
        .map(|_| ())
    })
    .await
}

/// origin 远程的 URL（无远程返回空串）；前端据此推断网页链接
#[tauri::command]
pub async fn git_remote_url(repo: String) -> Result<String, String> {
    offload(move || {
        Ok(run(&repo, &["remote", "get-url", "origin"])
            .unwrap_or_default()
            .trim()
            .to_string())
    })
    .await
}

/// 添加 origin 或修改它的地址。只写 git 配置，不联网、不碰上游跟踪设置。
/// 空地址与以 `-` 开头的地址在进 git 之前就拒绝 —— 实测 `git remote set-url origin ''`
/// 会把 URL 写成字面量 `origin`，而 `-` 开头会被当成选项（即使带 --end-of-options）。
#[tauri::command]
pub async fn git_remote_set(repo: String, url: String) -> Result<(), String> {
    offload(move || {
        let u = url.trim();
        if u.is_empty() {
            return Err("远程地址不能为空".into());
        }
        if u.starts_with('-') {
            return Err("远程地址不能以 - 开头".into());
        }
        if u.chars().any(char::is_control) {
            return Err("远程地址不能包含换行或控制字符".into());
        }
        if u.chars().count() > 4096 {
            return Err("远程地址过长".into());
        }
        let has_origin = run(&repo, &["remote", "get-url", "origin"]).is_ok();
        if has_origin {
            return run(&repo, &["remote", "set-url", "--end-of-options", "origin", u]).map(|_| ());
        }
        match run(&repo, &["remote", "add", "--end-of-options", "origin", u]) {
            Ok(_) => Ok(()),
            // 读与写之间别处刚建了 origin：退回到 set-url，而不是让用户看到 already exists
            Err(e) if e.contains("already exists") => {
                run(&repo, &["remote", "set-url", "--end-of-options", "origin", u]).map(|_| ())
            }
            Err(e) => Err(e),
        }
    })
    .await
}

/// 解析「用默认应用打开」的目标：必须是仓库内、确实存在的普通文件。
/// 单独抽出来是为了能脱离 AppHandle 做单测。
fn resolve_open_target(repo: &str, path: &str) -> Result<std::path::PathBuf, String> {
    check_repo_path(path)?;
    let abs = std::path::Path::new(repo).join(path);
    let meta = std::fs::symlink_metadata(&abs)
        .map_err(|_| format!("文件「{path}」不存在：可能已被删除。请先在工作区里恢复或创建它"))?;
    if meta.is_dir() {
        return Err("只能打开文件，不能打开目录".into());
    }
    let root = std::fs::canonicalize(repo).map_err(|e| format!("无法定位当前仓库目录：{e}"))?;
    let target = std::fs::canonicalize(&abs).map_err(|e| format!("无法定位文件「{path}」：{e}"))?;
    if !target.starts_with(&root) {
        return Err("只能打开当前仓库内的文件".into());
    }
    if !target.is_file() {
        return Err("只能打开文件，不能打开目录".into());
    }
    Ok(target)
}

/// 用系统默认关联应用打开仓库内的文件（冲突文件等）。
///
/// 路径校验做了两层：`check_repo_path` 挡 `..` / 绝对路径，canonicalize 再挡
/// 「仓库内的符号链接指向仓库外」。文件不存在时给出可操作的方向，而不是把
/// 平台原生的 “No such file” 直接抛给用户。
#[tauri::command]
pub async fn git_open_path(
    app: tauri::AppHandle,
    repo: String,
    path: String,
) -> Result<(), String> {
    offload(move || {
        let target = resolve_open_target(&repo, &path)?;
        use tauri_plugin_opener::OpenerExt;
        app.opener()
            .open_path(target.to_string_lossy().into_owned(), None::<&str>)
            .map_err(|e| {
                format!(
                    "无法用系统默认应用打开「{path}」：{e}。请先为该类型设置默认应用，或在编辑器里手动打开"
                )
            })
    })
    .await
}

// ---------- actions ----------

#[tauri::command]
pub async fn git_stage(repo: String, paths: Vec<String>) -> Result<(), String> {
    offload(move || {
        let mut args = vec!["add", "--"];
        args.extend(paths.iter().map(|s| s.as_str()));
        run(&repo, &args).map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn git_unstage(repo: String, paths: Vec<String>) -> Result<(), String> {
    offload(move || {
        let mut args = vec!["reset", "-q", "HEAD", "--"];
        args.extend(paths.iter().map(|s| s.as_str()));
        run(&repo, &args).map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn git_commit(repo: String, message: String) -> Result<(), String> {
    offload(move || {
        if message.trim().is_empty() {
            return Err("提交信息不能为空".into());
        }
        // alias.commit=commit 强制用内置 commit，防止用户全局别名把提交劫持成“提交并推送”
        // 注意：post-commit hook 不受此控制，若仓库 hook 里有 push 仍会触发
        // run_keep_both：hook（husky/lint-staged）与 git 自己的结论分处两个流，缺一不可
        run_keep_both(
            &repo,
            &["-c", "alias.commit=commit", "commit", "-m", &message],
        )
        .map(|_| ())
    })
    .await
}

/// 推送当前分支。已有上游时走普通 `git push`（上游指向哪个远程就推哪个，
/// 默认远程不参与 —— 绝不改写已有上游）。没有上游时用前端解析出的默认远程
/// （为空则保持旧行为 origin）建立跟踪：`push -u <remote> <branch>`。
#[tauri::command]
pub async fn git_push(
    repo: String,
    branch: String,
    remote: Option<String>,
) -> Result<(), String> {
    offload(move || {
        let fallback = remote
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("origin");
        check_remote_name(fallback)?;
        // 远程还没有这个分支时，普通 push 会报 no upstream；自动改用 -u 建立跟踪并推送
        match run(&repo, &["push"]) {
            Ok(_) => Ok(()),
            Err(e) if e.contains("no upstream") || e.contains("no tracking information") => {
                let b = branch.trim();
                if b.is_empty() {
                    return Err(e);
                }
                check_positional("分支名", b)?;
                run(
                    &repo,
                    &["push", "-u", fallback, "--end-of-options", b],
                )
                .map(|_| ())
            }
            Err(e) => Err(e),
        }
    })
    .await
}

/// 强制推送：必须带 --force-with-lease（远程被别人更新过就拒绝），严禁裸 --force。
/// branch 为空 = 推当前分支到它的上游
#[tauri::command]
pub async fn git_push_force(repo: String, branch: String) -> Result<(), String> {
    offload(move || {
        let b = branch.trim();
        if b.is_empty() {
            return run(&repo, &["push", "--force-with-lease"]).map(|_| ());
        }
        check_positional("分支名", b)?;
        // push 的第一个位置参数是远程名，必须显式给 origin，否则 git 拿分支名当远程（实测 2.47）
        run(
            &repo,
            &["push", "--force-with-lease", "origin", "--end-of-options", b],
        )
        .map(|_| ())
    })
    .await
}

/// 拉取。已有上游时原样 `git pull`（不改上游）；当前分支没有上游时，
/// 退回「从默认远程拉同名分支」——只这一次合并，不自动建立上游。
#[tauri::command]
pub async fn git_pull(repo: String, remote: Option<String>) -> Result<(), String> {
    // --no-edit：合并由 pull 自己发起时，别弹出编辑器卡住无终端的 GUI 进程
    offload(move || {
        match run(&repo, &["pull", "--no-edit"]) {
            Ok(_) => Ok(()),
            Err(e) if e.contains("no tracking information") || e.contains("no upstream") => {
                let r = remote
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("origin");
                check_remote_name(r)?;
                let b = run(&repo, &["-c", "alias.branch=branch", "branch", "--show-current"])?;
                let b = b.trim();
                if b.is_empty() {
                    return Err(e); // 游离 HEAD：没有「同名分支」可拉
                }
                check_positional("分支名", b)?;
                run(&repo, &["pull", "--no-edit", r, b]).map(|_| ())
            }
            Err(e) => Err(e),
        }
    })
    .await
}

/// 拒绝以 `refs/` 开头的完整引用名。
///
/// `git checkout refs/heads/feat/x` 不会切到分支，而是把 HEAD 弄成**游离状态**
/// （直接指向那个提交）。更麻烦的是之后 `git branch --format=%(refname:short)`
/// 会把它显示成 `heads/feat/x` —— 分支树里凭空多一层嵌套，用户会以为分支坏了。
/// 这类名字只可能来自脚本或手滑粘贴，界面上永远给的是短名。
fn reject_full_ref(what: &str, s: &str) -> Result<(), String> {
    if s.starts_with("refs/") {
        return Err(format!(
            "{what}「{s}」是完整引用名，直接检出会让仓库进入游离 HEAD 状态。请改用短名（去掉 refs/heads/ 前缀）"
        ));
    }
    Ok(())
}

#[tauri::command]
pub async fn git_checkout(repo: String, name: String) -> Result<(), String> {
    offload(move || {
        // checkout 支持 --end-of-options：-f 之类会被当成分支名而不是选项（实测 2.47）
        let name = name.trim();
        check_positional("分支名", name)?;
        reject_full_ref("分支名", name)?;
        run(&repo, &["checkout", "--end-of-options", name]).map(|_| ())
    })
    .await
}

/// 从 origin 检出分支，保证拿到「远程那份」。返回一句人话说明做了什么。
///
/// 与 git_checkout 的区别：`git checkout feat/x` 在本地已有同名分支时只切换、不更新，
/// 用户以为拿到了最新的、其实停在旧提交上。这里按三种情况处理：
/// 1. 本地没有 → 建同名跟踪分支（checkout -b <name> --track origin/<name>）
/// 2. 本地有且落后、无本地新提交 → 快进（merge --ff-only）
/// 3. 本地有本地新提交 → 只切换，不动它（拒绝丢别人的提交）
///
/// 不先 fetch：调用方（工作流节点）自己会 fetch，这样「fetch 失败」与「检出失败」
/// 能分别报错，用户看得出是网络问题还是分支问题。
#[tauri::command]
pub async fn git_checkout_remote(repo: String, name: String) -> Result<String, String> {
    offload(move || {
        let name = name.trim().to_string();
        check_positional("分支名", &name)?;
        let tracking = format!("origin/{name}");

        // 远程分支必须存在：本地凭空 checkout 一个不存在的名字只会得到
        // pathspec 错误，说不清是「远程没这个分支」还是「名字写错了」
        let refs = run(&repo, &["for-each-ref", "--format=%(refname:short)", "refs/remotes/origin"])?;
        if !refs.lines().any(|l| l.trim() == tracking) {
            return Err(format!(
                "远程上没有分支 {name}：检查名字拼写，或先 fetch 确认它是否已被删除"
            ));
        }

        let locals = run(&repo, &["for-each-ref", "--format=%(refname:short)", "refs/heads"])?;
        let has_local = locals.lines().any(|l| l.trim() == name);

        if !has_local {
            // -b 在前，--end-of-options 紧贴位置参数：反过来的话 -b 会被当成 pathspec
            run(&repo, &["checkout", "-b", &name, "--track", "--end-of-options", &tracking])?;
            return Ok(format!("已从 {tracking} 建立本地分支 {name}"));
        }

        // 本地已有：先切过去（此时工作区可能要带着改动过去，交给 git 判断）
        run(&repo, &["checkout", "--end-of-options", &name])?;

        // 有本地新提交就不能快进 —— 快进本来也会被 git 拒绝，但这里提前判断，
        // 好给一句「为什么没同步」而不是一个 fast-forward 的英文报错
        let ahead = run(&repo, &["rev-list", "--count", &format!("{tracking}..{name}")])?;
        if ahead.trim() != "0" {
            return Ok(format!(
                "已切到本地分支 {name}（它有 {} 个未推送的提交，未与远程同步）",
                ahead.trim()
            ));
        }

        // --ff-only：这条路径只该快进，任何需要真正合并的情况都说明判断有误，直接报错
        match run(&repo, &["merge", "--ff-only", "--no-edit", &tracking]) {
            Ok(_) => Ok(format!("已切到 {name} 并快进到 {tracking}")),
            // 已经是同一个提交时 git 会说 Already up to date，正常
            Err(e) if e.contains("Already up to date") || e.contains("Already up-to-date") => {
                Ok(format!("已切到 {name}（与 {tracking} 一致）"))
            }
            Err(e) => Err(e),
        }
    })
    .await
}

#[tauri::command]
pub async fn git_branch_create(repo: String, name: String) -> Result<(), String> {
    offload(move || {
        // name 在 -b 的参数位，不会被当成选项，校验只为挡空串/控制字符
        let name = name.trim();
        check_positional("分支名", name)?;
        run(&repo, &["checkout", "-b", name]).map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn git_branch_delete(repo: String, name: String, force: bool) -> Result<(), String> {
    offload(move || {
        // 默认 -d 安全删（未合并会拒绝）；force 用 -D 强删
        let name = name.trim();
        check_positional("分支名", name)?;
        let flag = if force { "-D" } else { "-d" };
        run(&repo, &["branch", flag, "--end-of-options", name]).map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn git_branch_rename(repo: String, old: String, new: String) -> Result<(), String> {
    offload(move || {
        let old = old.trim();
        let new = new.trim();
        check_positional("分支名", old)?;
        check_positional("新分支名", new)?;
        // -m 不带参数，两个名字都是位置参数，--end-of-options 放在它们之前（实测 2.47）
        run(&repo, &["branch", "-m", "--end-of-options", old, new]).map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn git_merge(repo: String, name: String) -> Result<(), String> {
    offload(move || {
        // merge 支持 --end-of-options：-s/-X 之类会被当成分支名（实测 2.47）
        let name = name.trim();
        check_positional("分支名", name)?;
        run(&repo, &["merge", "--no-edit", "--end-of-options", name]).map(|_| ())
    })
    .await
}

/// 中断冲突中的多步操作，工作区回到操作之前。
///
/// 按 detect_op 分派：原来只跑 `merge --abort`，在 cherry-pick / revert 冲突时
/// 会报「There is no merge to abort」，于是这三种操作在界面上有「继续」没有「放弃」。
#[tauri::command]
pub async fn git_merge_abort(repo: String) -> Result<(), String> {
    offload(move || {
        match detect_op(&repo)?.as_deref() {
            Some("merge") => run(&repo, &["merge", "--abort"]),
            Some("cherry-pick") => run(&repo, &["cherry-pick", "--abort"]),
            Some("revert") => run(&repo, &["revert", "--abort"]),
            Some(other) => Err(format!("当前是 {other} 状态，请在终端里放弃")),
            None => Err("当前没有进行中的合并或拣选".into()),
        }
        .map(|_| ())
    })
    .await
}

/// 删除远程分支：git push <remote> --delete <name>
#[tauri::command]
pub async fn git_push_delete(repo: String, remote: String, name: String) -> Result<(), String> {
    offload(move || {
        let remote = remote.trim();
        let name = name.trim();
        // remote 在 --end-of-options 之前、处于位置参数位，得自己校验；--end-of-options
        // 只能放在 --delete 之后（放它前面实测会把 --delete 当成 refspec）
        check_positional("远程名", remote)?;
        check_positional("分支名", name)?;
        run(&repo, &["push", remote, "--delete", "--end-of-options", name]).map(|_| ())
    })
    .await
}

/// 单个 commit 中单个文件的 patch（文件历史弹窗右侧用）
#[tauri::command]
pub async fn git_show_file(repo: String, hash: String, path: String) -> Result<String, String> {
    offload(move || {
        check_hex(&hash)?;
        run(
            &repo,
            &["show", "--no-color", "--format=", "--end-of-options", &hash, "--", &path],
        )
    })
    .await
}

/// 读取仓库内某个文本文件的工作区内容。只服务于「给 AI 喂仓库约定文档」（CONTRIBUTING 等）：
/// 路径必须落在仓库内、有大小上限、二进制直接当不存在。
///
/// 返回 `Option`：文件不存在是**正常情况**（多数仓库没有 CONTRIBUTING.md），
/// 不该让调用方把它当错误处理；真正的读取失败（权限、编码）才返回 Err。
#[tauri::command]
pub async fn git_read_repo_file(
    repo: String,
    path: String,
    max_bytes: Option<usize>,
) -> Result<Option<String>, String> {
    offload(move || {
        check_repo_path(&path)?;
        let limit = max_bytes.unwrap_or(16_384).clamp(256, 65_536);
        let full = std::path::Path::new(&repo).join(&path);
        let meta = match std::fs::metadata(&full) {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(format!("读取 {path} 失败：{e}")),
        };
        if !meta.is_file() {
            return Ok(None);
        }
        let bytes = std::fs::read(&full).map_err(|e| format!("读取 {path} 失败：{e}"))?;
        Ok(text_prefix(&bytes, limit))
    })
    .await
}

/// 取字节前 `limit` 个字节当作文本：二进制（含 NUL）返回 None，
/// 截断点落在多字节字符中间时最多回退 3 字节找 UTF-8 边界（否则末尾多一个 U+FFFD），
/// 文件本身不是 UTF-8 时退回 lossy。
fn text_prefix(bytes: &[u8], limit: usize) -> Option<String> {
    if bytes.contains(&0) {
        return None;
    }
    let mut end = bytes.len().min(limit);
    let floor = end.saturating_sub(3);
    while end > floor && std::str::from_utf8(&bytes[..end]).is_err() {
        end -= 1;
    }
    Some(String::from_utf8_lossy(&bytes[..end]).into_owned())
}

/// 逐行归属（blame）。rev 为空 = blame 工作区内容；带 rev（如 `<hash>^`）= blame 指定版本。
/// 解析 --porcelain 输出：sha 只在首次出现的块里带 author/author-time 元信息，需按 sha 缓存
#[derive(Serialize)]
pub struct BlameLine {
    line: u32,    // 该版本文件中的行号（1-based）
    hash: String, // 最后修改该行的提交
    author: String,
    time: i64, // author-time（epoch 秒）
}

#[tauri::command]
pub async fn git_blame(repo: String, rev: Option<String>, path: String) -> Result<Vec<BlameLine>, String> {
    offload(move || {
        let mut args = vec!["blame", "--porcelain"];
        // blame 不支持 --end-of-options 与 -- 同时出现（实测报 fatal: bad revision '<path>'），
        // 所以 rev 走严格校验，path 继续靠 -- 兜底
        if let Some(r) = rev.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            check_positional("提交版本", r)?;
            args.push(r);
        }
        args.push("--");
        args.push(&path);
        let out = run(&repo, &args)?;
        let mut lines = Vec::new();
        let mut meta: std::collections::HashMap<String, (String, i64)> =
            std::collections::HashMap::new();
        let mut cur: Option<(String, u32)> = None; // (sha, 该块末行号 final-line)
        for l in out.lines() {
            if l.starts_with('\t') {
                // 内容行 = 一个归属块的结束
                if let Some((sha, line)) = cur.take() {
                    let m = meta.get(&sha).cloned().unwrap_or_default();
                    lines.push(BlameLine { line, hash: sha, author: m.0, time: m.1 });
                }
                continue;
            }
            let mut it = l.split_whitespace();
            let tok0 = it.next().unwrap_or("");
            if tok0.len() == 40 && tok0.chars().all(|c| c.is_ascii_hexdigit()) {
                // 块头：<sha> <orig-line> <final-line> [count]
                let _orig: u32 = it.next().and_then(|s| s.parse().ok()).unwrap_or(0);
                let final_line: u32 = it.next().and_then(|s| s.parse().ok()).unwrap_or(0);
                cur = Some((tok0.to_string(), final_line));
            } else if let Some(sha) = cur.as_ref().map(|(s, _)| s.clone()) {
                match tok0 {
                    "author" => {
                        let e = meta.entry(sha).or_insert((String::new(), 0));
                        e.0 = l["author".len()..].trim().to_string();
                    }
                    "author-time" => {
                        let e = meta.entry(sha).or_insert((String::new(), 0));
                        e.1 = it.next().and_then(|s| s.parse().ok()).unwrap_or(0);
                    }
                    _ => {}
                }
            }
        }
        Ok(lines)
    })
    .await
}

// ---------- 独立 blame 视图：按提交分组的整文件逐行归属 ----------
//
// 与 diff 内逐行归属（git_blame，按行返回）不同，这里一次给出「连续同提交合并后的段」，
// 供独立弹窗整文件阅读。大文件先返回 too_large 让界面确认，确认后才真正跑 blame。

/// 超过这两个阈值就先确认（2MB / 2 万行）。
const BLAME_WARN_BYTES: u64 = 2 * 1024 * 1024;
const BLAME_WARN_LINES: u32 = 20_000;
/// 硬上限：即使确认也不加载，避免一次把几百 MB 的文件读进内存。
const BLAME_HARD_BYTES: u64 = 32 * 1024 * 1024;

#[derive(Serialize)]
pub struct BlameViewLine {
    line: u32,
    text: String,
}

#[derive(Serialize)]
pub struct BlameBlock {
    hash: String,
    author: String,
    time: i64,
    subject: String,
    start: u32,
    end: u32,
    lines: Vec<BlameViewLine>,
}

#[derive(Serialize)]
pub struct BlameView {
    total_lines: u32,
    bytes: u64,
    /// 文件过大、尚未加载：blocks 为空，界面确认后用 force=true 再调一次
    too_large: bool,
    blocks: Vec<BlameBlock>,
}

struct BlameEntry {
    line: u32,
    hash: String,
    text: String,
}

/// 行数统计：末尾没有换行的最后一行也算一行（空文件为 0）。
fn count_lines(bytes: &[u8]) -> u32 {
    if bytes.is_empty() {
        return 0;
    }
    let n = bytes.iter().filter(|b| **b == b'\n').count();
    (n + usize::from(bytes.last() != Some(&b'\n'))) as u32
}

/// 解析 `--line-porcelain`：每行一个归属块（头部 + 元信息 + `\t内容`）。
/// 元信息按 sha 缓存（同一提交只解析一次），连续同提交且行号相邻的合并为一段。
fn parse_blame_blocks(out: &str) -> Vec<BlameBlock> {
    let mut meta: std::collections::HashMap<String, (String, i64, String)> =
        std::collections::HashMap::new();
    let mut cur: Option<(String, u32)> = None;
    let mut entries: Vec<BlameEntry> = Vec::new();

    for l in out.lines() {
        if let Some(text) = l.strip_prefix('\t') {
            if let Some((hash, line)) = cur.take() {
                entries.push(BlameEntry { line, hash, text: text.to_string() });
            }
            continue;
        }
        let mut it = l.split(' ');
        let tok0 = it.next().unwrap_or("");
        if tok0.len() >= 40
            && tok0.len() <= 64
            && tok0.chars().all(|c| c.is_ascii_hexdigit())
        {
            // 块头：<sha> <orig-line> <final-line> [count]
            let _orig = it.next();
            let final_line: u32 = it.next().and_then(|s| s.parse().ok()).unwrap_or(0);
            cur = Some((tok0.to_string(), final_line));
        } else if let Some((sha, _)) = cur.as_ref() {
            let e = meta.entry(sha.clone()).or_default();
            match tok0 {
                "author" => e.0 = l["author".len()..].trim().to_string(),
                "author-time" => e.1 = it.next().and_then(|s| s.parse().ok()).unwrap_or(0),
                "summary" => e.2 = l["summary".len()..].trim().to_string(),
                _ => {}
            }
        }
    }

    let mut blocks: Vec<BlameBlock> = Vec::new();
    for e in entries {
        let (author, time, subject) = meta.get(&e.hash).cloned().unwrap_or_default();
        if let Some(last) = blocks.last_mut() {
            if last.hash == e.hash && e.line == last.end.saturating_add(1) {
                last.end = e.line;
                last.lines.push(BlameViewLine { line: e.line, text: e.text });
                continue;
            }
        }
        blocks.push(BlameBlock {
            hash: e.hash,
            author,
            time,
            subject,
            start: e.line,
            end: e.line,
            lines: vec![BlameViewLine { line: e.line, text: e.text }],
        });
    }
    blocks
}

/// 取指定版本的 blob 内容。`rev:./path` 里的 `./` 让路径相对仓库根解析，
/// 避免文件名本身含冒号时被当成 `<tree>:<path>` 的额外分隔。
fn show_rev_file(repo: &str, rev: &str, path: &str) -> Result<String, String> {
    run(repo, &["show", "--no-color", "--format=", &format!("{rev}:./{path}")])
}

fn blame_view_impl(
    repo: &str,
    rev: Option<&str>,
    path: &str,
    force: bool,
) -> Result<BlameView, String> {
    check_repo_path(path)?;
    let rev = rev.map(str::trim).filter(|s| !s.is_empty());
    if let Some(r) = rev {
        check_positional("提交版本", r)?;
    }

    // 先量大小/行数：大文件不确认就不跑 blame，避免白白卡住界面几十秒
    let (bytes, lines) = match rev {
        Some(r) => {
            let size: u64 = run(repo, &["cat-file", "-s", &format!("{r}:./{path}")])
                .map_err(|e| format!("这个版本里读不到 {path}：{e}"))?
                .trim()
                .parse()
                .map_err(|_| "读取文件大小失败".to_string())?;
            if size > BLAME_HARD_BYTES {
                return Err(format!(
                    "文件过大（{}），无法加载 blame。",
                    human_bytes(size)
                ));
            }
            let text = show_rev_file(repo, r, path)?;
            (text.len() as u64, count_lines(text.as_bytes()))
        }
        None => {
            let full = std::path::Path::new(repo).join(path);
            let meta = std::fs::metadata(&full)
                .map_err(|e| format!("读取 {path} 失败：{e}"))?;
            if meta.len() > BLAME_HARD_BYTES {
                return Err(format!(
                    "文件过大（{}），无法加载 blame。",
                    human_bytes(meta.len())
                ));
            }
            let data = std::fs::read(&full).map_err(|e| format!("读取 {path} 失败：{e}"))?;
            (data.len() as u64, count_lines(&data))
        }
    };

    if !force && (bytes > BLAME_WARN_BYTES || lines > BLAME_WARN_LINES) {
        return Ok(BlameView { total_lines: lines, bytes, too_large: true, blocks: Vec::new() });
    }

    let mut args = vec!["blame", "--line-porcelain"];
    if let Some(r) = rev {
        args.push(r);
    }
    // blame 不认 pathspec magic（实测 `:(literal)x` 报 no such path），
    // 但 `--` 之后的原始路径按字面查找，`[ ]` 等字符不会当通配符。
    args.push("--");
    args.push(path);
    let out = run(repo, &args)?;
    Ok(BlameView {
        total_lines: lines,
        bytes,
        too_large: false,
        blocks: parse_blame_blocks(&out),
    })
}

fn human_bytes(n: u64) -> String {
    if n >= 1024 * 1024 {
        format!("{:.1} MB", n as f64 / (1024.0 * 1024.0))
    } else if n >= 1024 {
        format!("{:.1} KB", n as f64 / 1024.0)
    } else {
        format!("{n} B")
    }
}

/// 独立 blame 视图：`rev` 为空 = 工作区内容，否则 blame 指定版本。
/// `force=false` 时大文件只返回 too_large，由用户确认后再用 force=true 加载。
#[tauri::command]
pub async fn git_blame_view(
    repo: String,
    rev: Option<String>,
    path: String,
    force: bool,
) -> Result<BlameView, String> {
    offload(move || blame_view_impl(&repo, rev.as_deref(), &path, force)).await
}

/// 把文本写入指定路径（AI 报告/解释导出用；路径来自系统保存对话框）
#[tauri::command]
pub async fn git_write_file(path: String, content: String) -> Result<(), String> {
    offload(move || std::fs::write(&path, content).map_err(|e| format!("写入失败: {e}")))
    .await
}

/// 读取任意路径的文本文件（工作流配置导入用；路径来自系统打开对话框）。
/// 与 git_write_file 对称：这两个只管系统对话框给的路径，不碰仓库。
/// 非 UTF-8 内容直接判错 —— 配置文件不可能是二进制，静默当乱码解析会生成一堆看似
/// 合法、实则错误的工作流。
#[tauri::command]
pub async fn git_read_file(path: String) -> Result<String, String> {
    offload(move || {
        std::fs::read(&path)
            .map_err(|e| format!("读取失败: {e}"))
            .and_then(|bytes| String::from_utf8(bytes).map_err(|_| "文件不是 UTF-8 文本".to_string()))
    })
    .await
}

// ---------- amend / 撤销提交 ----------

/// 追加到上次提交（amend）：message 非空时同时更新提交信息，否则保留原信息（--no-edit）。
/// 是否已推送的警告由前端确认框负责
#[tauri::command]
pub async fn git_amend(repo: String, message: Option<String>) -> Result<(), String> {
    offload(move || {
        let msg = message.as_deref().map(str::trim).unwrap_or("");
        // alias.commit=commit 防全局别名劫持（同 git_commit）
        let args: Vec<&str> = if msg.is_empty() {
            vec!["-c", "alias.commit=commit", "commit", "--amend", "--no-edit"]
        } else {
            vec!["-c", "alias.commit=commit", "commit", "--amend", "-m", msg]
        };
        // 与 git_commit 一致：amend 同样会跑 pre-commit hook
        run_keep_both(&repo, &args).map(|_| ())
    })
    .await
}

/// 撤销最近一次提交：soft 重置到 HEAD~1，全部改动回到暂存区，工作区不动。
/// 根提交（仓库唯一提交）没有 HEAD~1，git 会报错，前端按提交数禁用按钮兜底
#[tauri::command]
pub async fn git_undo_commit(repo: String) -> Result<(), String> {
    offload(move || {
        run(
            &repo,
            &["-c", "alias.reset=reset", "reset", "--soft", "HEAD~1"],
        )
        .map(|_| ())
    })
    .await
}

// ---------- stash（暂存架） ----------

#[derive(Serialize)]
pub struct StashEntry {
    index: u32,      // stash@{N} 的 N
    hash: String,
    date: String,    // 相对日期（与历史区 --date=relative 风格一致）
    subject: String, // reflog 主题：WIP on <分支>: ... / On <分支>: 自定义备注
}

/// stash 列表（stash list 接受 log 的 --format）
#[tauri::command]
pub async fn git_stash_list(repo: String) -> Result<Vec<StashEntry>, String> {
    offload(move || {
        let out = run(
            &repo,
            &[
                "-c",
                "alias.stash=stash",
                "stash",
                "list",
                "--format=%gd%x1f%H%x1f%ar%x1f%gs",
            ],
        )?;
        Ok(out
            .lines()
            .filter_map(|l| {
                let f: Vec<&str> = l.split('\x1f').collect();
                (f.len() == 4).then(|| StashEntry {
                    index: f[0]
                        .trim_start_matches("stash@{")
                        .trim_end_matches('}')
                        .parse()
                        .unwrap_or(0),
                    hash: f[1].into(),
                    date: f[2].into(),
                    subject: f[3].into(),
                })
            })
            .collect())
    })
    .await
}

/// 收纳当前改动到 stash（含暂存区与工作区）；include_untracked 时 -u 一并收未跟踪文件。
/// 没有改动时 git 仍以退出码 0 结束并输出 "No local changes to save"，这里转成明确报错
#[tauri::command]
pub async fn git_stash_push(
    repo: String,
    message: Option<String>,
    include_untracked: bool,
) -> Result<(), String> {
    offload(move || {
        let mut args = vec!["-c", "alias.stash=stash", "stash", "push"];
        if include_untracked {
            args.push("-u");
        }
        let msg = message.as_deref().map(str::trim).unwrap_or("");
        if !msg.is_empty() {
            args.push("-m");
            args.push(msg);
        }
        let out = run(&repo, &args)?;
        if out.contains("No local changes to save") {
            return Err("没有可收纳的改动：暂存区和工作区都是干净的".into());
        }
        Ok(())
    })
    .await
}

/// 恢复 stash：pop=true 恢复并删除记录（发生冲突时 git 会自动保留记录）；
/// pop=false 仅恢复（apply），记录始终保留
#[tauri::command]
pub async fn git_stash_apply(repo: String, index: u32, pop: bool) -> Result<(), String> {
    offload(move || {
        let sub = if pop { "pop" } else { "apply" };
        run(
            &repo,
            &[
                "-c",
                "alias.stash=stash",
                "stash",
                sub,
                &format!("stash@{{{}}}", index),
            ],
        )
        .map(|_| ())
    })
    .await
}

/// 删除一条 stash 记录（不恢复内容，记录丢弃后不可找回）
#[tauri::command]
pub async fn git_stash_drop(repo: String, index: u32) -> Result<(), String> {
    offload(move || {
        run(
            &repo,
            &[
                "-c",
                "alias.stash=stash",
                "stash",
                "drop",
                &format!("stash@{{{}}}", index),
            ],
        )
        .map(|_| ())
    })
    .await
}

// ---------- tag ----------

#[derive(Serialize)]
pub struct TagEntry {
    name: String,
    annotated: bool, // 附注标签（-a，带独立 message）
    target: String,  // 指向的 commit 全 hash（附注标签取解引用后的提交）
    date: String,    // 相对日期
    message: String, // 附注信息；轻量标签为空串
}

/// tag 列表：for-each-ref，附注标签用 *objectname 解引用到真实提交。
/// 注意 for-each-ref 的 format 不支持 %x1f 转义（会原样输出），用真实 tab 分隔——
/// ref 名不允许控制字符、contents:subject 恒为单行，tab 不会撞内容
#[tauri::command]
pub async fn git_tag_list(repo: String) -> Result<Vec<TagEntry>, String> {
    offload(move || {
        let out = run(
            &repo,
            &[
                "for-each-ref",
                "refs/tags",
                "--format=%(refname:short)\t%(objecttype)\t%(if)%(*objectname)%(then)%(*objectname)%(else)%(objectname)%(end)\t%(creatordate:relative)\t%(contents:subject)",
            ],
        )?;
        Ok(out
            .lines()
            .filter_map(|l| {
                let f: Vec<&str> = l.split('\t').collect();
                (f.len() == 5).then(|| TagEntry {
                    name: f[0].into(),
                    annotated: f[1] == "tag",
                    target: f[2].into(),
                    date: f[3].into(),
                    message: if f[1] == "tag" { f[4].into() } else { String::new() },
                })
            })
            .collect())
    })
    .await
}

/// 新建 tag：message 非空 = 附注标签（-a -m），否则轻量标签；target 为空时打在当前 HEAD
#[tauri::command]
pub async fn git_tag_create(
    repo: String,
    name: String,
    message: Option<String>,
    target: Option<String>,
) -> Result<(), String> {
    offload(move || {
        let name = name.trim();
        // 以 - 开头会被当成 git 选项，提前拦下；其余合法性（重名等）交给 git 校验
        check_positional("标签名", name)?;
        if name.contains(char::is_whitespace) {
            return Err("标签名不能包含空格".into());
        }
        let mut args: Vec<String> = vec!["-c".into(), "alias.tag=tag".into(), "tag".into()];
        let msg = message.as_deref().map(str::trim).unwrap_or("");
        if !msg.is_empty() {
            args.push("-a".into());
            args.push(name.into());
            args.push("-m".into());
            args.push(msg.into());
        } else {
            args.push(name.into());
        }
        let t = target.as_deref().map(str::trim).unwrap_or("");
        if !t.is_empty() {
            if !t.chars().all(|c| c.is_ascii_hexdigit()) {
                return Err("非法的 commit hash".into());
            }
            args.push(t.into());
        }
        let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
        run(&repo, &arg_refs).map(|_| ())
    })
    .await
}

/// 删除本地 tag（远程同名 tag 不受影响，需在终端 push origin :refs/tags/<name>）
#[tauri::command]
pub async fn git_tag_delete(repo: String, name: String) -> Result<(), String> {
    offload(move || {
        let name = name.trim();
        check_positional("标签名", name)?;
        run(&repo, &["-c", "alias.tag=tag", "tag", "-d", "--end-of-options", name]).map(|_| ())
    })
    .await
}

/// 推送单个 tag 到 origin
#[tauri::command]
pub async fn git_tag_push(repo: String, name: String) -> Result<(), String> {
    offload(move || {
        let name = name.trim();
        check_positional("标签名", name)?;
        // remote 之后接 --end-of-options，refspec 只在它之后解析（实测 2.47）
        run(&repo, &["push", "origin", "--end-of-options", name]).map(|_| ())
    })
    .await
}

/// 推送全部 tag（--tags）。不改变任何已有分支的上游跟踪。
#[tauri::command]
pub async fn git_tag_push_all(repo: String) -> Result<(), String> {
    offload(move || {
        // alias.push=push：防止用户把 push 别名改成带 --mirror 之类的破坏性命令
        run(&repo, &["-c", "alias.push=push", "push", "origin", "--tags"]).map(|_| ())
    })
    .await
}

/// 标签名校验：在 check_positional 之上再叠一层 `git check-ref-format`（权威规则）。
/// 前端有同一份纯函数，这里保留是为了防止绕过前端直接 invoke。
fn check_tag_name(repo: &str, name: &str) -> Result<(), String> {
    check_positional("标签名", name)?;
    // 与前端 tags.ts 保持一致：只额外拒绝 ASCII 空格；tab/换行等控制字符已由
    // check_positional 拦下，别的 Unicode 空白 git 本身允许
    if name.contains(' ') {
        return Err("标签名不能包含空格".into());
    }
    let full = format!("refs/tags/{name}");
    let out = output_with_timeout(git_command(repo, &["check-ref-format", &full]), TIMEOUT_LOCAL)?;
    if out.status.success() {
        Ok(())
    } else {
        Err(format!(
            "标签名「{name}」不合法：不能包含 ~ ^ : ? * [ \\ 等字符，也不能以 . 或 .lock 结尾"
        ))
    }
}

/// 读旧标签的指向与附注信息，供重命名时复刻（轻量标签只保留 target）。
struct TagSource {
    annotated: bool,
    target: String,
    message: String,
}

fn read_tag_source(repo: &str, name: &str) -> Result<TagSource, String> {
    let full = format!("refs/tags/{name}");
    let obj = run(repo, &["rev-parse", "--verify", "--quiet", &full])
        .map_err(|_| format!("本地没有标签「{name}」"))?;
    let obj = obj.trim();
    let kind = run(repo, &["cat-file", "-t", obj])?;
    if kind.trim() != "tag" {
        // 轻量标签直接指向对象（通常 commit，也允许 tree/blob）
        return Ok(TagSource {
            annotated: false,
            target: obj.to_string(),
            message: String::new(),
        });
    }
    // 附注标签：cat-file -p 输出 tag 对象的头部（object/type/tag/tagger…）与正文
    let raw = run(repo, &["cat-file", "-p", obj])?;
    let (headers, body) = raw.split_once("\n\n").unwrap_or((raw.as_str(), ""));
    let target = headers
        .lines()
        .find_map(|l| l.strip_prefix("object "))
        .ok_or_else(|| format!("无法解析标签「{name}」的对象头"))?
        .trim()
        .to_string();
    Ok(TagSource {
        annotated: true,
        target,
        message: body.trim_end_matches('\n').to_string(),
    })
}

/// 重命名本地标签：先建新名（同名冲突 / 新名非法都会失败且不动旧标签），成功后再删旧名。
/// 远程同名标签不会自动跟着改，前端会提示用户手动推送新名并删除远程旧名。
#[tauri::command]
pub async fn git_tag_rename(repo: String, old_name: String, new_name: String) -> Result<(), String> {
    offload(move || {
        let old_name = old_name.trim();
        let new_name = new_name.trim();
        check_tag_name(&repo, old_name)?;
        check_tag_name(&repo, new_name)?;
        if old_name == new_name {
            return Err("新标签名与原名称相同".into());
        }
        // 先确认新名没被占用：git tag 本身也会拒绝，但提前报错更清楚，也保证不碰旧标签
        if run(
            &repo,
            &["rev-parse", "--verify", "--quiet", &format!("refs/tags/{new_name}")],
        )
        .is_ok()
        {
            return Err(format!("已存在同名标签「{new_name}」，请换一个名字"));
        }
        let src = read_tag_source(&repo, old_name)?;
        let target = src.target;
        let mut create: Vec<String> = vec!["-c".into(), "alias.tag=tag".into(), "tag".into()];
        if src.annotated {
            create.extend(["-a".into(), new_name.to_string(), "-m".into(), src.message, target]);
        } else {
            create.extend([new_name.to_string(), target]);
        }
        let create_args: Vec<&str> = create.iter().map(String::as_str).collect();
        run(&repo, &create_args)
            .map_err(|e| format!("创建标签「{new_name}」失败，原标签未改动：{e}"))?;
        run(
            &repo,
            &["-c", "alias.tag=tag", "tag", "-d", "--end-of-options", old_name],
        )
        .map_err(|e| {
            format!("已创建「{new_name}」，但删除旧标签「{old_name}」失败：{e}。两个标签现在同时存在")
        })?;
        Ok(())
    })
    .await
}

/// 解析 `git ls-remote --tags` 的输出。附注标签会同时出现 `refs/tags/x` 与
/// `refs/tags/x^{}` 两行，后者是解引用后的提交，必须归并到同一个名字。
fn parse_ls_remote_tags(out: &str) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for line in out.lines() {
        let Some((_, refname)) = line.split_once('\t') else {
            continue;
        };
        let Some(name) = refname.strip_prefix("refs/tags/") else {
            continue;
        };
        let name = name.strip_suffix("^{}").unwrap_or(name);
        if name.is_empty() || names.iter().any(|n| n == name) {
            continue;
        }
        names.push(name.to_string());
    }
    names
}

/// origin 上现有的标签名（网络调用；只读）
#[tauri::command]
pub async fn git_tag_remote_list(repo: String) -> Result<Vec<String>, String> {
    offload(move || {
        run(&repo, &["ls-remote", "--tags", "origin"])
            .map(|out| parse_ls_remote_tags(&out))
            .map_err(|e| format!("读取 origin 的标签失败：{e}"))
    })
    .await
}

/// 删除 origin 上的同名标签：先 ls-remote 确认它存在，不存在时给明确提示而不是抛 git 原文。
/// 只删远程，本地标签保留。push 用 refspec `:refs/tags/<name>`。
#[tauri::command]
pub async fn git_tag_remote_delete(repo: String, name: String) -> Result<(), String> {
    offload(move || {
        let name = name.trim();
        check_tag_name(&repo, name)?;
        let out = run(&repo, &["ls-remote", "--tags", "origin", &format!("refs/tags/{name}")])
            .map_err(|e| format!("读取 origin 的标签失败：{e}"))?;
        if !parse_ls_remote_tags(&out).iter().any(|n| n == name) {
            return Err(format!("origin 上没有标签「{name}」，无需删除（本地标签保持不变）"));
        }
        run(
            &repo,
            &[
                "-c",
                "alias.push=push",
                "push",
                "origin",
                "--end-of-options",
                &format!(":refs/tags/{name}"),
            ],
        )
        .map_err(|e| {
            if e.contains("does not exist") || e.contains("unable to delete") {
                format!("origin 上已没有标签「{name}」（可能刚被他人删除）")
            } else {
                e
            }
        })
        .map(|_| ())
    })
    .await
}

/// 克隆远程仓库到本地（dest 为完整目标路径，须不存在或为空目录）。
/// cwd 用 dest 的父目录；url 前加 `--` 防止以 - 开头的地址被当成选项。
/// 认证走系统 credential helper（GIT_TERMINAL_PROMPT=0 只是禁掉终端交互输密码）
#[tauri::command]
pub async fn git_clone(url: String, dest: String) -> Result<(), String> {
    offload(move || {
        let url = url.trim();
        let dest = dest.trim();
        if url.is_empty() || dest.is_empty() {
            return Err("远程地址和目标路径不能为空".into());
        }
        let parent = std::path::Path::new(dest)
            .parent()
            .and_then(|p| p.to_str())
            .ok_or_else(|| "目标路径不合法".to_string())?;
        if parent.is_empty() || !std::path::Path::new(parent).is_dir() {
            return Err(format!("目标父目录不存在: {parent}"));
        }
        run(parent, &["clone", "--", url, dest]).map(|_| ())
    })
    .await
}

// ---------- M10：.gitignore / cherry-pick / Release Notes 数据 ----------

/// 把路径追加进仓库根 .gitignore（整行已存在则跳过；文件不存在则创建）
#[tauri::command]
pub async fn git_ignore_add(repo: String, path: String) -> Result<(), String> {
    offload(move || {
        let p = path.trim();
        if p.is_empty() {
            return Err("路径不能为空".into());
        }
        let f = std::path::Path::new(&repo).join(".gitignore");
        // 读不到就当成空文件来追加；但**读取失败≠文件不存在**：非 UTF-8（中文 Windows 上
        // GBK 编码很常见）会让 read_to_string 报错，之前用 unwrap_or_default 把它吞成空串，
        // 紧接着写回就把整份 .gitignore 清空了。这里只对 NotFound 放行，其余一律中止。
        let mut content = match std::fs::read_to_string(&f) {
            Ok(c) => c,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
            Err(_) => {
                return Err(
                    "现有 .gitignore 不是 UTF-8 编码，为避免覆盖其内容已中止（请先转为 UTF-8）"
                        .into(),
                )
            }
        };
        if content.lines().any(|l| l.trim() == p) {
            return Ok(());
        }
        if !content.is_empty() && !content.ends_with('\n') {
            content.push('\n');
        }
        content.push_str(p);
        content.push('\n');
        std::fs::write(&f, content).map_err(|e| format!("写入 .gitignore 失败: {e}"))
    })
    .await
}

/// cherry-pick 单个提交到当前分支；空拣选/冲突交给 humanize
#[tauri::command]
pub async fn git_cherry_pick(repo: String, hash: String) -> Result<(), String> {
    offload(move || {
        check_hex(&hash)?;
        run(
            &repo,
            &[
                "-c",
                "alias.cherry-pick=cherry-pick",
                "cherry-pick",
                hash.trim(),
            ],
        )
        .map(|_| ())
    })
    .await
}

#[derive(Serialize)]
pub struct CommitBrief {
    hash: String,   // 短 hash
    author: String,
    date: String,   // YYYY-MM-DD
    subject: String,
}

/// Release Notes 数据：from..to 区间内的提交清单（from 空 = 全部可达提交；to 空 = HEAD）。
/// from 允许 tag 名（如 v1.0），只拦 - 开头防选项注入，其余交给 git 校验
#[tauri::command]
pub async fn git_commits_range(
    repo: String,
    from: String,
    to: Option<String>,
) -> Result<Vec<CommitBrief>, String> {
    offload(move || {
        let from = from.trim();
        let to = to.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or("HEAD");
        if from.starts_with('-') || to.starts_with('-') {
            return Err("非法的提交范围".into());
        }
        let range = if from.is_empty() {
            to.to_string()
        } else {
            format!("{from}..{to}")
        };
        let out = run(
            &repo,
            &["log", &range, "--pretty=%h%x1f%an%x1f%ad%x1f%s", "--date=short"],
        )?;
        Ok(out
            .lines()
            .filter_map(|l| {
                let f: Vec<&str> = l.split('\x1f').collect();
                (f.len() == 4).then(|| CommitBrief {
                    hash: f[0].into(),
                    author: f[1].into(),
                    date: f[2].into(),
                    subject: f[3].into(),
                })
            })
            .collect())
    })
    .await
}

/// HEAD 可达的最近 tag（git describe --tags --abbrev=0）；无 tag 返回空串。
/// Release Notes 的默认对比起点
#[tauri::command]
pub async fn git_latest_tag(repo: String) -> Result<String, String> {
    offload(move || {
        Ok(run(&repo, &["describe", "--tags", "--abbrev=0"])
            .unwrap_or_default()
            .trim()
            .to_string())
    })
    .await
}

/// 判断路径是否是 git 仓库（拖拽文件夹进窗口打开时校验）
#[tauri::command]
pub async fn git_check_repo(path: String) -> Result<bool, String> {
    offload(move || {
        Ok(run(&path, &["rev-parse", "--is-inside-work-tree"])
            .map(|o| o.trim() == "true")
            .unwrap_or(false))
    })
    .await
}

/// 在 path 下执行 git init。path 本身还不是仓库，所以只能靠 current_dir 定位，
/// run() 的 repo 参数正好就是 cwd。已存在仓库时 git init 是幂等的（会重新初始化）。
#[tauri::command]
pub async fn git_init(path: String) -> Result<(), String> {
    offload(move || {
        let path = path.trim();
        if path.is_empty() {
            return Err("目录不能为空".into());
        }
        if !std::path::Path::new(path).is_dir() {
            return Err(format!("目录不存在: {path}"));
        }
        run(path, &["init"]).map(|_| ())
    })
    .await
}

// ---------- 后悔药与多步操作（M19） ----------

#[derive(Serialize)]
pub struct ReflogEntry {
    hash: String,
    /// `HEAD@{3}` 这类选择器。它跟 `stash@{n}` 一样是**按位置编号**的，列表一变同一编号就
    /// 指向另一条记录 —— 所以「回到这一步」永远回传 hash，不回传 selector
    selector: String,
    /// git 自己记的动作摘要，如 `commit: 修复 x` / `reset: moving to HEAD~1`
    action: String,
    date: String,
}

/// reflog：当前 HEAD 最近 200 次位置变动。
///
/// 应用里 6 个破坏性出口都有确认框，但确认框只防「点错」，防不了「点对了想错了」。
/// 这是那一层缺失的兜底。
#[tauri::command]
pub async fn git_reflog(repo: String) -> Result<Vec<ReflogEntry>, String> {
    offload(move || {
        let out = match run(
            &repo,
            &[
                "reflog",
                "--date=relative",
                "--no-color",
                "-n",
                "200",
                "--pretty=format:%H%x1f%gd%x1f%gs%x1f%ad",
            ],
        ) {
            Ok(o) => o,
            // 空仓库还没有 reflog，不算错误
            Err(e) if e.contains("does not have any commits yet") => return Ok(vec![]),
            Err(e) => return Err(e),
        };
        Ok(out
            .lines()
            .filter_map(|l| {
                let f: Vec<&str> = l.split('\x1f').collect();
                (f.len() == 4).then(|| ReflogEntry {
                    hash: f[0].into(),
                    selector: f[1].into(),
                    action: f[2].into(),
                    date: f[3].into(),
                })
            })
            .collect())
    })
    .await
}

/// 回到某个提交。mode = `hard`（工作区一起回到那一刻，会丢未提交改动）或
/// `soft`（只挪 HEAD，改动全部留在暂存区）。
#[tauri::command]
pub async fn git_reset_to(repo: String, hash: String, mode: Option<String>) -> Result<(), String> {
    offload(move || {
        check_hex(&hash)?;
        let hard = !matches!(mode.as_deref(), Some("soft"));
        let flag = if hard { "--hard" } else { "--soft" };
        run(
            &repo,
            &["-c", "alias.reset=reset", "reset", flag, hash.trim()],
        )
        .map(|_| ())
    })
    .await
}

#[derive(Serialize)]
#[derive(Debug)]
pub struct ResetCleanReport {
    /// 被丢弃的已跟踪改动条目数（工作区 + 暂存区，重命名算一条）
    discarded: u32,
    /// 被删掉的未跟踪条目数（-uall，一个文件算一条）
    removed: u32,
    /// 顺手放弃掉的多步操作（merge / cherry-pick / revert / rebase），没有就是 None
    aborted: Option<String>,
    /// 因「未提交的 .gitignore 是忽略规则的来源」而被主动保留的数量
    kept_ignores: u32,
    /// 重置后仍然存在的条目数：嵌套仓库（`clean` 不带 `-ff` 不动它）、被删掉 `.gitignore`
    /// 后由「忽略」变「未跟踪」的目录、超长路径等。>0 时说明「已重置但不完全干净」，
    /// 不能对用户报「都是干净的」。
    leftover: u32,
    /// 非致命提示（例如 clean 因文件被占用没能整轮跑完）。有值就说明「重置了但不完美」，
    /// 上层直接展示原文即可。
    note: Option<String>,
}

/// 把工作区恢复到「刚 clone 下来」的干净状态：放弃进行中的合并/拣选/撤销/变基，
/// 已跟踪文件全部回到 HEAD，再删掉未跟踪文件与目录。
///
/// **刻意不带 `-x`**：`.gitignore` 忽略的（node_modules / target / dist）不动 ——
/// 删了要重装重编，那不叫「代码脏」。
/// 空仓库没有 HEAD，`reset --hard` 会报 ambiguous argument，所以先探一下，改清空索引。
#[tauri::command]
pub async fn git_reset_clean(repo: String) -> Result<ResetCleanReport, String> {
    offload(move || {
        // 一律在仓库根上执行：仓库可能以子目录身份打开（用户选中了 `repo/sub`），
        // 而 `clean` 的生效范围跟着 cwd 走 —— 在 sub/ 里跑只会清 sub/，
        // 根上的未跟踪文件永远清不掉，看起来就是「怎么点都不干净」。
        let root = run(&repo, &["rev-parse", "--show-toplevel"])
            .map(|s| s.trim().to_string())
            .unwrap_or_else(|_| repo.clone());

        // 空仓库没有 HEAD：`reset --hard` 会报 ambiguous argument。
        // 清空索引后这些文件变成未跟踪，交给后面的 clean 收走 —— 否则它们留在索引里、
        // 文件也还在，报告却说「丢弃了 N 个改动」，是骗人的。
        let has_head = run(&root, &["rev-parse", "--verify", "-q", "HEAD"]).is_ok();
        if !has_head {
            run(&root, &["read-tree", "--empty"])?;
        }

        // 先数一遍：重置之后就数不出来了。用 status 自己数，不解析 `clean -n` 的英文文案
        // （git 本地化一改，`Would remove` 就匹配不上，计数会静默变 0）。
        // `-uall` 不能省：`status.showUntrackedFiles=no` 时默认输出为空，会出现
        // 「文件被删光了、提示却说工作区本来就是干净的」。
        let before = run(&root, &["status", "--porcelain=v1", "-uall"])?;
        let (discarded, untracked_before) = count_pending(&root, &before);

        // 退出进行中的多步操作。**abort 被 git 拒绝不算致命**：索引与工作区不一致时
        // （冲突已 add 之后又改动该文件）abort 会拒绝执行，而紧随其后的 reset --hard
        // 照样能把 MERGE_HEAD 清掉 —— 所以失败先记下，reset 之后再重试一次。
        let mut aborted: Option<String> = None;
        let mut abort_err = String::new();
        if let Some(op) = detect_op(&root)? {
            aborted = Some(display_op(&root, &op));
            if let Err(e) = run(&root, &abort_args(&root, &op)?) {
                abort_err = e;
            }
        }

        // clean 必须排在 reset **之前**：`reset --hard` 会把 `.gitignore` 还原成 HEAD 版本，
        // 用户本地新加的忽略规则会在那一刻失效，随后 clean 就把它本来在保护的目录删掉 ——
        // 而确认框承诺的正是「被 .gitignore 忽略的文件保持不动」。
        // clean 只认**工作区**的 .gitignore。用户若刚把 .gitignore 删掉、或删掉其中
        // `node_modules/` 那一行，这些目录在 clean 眼里就是「未跟踪」，会连 node_modules /
        // dist / target 一起删 —— 而确认框承诺的正是「被忽略的文件不动」。所以把 HEAD 版本的
        // 规则也并进 `-e`：两套规则同时生效，宁可多留（留给 leftover 报出来）也不能多删。
        // **clean 必须保住 .gitignore 本身**：未提交的 `.gitignore` 在 clean 眼里也是未跟踪文件。
        // 第一轮它还能替 node_modules 挡一下（工作区规则当时还在），但文件被删掉后规则就没了，
        // 用户看到 leftover 提示再点第二次时，node_modules / dist 会连根删掉。
        //（真实事故路径，见 docs/BUGS.md）
        let (mut head_ignores, truncated) = head_ignore_patterns(&root);
        // 用户把 core.excludesFile 指向仓库内的相对文件时，那个文件本身也得保住：
        // `clean` 先删掉它，下一轮就一条全局规则都不剩了。
        let kept_excludes = configured_excludes_in_repo(&root);
        if let Some(rel) = kept_excludes.as_deref() {
            // 文件名里的 `*` `?` `[` 会被 clean 的 `-e` 当通配符：不转义就保护不到，
            // 这个文件被删之后下一轮一条全局规则都不剩。
            head_ignores.push(format!("/{}", escape_glob(rel)));
        }
        let mut notes: Vec<String> = Vec::new();
        if truncated {
            notes.push("忽略规则太多，超出上限的部分没有参与保护".to_string());
        }
        let excludes = write_excludes(&root, &head_ignores)?;
        let mut clean_args: Vec<String> = Vec::new();
        if let Some(tmp) = &excludes {
            let path = tmp
                .0
                .as_ref()
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default();
            clean_args.push("-c".to_string());
            clean_args.push(format!("core.excludesFile={path}"));
        }
        clean_args.extend(["clean", "-fd", "-e", ".gitignore"].map(str::to_string));
        let clean_refs: Vec<&str> = clean_args.iter().map(String::as_str).collect();
        // clean 可能因为文件被占用（Windows 开了就别想删）整体失败。它失败就整个中止的话，
        // 用户点一次什么都没变；而降级继续 reset 后，残留会在最后被 leftover 如实数出来。
        let clean_err = run(&root, &clean_refs).err();

        // 「删掉了几个」= 清理前后未跟踪条目之差。直接数清理前的状态会把嵌套仓库这类
        // clean 跳过的条目也算成「已删除」，和 leftover 重复报同一件事。
        let removed = untracked_before.saturating_sub(
            run(&root, &["status", "--porcelain=v1", "-uall"])?
                .lines()
                .filter(|l| l.starts_with("??"))
                .count() as u32,
        );

        if has_head {
            run(&root, &["-c", "alias.reset=reset", "reset", "--hard", "HEAD"])?;
        }

        // 重试：此时索引已经等于 HEAD，之前被「not uptodate」拒掉的 abort 通常就能跑了。
        // 少了这一步，`git am` + `MM` 这种组合会「改动已销毁、报错、状态还卡着」，得点第二次。
        if detect_op(&root)?.is_some() {
            if let Some(op) = detect_op(&root)? {
                aborted = Some(display_op(&root, &op));
                if let Err(e) = run(&root, &abort_args(&root, &op)?) {
                    if abort_err.is_empty() {
                        abort_err = e;
                    }
                }
            }
        }

        let mut sub_removed = 0u32;
        // 子模块：顶层 `reset --hard` 与 `clean` 都不进 submodule，不清的话顶层永远显示 ` M sub`。
        // 子模块内部要单独走一遍，而且**同样先 clean 再 reset**、同样要带上它自己 HEAD 版本的
        // 忽略规则 —— 否则子模块的 .gitignore 被删/改窄时，它的 node_modules、target 会被删掉，
        // 而顶层 leftover 还是 0，前端一句都不提。
        let mut sub_kept_ignores = 0u32;
        let mut sub_ignore_touched = false;
        for sub in submodule_paths(&root) {
            let sub_dir = format!("{}/{}", root.trim_end_matches('/'), sub);
            // 未初始化（deinit）的子模块里 `-C sub` 只是个空目录，后续 rev-parse/status 会
            // 向上落到父仓库上：既会误报「指针漂移」，`clean` 也会跑在父仓库上下文里。
            if !std::path::Path::new(&sub_dir).join(".git").exists() {
                continue;
            }
            let (sub_ignores, sub_truncated) = head_ignore_patterns(&sub_dir);
            if sub_truncated {
                notes.push(format!(
                    "子模块 {sub} 的忽略规则超过上限，超出部分没有参与保护"
                ));
            }
            let sub_excludes = write_excludes(&sub_dir, &sub_ignores).map_err(|err| {                format!("父仓库已清理完成，但子模块 {sub} 未能清理：{err}")            })?;
            let mut sub_args: Vec<String> = Vec::new();
            if let Some(tmp) = &sub_excludes {
                let path = tmp
                    .0
                    .as_ref()
                    .map(|p| p.to_string_lossy().replace('\\', "/"))
                    .unwrap_or_default();
                sub_args.push("-c".to_string());
                sub_args.push(format!("core.excludesFile={path}"));
            }
            sub_args.extend(["clean", "-fdq", "-e", ".gitignore"].map(str::to_string));
            let sub_refs: Vec<&str> = sub_args.iter().map(String::as_str).collect();
            // 子模块内部的未跟踪文件不在父仓库的 status 里，不单独数就会「删了但不计入 removed」
            let count_sub_untracked = |dir: &str| -> u32 {
                run(dir, &["status", "--porcelain", "-uall"])
                    .map(|o| o.lines().filter(|l| l.starts_with("?? ")).count() as u32)
                    .unwrap_or(0)
            };
            let sub_untracked_before = count_sub_untracked(&sub_dir);
            // 尽力而为：一个子模块失败不该拦住别的，最后由 leftover 如实报告
            let _ = run(&sub_dir, &sub_refs);
            let _ = run(&sub_dir, &["reset", "--hard", "-q", "HEAD"]);
            sub_removed += sub_untracked_before.saturating_sub(count_sub_untracked(&sub_dir));
            if let Ok(st) = run(&sub_dir, &["status", "--porcelain", "-uall"]) {
                sub_kept_ignores += count_kept_ignores(&st);
            }
            if let Ok(st) = run(&sub_dir, &["status", "--porcelain", "-uall"]) {
                if gitignore_touched(&st) {
                    sub_ignore_touched = true;
                }
            }
            // 子模块停在别的提交时，清干净工作区也还是显示 ` M sub`：指针要对齐 gitlink 才行，
            // 而 `submodule update --force` 会销毁子模块里的本地提交，不能替用户决定。
            // 这里只负责把「不一致」说清楚，别让 toast 笼统归咎于「嵌套仓库、子模块等」。
            if let Some((cur, want)) = submodule_drift(&root, &sub) {
                notes.push(format!(
                    "子模块 {sub} 停在 {}，与父仓库记录的 {} 不一致，需手动对齐",
                    &cur[..cur.len().min(7)],
                    &want[..want.len().min(7)],
                ));
            }
        }

        // 复查：中间态没能退出去就别假装成功（`reset --hard` 清不掉 rebase-apply 这类目录）
        if let Some(op) = detect_op(&root)? {
            let hint = if abort_err.is_empty() {
                String::new()
            } else {
                format!("：{abort_err}")
            };
            let shown = display_op(&root, &op);
            return Err(format!(
                "无法退出 {shown} 状态{hint}。已跟踪的改动已被重置，请手动处理后再试"
            ));
        }

        // 现状复查：`clean -fd` 删不掉嵌套仓库（要 `-ff`，但那会把用户自己的 clone 也删了），
        // 也不保证删得掉长路径/被锁的文件。数出来如实报告，不要谎报「干净」。
        let removed = removed + sub_removed;
        if sub_kept_ignores > 0 {
            notes.push(format!(
                "子模块里保留了 {sub_kept_ignores} 个未提交的 .gitignore（忽略规则的来源，不能删）"
            ));
        }
        let after = run(&root, &["status", "--porcelain=v1", "-uall"])?;
        // `-e .gitignore` 保留下来的那个未提交 `.gitignore` 本身也是未跟踪文件，会一直出现在
        // status 里。它不算「没清干净的残留」（是我们主动留的），否则每次点击都报「仍有 1 项」，
        // 还把原因错归给嵌套仓库/子模块。
        // 主动保留的路径（去重后）才算「不是残留」：同一个路径可能既是 .gitignore 又是
        // 用户配置的全局忽略文件，按两条规则各扣一次会把 leftover 少报 1。
        let mut kept_paths: Vec<String> = Vec::new();
        for line in after.lines() {
            let path = line.get(3..).unwrap_or("").trim().trim_matches('"');
            let is_ign = line.starts_with("?? ")
                && (path == ".gitignore" || path.ends_with("/.gitignore"));
            let is_excludes = kept_excludes.as_deref() == Some(path);
            if (is_ign || is_excludes) && !kept_paths.iter().any(|p| p == path) {
                kept_paths.push(path.to_string());
            }
        }
        let kept_ignores = kept_paths
            .iter()
            .filter(|p| *p == ".gitignore" || p.ends_with("/.gitignore"))
            .count() as u32;
        // 已跟踪的 .gitignore 本地被改「宽」时，它保护的目录这一轮保得住（工作区规则还在），
        // 但 `reset --hard` 会把规则还原掉：用户照 leftover 提示再点一次，那些目录就会被
        // 真删掉 —— 而确认框承诺「被忽略的文件保持不动」。必须提前说清楚。
        // 必须看 reset 之前的 status：reset --hard 会把 .gitignore 还原成 HEAD 的样子，
        // 之后再看就永远干净，提示永远出不来。
        let mut ignore_touched = gitignore_touched(&before);
        let kept_excludes_left = match kept_excludes.as_deref() {
            Some(rel) if kept_paths.iter().any(|p| p == rel) => 1u32,
            _ => 0,
        };
        let leftover = (after.lines().count() as u32).saturating_sub(kept_paths.len() as u32);
        if kept_ignores > 0 {
            notes.push(format!(
                "保留了 {kept_ignores} 个未提交的 .gitignore（忽略规则的来源，不能删）"
            ));
        }
        if sub_ignore_touched {
            notes.push(
                "子模块的 .gitignore 也有未提交改动：新增规则同样会随重置丢弃".to_string(),
            );
        }
        if let Some(rel) = kept_excludes.as_deref().filter(|_| kept_excludes_left > 0) {
            notes.push(format!(
                "仓库内的全局忽略文件 {rel} 已保留（它是忽略规则的来源，不能删）"
            ));
        }
        if ignore_touched {
            notes.push(
                ".gitignore 有未提交改动：本次新增的忽略规则会随重置丢弃，它保护的目录建议先提交再重置"
                    .to_string(),
            );
        }

        if let Some(e) = clean_err {
            notes.push(format!("有文件清不掉（可能被占用）：{e}"));
        }
        Ok(ResetCleanReport {
            discarded,
            removed,
            aborted,
            kept_ignores,
            leftover,
            note: if notes.is_empty() {
                None
            } else {
                Some(notes.join("；"))
            },
        })
    })
    .await
}

/// 临时 excludes 文件：`clean` 期间挂在 `core.excludesFile` 上，用完就删。
struct TempExcludes(Option<std::path::PathBuf>);

impl Drop for TempExcludes {
    fn drop(&mut self) {
        if let Some(path) = &self.0 {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// 把规则写成临时 excludes 文件，返回的守卫一 drop 就删。
///
/// 为什么不再用 `clean -e <rule>`：`-e` 的优先级高于 `.gitignore` 里的 `!取反`，而且每条规则
/// 占两个 argv，400 条长规则能直接超过 Windows 的 32767 上限（`os error 206`，clean 根本没跑）。
/// 写进 excludes 文件后两件事一起解决，且 remains 是 git 自己的匹配器在处理。
fn write_excludes(repo: &str, rules: &[String]) -> Result<Option<TempExcludes>, String> {
    static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let mut lines: Vec<String> = Vec::new();
    // 用户全局规则优先级最低，原样垫在最前面，避免被我们遮蔽后多删文件。
    // `-c core.excludesFile` 是**整体覆盖**该配置，所以没配的时候必须回退到 git 的默认路径，
    // 否则 `~/.config/git/ignore` 里的规则会静默失效 —— 那些被它忽略的文件会被删掉，
    // 而且报告里一个字都不会提。
    if let Some(body) = read_global_excludes(repo)? {
        lines.extend(body.lines().map(|l| l.to_string()));
    }
    lines.extend(rules.iter().cloned());
    if lines.is_empty() {
        return Ok(None);
    }
    let n = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let mut path = std::env::temp_dir();
    path.push(format!("git-zen-ignore-{}-{n}.tmp", std::process::id()));
    let mut body = lines.join("
");
    body.push('\n');
    std::fs::write(&path, body)
        .map_err(|e| format!("无法写入临时忽略规则文件 {}（{e}）", path.display()))?;
    Ok(Some(TempExcludes(Some(path))))
}

/// 读用户全局忽略规则（`core.excludesFile`，没配就用 git 的默认路径）。
///
/// 三件事必须一起做，少一件就会静默多删文件：
/// 1. `--path`：让 git 自己展开 `~/gi` 与相对路径（直接读 `~` 在 Windows 上必失败）；
/// 2. 没配时回退 `$XDG_CONFIG_HOME/git/ignore` 或 `~/.config/git/ignore`（git 的默认值）；
/// 3. 读不出来就**报错中止**，不能当成「没有规则」——宁可这次不清理，也不能删掉用户忽略的文件。
fn read_global_excludes(repo: &str) -> Result<Option<String>, String> {
    let configured = run(repo, &["config", "--path", "--get", "core.excludesFile"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let path = match configured {
        Some(p) => {
            let pb = std::path::PathBuf::from(&p);
            if pb.is_absolute() {
                pb
            } else if let Some(full) = relative_to_root(repo, &p) {
                full
            } else {
                // git 把相对的 core.excludesFile 解析成「相对 git 进程 cwd」，而我们是
                // `-C <仓库根>`；`std::fs::read_to_string` 用的却是**应用进程**的 cwd
                //（GUI 下是 exe 所在目录），直接读必然 NotFound —— 用户规则被当成
                //「没有规则」，被他忽略的文件会被静默删掉。
                let top = run(repo, &["rev-parse", "--show-toplevel"])
                    .map(|s| s.trim().to_string())
                    .unwrap_or_else(|_| repo.trim().to_string());
                std::path::Path::new(&top).join(pb)
            }
        }
        None => match default_global_ignore() {
            Some(p) => p,
            None => return Ok(None),
        },
    };
    match std::fs::read_to_string(&path) {
        Ok(body) => Ok(Some(body)),
        // 没配/配了但文件不存在：git 眼里就是没有规则，与默认行为一致
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(format!(
            "读不到全局忽略规则 {}（{err}），为避免误删被忽略的文件，本次未执行"
        , path.display())),
    }
}

/// 把相对的 `core.excludesFile` 落到仓库根上（git 的基准是它自己的 cwd，即仓库根）。
fn relative_to_root(repo: &str, rel: &str) -> Option<std::path::PathBuf> {
    let top = run(repo, &["rev-parse", "--show-toplevel"]).ok()?;
    let top = top.trim().to_string();
    if top.is_empty() {
        return None;
    }
    Some(std::path::Path::new(&top).join(rel))
}

/// 配置的全局忽略文件落在仓库里时，返回其在仓库内的相对路径（posix 分隔）。
fn configured_excludes_in_repo(root: &str) -> Option<String> {
    let configured = run(root, &["config", "--path", "--get", "core.excludesFile"]).ok()?;
    let configured = configured.trim();
    if configured.is_empty() {
        return None;
    }
    let path = std::path::PathBuf::from(configured);
    let full = if path.is_absolute() {
        path
    } else {
        std::path::Path::new(root).join(path)
    };
    // Windows 路径大小写不敏感、还有 8.3 短名与 \\.\\ 之类的等价写法，纯字符串前缀比较会失配。
    // 能 canonicalize 就比 canonical，失败才退回文本比较。
    let root_path = std::path::Path::new(root);
    let rel = match (
        std::fs::canonicalize(&full),
        std::fs::canonicalize(root_path),
    ) {
        (Ok(full_c), Ok(root_c)) => full_c.strip_prefix(&root_c).ok()?.to_path_buf(),
        _ => full.strip_prefix(root_path).ok()?.to_path_buf(),
    };
    let rel = rel.to_string_lossy().replace('\\', "/");
    if rel.is_empty() || rel.starts_with("..") {
        return None;
    }
    Some(rel)
}

/// 转义 gitignore/clean 的 `-e` 里会被当通配符的字符。
fn escape_glob(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    for ch in path.chars() {
        if matches!(ch, '*' | '?' | '[' | ']' | '\\') {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

fn default_global_ignore() -> Option<std::path::PathBuf> {
    if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME") {
        if !xdg.is_empty() {
            return Some(std::path::PathBuf::from(xdg).join("git").join("ignore"));
        }
    }
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?;
    if home.is_empty() {
        return None;
    }
    Some(
        std::path::PathBuf::from(home)
            .join(".config")
            .join("git")
            .join("ignore"),
    )
}

/// 取 HEAD 里所有 `.gitignore` 的规则，转成 `clean` 可用的模式（仓库根相对）。
/// 只会让 clean 少删，不会多删：多留的东西最终由 `leftover` 如实报出来。
/// 子目录里的 `.gitignore` 规则是相对它自己那个目录的，这里补上目录前缀做近似。
/// 列出全部子模块路径（含嵌套），相对仓库根。
fn submodule_paths(repo: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let Ok(list) = run(repo, &["submodule", "status", "--recursive"]) else {
        return out;
    };
    for line in list.lines() {
        // 每行形如 ` <sha> <path> (<describe>)`，行首可能带 `-`（未初始化）/`+`/`U`。
        // 路径可能含空格（`my lib`），所以只能在 sha 后面整体切，不能按空白分词。
        let rest = line.trim_start_matches([' ', '-', '+', 'U']);
        let Some((_sha, tail)) = rest.split_once(' ') else {
            continue;
        };
        let path = match tail.rfind(" (") {
            Some(k) if tail.ends_with(')') => &tail[..k],
            _ => tail,
        };
        if !path.trim().is_empty() {
            out.push(path.trim().to_string());
        }
    }
    out
}

fn head_ignore_patterns(repo: &str) -> (Vec<String>, bool) {
    // 规则数量上限只是健全性兜底（写的是临时 excludes 文件，不再受命令行长度限制）。
    // 超出的规则不参与保护，截断了要如实告诉用户。
    const MAX: usize = 400;
    let Ok(list) = run(repo, &["ls-tree", "-r", "--name-only", "-z", "HEAD"]) else {
        return (Vec::new(), false);
    };
    // 先按 (深度, 出现顺序) 收起来再排序：同一个 excludes 文件里「后匹配者胜」，
    // 而 `ls-tree -r` 是字典序 —— `.devcontainer/.gitignore` 会排在根 `.gitignore` 之前，
    // 于是根上的 `*.log` 压过了深层 `!keep.log` 的放行，那个文件永远清不掉。
    // git 的语义是「越深越优先」，所以必须按目录深度升序拼。
    let mut collected: Vec<(usize, String)> = Vec::new();
    for path in list.split('\u{0}') {
        if path.is_empty() {
            continue;
        }
        let file = path.rsplit('/').next().unwrap_or(path);
        if file != ".gitignore" {
            continue;
        }
        let dir = path.strip_suffix(file).unwrap_or("");
        let depth = dir.matches('/').count();
        let Ok(content) = run(repo, &["show", &format!("HEAD:{path}")]) else {
            continue;
        };
        for line in content.lines() {
            let raw = line.trim();
            if raw.is_empty() || raw.starts_with('#') {
                continue;
            }
            // `!keep.log` 是「显式放行」，必须一起带过去：只把 `*.log` 原样交给 clean 的话，
            // 被 `!` 放行的文件会被当成忽略文件保下来，而 `reset --hard` 又把 .gitignore 还原成
            // 带 `!` 的样子 —— 那个文件于是永远清不掉、leftover 恒为 1，用户点多少次都一样。
            let (negated, pat) = match raw.strip_prefix('!') {
                Some(rest) => (true, rest.trim()),
                None => (false, raw),
            };
            if pat.is_empty() {
                continue;
            }
            let joined = if dir.is_empty() {
                pat.to_string()
            } else {
                let anchored = pat.starts_with('/');
                let body = pat.trim_start_matches('/');
                // gitignore 里不含斜杠、也不以 `/` 开头的模式是「任意深度」语义；直接拼目录前缀
                // 会把它变成锚定模式，子目录更深处的同名目录就不受保护了
                //（monorepo 里 frontend/.gitignore 只写一条 node_modules/ 很常见）。
                // 反过来 `/out/` 本来就锚定在子目录根，扩成 `sub/**/out/` 会过度保护：
                // 深层同名目录被跳过、reset 后又还原回只锚定第一层的规则 —— 永远清不干净。
                if !anchored && !body.trim_end_matches('/').contains('/') {
                    format!("{dir}**/{body}")
                } else {
                    format!("{dir}{body}")
                }
            };
            let joined = if negated {
                format!("!{joined}")
            } else {
                joined
            };
            collected.push((depth, joined));
        }
    }
    // 稳定排序：同深度保持文件内原有顺序（规则之间也有先后）
    collected.sort_by_key(|(depth, _)| *depth);
    let mut out: Vec<String> = Vec::new();
    let mut truncated = false;
    for (_, joined) in collected {
        if out.contains(&joined) {
            continue;
        }
        if out.len() >= MAX {
            // 装满之后还有新规则 = 确实被截断了；刚好 400 条不算
            truncated = true;
        } else {
            out.push(joined);
        }
    }
    (out, truncated)
}

/// 数「因为 `-e .gitignore` 被主动保留下来」的未提交 `.gitignore`。
/// 只认 basename 恰为 `.gitignore` 的条目：`ends_with(".gitignore")` 会把被占用而没删掉的
/// `locked.gitignore` 也算成主动保留，真残留就被吞了（`-e` 本身就是按 basename 匹配的）。
/// 已跟踪的 `.gitignore` 有没有未提交改动（会被 reset 还原掉）。
/// 只认「工作区/索引里的改动」：`??`（未跟踪）与 `!!`（被忽略）不算 —— 前者是被我们
/// 主动保留的那种，后者根本不在索引里。要覆盖 ` M`、`M `、`MM`、`A `、`AM`、`R ` 等所有形态，
/// 按状态码前缀判断会漏掉只暂存未再改的 `A `（reset --hard 同样会把工作区那份删掉）。
fn gitignore_touched(status: &str) -> bool {
    status.lines().any(|line| {
        if line.len() < 4 {
            return false;
        }
        let code = &line[..3];
        if code.starts_with("??") || code.starts_with("!!") {
            return false;
        }
        let path = line[3..].trim().trim_matches('"');
        path == ".gitignore" || path.ends_with("/.gitignore")
    })
}

fn count_kept_ignores(status: &str) -> u32 {
    status
        .lines()
        .filter(|line| {
            line.strip_prefix("?? ")
                .map(|path| {
                    let path = path.trim().trim_matches('"');
                    path == ".gitignore" || path.ends_with("/.gitignore")
                })
                .unwrap_or(false)
        })
        .count() as u32
}
/// 子模块当前 HEAD 与父仓库记录的 gitlink 是否一致；不一致时返回 (当前, 记录的)。
fn submodule_drift(root: &str, sub: &str) -> Option<(String, String)> {
    let cur = run(root, &["-C", sub, "rev-parse", "HEAD"]).ok()?;
    let tree = run(root, &["ls-tree", "HEAD", "--", sub]).ok()?;
    // 形如 `160000 commit <sha>\tsub`
    let want = tree
        .split_whitespace()
        .nth(2)
        .unwrap_or("")
        .trim()
        .to_string();
    if want.is_empty() || want == cur.trim() {
        return None;
    }
    Some((cur.trim().to_string(), want))
}

/// `git am` 底层复用的也是 rebase 的中间态，但对用户得说清楚是哪一种。
fn display_op(repo: &str, op: &str) -> String {
    if op == "rebase" {
        if let Ok(git_dir) = run(repo, &["rev-parse", "--absolute-git-dir"]) {
            if std::path::Path::new(git_dir.trim())
                .join("rebase-apply")
                .join("applying")
                .exists()
            {
                return "am".to_string();
            }
        }
    }
    op.to_string()
}

/// 数「会被丢弃的已跟踪改动」与「未跟踪条目」数量。
/// `-uall` 下列表一个文件一行，所以都是文件数（与确认框的口径一致）。
fn count_pending(repo: &str, porcelain: &str) -> (u32, u32) {
    let mut discarded = 0u32;
    let mut untracked = 0u32;
    for line in porcelain.lines() {
        if line.starts_with("??") {
            untracked += 1;
        } else if !line.starts_with("!!") {
            let path = line.get(3..).unwrap_or("").trim().trim_matches('"');
            // 子模块里只有未跟踪内容时，父仓库看到的是 ` M sub`，但子模块并没有「已跟踪的改动」
            // 会被丢弃（清掉的只是未跟踪文件）—— 计进 discarded 会让 toast 虚报。
            if is_submodule_clean_but_untracked(repo, path) {
                continue;
            }
            discarded += 1;
        }
    }
    (discarded, untracked)
}

/// 该路径是不是「工作区里没有已跟踪改动、只有未跟踪内容」的子模块。
fn is_submodule_clean_but_untracked(repo: &str, path: &str) -> bool {
    if path.is_empty() {
        return false;
    }
    let dir = format!("{}/{}", repo.trim_end_matches('/'), path);
    // 子模块的 .git 可能是文件（gitdir 指针），exists 对两种形态都成立
    if !std::path::Path::new(&dir).join(".git").exists() {
        return false;
    }
    // 父仓库里这条 gitlink 若已被暂存（`M  sub`），那是真改动、reset 会销毁它 —— 不能当
    // 「子模块只是工作区脏」。`--quiet` 有差异时返回非零，正是这里要的判据。
    if run(repo, &["diff", "--cached", "--quiet", "--", path]).is_err() {
        return false;
    }
    match run(&dir, &["status", "--porcelain", "-uno"]) {
        Ok(out) => out.trim().is_empty(),
        Err(_) => false,
    }
}

/// 退出某个多步操作该跑的命令。
fn abort_args(repo: &str, op: &str) -> Result<Vec<&'static str>, String> {
    Ok(match op {
        "merge" => vec!["merge", "--abort"],
        "cherry-pick" => vec!["cherry-pick", "--abort"],
        "revert" => vec!["revert", "--abort"],
        "rebase" => rebase_abort_args(repo)?,
        other => return Err(format!("当前是 {other} 状态，请在终端里处理")),
    })
}

/// 退出变基 / 拣选补丁该用哪条命令。
///
/// `rebase-apply` 这个目录被两套机制共用：`git rebase --apply` 与 `git am`。
/// 前者能 `rebase --abort`，后者只能 `am --abort` —— 实测对 am 跑 `rebase --abort`
/// 会报 `It looks like 'git am' is in progress. Cannot rebase.`。
/// 两者靠 `rebase-apply/applying` 区分（am 写它，rebase 不写）。
fn rebase_abort_args(repo: &str) -> Result<Vec<&'static str>, String> {
    let git_dir = run(repo, &["rev-parse", "--absolute-git-dir"])?;
    let dir = std::path::Path::new(git_dir.trim());
    Ok(if dir.join("rebase-apply").join("applying").exists() {
        vec!["am", "--abort"]
    } else {
        vec!["rebase", "--abort"]
    })
}

/// 检测进行中的多步操作。
///
/// 用 `rev-parse --absolute-git-dir` 再拼文件名，而不是直接拼 `repo/.git/MERGE_HEAD`：
/// worktree、子目录、GIT_DIR 重定向下前者才是对的。用绝对路径则是因为子进程的 cwd
/// 是仓库根，而我们自己进程的 cwd 不是 —— 相对路径的 exists() 会判到别处去。
fn detect_op(repo: &str) -> Result<Option<String>, String> {
    let git_dir = run(repo, &["rev-parse", "--absolute-git-dir"])?;
    let dir = std::path::Path::new(git_dir.trim());
    for (name, probe) in [
        ("merge", "MERGE_HEAD"),
        ("cherry-pick", "CHERRY_PICK_HEAD"),
        ("revert", "REVERT_HEAD"),
        ("rebase", "rebase-merge"),
        // `rebase --apply` 与 `git am` 都用 rebase-apply，不探它就会漏掉这两种中间态
        ("rebase", "rebase-apply"),
    ] {
        if dir.join(probe).exists() {
            return Ok(Some(name.to_string()));
        }
    }
    Ok(None)
}

#[derive(Serialize)]
pub struct OpState {
    /// "" = 没有进行中的操作；否则 merge / cherry-pick / revert / rebase
    operation: String,
    /// 给人看的名字：`git am` 与 rebase --apply 底层同为 rebase-apply，界面上不能混着说
    display: String,
    /// 仍未解决的冲突文件（`--diff-filter=U`）
    conflicts: Vec<String>,
}

/// 合并/拣选/变基的状态：冲突没解决完时，前端要能告诉用户「下一步做什么」，
/// 而不是只给一个「放弃合并」。
#[tauri::command]
pub async fn git_op_state(repo: String) -> Result<OpState, String> {
    offload(move || {
        let operation = detect_op(&repo)?.unwrap_or_default();
        if operation.is_empty() {
            return Ok(OpState {
                operation,
                display: String::new(),
                conflicts: vec![],
            });
        }
        let display = display_op(&repo, &operation);
        let conflicts = run(&repo, &["diff", "--name-only", "--diff-filter=U"])?
            .lines()
            .map(String::from)
            .collect();
        Ok(OpState {
            operation,
            display,
            conflicts,
        })
    })
    .await
}

// ---------- 工作树（worktree）：只读 ----------
//
// 第一期只读：不建目录、不删目录、不动分支。前端拿到列表后只做展示与「切到该目录」，
// 所以这里只有 list 一个 command；add / remove / prune 见 docs/design/DESIGN-WORKTREE.md 的 S3。

#[derive(Serialize)]
pub struct WorktreeEntry {
    /// 工作树目录绝对路径（git 输出的原始形态，Windows 上是正斜杠）
    path: String,
    /// 该工作树 HEAD 的 40 位 hash；空仓库（无提交）是全 0
    head: String,
    /// 分支短名；空串 = 不在任何分支上（detached 或 unborn）
    branch: String,
    detached: bool,
    locked: bool,
    /// 锁定原因；空串 = 无。git 允许 lock 不带 reason，所以不能靠它判有没有锁
    lock_reason: String,
    /// git 认为这条记录已经失效（目录被外部删掉等），可 prune
    prunable: bool,
    prunable_reason: String,
    /// 主工作树（= 仓库的原始 clone 目录）。git 保证它永远是第一条记录
    is_main: bool,
    /// 目录当前真的存在吗。git 的 prunable 判据是「.git/worktrees/<name>/gitdir」反向指针失效，
    /// 只把目录改名（反向指针仍指向旧路径）时会漏判，所以自己再看一眼
    missing: bool,
}

/// 解析 `git worktree list --porcelain`（加 `-z` 时字段以 NUL 代替换行）。
///
/// 格式：记录以空字段分隔，每个字段是 `key value` 或单独的 key（布尔/无值）。
///
///     worktree C:/work/main          <- 第一条恒为主工作树
///     HEAD 456a9fd...
///     branch refs/heads/master
///
///     worktree C:/work/fix
///     HEAD 456a9fd...
///     detached                        <- 只有 key，没有 value
///     locked experiment on usb        <- reason 可能为空
///
///     worktree C:/work/gone
///     HEAD 456a9fd...
///     branch refs/heads/old
///     prunable gitdir file points to non-existent location
///
/// 列表 API 用 `-z` 保留 Git 的原始路径（POSIX 路径可含反斜杠、控制字符及尾空格）。
fn parse_worktree_list(out: &str) -> Vec<WorktreeEntry> {
    let mut entries: Vec<WorktreeEntry> = Vec::new();
    // 当前正在拼的那条；遇到 "worktree " 且已有内容就先结账
    let mut cur: Option<WorktreeEntry> = None;

    fn flush(cur: &mut Option<WorktreeEntry>, entries: &mut Vec<WorktreeEntry>) {
        if let Some(e) = cur.take() {
            if !e.path.is_empty() {
                entries.push(e);
            }
        }
    }

    let nul = out.contains('\0');
    for field in out.split(if nul { '\0' } else { '\n' }) {
        let line = if nul {
            field
        } else {
            field.strip_suffix('\r').unwrap_or(field)
        };
        if line.is_empty() {
            flush(&mut cur, &mut entries);
            continue;
        }
        // 只切第一个空格：路径里可以有空格，reason 里也可以
        let (key, value) = match line.split_once(' ') {
            Some((k, v)) => (k, v),
            None => (line, ""),
        };
        if key == "worktree" {
            // 新记录开始：先把上一条结账（正常情况下已由空行结掉，这里兜底）
            flush(&mut cur, &mut entries);
            cur = Some(WorktreeEntry {
                path: value.to_string(),
                head: String::new(),
                branch: String::new(),
                detached: false,
                locked: false,
                lock_reason: String::new(),
                prunable: false,
                prunable_reason: String::new(),
                is_main: entries.is_empty(),
                missing: false,
            });
            continue;
        }
        let Some(e) = cur.as_mut() else {
            continue; // 记录外的杂行，忽略
        };
        match key {
            "HEAD" => e.head = value.to_string(),
            // 完整引用名 -> 短名：refs/heads/feature/x -> feature/x
            "branch" => {
                e.branch = value
                    .strip_prefix("refs/heads/")
                    .unwrap_or(value)
                    .to_string()
            }
            "detached" => e.detached = true,
            "locked" => {
                e.locked = true;
                e.lock_reason = value.to_string();
            }
            "prunable" => {
                e.prunable = true;
                e.prunable_reason = value.to_string();
            }
            _ => {}
        }
    }
    flush(&mut cur, &mut entries);
    entries
}

/// 列出全部工作树。
///
/// 「分支被哪个目录占用」只能从这条命令拿：`git branch --format='%(worktree)'` 直接报
/// `unknown field name`（git 2.47.1 实测），for-each-ref 也没有对应原子。
/// 所以前端想标出「这分支已在别处检出」，就必须调它。
#[tauri::command]
pub async fn git_worktree_list(repo: String) -> Result<Vec<WorktreeEntry>, String> {
    offload(move || {
        let out = run_bytes(&repo, &["worktree", "list", "--porcelain", "-z"])?;
        // 不能 lossy 解码：补入 U+FFFD 会与另一个真实目录名冲突。
        let out = std::str::from_utf8(&out).map_err(|e| format!("工作树列表不是 UTF-8：{e}"))?;
        let mut entries = parse_worktree_list(out);
        // 目录是否真的还在：git 的 prunable 只看 gitdir 反向指针，
        // 只改名（反向指针仍指旧路径）时会漏判，自己 stat 一次更准
        for e in entries.iter_mut() {
            e.missing = !std::path::Path::new(&e.path).is_dir();
        }
        Ok(entries)
    })
    .await
}

/// 路径比较：Windows 不区分大小写，git 输出的分隔符也不一定是哪种。
/// 只用于「用户传来的路径是不是已知工作树」这类判断，不做真实路径解析。
fn same_path_ci(a: &str, b: &str) -> bool {
    fn norm(s: &str) -> String {
        s.replace('\\', "/").trim_end_matches('/').to_lowercase()
    }
    norm(a) == norm(b)
}

/// 校验工作树的目标目录。
///
/// **不能复用 `check_repo_path`** —— 那个要求「仓库内的相对路径」，正好是这里的反面：
/// 工作树可以落在仓库外、必须是绝对路径。
fn check_worktree_target(p: &str) -> Result<(), String> {
    if p.trim().is_empty() {
        return Err("工作树目录不能为空".into());
    }
    if p.chars().any(char::is_control) {
        return Err("非法目录：不能包含控制字符".into());
    }
    let path = std::path::Path::new(p);
    if !path.is_absolute() {
        return Err("工作树目录必须是绝对路径".into());
    }
    if path.exists() {
        if !path.is_dir() {
            return Err("这个路径已经存在，而且不是目录".into());
        }
        // git 只接受空目录；非空的提前拦住，能给出比 git 更清楚的话
        let mut it = std::fs::read_dir(path).map_err(|_| "目标目录无法访问".to_string())?;
        if it.next().is_some() {
            return Err("目标目录已存在且非空：换一个目录名，或者先清空它".into());
        }
        return Ok(());
    }
    // 目录还不存在：git 会自己建最后一级，但上级必须已经存在
    let parent = path
        .parent()
        .filter(|x| !x.as_os_str().is_empty())
        .ok_or_else(|| "工作树目录不能是盘符根目录".to_string())?;
    if !parent.is_dir() {
        return Err(format!("上级目录不存在：{}", parent.display()));
    }
    Ok(())
}

/// 新建工作树。
///
/// 参数互斥（`create` / `detach` / `branch`）全部在进 git 之前校验 —— 让 git 报错的
/// 话用户看到的是一串英文，而且**已经产生了副作用**。
#[tauri::command]
pub async fn git_worktree_add(
    repo: String,
    path: String,
    branch: String,
    create: bool,
    base: String,
    detach: bool,
) -> Result<(), String> {
    offload(move || {
        let branch = branch.trim().to_string();
        let base = base.trim().to_string();

        if create && detach {
            return Err("「新建分支」和「不检出分支」不能同时选".into());
        }
        if detach && !branch.is_empty() {
            return Err("选了「不检出分支」就不该再指定分支名".into());
        }
        if create && branch.is_empty() {
            return Err("新建分支需要填写分支名".into());
        }
        if !branch.is_empty() {
            check_positional("分支名", &branch)?;
        }
        if !base.is_empty() {
            check_positional("起点", &base)?;
        }
        check_worktree_target(&path)?;

        let mut args: Vec<String> = vec!["worktree".into(), "add".into()];
        let creating = create && !branch.is_empty();
        if detach {
            args.push("--detach".into());
            args.push(path.clone());
            if !base.is_empty() {
                args.push(base.clone());
            }
        } else if creating {
            // 孤儿分支自愈：`add -b <新分支> <已存在目录>` 会**先建分支再失败**，
            // 报错后分支就留在列表里了，用户看到一条来路不明的分支。
            // 先自己判存在性，不给 git 制造残留的机会。
            if run(&repo, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{branch}" )]).is_ok() {
                return Err(format!("分支 {branch} 已经存在：换个名字，或者直接检出它"));
            }
            args.push("-b".into());
            args.push(branch.clone());
            args.push(path.clone());
            if !base.is_empty() {
                args.push(base.clone());
            }
        } else {
            args.push(path.clone());
            if !branch.is_empty() {
                args.push(branch.clone());
            }
        }

        let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
        match run(&repo, &refs) {
            Ok(_) => Ok(()),
            Err(e) => {
                // 兜底回收：万一分支已经建好了才失败（磁盘写满之类）。
                // 用 -d 而不是 -D：实测 git 2.4x 在起点无效时**不会**先建分支，
                // 这条路径本来就极少走到；真走到时如果那个分支上恰好有别处的提交，
                // -d 会拒绝删除（合并不进去），比 -D 强删安全。
                if creating {
                    let _ = run(&repo, &["branch", "-d", &branch]);
                }
                Err(e)
            }
        }
    })
    .await
}

/// 移除工作树。
///
/// 先确认 path 确实是注册过的工作树 —— 否则这个命令就成了「传任意路径给 git」的入口。
#[tauri::command]
pub async fn git_worktree_remove(repo: String, path: String, force: bool) -> Result<(), String> {
    offload(move || {
        let out = run(&repo, &["worktree", "list", "--porcelain"])?;
        let entries = parse_worktree_list(&out);
        let target = entries
            .iter()
            .find(|e| same_path_ci(&e.path, &path))
            .ok_or_else(|| "这个目录不是已知的工作树".to_string())?;

        if target.is_main {
            return Err("这是主工作目录，不能移除 —— 它就是这个仓库本身".into());
        }
        // 删自己：Windows 上表现为 Permission denied，用户完全看不懂
        let self_top = run(&repo, &["rev-parse", "--show-toplevel"]).unwrap_or_default();
        if same_path_ci(self_top.trim(), &path) {
            return Err("这是你当前正在浏览的目录，不能移除：先切到别的工作树".into());
        }
        if target.locked {
            let why = if target.lock_reason.is_empty() {
                String::new()
            } else {
                format!("（原因：{}）", target.lock_reason)
            };
            return Err(format!("这个工作树被锁定了{why}，先解锁再移除"));
        }

        let mut args = vec!["worktree", "remove"];
        if force {
            args.push("--force");
        }
        args.push(&path);
        run(&repo, &args).map(|_| ())
    })
    .await
}

/// 清理记录：目录已经被外部删掉时，去掉 `.git/worktrees` 里的残留。
#[tauri::command]
pub async fn git_worktree_prune(repo: String) -> Result<(), String> {
    offload(move || run(&repo, &["worktree", "prune"]).map(|_| ())).await
}

// ---------- 子模块：只读 ----------
//
// 只回答「有哪些子模块、各自停在什么状态」，不提供 update / sync / init 等写操作。
// 状态来源：
//   `submodule status --recursive`       行首标记 + 当前检出（未初始化时是记录值）
//   `submodule status --recursive --cached` 父仓库索引里记录的 gitlink
//   `submodule foreach`                  目录内是否有未提交改动（status 本身不显示 dirty）
// 三者都是本地读，不联网、不写工作区。

#[derive(Serialize)]
pub struct SubmoduleEntry {
    /// 相对仓库根的路径（git 原样输出，正斜杠）
    path: String,
    /// 当前检出的提交；未初始化时是父仓库记录的值
    head: String,
    /// 父仓库索引记录的 gitlink；取不到时为空串
    recorded: String,
    /// uninitialized / clean / drift / dirty / conflict / missing
    status: String,
    /// 0 = 顶层；路径里的斜杠数即嵌套层级
    depth: u32,
}

/// 解析 `git submodule status --recursive` 的一行：
///
///     [ <sha> <path> (<describe>)
///     -<sha> <path>
///     +<sha> <path> (<describe>)
///     U<sha> <path>
///
/// 行首单个字符是标记。路径可能含空格，所以只能在 sha 后整体切、再剥末尾的 describe。
fn parse_submodule_status(out: &str) -> Vec<RawSubmodule> {
    let mut list = Vec::new();
    for line in out.lines() {
        let line = line.trim_end_matches('\r');
        if line.trim().is_empty() {
            continue;
        }
        let bytes = line.as_bytes();
        let (mark, rest) = match bytes[0] {
            b'-' => ('-', &line[1..]),
            b'+' => ('+', &line[1..]),
            b'U' => ('U', &line[1..]),
            // 干净的子模块行首是一个空格。trim_start 同时兼容「嵌套行被额外缩进」的形态。
            b' ' => (' ', line.trim_start()),
            _ => continue, // 杂行（告警等）不参与解析
        };
        let Some((sha, tail)) = rest.trim_start().split_once(' ') else {
            continue;
        };
        let sha = sha.trim();
        if sha.is_empty() {
            continue;
        }
        let path = match tail.rfind(" (") {
            Some(k) if tail.ends_with(')') => &tail[..k],
            _ => tail,
        }
        .trim();
        if path.is_empty() {
            continue;
        }
        let depth = path.matches('/').count() as u32;
        list.push(RawSubmodule {
            path: path.to_string(),
            head: sha.to_string(),
            mark,
            depth,
        });
    }
    list
}

#[derive(Debug, Clone, PartialEq)]
struct RawSubmodule {
    path: String,
    head: String,
    mark: char,
    depth: u32,
}

/// 状态判定。顺序是刻意的：冲突与目录缺失优先，其次才是 git 自己给出的标记。
/// 注意 `+` 的含义是「检出提交与父仓库记录不一致」（drift），不是「目录内有改动」——
/// 后者 `submodule status` 根本不显示，由 `foreach` 单独探测。
fn submodule_state(mark: char, dirty: bool, dir_exists: bool) -> &'static str {
    if mark == 'U' {
        return "conflict";
    }
    if !dir_exists {
        return "missing";
    }
    if mark == '-' {
        return "uninitialized";
    }
    if mark == '+' {
        return "drift";
    }
    if dirty {
        return "dirty";
    }
    "clean"
}

/// 哪些子模块目录里有未提交改动（含未跟踪文件）。
/// `git submodule foreach` 逐个子模块执行，用一行标记把路径和它的 status 输出绑在一起；
/// 跳过未初始化的子模块（它们根本进不去）；`--ignore-submodules=all` 避免把嵌套子模块的
/// 改动重复记到父级子模块头上（嵌套项自己会出现在列表里）。
fn dirty_submodules(repo: &str) -> std::collections::HashSet<String> {
    let mut dirty = std::collections::HashSet::new();
    let script = "printf 'GZSUB\\t%s\\n' \"$displaypath\"; git status --porcelain --ignore-submodules=all";
    let Ok(out) = run(
        repo,
        &["submodule", "foreach", "--recursive", "--quiet", script],
    ) else {
        return dirty; // 探测失败只影响粒度，不影响列表本身
    };
    let mut cur: Option<&str> = None;
    for line in out.lines() {
        if let Some(path) = line.strip_prefix("GZSUB\t") {
            cur = Some(path);
        } else if !line.trim().is_empty() {
            if let Some(path) = cur {
                dirty.insert(path.to_string());
            }
        }
    }
    dirty
}

#[tauri::command]
pub async fn git_submodule_list(repo: String) -> Result<Vec<SubmoduleEntry>, String> {
    offload(move || collect_submodules(&repo)).await
}

/// 命令的实际读取逻辑（同步）：拆出来是为了能在单测里用真实临时仓库验证解析。
fn collect_submodules(repo: &str) -> Result<Vec<SubmoduleEntry>, String> {
    let out = run(repo, &["submodule", "status", "--recursive"])?;
    let raw = parse_submodule_status(&out);
    if raw.is_empty() {
        return Ok(Vec::new());
    }
    // 记录值取索引里的 gitlink。`--cached` 对未初始化项同样会给记录的 sha。
    let recorded: std::collections::HashMap<String, String> =
        run(repo, &["submodule", "status", "--recursive", "--cached"])
            .map(|s| parse_submodule_status(&s))
            .unwrap_or_default()
            .into_iter()
            .map(|r| (r.path, r.head))
            .collect();
    let dirty = dirty_submodules(repo);
    Ok(raw
        .into_iter()
        .map(|r| {
            // 不跟随 .gitmodules 里的路径去点仓库外的位置：先过同一套相对路径校验。
            let dir_exists = check_repo_path(&r.path).is_ok()
                && std::path::Path::new(repo).join(&r.path).is_dir();
            SubmoduleEntry {
                recorded: recorded.get(&r.path).cloned().unwrap_or_default(),
                status: submodule_state(r.mark, dirty.contains(&r.path), dir_exists).to_string(),
                path: r.path,
                head: r.head,
                depth: r.depth,
            }
        })
        .collect())
}

/// 继续完成 merge / cherry-pick / revert。
///
/// 必须带 `-c core.editor=true`：`--continue` 会打开编辑器让人确认提交信息，而 GUI 里
/// 没有终端，编辑器起不来就会永远卡在「操作进行中」——那正是「把用户踢出应用」的老毛病。
#[tauri::command]
pub async fn git_op_continue(repo: String) -> Result<(), String> {
    offload(move || {
        let op = detect_op(&repo)?;
        let editor = ["-c", "core.editor=true"];
        match op.as_deref() {
            Some("merge") => run(&repo, &[editor[0], editor[1], "merge", "--continue"]),
            Some("cherry-pick") => {
                run(&repo, &[editor[0], editor[1], "cherry-pick", "--continue"])
            }
            Some("revert") => run(&repo, &[editor[0], editor[1], "revert", "--continue"]),
            Some(other) => Err(format!("当前是 {other} 状态，请在终端里完成")),
            None => Err("当前没有进行中的合并或拣选".into()),
        }
        .map(|_| ())
    })
    .await
}

/// 把最近 count 个提交压成一条：soft reset 到 HEAD~count 再重新提交。
///
/// 这是 interactive rebase 的**替代品**，不是它的完整实现：只覆盖「最近几条整理成一条」
/// 这个 80% 的场景，但不动 reflog 以外的东西，风险低一个量级。
///
/// 抽成同步函数是为了能直接被单测调用（command 那层只有 offload，没有逻辑）。
fn squash_recent_impl(repo: &str, count: u32, message: &str) -> Result<(), String> {
    if count < 2 {
        return Err("至少要合并 2 个提交".into());
    }
    let msg = message.trim();
    if msg.is_empty() {
        return Err("提交信息不能为空".into());
    }
    let target = format!("HEAD~{count}");
    // 先验目标存在再动手：soft reset 已经改了 HEAD，才发现越界就晚了。
    // 边界是「根提交不能一起压」—— 它没有父提交可以回退，这不是 bug 而是刻意不做的部分
    run(repo, &["rev-parse", "--verify", "--quiet", &target]).map_err(|_| {
        format!("当前分支的提交不足 {count} 个（最早的提交不能一起压）")
    })?;
    run(repo, &["-c", "alias.reset=reset", "reset", "--soft", &target])?;
    run(repo, &["-c", "alias.commit=commit", "commit", "-m", msg]).map(|_| ())
}

#[tauri::command]
pub async fn git_squash_recent(
    repo: String,
    count: u32,
    message: String,
) -> Result<(), String> {
    offload(move || squash_recent_impl(&repo, count, &message)).await
}

/// 把 base 之上的连续提交压成一条：soft reset 到 base 再重新提交。
///
/// base 是这批提交的**父提交**（squash 后保留不动），由前端从最早选中提交的
/// `parents[0]` 取得；「所选提交在真实历史里连续」由前端保证（不连续时按钮不可用），
/// 这里只兜住 hash 与提交信息的合法性。
fn squash_range_impl(repo: &str, base_hash: &str, message: &str) -> Result<(), String> {
    check_hex(base_hash)?;
    let msg = message.trim();
    if msg.is_empty() {
        return Err("提交信息不能为空".into());
    }
    let base = base_hash.trim();
    // 先验 base 存在再动手：reset 失败虽然不会挪 HEAD，但提前给个能看懂的错误
    run(repo, &["rev-parse", "--verify", "--quiet", base])
        .map_err(|_| format!("找不到基准提交 {base}"))?;
    run(repo, &["-c", "alias.reset=reset", "reset", "--soft", base])?;
    run(repo, &["-c", "alias.commit=commit", "commit", "-m", msg]).map(|_| ())
}

#[tauri::command]
pub async fn git_squash_range(
    repo: String,
    base_hash: String,
    message: String,
) -> Result<(), String> {
    offload(move || squash_range_impl(&repo, &base_hash, &message)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    /// 临时仓库，Drop 时自清理。
    struct TempRepo(std::path::PathBuf);

    impl TempRepo {
        fn new(tag: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("gz-test-{tag}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            let p = dir.to_str().unwrap().to_string();
            run(&p, &["init", "-q"]).unwrap();
            run(&p, &["config", "user.email", "t@t"]).unwrap();
            run(&p, &["config", "user.name", "t"]).unwrap();
            TempRepo(dir)
        }

        fn path(&self) -> &str {
            self.0.to_str().unwrap()
        }
    }

    impl Drop for TempRepo {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// 本地裸仓库，作为 origin 用（不依赖外网）。
    struct TempBare(std::path::PathBuf);

    impl TempBare {
        fn new(tag: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("gz-test-bare-{tag}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            let p = dir.to_str().unwrap().to_string();
            run(&p, &["init", "--bare", "-q"]).unwrap();
            TempBare(dir)
        }

        fn path(&self) -> &str {
            self.0.to_str().unwrap()
        }
    }

    impl Drop for TempBare {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// 在临时仓库里写一个真实 hook（husky 风格就是普通的 shell 脚本）。
    /// Windows 上 git 只看文件在不在；Unix 上必须补可执行位，否则 hook 被静默跳过，
    /// 测试会变成「什么都没跑也绿」的假绿。同时钉死 core.hooksPath，
    /// 免得开发机全局配置把 hook 目录换到别处。
    fn write_hook(repo: &TempRepo, name: &str, body: &str) {
        run(repo.path(), &["config", "core.hooksPath", ".git/hooks"]).unwrap();
        let p = repo.0.join(".git").join("hooks").join(name);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, body).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
    }

    // ---------- 工作树解析 ----------

    #[test]
    fn parse_worktree_list_covers_all_shapes() {
        // 四种记录形态各来一条：普通 / detached / locked（带 reason）/ prunable。
        // 路径含空格与中文，确认 split_once(' ') 没把它们切坏
        let out = "\
worktree C:/work/my app
HEAD 456a9fd3ca706b0c96d39d2760a2e024c72b1f00
branch refs/heads/master

worktree C:/work/工作 树
HEAD 456a9fd3ca706b0c96d39d2760a2e024c72b1f00
branch refs/heads/feature/x

worktree C:/work/fix
HEAD 0000000000000000000000000000000000000000
detached
locked experiment on usb

worktree C:/work/gone
HEAD 456a9fd3ca706b0c96d39d2760a2e024c72b1f00
branch refs/heads/old
prunable gitdir file points to non-existent location
";
        let e = parse_worktree_list(out);
        assert_eq!(e.len(), 4, "四条记录");

        // 主工作树：第一条，路径里的空格不能被切开
        assert_eq!(e[0].path, "C:/work/my app");
        assert_eq!(e[0].branch, "master", "refs/heads/ 必须剥掉");
        assert!(e[0].is_main);
        assert!(!e[0].detached && !e[0].locked && !e[0].prunable);

        // 中文路径 + 嵌套分支短名
        assert_eq!(e[1].path, "C:/work/工作 树");
        assert_eq!(e[1].branch, "feature/x", "只剥第一层前缀");
        assert!(!e[1].is_main, "is_main 只有第一条");

        // detached：只有 key 没有 value，且不能因此丢掉后面的 locked reason
        assert!(e[2].detached);
        assert!(e[2].branch.is_empty(), "detached 没有分支");
        assert!(e[2].locked);
        assert_eq!(e[2].lock_reason, "experiment on usb");
        assert_eq!(e[2].head, "0000000000000000000000000000000000000000");

        // prunable：reason 里同样有空格
        assert!(e[3].prunable);
        assert_eq!(e[3].prunable_reason, "gitdir file points to non-existent location");
        assert_eq!(e[3].branch, "old");
    }

    #[test]
    fn parse_worktree_list_z_keeps_posix_paths() {
        let entries = parse_worktree_list(concat!(
            "worktree /tmp/a\\b \0HEAD abc\0branch refs/heads/main\0\0",
            "worktree /tmp/linked\\tree\nline \0HEAD def\0branch refs/heads/topic\0\0",
        ));
        assert_eq!(entries.len(), 2);
        assert!(entries[0].is_main);
        assert_eq!(entries[0].path, "/tmp/a\\b ");
        assert!(!entries[1].is_main);
        assert_eq!(entries[1].path, "/tmp/linked\\tree\nline ");
        assert_eq!(entries[1].branch, "topic");
    }

    #[test]
    fn parse_worktree_list_handles_empty_and_partial_records() {
        // 空输出（不该 panic，返回空表）
        assert!(parse_worktree_list("").is_empty());
        // 只有空行
        assert!(parse_worktree_list("\n\n").is_empty());
        // 最后一条没有结尾空行也要收进来
        let e = parse_worktree_list("worktree /a\nHEAD abc\nbranch refs/heads/main");
        assert_eq!(e.len(), 1);
        assert_eq!(e[0].branch, "main");
        // 记录外杂行（理论上不会有）忽略而不是崩
        let e = parse_worktree_list("orphan line\nworktree /a\nHEAD abc\n");
        assert_eq!(e.len(), 1);
        assert_eq!(e[0].path, "/a");
    }

    #[test]
    fn parse_worktree_list_keeps_empty_lock_reason() {
        // git 允许 lock 不带 reason：locked 只有 key，此时 reason 是空串
        let e = parse_worktree_list("worktree /a\nHEAD abc\nlocked\n");
        assert_eq!(e.len(), 1);
        assert!(e[0].locked);
        assert_eq!(e[0].lock_reason, "");
    }

    // ---------- 子模块解析 ----------

    #[test]
    fn parse_submodule_status_covers_all_markers() {
        // 不能写成 "\ 续行：Rust 会连行首那个表示「干净」的空格一起吃掉
        let out = concat!(
            " 1111111111111111111111111111111111111111 my lib (heads/main)\n",
            "-2222222222222222222222222222222222222222 mid/inner\n",
            "+3333333333333333333333333333333333333333 sub (remotes/origin/HEAD)\n",
            "U4444444444444444444444444444444444444444 broken\n",
        );
        let e = parse_submodule_status(out);
        assert_eq!(e.len(), 4, "四种标记各一条");

        // 路径含空格：只能在 sha 后面整体切，末尾的 describe 不能混进路径
        assert_eq!(e[0].path, "my lib");
        assert_eq!(e[0].head, "1".repeat(40));
        assert_eq!(e[0].mark, ' ');
        assert_eq!(e[0].depth, 0);

        // 嵌套：递归输出是扁平路径，层级由斜杠数得出
        assert_eq!(e[1].path, "mid/inner");
        assert_eq!(e[1].mark, '-');
        assert_eq!(e[1].depth, 1, "嵌套一层");

        // `+` = 检出提交与父仓库记录不一致（不是目录内 dirty）
        assert_eq!(e[2].path, "sub");
        assert_eq!(e[2].mark, '+');

        assert_eq!(e[3].path, "broken");
        assert_eq!(e[3].mark, 'U');
    }

    #[test]
    fn parse_submodule_status_handles_empty_and_malformed() {
        assert!(parse_submodule_status("").is_empty());
        assert!(parse_submodule_status("\n\n").is_empty());
        // 杂行（告警/错误文案）忽略而不是造出一条假记录
        assert!(parse_submodule_status("warning: something\nfatal: nope\n").is_empty());
        // 末尾没有换行也要收进来；额外缩进的嵌套行仍能解析
        let e = parse_submodule_status("  5555555555555555555555555555555555555555 deep/nested");
        assert_eq!(e.len(), 1);
        assert_eq!(e[0].path, "deep/nested");
        assert_eq!(e[0].depth, 1);
    }

    #[test]
    fn submodule_state_prioritizes_conflict_and_missing() {
        assert_eq!(submodule_state('U', true, true), "conflict");
        // 目录没了：不管是未初始化还是已初始化，都报 missing，让用户知道要去看一下
        assert_eq!(submodule_state('-', false, false), "missing");
        assert_eq!(submodule_state(' ', false, false), "missing");
        // 未初始化（目录还在，只是没检出内容）
        assert_eq!(submodule_state('-', false, true), "uninitialized");
        // drift 优先于 dirty：两者同时存在时，先说「与父仓库记录不一致」
        assert_eq!(submodule_state('+', true, true), "drift");
        assert_eq!(submodule_state(' ', true, true), "dirty");
        assert_eq!(submodule_state(' ', false, true), "clean");
    }

    /// 用真实的本地裸仓库跑一遍：解析、drift 比较与 dirty 探测都要对得上 git 的输出。
    /// 不联外网（`protocol.file.allow=always` 只放行本机文件 URL）。
    #[test]
    fn collect_submodules_reads_real_git_output() {
        let root = TempRepo::new("submodule-list");
        let base = root.0.clone();

        // 子仓库：work 目录 + 裸仓库，先有一笔提交
        let child_work = base.join("child-work");
        let cw = child_work.to_str().unwrap();
        run(root.path(), &["init", "-q", cw]).unwrap();
        run(cw, &["checkout", "-q", "-b", "main"]).unwrap();
        std::fs::write(child_work.join("f.txt"), "one\n").unwrap();
        run(cw, &["add", "f.txt"]).unwrap();
        run(
            cw,
            &[
                "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "one",
            ],
        )
        .unwrap();
        let bare = base.join("child.git");
        let bare_s = bare.to_str().unwrap();
        run(root.path(), &["init", "-q", "--bare", bare_s]).unwrap();
        run(root.path(), &["--git-dir", bare_s, "symbolic-ref", "HEAD", "refs/heads/main"])
            .unwrap();
        run(cw, &["remote", "add", "origin", bare_s]).unwrap();
        run(cw, &["push", "-q", "origin", "main"]).unwrap();

        // 父仓库（TempRepo 本身）加一个路径带空格的子模块
        run(
            root.path(),
            &[
                "-c",
                "protocol.file.allow=always",
                "submodule",
                "add",
                "-q",
                bare_s,
                "my lib",
            ],
        )
        .unwrap();
        run(root.path(), &["add", ".gitmodules", "my lib"]).unwrap();
        run(root.path(), &["commit", "-qm", "add sub"]).unwrap();

        let clean = collect_submodules(root.path()).unwrap();
        assert_eq!(clean.len(), 1);
        assert_eq!(clean[0].path, "my lib", "路径里的空格不能丢");
        assert_eq!(clean[0].status, "clean");
        assert_eq!(clean[0].depth, 0);
        assert_eq!(clean[0].head.len(), 40);
        assert_eq!(clean[0].recorded, clean[0].head, "干净时检出 == 记录");

        // 目录内改动：+ 前缀不会出现，必须由 foreach 探测出来
        std::fs::write(base.join("my lib/dirty.txt"), "x\n").unwrap();
        let dirty = collect_submodules(root.path()).unwrap();
        assert_eq!(dirty[0].status, "dirty");

        // 在子模块里提交一笔：检出与父仓库记录不一致
        std::fs::remove_file(base.join("my lib/dirty.txt")).unwrap();
        std::fs::write(base.join("my lib/f.txt"), "two\n").unwrap();
        let sub = base.join("my lib");
        run(
            sub.to_str().unwrap(),
            &[
                "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "two",
            ],
        )
        .unwrap();
        let drift = collect_submodules(root.path()).unwrap();
        assert_eq!(drift[0].status, "drift");
        assert_ne!(drift[0].head, drift[0].recorded, "当前与记录要分开");
        assert_eq!(drift[0].recorded, clean[0].head, "记录值仍是父仓库的 gitlink");

        // deinit：目录还在，但没检出内容
        run(root.path(), &["submodule", "deinit", "-q", "-f", "--", "my lib"]).unwrap();
        let uninit = collect_submodules(root.path()).unwrap();
        assert_eq!(uninit[0].status, "uninitialized");

        // 目录被手动删除：不能崩，要标成缺失
        std::fs::remove_dir_all(base.join("my lib")).unwrap();
        let missing = collect_submodules(root.path()).unwrap();
        assert_eq!(missing[0].status, "missing");
    }

    #[test]
    fn worktree_target_validation_rejects_non_absolute_and_control_chars() {
        for bad in ["", "   ", "relative/dir", "a\nb"] {
            assert!(check_worktree_target(bad).is_err(), "{bad:?} 应被拒绝");
        }
    }

    #[test]
    fn worktree_target_accepts_absent_dir_under_existing_parent() {
        // 目标不存在、上级存在 → 合法（git 会自己建最后一级）
        let base = std::env::temp_dir().join(format!("gz-wt-target-{}", std::process::id()));
        std::fs::create_dir_all(&base).unwrap();
        let target = base.join("not-yet-created");
        let s = target.to_string_lossy().to_string();
        assert!(check_worktree_target(&s).is_ok(), "{s} 应被接受");
        // 上级也不存在 → 拒绝，并指名缺哪一级
        let deep = base.join("nope").join("deeper");
        assert!(check_worktree_target(&deep.to_string_lossy()).is_err());
        std::fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn worktree_target_rejects_non_empty_dir_but_allows_empty() {
        let dir = std::env::temp_dir().join(format!("gz-wt-nonempty-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let s = dir.to_string_lossy().to_string();
        // 空目录合法
        assert!(check_worktree_target(&s).is_ok(), "空目录应被接受");
        // 放一个文件进去 → 拒绝（git 只接受空目录，提前拦住给出更清楚的话）
        std::fs::write(dir.join("x.txt"), b"x").unwrap();
        let err = check_worktree_target(&s).unwrap_err();
        assert!(err.contains("非空"), "实际错误：{err}");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn same_path_ci_ignores_separator_and_case() {
        assert!(same_path_ci("C:/Work/Main", "c:\\work\\main"));
        assert!(same_path_ci("C:/work/main/", "C:/work/main"));
        assert!(!same_path_ci("C:/work/main", "C:/work/main-fix"));
    }

    // ---------- 纯函数 ----------

    #[test]
    fn text_prefix_truncates_on_char_boundary() {
        // 「约定」= 6 字节，limit=4 正好切在第二个字中间
        let s = "约定文档";
        assert_eq!(text_prefix(s.as_bytes(), 4).unwrap(), "约");
        assert_eq!(text_prefix(s.as_bytes(), 6).unwrap(), "约定");
        // 未截断时原样返回
        assert_eq!(text_prefix(s.as_bytes(), 100).unwrap(), s);
        // ASCII 与空输入
        assert_eq!(text_prefix(b"abc", 2).unwrap(), "ab");
        assert_eq!(text_prefix(b"", 10).unwrap(), "");
    }

    #[test]
    fn text_prefix_rejects_binary_and_lossy_falls_back() {
        // 含 NUL → 视为二进制
        assert!(text_prefix(b"a\0b", 10).is_none());
        // 非 UTF-8（GBK 的「约」= 0xD4 0xBC）不 panic，走 lossy
        let out = text_prefix(&[0xD4, 0xBC, b'a'], 10).unwrap();
        assert!(out.ends_with('a'));
    }

    #[test]
    fn check_repo_path_rejects_escapes() {
        for bad in [
            "", "   ", "../x", "..\\x", "/abs/path", "a/../../x", "a\\..\\..\\x", "..",
        ] {
            assert!(
                check_repo_path(bad).is_err(),
                "应当拒绝越界路径: {bad:?}"
            );
        }
        // 控制字符
        assert!(check_repo_path("a\u{0}b").is_err());
        assert!(check_repo_path("a\nb").is_err());
    }

    #[test]
    fn check_repo_path_allows_normal_paths() {
        // `a..b.txt` 是合法文件名：按路径组件判断才不会误杀（这正是它不复用
        // check_positional 的原因，后者按子串拒绝 ".."）
        for ok in [
            "src/App.vue",
            "a..b.txt",
            "dir/file with space.txt",
            "中文目录/文件.txt",
            "src-tauri/src/git.rs",
        ] {
            assert!(check_repo_path(ok).is_ok(), "不应拒绝正常路径: {ok:?}");
        }
    }

    #[test]
    fn check_positional_rejects_option_like_names() {
        for bad in ["", "-f", "--mirror", "a..b", "a\nb"] {
            assert!(check_positional("分支名", bad).is_err(), "应当拒绝: {bad:?}");
        }
        for ok in ["feature/x", "中文分支", "release-1.0"] {
            assert!(check_positional("分支名", ok).is_ok(), "不应拒绝: {ok:?}");
        }
    }

    #[test]
    fn reject_full_ref_blocks_literal_refs() {
        // 完整引用名 checkout 会让 HEAD 游离，且短名会变成 heads/xxx
        for bad in ["refs/heads/feature/0.1", "refs/remotes/origin/main", "refs/tags/v1"] {
            assert!(reject_full_ref("分支名", bad).is_err(), "应当拒绝: {bad:?}");
        }
        // 短名必须放行（含看起来像路径的、含点号的）
        for ok in ["feature/0.1", "origin/main", "release-1.0", "main"] {
            assert!(reject_full_ref("分支名", ok).is_ok(), "不应拒绝: {ok:?}");
        }
    }

    #[test]
    fn check_hex_rejects_empty_but_allows_abbrev() {
        // 空串是原本的漏洞：`"".chars().all(is_ascii_hexdigit)` 恒为 true
        assert!(check_hex("").is_err());
        assert!(check_hex("zzz").is_err());
        // git 允许缩写 hash，别把短 hash 误杀
        assert!(check_hex("abc123").is_ok());
        assert!(check_hex("ABC123").is_ok());
    }

    #[test]
    fn is_network_classifies_transfer_commands() {
        assert!(is_network(&["push"]));
        assert!(is_network(&["push", "-u", "origin", "main"]));
        assert!(is_network(&["clone", "--", "u", "d"]));
        assert!(is_network(&["fetch", "--all"]));
        assert!(is_network(&["pull", "--no-edit"]));
        // 前置参数不影响判断
        assert!(is_network(&["-c", "core.quotepath=false", "fetch"]));

        assert!(!is_network(&["status", "--porcelain=v1", "-b"]));
        assert!(!is_network(&["log", "-1"]));
        assert!(!is_network(&["checkout", "main"]));
    }

    // ---------- 超时与管道 ----------

    /// 回归测试：输出远超管道缓冲区（约 64KB）时必须完整读回、不能死锁。
    /// 如果实现是「先 wait 再读管道」，子进程写满缓冲区后会阻塞在写、我们阻塞在读，
    /// 这个测试会挂住——所以放进线程用 recv_timeout 兜底，让它**失败**而不是**卡死**。
    #[test]
    fn run_reads_large_output_without_deadlock() {
        let repo = TempRepo::new("bigout");
        // 300KB 的文本，确保超过管道缓冲区
        let big = "x".repeat(300 * 1024);
        std::fs::write(repo.0.join("big.txt"), &big).unwrap();
        run(repo.path(), &["add", "big.txt"]).unwrap();
        run(repo.path(), &["commit", "-q", "-m", "big"]).unwrap();

        let (tx, rx) = mpsc::channel();
        let p = repo.path().to_string();
        std::thread::spawn(move || {
            let _ = tx.send(run(&p, &["show", "HEAD:big.txt"]));
        });
        let out = rx
            .recv_timeout(Duration::from_secs(60))
            .expect("读取大输出时死锁了（管道未并发读）")
            .expect("git show 应当成功");
        assert_eq!(out.trim().len(), big.len(), "大输出被截断了");
    }

    /// 超时必须真的杀掉子进程，而不是只是「不再等」。
    #[test]
    fn output_with_timeout_kills_hung_process() {
        #[cfg(windows)]
        let cmd = {
            let mut c = Command::new("cmd");
            // ping 用来稳定地睡 ~30 秒（timeout 命令在有管道时会被拒）
            c.args(["/C", "ping", "-n", "30", "127.0.0.1"]);
            c
        };
        #[cfg(not(windows))]
        let cmd = {
            let mut c = Command::new("sleep");
            c.arg("30");
            c
        };

        let start = Instant::now();
        let err = output_with_timeout(cmd, Duration::from_secs(1)).unwrap_err();
        let elapsed = start.elapsed();

        assert!(err.contains("超时"), "错误信息应说明超时，实际: {err}");
        // 若只是「不再等待」而没杀进程，这里仍会很快返回，所以要额外确认进程真的没了
        assert!(
            elapsed < Duration::from_secs(15),
            "超时未生效，等了 {elapsed:?}"
        );
    }

    /// 超时后不留僵尸进程：能立刻再跑一次正常命令。
    #[test]
    fn git_still_usable_after_timeout() {
        let repo = TempRepo::new("afterkill");        #[cfg(windows)]
        let cmd = {
            let mut c = Command::new("cmd");
            c.args(["/C", "ping", "-n", "30", "127.0.0.1"]);
            c
        };
        #[cfg(not(windows))]
        let cmd = {
            let mut c = Command::new("sleep");
            c.arg("30");
            c
        };
        let _ = output_with_timeout(cmd, Duration::from_secs(1));
        assert!(run(repo.path(), &["status", "--porcelain"]).is_ok());
    }

    /// 失败时 stdout 要能回落：commit 无内容、merge 冲突的诊断都只写在 stdout。
    #[test]
    fn run_falls_back_to_stdout_on_failure() {
        let repo = TempRepo::new("stdoutfb");
        // 没有任何改动就 commit → exit=1，信息在 stdout（stderr 为空）
        let err = run(repo.path(), &["commit", "-m", "x"]).unwrap_err();
        assert!(
            !err.trim().is_empty(),
            "失败时不应返回空错误（否则前端弹空白框）"
        );
        assert!(
            err.contains("nothing to commit") || err.contains("nothing added"),
            "应回落取到 stdout 的诊断，实际: {err}"
        );
    }

    /// commit/amend 专用的 output_error_full：两个流都有内容时必须**都保留**。
    /// hook（husky / lint-staged）的进度与报告在 stderr，git 自己的结论在 stdout，
    /// 丢掉任何一边都会给出看不懂的提示；只有一边有内容时与 output_error 行为一致。
    #[test]
    fn output_error_full_keeps_both_streams() {
        let repo = TempRepo::new("botherr");
        // 借一次真实的失败调用拿到非 0 的 ExitStatus，再改写两个流的内容
        let mut out = output_with_timeout(
            git_command(repo.path(), &["rev-parse", "--verify", "no-such-ref"]),
            TIMEOUT_LOCAL,
        )
        .unwrap();
        assert!(!out.status.success(), "用例前提：这条命令应当失败");

        out.stderr = b"husky - pre-commit script failed (code 1)".to_vec();
        out.stdout = b"nothing to commit, working tree clean".to_vec();
        let both = output_error_full(&out);
        assert!(
            both.contains("husky") && both.contains("nothing to commit"),
            "两个流都要保留，实际: {both:?}"
        );
        // 顺序 = 实际发生的先后：hook 先打印（被 git 收进 stderr），git 自己的结论在后
        assert!(
            both.find("husky").unwrap() < both.find("nothing to commit").unwrap(),
            "hook 的报告应排在 git 自己的结论之前，实际: {both:?}"
        );

        // 只有一边有内容 → 与 output_error 一致
        out.stdout.clear();
        assert_eq!(output_error_full(&out), "husky - pre-commit script failed (code 1)");
        out.stdout = b"nothing to commit, working tree clean".to_vec();
        out.stderr.clear();
        assert_eq!(output_error_full(&out), "nothing to commit, working tree clean");
        // 两边都空 → 退出码兜底，别返回空串（前端会弹空白错误框）
        out.stdout.clear();
        assert!(
            output_error_full(&out).starts_with("git 退出码"),
            "两个流都空时要有退出码兜底"
        );
    }

    /// 真实 pre-commit hook 拦下提交：hook 的 stdout **和** stderr 都被 git 重定向进自己的
    /// stderr（`run_hooks_opt.stdout_to_stderr = 1`，实测 git 2.56 / Windows 确认）。
    /// git_commit 必须把 lint 报告原样带回前端 —— 前端的 humanize 全靠这段文本判断
    /// 「是 hook 拦下的」而不是「合并冲突 / 认证失败」。
    #[test]
    fn git_commit_surfaces_failing_pre_commit_hook() {
        let repo = TempRepo::new("hookfail");
        std::fs::write(repo.0.join("a.txt"), "a\n").unwrap();
        run(repo.path(), &["add", "a.txt"]).unwrap();
        // 一行进 hook 的 stdout、一行进 hook 的 stderr：两条都得活下来
        write_hook(
            &repo,
            "pre-commit",
            "#!/bin/sh\necho '✖ eslint found 1 problem'\necho 'husky - pre-commit script failed (code 1)' 1>&2\nexit 1\n",
        );

        let err = tauri::async_runtime::block_on(git_commit(repo.path().to_string(), "x".into()))
            .expect_err("hook 退出码非 0 时提交必须失败");
        assert!(
            err.contains("eslint") && err.contains("husky"),
            "hook 两个流的报告都要保留，实际: {err:?}"
        );
        // 提交确实没落地（不能只看错误文本）
        assert!(
            run(repo.path(), &["rev-parse", "--verify", "HEAD"]).is_err(),
            "hook 失败时不应留下提交"
        );
    }

    /// hook 全通过、**git 自己**随后失败：stderr 里只有 lint-staged 的 ✔ 进度行，
    /// 真正的结论（nothing to commit）在 stdout。旧逻辑「stderr 非空就丢掉 stdout」
    /// 会把进度行当错误弹出来，用户看不到原因。
    #[test]
    fn git_commit_keeps_git_diagnosis_after_clean_hook_progress() {
        let repo = TempRepo::new("hookok");
        std::fs::write(repo.0.join("a.txt"), "a\n").unwrap();
        run(repo.path(), &["add", "a.txt"]).unwrap();
        run(repo.path(), &["-c", "alias.commit=commit", "commit", "-m", "init"]).unwrap();
        write_hook(
            &repo,
            "pre-commit",
            "#!/bin/sh\necho '✔ Preparing lint-staged...'\nexit 0\n",
        );

        // 工作区干净 → git 在 stdout 说 nothing to commit，stderr 只剩进度行
        let err = tauri::async_runtime::block_on(git_commit(repo.path().to_string(), "empty".into()))
            .expect_err("没有可提交内容时必须失败");
        assert!(
            err.contains("nothing to commit"),
            "git 自己的结论不能被进度行挤掉，实际: {err:?}"
        );
        assert!(
            err.contains("lint-staged"),
            "hook 应当真的跑过（否则这条用例测不到双流合并），实际: {err:?}"
        );
    }

    /// amend 与 commit 共用同一段执行逻辑，同样要能带回 hook 的失败报告。
    #[test]
    fn git_amend_surfaces_failing_pre_commit_hook() {
        let repo = TempRepo::new("amendhook");
        std::fs::write(repo.0.join("a.txt"), "a\n").unwrap();
        run(repo.path(), &["add", "a.txt"]).unwrap();
        run(repo.path(), &["-c", "alias.commit=commit", "commit", "-m", "init"]).unwrap();
        write_hook(
            &repo,
            "pre-commit",
            "#!/bin/sh\necho 'husky - pre-commit script failed (code 1)'\nexit 1\n",
        );

        let err = tauri::async_runtime::block_on(git_amend(repo.path().to_string(), None))
            .expect_err("hook 退出码非 0 时 amend 必须失败");
        assert!(
            err.contains("husky"),
            "amend 也要带回 hook 的失败报告，实际: {err:?}"
        );
    }

    /// 子进程退出后，即使管道因孙进程而**永不 EOF**，已产生的输出也必须能拿到。
    /// 若实现是「read_to_end 读完再发一次」，这里会一个字都收不到。
    #[test]
    fn partial_output_survives_when_pipe_never_eofs() {
        #[cfg(windows)]
        let cmd = {
            let mut c = Command::new("cmd");
            // 先 echo，再用 start /B 起一个继承句柄的长命孙进程，然后父进程立刻退出
            c.args([
                "/C",
                "echo hello-partial & start /B cmd /C ping -n 30 127.0.0.1 >nul",
            ]);
            c
        };
        #[cfg(not(windows))]
        let cmd = {
            let mut c = Command::new("sh");
            c.args(["-c", "echo hello-partial; sleep 30 &"]);
            c
        };

        let out = output_with_timeout(cmd, Duration::from_secs(30)).expect("父进程正常退出");
        let text = String::from_utf8_lossy(&out.stdout);
        assert!(
            text.contains("hello-partial"),
            "孙进程持有管道时丢了已产生的输出，实际: {text:?}"
        );
    }

    /// 预览必须有读取上限：原来用 std::fs::read 整个读进来，几个 GB 的未跟踪文件会打满内存。
    #[test]
    fn read_preview_caps_bytes_read() {
        let repo = TempRepo::new("preview");
        let big = repo.0.join("big.txt");
        // 5 MiB，超过 1 MiB 的上限；内容全 'a' 便于断言
        std::fs::write(&big, vec![b'a'; 5 * 1024 * 1024]).unwrap();

        let got = read_preview(&big).unwrap();
        assert_eq!(
            got.len() as u64,
            MAX_PREVIEW,
            "应只读上限内的字节，实际读了 {}",
            got.len()
        );

        // 小文件要完整读到，不能被上限截断
        let small = repo.0.join("small.txt");
        std::fs::write(&small, b"hello").unwrap();
        assert_eq!(read_preview(&small).unwrap(), b"hello");
    }

    /// git_get_user 必须区分「没配过」与「真失败」：前者返回空串，后者要把错误抛出来。
    /// 原来两边都用 unwrap_or_default()，仓库打不开时设置页只显示两个空框。
    #[test]
    fn git_get_user_distinguishes_unset_from_failure() {
        // 仓库有效且配过：读到真实值
        let repo = TempRepo::new("getuser");
        let (n, e) = tauri::async_runtime::block_on(git_get_user(repo.path().to_string()))
            .expect("正常仓库应成功");
        assert_eq!((n.as_str(), e.as_str()), ("t", "t@t"));

        // 清掉配置：应返回空串而不是报错
        run(repo.path(), &["config", "--unset", "user.name"]).unwrap();
        // 同时屏蔽全局配置，避免开发机自己的 user.name 干扰
        let empty_cfg = repo.0.join("no-such-global-config");
        let saved = std::env::var("GIT_CONFIG_GLOBAL").ok();
        std::env::set_var("GIT_CONFIG_GLOBAL", &empty_cfg);
        let (n2, _) = tauri::async_runtime::block_on(git_get_user(repo.path().to_string()))
            .expect("未配置不应报错");
        match saved {
            Some(v) => std::env::set_var("GIT_CONFIG_GLOBAL", v),
            None => std::env::remove_var("GIT_CONFIG_GLOBAL"),
        }
        assert_eq!(n2, "", "未配置时应为空串，实际: {n2:?}");

        // 目录不存在（真失败）：必须报错，不能吞成空串
        let missing = repo.0.join("does-not-exist");
        let err = tauri::async_runtime::block_on(git_get_user(
            missing.to_str().unwrap().to_string(),
        ))
        .expect_err("无效目录应报错");
        assert!(!err.trim().is_empty(), "错误信息不应为空");
    }

    // ---------- 丢弃暂存区全部改动 ----------

    fn write_file(repo: &TempRepo, p: &str, c: &str) {
        let full = repo.0.join(p);
        std::fs::create_dir_all(full.parent().unwrap()).unwrap();
        std::fs::write(&full, c).unwrap();
    }

    fn read_file(repo: &TempRepo, p: &str) -> Option<String> {
        std::fs::read_to_string(repo.0.join(p)).ok()
    }

    fn commit_files(repo: &TempRepo, files: &[(&str, &str)], msg: &str) {
        for (p, c) in files {
            write_file(repo, p, c);
        }
        run(repo.path(), &["add", "-A"]).unwrap();
        run(repo.path(), &["commit", "-q", "-m", msg]).unwrap();
    }

    /// 当前分支名（git init 的默认分支名随版本/配置而变，不能写死 master）
    fn branch_name(repo: &TempRepo) -> String {
        run(repo.path(), &["rev-parse", "--abbrev-ref", "HEAD"])
            .unwrap()
            .trim()
            .to_string()
    }

    fn porcelain(repo: &TempRepo) -> String {
        run(repo.path(), &["status", "--porcelain=v1"]).unwrap()
    }

    fn discard(repo: &TempRepo, paths: &[&str], delete_new: bool) -> Result<(), String> {
        let v: Vec<String> = paths.iter().map(|s| s.to_string()).collect();
        tauri::async_runtime::block_on(git_discard_staged(repo.path().to_string(), v, delete_new))
    }

    /// 修改 / 暂存区删除 / 重命名 / 新增四类一起丢弃，工作区应当完全干净。
    /// 重命名行**同时给旧名和新名**是这里要守住的关键：只给新名会留下 `D old.txt`。
    #[test]
    fn discard_staged_restores_every_kind_of_change() {
        let repo = TempRepo::new("dstaged");
        commit_files(
            &repo,
            &[
                ("mod.txt", "M0"),
                ("del.txt", "D0"),
                ("old.txt", "R0"),
                ("keep.txt", "K0"),
            ],
            "init",
        );

        write_file(&repo, "mod.txt", "M1");
        std::fs::remove_file(repo.0.join("del.txt")).unwrap();
        std::fs::rename(repo.0.join("old.txt"), repo.0.join("new.txt")).unwrap();
        write_file(&repo, "added.txt", "A1");
        run(repo.path(), &["add", "-A"]).unwrap();

        discard(
            &repo,
            &["mod.txt", "del.txt", "old.txt", "new.txt", "added.txt"],
            true,
        )
        .expect("丢弃应当成功");

        assert_eq!(read_file(&repo, "mod.txt").as_deref(), Some("M0"), "修改应还原");
        assert_eq!(read_file(&repo, "del.txt").as_deref(), Some("D0"), "删除应还原");
        assert_eq!(
            read_file(&repo, "old.txt").as_deref(),
            Some("R0"),
            "重命名的旧名应还原"
        );
        assert!(!repo.0.join("new.txt").exists(), "重命名的新名应消失");
        assert!(!repo.0.join("added.txt").exists(), "delete_new=true 时新增文件应删除");
        assert_eq!(read_file(&repo, "keep.txt").as_deref(), Some("K0"), "未传的路径不该动");
        let st = porcelain(&repo);
        assert_eq!(st.trim(), "", "工作区应完全干净，实际: {st:?}");
    }

    /// delete_new=false 时新增文件只取消暂存、留在磁盘上变成未跟踪。
    /// 这是默认行为：新增文件往往是从未提交过的工作成果，删掉不可恢复。
    #[test]
    fn discard_staged_keeps_new_files_when_not_deleting() {
        let repo = TempRepo::new("dkeep");
        commit_files(&repo, &[("mod.txt", "M0")], "init");
        write_file(&repo, "mod.txt", "M1");
        write_file(&repo, "added.txt", "A1");
        run(repo.path(), &["add", "-A"]).unwrap();

        discard(&repo, &["mod.txt", "added.txt"], false).expect("丢弃应当成功");

        assert_eq!(read_file(&repo, "mod.txt").as_deref(), Some("M0"), "修改应还原");
        assert_eq!(
            read_file(&repo, "added.txt").as_deref(),
            Some("A1"),
            "新增文件应保留在磁盘上"
        );
        let st = porcelain(&repo);
        assert!(st.contains("?? added.txt"), "应变成未跟踪，实际: {st:?}");
    }

    /// 未跟踪文件不在暂存区、前端不会传给这个命令，所以必须原封不动。
    #[test]
    fn discard_staged_leaves_untracked_files_alone() {
        let repo = TempRepo::new("duntracked");
        commit_files(&repo, &[("mod.txt", "M0")], "init");
        write_file(&repo, "mod.txt", "M1");
        write_file(&repo, "loose.txt", "L1");
        run(repo.path(), &["add", "mod.txt"]).unwrap();

        discard(&repo, &["mod.txt"], true).expect("丢弃应当成功");

        assert_eq!(read_file(&repo, "mod.txt").as_deref(), Some("M0"));
        assert_eq!(
            read_file(&repo, "loose.txt").as_deref(),
            Some("L1"),
            "未跟踪文件不该被动"
        );
    }

    /// 空仓库（还没有 HEAD）时全部路径都当「不在 HEAD 里」。
    /// 这里不能靠 ls-tree 失败兜底 —— 那会把「仓库损坏」也当成「都没提交过」而误删文件。
    #[test]
    fn discard_staged_works_in_repo_without_head() {
        let repo = TempRepo::new("dempty");
        write_file(&repo, "a.txt", "A1");
        run(repo.path(), &["add", "a.txt"]).unwrap();

        discard(&repo, &["a.txt"], false).expect("空仓库也应当能丢弃暂存");

        assert_eq!(read_file(&repo, "a.txt").as_deref(), Some("A1"), "文件应保留");
        assert!(porcelain(&repo).contains("?? a.txt"), "应变成未跟踪");
    }

    /// 路径必须限制在仓库内：不能让前端传来的路径去动仓库外的文件。
    #[test]
    fn discard_staged_rejects_paths_outside_repo() {
        let repo = TempRepo::new("descape");
        commit_files(&repo, &[("a.txt", "A0")], "init");
        let err = discard(&repo, &["../outside.txt"], true).unwrap_err();
        assert!(err.contains("非法路径"), "应拒绝越界路径，实际: {err:?}");
        // 空列表是合法的空操作，不该报错
        discard(&repo, &[], true).expect("空列表应当直接返回");
    }

    /// 合并冲突（UU，文件在 HEAD 里）时不能炸：应当按 HEAD 的版本解决。
    #[test]
    fn discard_staged_resolves_uu_conflict_to_head() {
        let repo = TempRepo::new("dcuu");
        commit_files(&repo, &[("c.txt", "base")], "base");
        let base = branch_name(&repo);

        run(repo.path(), &["checkout", "-q", "-b", "side"]).unwrap();
        commit_files(&repo, &[("c.txt", "from-side")], "side");
        run(repo.path(), &["checkout", "-q", &base]).unwrap();
        commit_files(&repo, &[("c.txt", "from-base")], "base2");

        run(repo.path(), &["merge", "--no-edit", "side"]).expect_err("应当冲突");
        assert!(porcelain(&repo).contains("UU c.txt"), "应当处于 UU 冲突态");

        discard(&repo, &["c.txt"], true).expect("冲突文件也应当能丢弃");

        assert_eq!(
            read_file(&repo, "c.txt").as_deref(),
            Some("from-base"),
            "应按 HEAD 版本解决"
        );
        let st = porcelain(&repo);
        assert!(!st.contains("UU"), "冲突状态应被清除，实际: {st:?}");
    }

    /// 合并冲突 AA（两边都新增同名文件）。**AA 的路径其实在 HEAD 里** —— HEAD 就是其中
    /// 一边，所以它走的是 `checkout HEAD` 分支，应当还原成 HEAD 版本。
    #[test]
    fn discard_staged_resolves_aa_conflict() {
        let repo = TempRepo::new("dcaa");
        commit_files(&repo, &[("keep.txt", "K0")], "base");
        let base = branch_name(&repo);

        run(repo.path(), &["checkout", "-q", "-b", "side"]).unwrap();
        commit_files(&repo, &[("n.txt", "from-side")], "side-adds");
        run(repo.path(), &["checkout", "-q", &base]).unwrap();
        commit_files(&repo, &[("n.txt", "from-base")], "base-adds");

        run(repo.path(), &["merge", "--no-edit", "side"]).expect_err("应当冲突");
        assert!(porcelain(&repo).contains("AA n.txt"), "应当处于 AA 冲突态");

        discard(&repo, &["n.txt"], true).expect("AA 冲突文件也应当能丢弃");

        assert_eq!(
            read_file(&repo, "n.txt").as_deref(),
            Some("from-base"),
            "应按 HEAD 版本解决"
        );
        let st = porcelain(&repo);
        assert!(!st.contains("AA"), "冲突状态应被清除，实际: {st:?}");
    }

    /// 合并冲突 DU（我方删除、对方修改）：这个路径**不在 HEAD 里**，
    /// 是唯一会走到 `git rm` 分支的冲突形态 —— 也是最容易被漏掉的一条路径。
    #[test]
    fn discard_staged_resolves_du_conflict() {
        let repo = TempRepo::new("dcdu");
        commit_files(&repo, &[("c.txt", "base")], "base");
        let base = branch_name(&repo);

        run(repo.path(), &["checkout", "-q", "-b", "side"]).unwrap();
        commit_files(&repo, &[("c.txt", "from-side")], "side-modifies");
        run(repo.path(), &["checkout", "-q", &base]).unwrap();
        std::fs::remove_file(repo.0.join("c.txt")).unwrap();
        run(repo.path(), &["add", "-A"]).unwrap();
        run(repo.path(), &["commit", "-q", "-m", "base-deletes"]).unwrap();

        run(repo.path(), &["merge", "--no-edit", "side"]).expect_err("应当冲突");
        assert!(porcelain(&repo).contains("DU c.txt"), "应当处于 DU 冲突态");

        discard(&repo, &["c.txt"], true).expect("DU 冲突文件也应当能丢弃");

        assert!(
            !repo.0.join("c.txt").exists(),
            "HEAD 里已经删掉这个文件，丢弃后也应当不存在"
        );
        let st = porcelain(&repo);
        assert!(!st.contains("DU"), "冲突状态应被清除，实际: {st:?}");
    }

    // ---------- 逐块暂存 ----------

    fn preview(repo: &TempRepo, path: &str) -> Result<HunkPreview, String> {
        tauri::async_runtime::block_on(git_worktree_preview(
            repo.path().to_string(),
            path.to_string(),
        ))
    }

    fn stage_hunks(
        repo: &TempRepo,
        path: &str,
        indices: &[u32],
        token: &str,
    ) -> Result<(), String> {
        tauri::async_runtime::block_on(git_stage_hunks(
            repo.path().to_string(),
            path.to_string(),
            indices.to_vec(),
            token.to_string(),
        ))
    }

    fn cached_diff(repo: &TempRepo, path: &str) -> String {
        run(
            repo.path(),
            &["diff", "--cached", "--", &literal_pathspec(path)],
        )
        .unwrap()
    }

    fn worktree_diff(repo: &TempRepo, path: &str) -> String {
        run(repo.path(), &["diff", "--", &literal_pathspec(path)]).unwrap()
    }

    fn numbered_lines(n: usize) -> String {
        (1..=n).map(|i| format!("L{i}\n")).collect()
    }

    #[test]
    fn split_hunks_keeps_header_and_full_bytes() {
        let diff = b"diff --git a/f.txt b/f.txt\nindex 1..2 100644\n--- a/f.txt\n+++ b/f.txt\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n@@ -10,2 +10,2 @@\n x\n-y\n+Y\n";
        let (header, hunks) = split_hunks(diff);
        assert_eq!(
            header,
            b"diff --git a/f.txt b/f.txt\nindex 1..2 100644\n--- a/f.txt\n+++ b/f.txt\n".to_vec()
        );
        assert_eq!(hunks.len(), 2);
        assert_eq!(hunks[0].header, "@@ -1,3 +1,3 @@");
        assert!(hunks[0].bytes.ends_with(b" c\n"), "第一块应包含完整上下文");
        assert_eq!(hunks[1].header, "@@ -10,2 +10,2 @@");
        assert!(hunks[1].bytes.ends_with(b"+Y\n"));
        // 空 diff 不产生块
        assert!(split_hunks(b"").1.is_empty());
    }

    #[test]
    fn diff_header_flags_reads_only_metadata_lines() {
        let rename = b"diff --git a/old.txt b/new.txt\nsimilarity index 100%\nrename from old.txt\nrename to new.txt\n";
        let f = diff_header_flags(rename);
        assert!(f.rename_or_copy && !f.combined && !f.binary);

        let copy = b"diff --git a/src b/dst\nsimilarity index 100%\ncopy from src\ncopy to dst\n";
        assert!(diff_header_flags(copy).rename_or_copy);

        // 正文里的同名字样不算元数据
        let body = b"diff --git a/f.txt b/f.txt\nindex 1..2 100644\n--- a/f.txt\n+++ b/f.txt\n@@ -1,2 +1,2 @@\n+rename from old\n+Binary files a and b differ\n";
        let f = diff_header_flags(body);
        assert!(!f.rename_or_copy && !f.binary && !f.combined && !f.new_file);
    }

    /// 两个可选 hunk：只暂存第一块，工作区保持两处改动，第二次再暂存剩下的那块。
    #[test]
    fn stage_hunks_only_selected_block_and_repeat() {
        let repo = TempRepo::new("hunks");
        commit_files(&repo, &[("f.txt", &numbered_lines(40))], "init");
        write_file(
            &repo,
            "f.txt",
            &numbered_lines(40).replace("L3\n", "L3X\n").replace("L30\n", "L30X\n"),
        );

        let p = preview(&repo, "f.txt").expect("预览应成功");
        assert!(p.stageable, "普通文本文件应可逐块暂存: {}", p.reason);
        assert_eq!(p.headers.len(), 2, "两处相隔较远应产生两个 hunk");

        stage_hunks(&repo, "f.txt", &[0], &p.token).expect("暂存第一块应成功");
        let cached = cached_diff(&repo, "f.txt");
        assert!(cached.contains("+L3X"), "第一块应进入暂存区: {cached}");
        assert!(!cached.contains("+L30X"), "未选的第二块不能进暂存区: {cached}");
        let wt = worktree_diff(&repo, "f.txt");
        assert!(wt.contains("+L30X") && !wt.contains("+L3X"), "工作区应只剩未选块: {wt}");
        let body = read_file(&repo, "f.txt").unwrap();
        assert!(body.contains("L3X") && body.contains("L30X"), "工作区文件内容不能被改写");
        assert!(porcelain(&repo).starts_with("MM"), "同文件应同时有暂存与未暂存改动");

        // 用刷新后的预览暂存剩余块
        let p2 = preview(&repo, "f.txt").expect("第二次预览应成功");
        assert_eq!(p2.headers.len(), 1);
        stage_hunks(&repo, "f.txt", &[0], &p2.token).expect("暂存剩余块应成功");
        let cached2 = cached_diff(&repo, "f.txt");
        assert!(cached2.contains("+L3X") && cached2.contains("+L30X"));
        assert_eq!(worktree_diff(&repo, "f.txt").trim(), "", "全部暂存后工作区 diff 应为空");
        assert_eq!(read_file(&repo, "f.txt").unwrap(), numbered_lines(40).replace("L3\n", "L3X\n").replace("L30\n", "L30X\n"));
    }

    /// 同文件已有暂存内容时必须保留：git diff 是相对索引算的，apply --cached 只叠所选块。
    #[test]
    fn stage_hunks_preserves_existing_index_changes() {
        let repo = TempRepo::new("hunksidx");
        commit_files(&repo, &[("f.txt", &numbered_lines(40))], "init");

        write_file(&repo, "f.txt", &numbered_lines(40).replace("L10\n", "L10S\n"));
        run(repo.path(), &["add", "f.txt"]).unwrap(); // 先暂存 L10
        write_file(
            &repo,
            "f.txt",
            &numbered_lines(40)
                .replace("L3\n", "L3X\n")
                .replace("L10\n", "L10S\n")
                .replace("L30\n", "L30X\n"),
        );

        let p = preview(&repo, "f.txt").expect("预览应成功");
        assert_eq!(p.headers.len(), 2, "工作区相对索引应有两个块");
        stage_hunks(&repo, "f.txt", &[0], &p.token).expect("暂存应成功");

        let cached = cached_diff(&repo, "f.txt");
        assert!(cached.contains("+L3X"), "新选块应进暂存区: {cached}");
        assert!(cached.contains("+L10S"), "原有暂存内容不能被冲掉: {cached}");
        assert!(!cached.contains("+L30X"), "未选块不能进暂存区: {cached}");
        let wt = worktree_diff(&repo, "f.txt");
        assert!(wt.contains("+L30X") && !wt.contains("+L3X") && !wt.contains("+L10S"), "工作区应只剩未选块: {wt}");
    }

    /// 预览过期（工作区或索引变了）必须拒绝，且索引保持原样。
    #[test]
    fn stage_hunks_rejects_stale_preview_without_touching_index() {
        let repo = TempRepo::new("hunksstale");
        commit_files(&repo, &[("f.txt", &numbered_lines(40))], "init");
        write_file(&repo, "f.txt", &numbered_lines(40).replace("L3\n", "L3X\n"));
        let p = preview(&repo, "f.txt").expect("预览应成功");

        // 预览之后又改了同一个文件：旧 token 必须失效
        write_file(
            &repo,
            "f.txt",
            &numbered_lines(40).replace("L3\n", "L3X\n").replace("L30\n", "L30X\n"),
        );
        let err = stage_hunks(&repo, "f.txt", &[0], &p.token).unwrap_err();
        assert!(err.contains("预览已过期"), "应提示预览过期，实际: {err}");
        assert_eq!(cached_diff(&repo, "f.txt").trim(), "", "过期时索引不能改变");
    }

    /// 写入失败（index.lock 被占用）不能让索引变成半成品。
    #[test]
    fn stage_hunks_write_failure_leaves_index_unchanged() {
        let repo = TempRepo::new("hunksfail");
        commit_files(&repo, &[("f.txt", &numbered_lines(40))], "init");
        write_file(&repo, "f.txt", &numbered_lines(40).replace("L3\n", "L3X\n"));
        let p = preview(&repo, "f.txt").expect("预览应成功");

        let lock = repo.0.join(".git").join("index.lock");
        std::fs::write(&lock, b"").unwrap();
        let err = stage_hunks(&repo, "f.txt", &[0], &p.token).expect_err("index 被锁时应失败");
        std::fs::remove_file(&lock).unwrap();

        assert!(err.contains("暂存失败"), "应给出暂存失败的上下文，实际: {err}");
        assert_eq!(cached_diff(&repo, "f.txt").trim(), "", "失败时索引必须保持原样");
    }

    /// CRLF：工作区是 CRLF、索引是 LF 时，补丁按字节原样来回，不能把文件写坏或暂存错行。
    #[test]
    fn stage_hunks_handles_crlf_worktree() {
        let repo = TempRepo::new("hunkscrlf");
        run(repo.path(), &["config", "core.autocrlf", "true"]).unwrap();
        commit_files(&repo, &[("f.txt", &numbered_lines(40))], "init");
        std::fs::remove_file(repo.0.join("f.txt")).unwrap();
        run(repo.path(), &["checkout", "--", "f.txt"]).unwrap();
        let crlf = std::fs::read_to_string(repo.0.join("f.txt")).unwrap();
        assert!(crlf.contains("\r\n"), "checkout 后工作区应为 CRLF，实际: {crlf:?}");

        let edited = crlf.replace("L3\r\n", "L3X\r\n").replace("L30\r\n", "L30X\r\n");
        std::fs::write(repo.0.join("f.txt"), &edited).unwrap();

        let p = preview(&repo, "f.txt").expect("预览应成功");
        assert!(p.stageable, "CRLF 文本仍应可逐块暂存: {}", p.reason);
        assert_eq!(p.headers.len(), 2);
        stage_hunks(&repo, "f.txt", &[0], &p.token).expect("暂存应成功");

        let cached = cached_diff(&repo, "f.txt");
        assert!(cached.contains("+L3X") && !cached.contains("+L30X"), "只应暂存所选块: {cached}");
        assert_eq!(
            std::fs::read_to_string(repo.0.join("f.txt")).unwrap(),
            edited,
            "工作区文件必须原样保留"
        );
    }

    /// 路径含中文、空格、子目录时，补丁头与 pathspec 都要能对上。
    #[test]
    fn stage_hunks_handles_chinese_path_with_spaces() {
        let repo = TempRepo::new("hunkspath");
        let path = "目录/文件 名.txt";
        commit_files(&repo, &[(path, &numbered_lines(40))], "init");
        write_file(
            &repo,
            path,
            &numbered_lines(40).replace("L3\n", "L3X\n").replace("L30\n", "L30X\n"),
        );

        let p = preview(&repo, path).expect("预览应成功");
        stage_hunks(&repo, path, &[1], &p.token).expect("暂存第二块应成功");
        let cached = cached_diff(&repo, path);
        assert!(cached.contains("+L30X") && !cached.contains("+L3X"), "路径含空格/中文时也要只暂存所选块: {cached}");
    }

    /// 普通文本内容里出现 `rename from` / `Binary files` / `diff --cc` 等字样时，
    /// 不能按 Git 元数据误判文件类型；预览仍应可暂存，所选 hunk 也只暂存自己。
    #[test]
    fn preview_ignores_structural_markers_in_text_content() {
        let repo = TempRepo::new("hunksmarkers");
        commit_files(&repo, &[("f.txt", &numbered_lines(40))], "init");
        let edited = numbered_lines(40)
            .replace("L3\n", "rename from old\n")
            .replace("L4\n", "copy from src\n")
            .replace("L5\n", "diff --cc file.txt\n")
            .replace("L6\n", "* Unmerged path\n")
            .replace("L7\n", "Subproject commit deadbeef\n")
            .replace("L8\n", "Binary files a and b differ\n")
            .replace("L9\n", "GIT binary patch\n")
            .replace("L10\n", "new file mode 100644\n")
            .replace("L11\n", "deleted file mode 100644\n")
            .replace("L30\n", "L30X\n");
        write_file(&repo, "f.txt", &edited);

        let p = preview(&repo, "f.txt").expect("预览应成功");
        assert!(p.stageable, "正文里的类型标记不能误判成二进制/冲突/重命名: {}", p.reason);
        assert_eq!(p.headers.len(), 2, "相隔较远的两处改动应产生两个 hunk");
        assert!(p.text.contains("+rename from old") && p.text.contains("+diff --cc file.txt"));

        stage_hunks(&repo, "f.txt", &[0], &p.token).expect("暂存第一块应成功");
        let cached = cached_diff(&repo, "f.txt");
        assert!(cached.contains("+rename from old"), "所选块应进入暂存区: {cached}");
        assert!(!cached.contains("+L30X"), "未选的第二块不能进暂存区: {cached}");
        let wt = worktree_diff(&repo, "f.txt");
        assert!(wt.contains("+L30X") && !wt.contains("+rename from old"), "工作区应只剩未选块: {wt}");
    }

    /// 新增与删除文件仍走整文件暂存：这两类由 diff 头部的元数据识别。
    #[test]
    fn preview_refuses_new_and_deleted_files() {
        let repo = TempRepo::new("hunksnewdel");
        commit_files(&repo, &[("gone.txt", "bye\n")], "init");

        write_file(&repo, "new.txt", "hi\n");
        run(repo.path(), &["add", "-N", "new.txt"]).unwrap();
        let p = preview(&repo, "new.txt").expect("预览应成功");
        assert!(!p.stageable && p.reason.contains("新增"), "{:?}", p.reason);

        std::fs::remove_file(repo.0.join("gone.txt")).unwrap();
        let p = preview(&repo, "gone.txt").expect("预览应成功");
        assert!(!p.stageable && p.reason.contains("删除"), "{:?}", p.reason);
    }

    /// 文件名里的 `[]` 在 pathspec 中是通配符：只改 report[1].txt 时不能把 report1.txt
    /// 一起带进 diff / 索引。前端只能看到单文件预览，后端必须保证真的是单文件。
    #[test]
    fn stage_hunks_treats_bracket_paths_literally() {
        let repo = TempRepo::new("hunksglob");
        let other: String = (1..=40).map(|i| format!("R{i}\n")).collect();
        commit_files(
            &repo,
            &[
                ("report[1].txt", &numbered_lines(40)),
                ("report1.txt", &other),
            ],
            "init",
        );
        write_file(
            &repo,
            "report[1].txt",
            &numbered_lines(40).replace("L3\n", "L3X\n").replace("L30\n", "L30X\n"),
        );
        write_file(&repo, "report1.txt", &other.replace("R3\n", "R3X\n"));

        let p = preview(&repo, "report[1].txt").expect("预览应成功");
        assert!(p.stageable, "普通文本应可逐块暂存: {}", p.reason);
        assert_eq!(p.headers.len(), 2, "只应看到所选文件的两个 hunk");
        assert_eq!(
            p.text.matches("diff --git ").count(),
            1,
            "通配符不能把 report1.txt 带进预览: {}",
            p.text
        );

        stage_hunks(&repo, "report[1].txt", &[0], &p.token).expect("暂存应成功");
        let cached = cached_diff(&repo, "report[1].txt");
        assert!(cached.contains("+L3X") && !cached.contains("+L30X"), "{cached}");
        let names = run(repo.path(), &["diff", "--cached", "--name-only"]).unwrap();
        assert_eq!(names.trim(), "report[1].txt", "只能暂存所选文件");
        let other_wt = worktree_diff(&repo, "report1.txt");
        assert!(other_wt.contains("+R3X"), "未选文件必须保持未暂存: {other_wt}");
    }

    /// 文件模式变化没有独立的 hunk：暂存内容块时不能把 mode change 一起写进索引。
    #[test]
    fn stage_hunks_does_not_stage_mode_change() {
        let repo = TempRepo::new("hunksmode");
        commit_files(&repo, &[("f.txt", &numbered_lines(40))], "init");
        // 让索引是 755、工作区是 644，工作区 diff 就会混出 old/new mode 两行
        run(repo.path(), &["config", "core.filemode", "true"]).unwrap();
        run(repo.path(), &["update-index", "--chmod=+x", "f.txt"]).unwrap();
        write_file(
            &repo,
            "f.txt",
            &numbered_lines(40).replace("L3\n", "L3X\n").replace("L30\n", "L30X\n"),
        );

        let p = preview(&repo, "f.txt").expect("预览应成功");
        assert!(p.stageable, "模式变化叠加内容变化仍应可逐块暂存: {}", p.reason);
        assert_eq!(p.headers.len(), 2);
        assert!(p.text.contains("old mode 100755") && p.text.contains("new mode 100644"));

        stage_hunks(&repo, "f.txt", &[0], &p.token).expect("暂存应成功");
        let staged = run(repo.path(), &["ls-files", "--stage", "--", "f.txt"]).unwrap();
        assert!(staged.starts_with("100755 "), "未选的模式变化不能进索引: {staged}");
        let cached = cached_diff(&repo, "f.txt");
        assert!(cached.contains("+L3X") && !cached.contains("+L30X"), "{cached}");
        let wt = worktree_diff(&repo, "f.txt");
        assert!(
            wt.contains("old mode 100755") && wt.contains("new mode 100644"),
            "模式变化应留在工作区: {wt}"
        );
    }

    /// 不支持的形态不给按钮：未跟踪、二进制、冲突都在预览里明确说明。
    #[test]
    fn preview_refuses_unsupported_diffs() {
        let repo = TempRepo::new("hunksgate");
        commit_files(&repo, &[("bin.dat", "\0old"), ("c.txt", "base")], "init");

        // 目录（或子模块）不能当单文件传进来：多个文件的 diff 与所选 hunk 对不上
        commit_files(&repo, &[("d/a.txt", "a"), ("d/b.txt", "b")], "dir");
        write_file(&repo, "d/a.txt", "a2");
        write_file(&repo, "d/b.txt", "b2");
        let p = preview(&repo, "d").unwrap();
        assert!(!p.stageable && p.reason.contains("单个文件"), "{:?}", p.reason);

        // 未跟踪
        write_file(&repo, "loose.txt", "u\n");
        let p = preview(&repo, "loose.txt").unwrap();
        assert!(!p.stageable && p.reason.contains("未跟踪"), "{:?}", p.reason);

        // 二进制
        std::fs::write(repo.0.join("bin.dat"), b"\0new").unwrap();
        let p = preview(&repo, "bin.dat").unwrap();
        assert!(!p.stageable && p.reason.contains("二进制"), "{:?}", p.reason);

        // 合并冲突
        let base = branch_name(&repo);
        run(repo.path(), &["checkout", "-q", "-b", "side"]).unwrap();
        commit_files(&repo, &[("c.txt", "side")], "side");
        run(repo.path(), &["checkout", "-q", &base]).unwrap();
        commit_files(&repo, &[("c.txt", "base2")], "base2");
        run(repo.path(), &["merge", "--no-edit", "side"]).expect_err("应当冲突");
        let p = preview(&repo, "c.txt").unwrap();
        assert!(!p.stageable && p.reason.contains("冲突"), "{:?}", p.reason);
        let err = stage_hunks(&repo, "c.txt", &[0], &p.token).unwrap_err();
        assert!(err.contains("不支持逐块暂存"), "{err}");
    }

    // ---------- 逐行暂存 ----------

    fn stage_lines(
        repo: &TempRepo,
        path: &str,
        hunks: &[(u32, Vec<u32>)],
        token: &str,
    ) -> Result<(), String> {
        let sel = hunks
            .iter()
            .map(|(h, rows)| LineSelection { hunk: *h, rows: rows.clone() })
            .collect();
        tauri::async_runtime::block_on(git_stage_lines(
            repo.path().to_string(),
            path.to_string(),
            sel,
            token.to_string(),
        ))
    }

    /// 取工作区 diff 的原始字节并切块，用于按「行内容」定位块内行下标（与前端一致）
    fn worktree_hunks(repo: &TempRepo, path: &str) -> Vec<Hunk> {
        let diff = run_bytes(
            repo.path(),
            &["diff", "--no-color", "--", &literal_pathspec(path)],
        )
        .unwrap();
        split_hunks(&diff).1
    }

    fn row_with(hunk: &Hunk, line: &str) -> u32 {
        hunk_body_lines(&hunk.bytes)
            .iter()
            .position(|l| {
                String::from_utf8_lossy(l).trim_end_matches(['\r', '\n']) == line
            })
            .unwrap_or_else(|| panic!("块里找不到行 {line:?}")) as u32
    }

    fn index_content(repo: &TempRepo, path: &str) -> String {
        run(repo.path(), &["show", &format!(":{path}")]).unwrap()
    }

    #[test]
    fn parse_hunk_range_reads_starts_and_suffix() {
        assert_eq!(
            parse_hunk_range("@@ -12,3 +7,5 @@ fn main()"),
            Some((12, 7, " fn main()".into()))
        );
        assert_eq!(parse_hunk_range("@@ -1 +1 @@"), Some((1, 1, String::new())));
        assert_eq!(parse_hunk_range("@@ 新文件 @@"), None);
    }

    /// 新侧起始行 = 旧侧起始行 + 之前 hunk 的净增删。
    /// 整块不选时净增删为 0（新增丢弃、删除转上下文）；只选删除时净增删为 −1。
    #[test]
    fn build_line_patch_shifts_new_start_by_net_changes() {
        let diff = b"diff --git a/f b/f\nindex 1..2 100644\n--- a/f\n+++ b/f\n@@ -1,2 +1,3 @@\n a\n-b\n+B\n+C\n@@ -10,3 +11,3 @@\n x\n-y\n+Y\n z\n";
        let (header, hunks) = split_hunks(diff);
        assert_eq!(hunks.len(), 2);

        // 第一块整块不选：净增删 0，后块起始行不变
        let mut selected = std::collections::HashMap::new();
        selected.insert(
            1usize,
            std::collections::HashSet::from([row_with(&hunks[1], "+Y")]),
        );
        let patch = build_line_patch(&header, &hunks, &selected).unwrap();
        let text = String::from_utf8(patch).unwrap();
        assert!(!text.contains("+B") && !text.contains("+C"), "未选块整块不应出现: {text}");
        assert!(text.contains("@@ -10,3 +10,4 @@"), "整块跳过不应改变后块起始行: {text}");
        assert!(text.contains("\n y\n"), "未选的删除行要保留为上下文: {text}");

        // 第一块只选删除：净增删 −1，后块新侧起始行前移一行
        let mut selected = std::collections::HashMap::new();
        selected.insert(0usize, std::collections::HashSet::from([row_with(&hunks[0], "-b")]));
        selected.insert(
            1usize,
            std::collections::HashSet::from([row_with(&hunks[1], "+Y")]),
        );
        let patch = build_line_patch(&header, &hunks, &selected).unwrap();
        let text = String::from_utf8(patch).unwrap();
        assert!(text.contains("@@ -1,2 +1,1 @@"), "只选删除时新侧应比旧侧少一行: {text}");
        assert!(text.contains("@@ -10,3 +9,4 @@"), "后块起始行应按净 −1 前移: {text}");
    }

    #[test]
    fn stage_lines_only_additions() {
        let repo = TempRepo::new("linesadd");
        commit_files(&repo, &[("f.txt", &numbered_lines(40))], "init");
        write_file(
            &repo,
            "f.txt",
            &numbered_lines(40).replace("L5\n", "L5X\nL5Y\n"),
        );
        let p = preview(&repo, "f.txt").unwrap();
        assert!(p.stageable, "{}", p.reason);
        let hunks = worktree_hunks(&repo, "f.txt");
        let rows = vec![row_with(&hunks[0], "+L5X"), row_with(&hunks[0], "+L5Y")];

        stage_lines(&repo, "f.txt", &[(0, rows)], &p.token).expect("只暂存新增行应成功");

        let idx = index_content(&repo, "f.txt");
        assert!(idx.contains("L5\nL5X\nL5Y\n"), "新增行应进入暂存区: {idx}");
        let cached = cached_diff(&repo, "f.txt");
        assert!(cached.contains("+L5X") && cached.contains("+L5Y"), "{cached}");
        assert!(!cached.contains("-L5"), "未选的删除行不能进暂存区: {cached}");
        let wt = worktree_diff(&repo, "f.txt");
        assert!(wt.contains("-L5") && !wt.contains("-L5X"), "工作区应只剩未选的删除: {wt}");
        assert_eq!(
            std::fs::read_to_string(repo.0.join("f.txt")).unwrap(),
            numbered_lines(40).replace("L5\n", "L5X\nL5Y\n"),
            "工作区文件必须原样保留"
        );
    }

    #[test]
    fn stage_lines_only_deletions() {
        let repo = TempRepo::new("linesdel");
        commit_files(&repo, &[("f.txt", &numbered_lines(40))], "init");
        write_file(
            &repo,
            "f.txt",
            &numbered_lines(40).replace("L5\n", "L5X\nL5Y\n"),
        );
        let p = preview(&repo, "f.txt").unwrap();
        let hunks = worktree_hunks(&repo, "f.txt");
        let del = row_with(&hunks[0], "-L5");

        stage_lines(&repo, "f.txt", &[(0, vec![del])], &p.token).expect("只暂存删除行应成功");

        let idx = index_content(&repo, "f.txt");
        assert!(!idx.contains("\nL5\n"), "被选的删除行应从暂存区移除: {idx}");
        assert!(!idx.contains("L5X"), "未选的新增行不能进暂存区: {idx}");
        let cached = cached_diff(&repo, "f.txt");
        assert!(cached.contains("-L5") && !cached.contains("+L5X"), "{cached}");
        let wt = worktree_diff(&repo, "f.txt");
        assert!(
            wt.contains("+L5X") && wt.contains("+L5Y") && !wt.contains("-L5"),
            "索引已删掉 L5、但没有新增行，工作区应只剩这两行新增: {wt}"
        );
    }

    #[test]
    fn stage_lines_consecutive_rows() {
        let repo = TempRepo::new("linesmulti");
        commit_files(&repo, &[("f.txt", &numbered_lines(40))], "init");
        write_file(
            &repo,
            "f.txt",
            &numbered_lines(40).replace("L5\nL6\n", "L5X\nL6X\n"),
        );
        let p = preview(&repo, "f.txt").unwrap();
        let hunks = worktree_hunks(&repo, "f.txt");
        let rows = vec![row_with(&hunks[0], "+L5X"), row_with(&hunks[0], "+L6X")];

        stage_lines(&repo, "f.txt", &[(0, rows)], &p.token).expect("连续多行应成功");
        let idx = index_content(&repo, "f.txt");
        assert!(idx.contains("L5\nL6\nL5X\nL6X\n"), "连续新增行应一起进入暂存区: {idx}");
        let cached = cached_diff(&repo, "f.txt");
        assert!(cached.contains("+L5X") && cached.contains("+L6X"), "{cached}");
        assert!(!cached.contains("-L5") && !cached.contains("-L6"), "{cached}");
    }

    /// 两块各自独立：第一块选新增、第二块选删除，互不串块。
    #[test]
    fn stage_lines_across_hunks_independently() {
        let repo = TempRepo::new("lineshunks");
        commit_files(&repo, &[("f.txt", &numbered_lines(40))], "init");
        write_file(
            &repo,
            "f.txt",
            &numbered_lines(40).replace("L3\n", "L3X\n").replace("L30\n", "L30X\n"),
        );
        let p = preview(&repo, "f.txt").unwrap();
        assert_eq!(p.headers.len(), 2);
        let hunks = worktree_hunks(&repo, "f.txt");
        let a = row_with(&hunks[0], "+L3X");
        let d = row_with(&hunks[1], "-L30");

        stage_lines(&repo, "f.txt", &[(0, vec![a]), (1, vec![d])], &p.token)
            .expect("跨块各自暂存应成功");

        let idx = index_content(&repo, "f.txt");
        assert!(idx.contains("L3X"), "第一块的新增应进入暂存区");
        assert!(!idx.contains("L30X") && !idx.contains("\nL30\n"), "第二块只应删除 L30");
        let cached = cached_diff(&repo, "f.txt");
        assert!(cached.contains("+L3X") && cached.contains("-L30"), "{cached}");
        let wt = worktree_diff(&repo, "f.txt");
        assert!(wt.contains("-L3") && wt.contains("+L30X"), "{wt}");
    }

    /// 第一块整块不选时，它的新增也不能被后面的暂存「带进来」；
    /// 后块的 + 起始行必须按实际净增删计算，否则 apply 会定位到错误行。
    #[test]
    fn stage_lines_skips_unselected_hunk_without_shifting_later_ones() {
        let repo = TempRepo::new("linesskip");
        commit_files(&repo, &[("f.txt", &numbered_lines(40))], "init");
        write_file(
            &repo,
            "f.txt",
            &numbered_lines(40).replace("L3\n", "L3X\n").replace("L30\n", "L30X\n"),
        );
        let p = preview(&repo, "f.txt").unwrap();
        assert_eq!(p.headers.len(), 2);
        let hunks = worktree_hunks(&repo, "f.txt");
        let add = row_with(&hunks[1], "+L30X");

        stage_lines(&repo, "f.txt", &[(1, vec![add])], &p.token).expect("只暂存第二块应成功");
        let idx = index_content(&repo, "f.txt");
        assert!(!idx.contains("L3X"), "未选的第一块不能进暂存区: {idx}");
        assert!(idx.contains("L30\nL30X\n"), "后块应追加到正确位置: {idx}");
        let cached = cached_diff(&repo, "f.txt");
        assert!(cached.contains("+L30X") && !cached.contains("+L3X"), "{cached}");
        let wt = worktree_diff(&repo, "f.txt");
        assert!(wt.contains("+L3X"), "未选块应留在工作区: {wt}");
    }

    /// CRLF：选中行按字节组装，末尾的 \r 不能被丢掉。
    #[test]
    fn stage_lines_handles_crlf() {
        let repo = TempRepo::new("linescrlf");
        run(repo.path(), &["config", "core.autocrlf", "true"]).unwrap();
        commit_files(&repo, &[("f.txt", &numbered_lines(40))], "init");
        std::fs::remove_file(repo.0.join("f.txt")).unwrap();
        run(repo.path(), &["checkout", "--", "f.txt"]).unwrap();
        let crlf = std::fs::read_to_string(repo.0.join("f.txt")).unwrap();
        assert!(crlf.contains("\r\n"));

        let edited = crlf.replace("L5\r\n", "L5X\r\nL5Y\r\n");
        std::fs::write(repo.0.join("f.txt"), &edited).unwrap();
        let p = preview(&repo, "f.txt").unwrap();
        let hunks = worktree_hunks(&repo, "f.txt");
        let rows = vec![row_with(&hunks[0], "+L5X"), row_with(&hunks[0], "+L5Y")];

        stage_lines(&repo, "f.txt", &[(0, rows)], &p.token).expect("CRLF 应成功");
        let cached = cached_diff(&repo, "f.txt");
        assert!(cached.contains("+L5X") && cached.contains("+L5Y"), "{cached}");
        assert!(!cached.contains("-L5"), "{cached}");
        assert_eq!(
            std::fs::read_to_string(repo.0.join("f.txt")).unwrap(),
            edited,
            "工作区字节必须原样保留"
        );
    }

    /// 文件末尾的行：新增行只在 EOF 时也要能暂存，且不产生越界行号。
    #[test]
    fn stage_lines_at_end_of_file() {
        let repo = TempRepo::new("lineseof");
        commit_files(&repo, &[("f.txt", &numbered_lines(40))], "init");
        write_file(&repo, "f.txt", &numbered_lines(40).replace("L40\n", "L40X\n"));
        let p = preview(&repo, "f.txt").unwrap();
        let hunks = worktree_hunks(&repo, "f.txt");
        let add = row_with(&hunks[0], "+L40X");

        stage_lines(&repo, "f.txt", &[(0, vec![add])], &p.token).expect("末尾新增行应成功");
        let idx = index_content(&repo, "f.txt");
        assert!(idx.ends_with("L40\nL40X\n"), "暂存区末尾应追加新增行: {idx}");
        let wt = worktree_diff(&repo, "f.txt");
        assert!(wt.contains("-L40"), "未选的删除行应留在工作区: {wt}");
    }

    /// 文件没有末尾换行时，只选新增行无法表达「在无换行行之后插入」：
    /// git apply 拒绝是可接受的，但索引必须保持原样并给出刷新提示。
    #[test]
    fn stage_lines_without_trailing_newline_fails_safely() {
        let repo = TempRepo::new("linesnonl");
        commit_files(&repo, &[("f.txt", "a\nb")], "init");
        write_file(&repo, "f.txt", "a\nB");
        let p = preview(&repo, "f.txt").unwrap();
        let hunks = worktree_hunks(&repo, "f.txt");
        let add = row_with(&hunks[0], "+B");

        let err = stage_lines(&repo, "f.txt", &[(0, vec![add])], &p.token)
            .expect_err("无换行的末尾不能被改成有换行");
        assert!(err.contains("没有换行"), "{err}");
        assert_eq!(cached_diff(&repo, "f.txt").trim(), "", "失败时索引必须保持原样");
    }

    /// 同文件已有暂存内容时，逐行暂存只追加本次选中的行，不能把先前的暂存冲掉。
    #[test]
    fn stage_lines_preserves_existing_index_changes() {
        let repo = TempRepo::new("linesidx");
        commit_files(&repo, &[("f.txt", &numbered_lines(40))], "init");
        write_file(
            &repo,
            "f.txt",
            &numbered_lines(40).replace("L3\n", "L3X\n").replace("L30\n", "L30X\nL30Y\n"),
        );
        let p = preview(&repo, "f.txt").unwrap();
        stage_hunks(&repo, "f.txt", &[0], &p.token).expect("先暂存第一块应成功");

        // 第一块暂存后预览与 token 都变了，重新取
        let p = preview(&repo, "f.txt").unwrap();
        let hunks = worktree_hunks(&repo, "f.txt");
        let add = row_with(&hunks[0], "+L30Y"); // 第二块里只选一行
        stage_lines(&repo, "f.txt", &[(0, vec![add])], &p.token).expect("逐行暂存应成功");

        let cached = cached_diff(&repo, "f.txt");
        assert!(cached.contains("+L3X"), "先前暂存的内容必须保留: {cached}");
        assert!(cached.contains("+L30Y"), "本次选中的行应追加进暂存区: {cached}");
        assert!(!cached.contains("+L30X"), "本次未选的行不能进暂存区: {cached}");
        let wt = worktree_diff(&repo, "f.txt");
        assert!(wt.contains("+L30X") && wt.contains("-L30"), "未选行应留在工作区: {wt}");
    }

    #[test]
    fn stage_lines_rejects_stale_preview_and_context_rows() {
        let repo = TempRepo::new("linesstale");
        commit_files(&repo, &[("f.txt", &numbered_lines(40))], "init");
        write_file(&repo, "f.txt", &numbered_lines(40).replace("L5\n", "L5X\n"));
        let p = preview(&repo, "f.txt").unwrap();
        let hunks = worktree_hunks(&repo, "f.txt");

        // 上下文行不可选
        let err = stage_lines(&repo, "f.txt", &[(0, vec![0])], &p.token).unwrap_err();
        assert!(err.contains("只能选择新增或删除行"), "{err}");

        // 预览过期：工作区已再次变化
        write_file(&repo, "f.txt", &numbered_lines(40).replace("L6\n", "L6X\n"));
        let add = row_with(&hunks[0], "+L5X");
        let err = stage_lines(&repo, "f.txt", &[(0, vec![add])], &p.token).unwrap_err();
        assert!(err.contains("预览已过期"), "{err}");
        assert_eq!(cached_diff(&repo, "f.txt").trim(), "", "过期时索引不能改变");
    }

    // ---------- 远程地址 ----------

    #[test]
    fn remote_set_adds_then_updates_origin() {
        let repo = TempRepo::new("remoteset");
        commit_files(&repo, &[("a.txt", "a")], "init");

        tauri::async_runtime::block_on(git_remote_set(
            repo.path().to_string(),
            "https://example.com/u/r.git".into(),
        ))
        .expect("没有 origin 时应添加");
        let got = run(repo.path(), &["remote", "get-url", "origin"]).unwrap();
        assert_eq!(got.trim(), "https://example.com/u/r.git");

        tauri::async_runtime::block_on(git_remote_set(
            repo.path().to_string(),
            "git@example.com:u/r.git".into(),
        ))
        .expect("已有 origin 时应修改");
        let got = run(repo.path(), &["remote", "get-url", "origin"]).unwrap();
        assert_eq!(got.trim(), "git@example.com:u/r.git");
    }

    #[test]
    fn remote_set_keeps_existing_upstream() {
        let repo = TempRepo::new("remoteup");
        commit_files(&repo, &[("a.txt", "a")], "init");
        let branch = branch_name(&repo);
        let bare = std::env::temp_dir().join(format!("gz-test-bare-{}.git", std::process::id()));
        let _ = std::fs::remove_dir_all(&bare);
        run(repo.path(), &["init", "--bare", bare.to_str().unwrap()]).unwrap();
        run(
            repo.path(),
            &["remote", "add", "origin", bare.to_str().unwrap()],
        )
        .unwrap();
        run(repo.path(), &["push", "-u", "origin", &branch]).unwrap();

        let upstream_before = run(
            repo.path(),
            &["config", "--get", &format!("branch.{branch}.remote")],
        )
        .unwrap();
        assert_eq!(upstream_before.trim(), "origin");

        tauri::async_runtime::block_on(git_remote_set(
            repo.path().to_string(),
            "https://example.com/new.git".into(),
        ))
        .expect("修改地址应成功");

        let url = run(repo.path(), &["remote", "get-url", "origin"]).unwrap();
        assert_eq!(url.trim(), "https://example.com/new.git");
        let upstream_after = run(
            repo.path(),
            &["config", "--get", &format!("branch.{branch}.remote")],
        )
        .unwrap();
        assert_eq!(upstream_after, upstream_before, "改地址不能动上游跟踪配置");
        let merge = run(
            repo.path(),
            &["config", "--get", &format!("branch.{branch}.merge")],
        )
        .unwrap();
        assert_eq!(merge.trim(), format!("refs/heads/{branch}"));

        let _ = std::fs::remove_dir_all(&bare);
    }

    // ---------- 多远程：列表 / 改名 / 删除 / 默认远程 ----------

    #[test]
    fn parse_remote_verbose_prefers_fetch_and_keeps_order() {
        let out = "\
origin\thttps://example.com/a.git (fetch)
origin\thttps://example.com/a.git (push)
upstream\tgit@example.com:b.git (fetch)
pushonly\t/tmp/only.git (push)
";
        let list = parse_remote_verbose(out);
        assert_eq!(list.len(), 3);
        assert_eq!(list[0].name, "origin");
        assert_eq!(list[0].url, "https://example.com/a.git");
        assert_eq!(list[1].name, "upstream");
        assert_eq!(list[2].name, "pushonly");
        assert_eq!(list[2].url, "/tmp/only.git");
        assert!(parse_remote_verbose("").is_empty());
        assert!(parse_remote_verbose("garbage\n").is_empty());
    }

    #[test]
    fn check_remote_name_matches_git_remote_add() {
        for ok in ["origin", "upstream", "foo/bar", "中文远程", "release-1.0", "@"] {
            assert!(check_remote_name(ok).is_ok(), "应接受：{ok}");
        }
        for bad in [
            "", " origin", "origin ", "-x", "foo bar", ".foo", "foo/", "/foo", "foo//bar",
            "foo..bar", "foo.", "foo.lock", "a/b.lock/x", "foo@{x", "a~b", "a^b", "a:b", "a?b",
            "a*b", "a[b", "a\\b", "a\tb",
        ] {
            assert!(check_remote_name(bad).is_err(), "应拒绝：{bad:?}");
        }
    }

    /// 重命名远程：git 自己更新上游与远程跟踪引用；删除远程：配置与跟踪引用一起清掉。
    #[test]
    fn remote_rename_and_delete_keep_repo_consistent() {
        let repo = TempRepo::new("remoterm");
        commit_files(&repo, &[("a.txt", "a")], "init");
        let branch = branch_name(&repo);
        let bare =
            std::env::temp_dir().join(format!("gz-test-remoterm-{}.git", std::process::id()));
        let _ = std::fs::remove_dir_all(&bare);
        run(repo.path(), &["init", "--bare", bare.to_str().unwrap()]).unwrap();
        run(
            repo.path(),
            &["remote", "add", "origin", bare.to_str().unwrap()],
        )
        .unwrap();
        run(repo.path(), &["push", "-u", "origin", &branch]).unwrap();

        let listed = tauri::async_runtime::block_on(git_remote_list(repo.path().to_string()))
            .expect("列出远程应成功");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].name, "origin");
        assert!(listed[0].url.ends_with(".git"), "应返回真实 URL：{}", listed[0].url);

        tauri::async_runtime::block_on(git_remote_rename(
            repo.path().to_string(),
            "origin".into(),
            "fork".into(),
        ))
        .expect("重命名应成功");

        assert!(run(repo.path(), &["remote", "get-url", "origin"]).is_err());
        assert!(run(repo.path(), &["remote", "get-url", "fork"]).is_ok());
        let up = run(
            repo.path(),
            &["config", "--get", &format!("branch.{branch}.remote")],
        )
        .unwrap();
        assert_eq!(up.trim(), "fork", "已有上游应跟随远程改名");
        assert!(
            run(
                repo.path(),
                &["rev-parse", "--verify", &format!("refs/remotes/fork/{branch}")],
            )
            .is_ok(),
            "远程跟踪引用应改到新名字下"
        );

        tauri::async_runtime::block_on(git_remote_delete(
            repo.path().to_string(),
            "fork".into(),
        ))
        .expect("删除远程应成功");
        assert!(run(repo.path(), &["remote", "get-url", "fork"]).is_err());
        assert!(
            run(
                repo.path(),
                &["rev-parse", "--verify", &format!("refs/remotes/fork/{branch}")],
            )
            .is_err(),
            "远程跟踪引用应一并清掉"
        );
        assert!(
            run(
                repo.path(),
                &["config", "--get", &format!("branch.{branch}.remote")],
            )
            .is_err(),
            "git 会同时清掉指向该远程的上游配置"
        );

        let _ = std::fs::remove_dir_all(&bare);
    }

    /// 首次推送用前端传来的默认远程，而不是写死 origin。
    #[test]
    fn push_first_time_uses_supplied_default_remote() {
        let repo = TempRepo::new("pushdef");
        commit_files(&repo, &[("a.txt", "a")], "init");
        let branch = branch_name(&repo);
        let bare = std::env::temp_dir().join(format!("gz-test-pushdef-{}.git", std::process::id()));
        let _ = std::fs::remove_dir_all(&bare);
        run(repo.path(), &["init", "--bare", bare.to_str().unwrap()]).unwrap();
        run(
            repo.path(),
            &["remote", "add", "upstream", bare.to_str().unwrap()],
        )
        .unwrap();

        tauri::async_runtime::block_on(git_push(
            repo.path().to_string(),
            branch.clone(),
            Some("upstream".into()),
        ))
        .expect("应推送到默认远程");

        let upstream = run(
            repo.path(),
            &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"],
        )
        .unwrap();
        assert_eq!(upstream.trim(), format!("upstream/{branch}"));

        let _ = std::fs::remove_dir_all(&bare);
    }

    /// 没有上游时 pull 退回「默认远程 + 同名分支」，且不顺手建立上游。
    #[test]
    fn pull_without_upstream_uses_default_remote() {
        let repo = TempRepo::new("pulldef");
        commit_files(&repo, &[("a.txt", "a")], "init");
        let branch = branch_name(&repo);
        let bare = std::env::temp_dir().join(format!("gz-test-pulldef-{}.git", std::process::id()));
        let _ = std::fs::remove_dir_all(&bare);
        run(repo.path(), &["init", "--bare", bare.to_str().unwrap()]).unwrap();
        run(
            repo.path(),
            &["remote", "add", "origin", bare.to_str().unwrap()],
        )
        .unwrap();
        run(repo.path(), &["push", "-u", "origin", &branch]).unwrap();

        commit_files(&repo, &[("a.txt", "b")], "next");
        let remote_head = run(repo.path(), &["rev-parse", "HEAD"]).unwrap();
        run(repo.path(), &["push"]).unwrap();
        // 本地退回上一个提交，并清掉上游配置：此时普通 pull 会报 no tracking information
        run(repo.path(), &["reset", "--hard", "HEAD~1"]).unwrap();
        run(
            repo.path(),
            &["config", "--unset", &format!("branch.{branch}.remote")],
        )
        .unwrap();
        run(
            repo.path(),
            &["config", "--unset", &format!("branch.{branch}.merge")],
        )
        .unwrap();

        tauri::async_runtime::block_on(git_pull(
            repo.path().to_string(),
            Some("origin".into()),
        ))
        .expect("无上游时应从默认远程拉取同名分支");

        let local = run(repo.path(), &["rev-parse", "HEAD"]).unwrap();
        assert_eq!(local.trim(), remote_head.trim(), "应快进到远程最新提交");
        assert!(
            run(
                repo.path(),
                &["config", "--get", &format!("branch.{branch}.remote")],
            )
            .is_err(),
            "拉取不应顺手建立上游"
        );

        let _ = std::fs::remove_dir_all(&bare);
    }

    #[test]
    fn push_first_time_creates_upstream_on_origin() {
        let repo = TempRepo::new("pushfirst");
        commit_files(&repo, &[("a.txt", "a")], "init");
        let branch = branch_name(&repo);
        let bare = std::env::temp_dir().join(format!("gz-test-pushfirst-{}.git", std::process::id()));
        let _ = std::fs::remove_dir_all(&bare);
        run(repo.path(), &["init", "--bare", bare.to_str().unwrap()]).unwrap();
        run(
            repo.path(),
            &["remote", "add", "origin", bare.to_str().unwrap()],
        )
        .unwrap();

        tauri::async_runtime::block_on(git_push(repo.path().to_string(), branch.clone(), None))
            .expect("首次推送应成功");

        let upstream = run(
            repo.path(),
            &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"],
        )
        .unwrap();
        assert_eq!(upstream.trim(), format!("origin/{branch}"));
        let remote_head = run(bare.to_str().unwrap(), &["rev-parse", &format!("refs/heads/{branch}")]).unwrap();
        let local_head = run(repo.path(), &["rev-parse", "HEAD"]).unwrap();
        assert_eq!(remote_head.trim(), local_head.trim(), "裸仓库应收到这次推送");

        let _ = std::fs::remove_dir_all(&bare);
    }

    /// 只有非 origin 远程、但分支已有有效上游时，原生 `git push` 可以直接路由，
    /// 不能因为「没有 origin」就在前端拦去配置 origin。
    #[test]
    fn push_uses_non_origin_upstream_without_origin() {
        let repo = TempRepo::new("pushupstream");
        commit_files(&repo, &[("a.txt", "a")], "init");
        let branch = branch_name(&repo);
        let bare = std::env::temp_dir().join(format!("gz-test-pushup-{}.git", std::process::id()));
        let _ = std::fs::remove_dir_all(&bare);
        run(repo.path(), &["init", "--bare", bare.to_str().unwrap()]).unwrap();
        run(
            repo.path(),
            &["remote", "add", "upstream", bare.to_str().unwrap()],
        )
        .unwrap();
        run(repo.path(), &["push", "-u", "upstream", &branch]).unwrap();
        assert!(
            run(repo.path(), &["remote", "get-url", "origin"]).is_err(),
            "这个场景刻意不配置 origin"
        );

        commit_files(&repo, &[("a.txt", "b")], "next");
        tauri::async_runtime::block_on(git_push(repo.path().to_string(), branch.clone(), None))
            .expect("有非 origin 上游时应直接推送成功");

        let remote_head = run(bare.to_str().unwrap(), &["rev-parse", &format!("refs/heads/{branch}")]).unwrap();
        let local_head = run(repo.path(), &["rev-parse", "HEAD"]).unwrap();
        assert_eq!(remote_head.trim(), local_head.trim(), "新提交应推到 upstream");
        let remote_name = run(
            repo.path(),
            &["config", "--get", &format!("branch.{branch}.remote")],
        )
        .unwrap();
        assert_eq!(remote_name.trim(), "upstream", "上游不能被改写成 origin");

        let _ = std::fs::remove_dir_all(&bare);
    }

    #[test]
    fn remote_set_rejects_empty_and_option_like_urls() {
        let repo = TempRepo::new("remotebad");
        commit_files(&repo, &[("a.txt", "a")], "init");

        let err = tauri::async_runtime::block_on(git_remote_set(
            repo.path().to_string(),
            "   ".into(),
        ))
        .unwrap_err();
        assert!(err.contains("不能为空"), "{err}");

        let err = tauri::async_runtime::block_on(git_remote_set(
            repo.path().to_string(),
            "--upload-pack=evil".into(),
        ))
        .unwrap_err();
        assert!(err.contains("不能以 - 开头"), "{err}");

        // 失败的两个都没有创建 origin
        assert!(run(repo.path(), &["remote", "get-url", "origin"]).is_err());
    }

    // ---------- 打开仓库内文件 ----------

    #[test]
    fn open_target_only_accepts_existing_files_inside_repo() {
        let repo = TempRepo::new("opentarget");
        commit_files(&repo, &[("dir/a.txt", "a")], "init");
        std::fs::create_dir_all(repo.0.join("emptydir")).unwrap();

        let ok = resolve_open_target(repo.path(), "dir/a.txt").expect("存在的仓库内文件应通过");
        assert!(ok.is_file());

        let err = resolve_open_target(repo.path(), "dir").unwrap_err();
        assert!(err.contains("不能打开目录"), "{err}");

        let err = resolve_open_target(repo.path(), "missing.txt").unwrap_err();
        assert!(err.contains("不存在"), "{err}");

        let err = resolve_open_target(repo.path(), "../outside.txt").unwrap_err();
        assert!(err.contains("非法路径"), "{err}");
    }

    /// 用户报的 bug（「合并冲突时不弹提示、界面不更新，要手动点刷新」）的后端前提：
    /// **git_merge 报错，但仓库状态确实变了** —— 冲突文件已经躺在索引里。
    ///
    /// 把这两件事钉在一起，是为了说明前端「失败就不刷新」的假设错在哪：
    /// 只要「命令返回 Err」与「状态已改变」同时成立，界面就会停在合并前的快照上，
    /// 冲突横幅（ChangesPanel 的 conflictFiles）和冲突文件都不会出现。
    #[test]
    fn merge_conflict_fails_but_state_changes() {
        let repo = TempRepo::new("mconf");
        commit_files(&repo, &[("c.txt", "base")], "base");
        let base = branch_name(&repo);

        run(repo.path(), &["checkout", "-q", "-b", "side"]).unwrap();
        commit_files(&repo, &[("c.txt", "from-side")], "side");
        run(repo.path(), &["checkout", "-q", &base]).unwrap();
        commit_files(&repo, &[("c.txt", "from-base")], "base2");

        let before = tauri::async_runtime::block_on(git_status(repo.path().to_string())).unwrap();
        assert!(before.files.is_empty(), "合并前工作区应当干净");

        let err =
            tauri::async_runtime::block_on(git_merge(repo.path().to_string(), "side".to_string()))
                .expect_err("冲突时 git_merge 返回 Err —— 前端 run() 因此走 catch 分支");
        assert!(!err.trim().is_empty(), "冲突时不能弹空白错误框");

        // 关键：状态确实变了。前端若不刷新，这一整块信息用户都看不到
        let after = tauri::async_runtime::block_on(git_status(repo.path().to_string())).unwrap();
        let conflicts: Vec<&str> = after
            .files
            .iter()
            .filter(|f| {
                f.x == 'U' || f.y == 'U' || (f.x == 'A' && f.y == 'A') || (f.x == 'D' && f.y == 'D')
            })
            .map(|f| f.path.as_str())
            .collect();
        assert_eq!(
            conflicts,
            vec!["c.txt"],
            "冲突文件应当出现在 status 里（前端靠它显示冲突横幅）"
        );
    }

    // ---------- M19：后悔药与多步操作 ----------

    #[test]
    fn reflog_and_reset_to_step_back() {
        let repo = TempRepo::new("reflog");
        commit_files(&repo, &[("a.txt", "1")], "one");
        commit_files(&repo, &[("a.txt", "2")], "two");

        let entries = tauri::async_runtime::block_on(git_reflog(repo.path().to_string())).unwrap();
        assert!(entries.len() >= 2, "两次提交后 reflog 至少两条");
        assert_eq!(entries[0].action, "commit: two", "reflog 最新一条在最前");
        assert_eq!(entries[1].action, "commit (initial): one");

        // 回到「那一刻」：工作区也一起回去
        tauri::async_runtime::block_on(git_reset_to(
            repo.path().to_string(),
            entries[1].hash.clone(),
            Some("hard".into()),
        ))
        .unwrap();
        assert_eq!(
            run(repo.path(), &["log", "--pretty=format:%s"]).unwrap().trim(),
            "one"
        );
        assert_eq!(
            std::fs::read_to_string(repo.0.join("a.txt")).unwrap().trim(),
            "1",
            "hard 重置后工作区内容也回到那一刻"
        );

        // 非法 hash 在进 git 之前就该被挡住
        assert!(tauri::async_runtime::block_on(git_reset_to(
            repo.path().to_string(),
            "-f".into(),
            None
        ))
        .is_err());
    }

    #[test]
    fn op_state_tracks_merge_until_continue() {
        let repo = TempRepo::new("opstate");
        commit_files(&repo, &[("c.txt", "base")], "base");
        let base = branch_name(&repo);
        run(repo.path(), &["checkout", "-q", "-b", "side"]).unwrap();
        commit_files(&repo, &[("c.txt", "side")], "side");
        run(repo.path(), &["checkout", "-q", &base]).unwrap();
        commit_files(&repo, &[("c.txt", "main")], "main");
        let _ = tauri::async_runtime::block_on(git_merge(
            repo.path().to_string(),
            "side".to_string(),
        ));

        let st = tauri::async_runtime::block_on(git_op_state(repo.path().to_string())).unwrap();
        assert_eq!(st.operation, "merge", "冲突后应处于 merge 状态");
        assert_eq!(st.conflicts, vec!["c.txt"], "未解决冲突要能列出来");

        // 冲突没解决完就 continue 必须失败 —— 不能静默「成功」把用户骗过去
        assert!(
            tauri::async_runtime::block_on(git_op_continue(repo.path().to_string())).is_err(),
            "冲突未解决时 --continue 应当报错"
        );

        std::fs::write(repo.0.join("c.txt"), "merged").unwrap();
        run(repo.path(), &["add", "c.txt"]).unwrap();
        let solved = tauri::async_runtime::block_on(git_op_state(repo.path().to_string())).unwrap();
        assert!(
            solved.conflicts.is_empty(),
            "全部标记已解决后冲突列表应为空（前端据此把按钮点亮）"
        );

        // core.editor=true 是关键：没有它这里会挂起等编辑器
        tauri::async_runtime::block_on(git_op_continue(repo.path().to_string())).unwrap();
        let after = tauri::async_runtime::block_on(git_op_state(repo.path().to_string())).unwrap();
        assert_eq!(after.operation, "", "完成后不应再有进行中的操作");
        assert!(run(repo.path(), &["log", "-1", "--pretty=format:%s"])
            .unwrap()
            .contains("side"));
    }

    #[test]
    fn squash_recent_keeps_content_and_guards() {
        let repo = TempRepo::new("squash");
        commit_files(&repo, &[("base.txt", "0")], "base");
        commit_files(&repo, &[("a.txt", "1")], "one");
        commit_files(&repo, &[("b.txt", "2")], "two");
        commit_files(&repo, &[("c.txt", "3")], "three");

        squash_recent_impl(repo.path(), 3, "all in one").unwrap();
        // 4 条压掉后 3 条 → 2 条（根提交留着，它没有父可回退）
        assert_eq!(
            run(repo.path(), &["rev-list", "--count", "HEAD"]).unwrap().trim(),
            "2"
        );
        assert_eq!(
            run(repo.path(), &["log", "-1", "--pretty=format:%s"]).unwrap().trim(),
            "all in one"
        );
        // soft reset 不动工作区：三个文件一个都不能少
        for f in ["a.txt", "b.txt", "c.txt"] {
            assert!(repo.0.join(f).exists(), "压成一条后 {f} 应当还在");
        }

        // 守卫：数量太少 / 提交不足 / 空提交信息，且失败时不能已经动了 HEAD
        assert!(squash_recent_impl(repo.path(), 1, "x").is_err());
        assert!(squash_recent_impl(repo.path(), 5, "x").is_err());
        assert!(squash_recent_impl(repo.path(), 2, "   ").is_err());
        assert_eq!(
            run(repo.path(), &["rev-list", "--count", "HEAD"]).unwrap().trim(),
            "2",
            "被守卫拦下时 HEAD 必须原封不动"
        );
    }

    #[test]
    fn squash_range_uses_given_base_and_guards() {
        let repo = TempRepo::new("squash-range");
        commit_files(&repo, &[("base.txt", "0")], "base");
        let base = run(repo.path(), &["rev-parse", "HEAD"]).unwrap().trim().to_string();
        commit_files(&repo, &[("a.txt", "1")], "one");
        commit_files(&repo, &[("b.txt", "2")], "two");
        commit_files(&repo, &[("c.txt", "3")], "three");

        squash_range_impl(repo.path(), &base, "three in one").unwrap();
        assert_eq!(
            run(repo.path(), &["rev-list", "--count", "HEAD"]).unwrap().trim(),
            "2",
            "base 之上的 3 条应压成 1 条"
        );
        assert_eq!(
            run(repo.path(), &["log", "-1", "--pretty=format:%s"]).unwrap().trim(),
            "three in one"
        );
        // 新提交的父提交就是传入的 base（它是被保留下来的锚点）
        assert_eq!(
            run(repo.path(), &["rev-parse", "HEAD^"]).unwrap().trim(),
            base
        );
        // soft reset 不动工作区
        for f in ["a.txt", "b.txt", "c.txt"] {
            assert!(repo.0.join(f).exists(), "压成一条后 {f} 应当还在");
        }

        // 守卫：非法/空 base、空提交信息；失败时 HEAD 不动
        assert!(squash_range_impl(repo.path(), "", "x").is_err());
        assert!(squash_range_impl(repo.path(), "zzz", "x").is_err());
        assert!(squash_range_impl(repo.path(), &base, "   ").is_err());
        assert_eq!(
            run(repo.path(), &["rev-list", "--count", "HEAD"]).unwrap().trim(),
            "2",
            "被守卫拦下时 HEAD 必须原封不动"
        );
    }

    // ---------- 重置到干净状态 ----------

    fn reset_clean(repo: &TempRepo) -> Result<ResetCleanReport, String> {
        tauri::async_runtime::block_on(git_reset_clean(repo.path().to_string()))
    }

    /// 已跟踪改动（含暂存）全部丢弃、未跟踪的删掉，但 `.gitignore` 忽略的不动。
    /// 最后一条是这个功能最容易被做错的地方：带 `-x` 会把 node_modules / target 一起删，
    /// 那不是「代码脏」，是让人重装重编。
    #[test]
    fn reset_clean_discards_changes_and_untracked_but_keeps_ignored() {
        let repo = TempRepo::new("resetclean");
        commit_files(
            &repo,
            &[("kept.txt", "base"), (".gitignore", "node_modules/\n")],
            "base",
        );
        write_file(&repo, "kept.txt", "dirty");
        write_file(&repo, "staged.txt", "s");
        run(repo.path(), &["add", "staged.txt"]).unwrap();
        write_file(&repo, "loose.txt", "l");
        write_file(&repo, "sub/inner.txt", "i");
        write_file(&repo, "node_modules/pkg/i.js", "keep");

        let r = reset_clean(&repo).expect("重置应当成功");
        assert_eq!(r.discarded, 2, "kept.txt（工作区）+ staged.txt（暂存）");
        assert_eq!(r.removed, 2, "loose.txt + sub/ 目录各算一条");
        assert!(r.aborted.is_none(), "没有进行中的操作");

        assert_eq!(
            read_file(&repo, "kept.txt").as_deref(),
            Some("base"),
            "已跟踪改动应还原"
        );
        for gone in ["staged.txt", "loose.txt", "sub/inner.txt"] {
            assert!(!repo.0.join(gone).exists(), "{gone} 应被删除");
        }
        assert!(
            repo.0.join("node_modules/pkg/i.js").exists(),
            "被忽略的文件不该被删"
        );
        assert_eq!(porcelain(&repo).trim(), "", "重置后工作区应当干净");
        assert_eq!(r.leftover, 0, "干净就不该报告残留");
    }

    /// 嵌套的 git 仓库 `clean -fd` 删不掉（要 `-ff`，但那会把用户自己的 clone 一起删）。
    /// 这种「删不掉但也不报错」的情况必须如实报告，不能谎报「干净」。
    #[test]
    fn reset_clean_reports_leftover_for_nested_repo() {
        let repo = TempRepo::new("resetnested");
        commit_files(&repo, &[("kept.txt", "base")], "base");
        // 嵌套仓库用裸 run/写文件，不能建 TempRepo（它的 Drop 会删目录）
        let nested = repo.0.join("vendored");
        std::fs::create_dir_all(&nested).unwrap();
        let nested_path = nested.to_str().unwrap();
        run(nested_path, &["init", "-q"]).unwrap();
        run(nested_path, &["config", "user.email", "t@t"]).unwrap();
        run(nested_path, &["config", "user.name", "t"]).unwrap();
        std::fs::write(nested.join("inner.txt"), "i").unwrap();
        run(nested_path, &["add", "-A"]).unwrap();
        run(nested_path, &["commit", "-q", "-m", "nested"]).unwrap();
        write_file(&repo, "kept.txt", "dirty");

        let r = reset_clean(&repo).expect("有嵌套仓库时也应当成功");
        assert_eq!(r.discarded, 1);
        assert_eq!(r.removed, 0, "clean 删不掉嵌套仓库，就不该把它算成「已删除」");
        assert!(r.leftover > 0, "嵌套仓库应当被报成残留，而不是假装清干净了");
        assert!(
            repo.0.join("vendored/inner.txt").exists(),
            "刻意不删嵌套仓库（那可能是用户自己的 clone）"
        );
        assert_eq!(read_file(&repo, "kept.txt").as_deref(), Some("base"));
    }

    /// 子模块：`reset --hard` 与 `clean` 都不进 submodule，不清的话顶层永远显示 ` M sub`，
    /// 再点多少次都清不掉。
    #[test]
    fn reset_clean_resets_submodule_worktree() {
        let lib = TempRepo::new("resetsublib");
        commit_files(&lib, &[("lib.txt", "base")], "base");
        let repo = TempRepo::new("resetsub");
        commit_files(&repo, &[("kept.txt", "base")], "base");
        run(
            repo.path(),
            &[
                "-c",
                "protocol.file.allow=always",
                "submodule",
                "add",
                lib.path(),
                "sub",
            ],
        )
        .unwrap();
        run(repo.path(), &["commit", "-q", "-m", "add sub"]).unwrap();

        // 弄脏子模块：改已跟踪文件 + 加未跟踪文件
        let sub = repo.0.join("sub");
        std::fs::write(sub.join("lib.txt"), "dirty-sub").unwrap();
        std::fs::write(sub.join("new.txt"), "n").unwrap();
        assert!(porcelain(&repo).contains("sub"), "顶层应当看到子模块变脏");

        let r = reset_clean(&repo).expect("有子模块也应当能重置");
        assert_eq!(r.leftover, 0, "子模块内部也要清干净");
        assert_eq!(
            std::fs::read_to_string(sub.join("lib.txt")).unwrap().trim(),
            "base",
            "子模块已跟踪文件应还原"
        );
        assert!(!sub.join("new.txt").exists(), "子模块内未跟踪文件应删除");
        assert_eq!(porcelain(&repo).trim(), "", "顶层不再显示脏");
    }

    /// 用户把 `.gitignore` 删掉（或删掉里面 `node_modules/` 那一行）时，这些目录在 clean 眼里
    /// 就是「未跟踪」—— 但确认框承诺「被 .gitignore 忽略的文件不动」。HEAD 版本的规则必须继续生效。
    #[test]
    fn reset_clean_keeps_libs_when_gitignore_rule_was_removed() {
        let repo = TempRepo::new("resetign2");
        commit_files(
            &repo,
            &[(".gitignore", "node_modules/\ndist/\n"), ("a.txt", "base")],
            "base",
        );
        std::fs::create_dir_all(repo.0.join("node_modules").join("x")).unwrap();
        std::fs::write(repo.0.join("node_modules").join("x").join("i.js"), "1").unwrap();
        std::fs::create_dir_all(repo.0.join("dist")).unwrap();
        std::fs::write(repo.0.join("dist").join("o.js"), "2").unwrap();
        // 把 .gitignore 从工作区删掉：此时两套规则只剩 HEAD 里那一份
        std::fs::remove_file(repo.0.join(".gitignore")).unwrap();
        write_file(&repo, "junk.txt", "j");

        let r = reset_clean(&repo).expect("应当能重置");
        assert!(
            repo.0.join("node_modules").join("x").join("i.js").exists(),
            "node_modules 不能被删（承诺忽略文件不动）"
        );
        assert!(repo.0.join("dist").join("o.js").exists(), "dist 不能被删");
        assert!(!repo.0.join("junk.txt").exists(), "真正未跟踪的仍要删");
        assert_eq!(r.removed, 1, "只应报告删掉 junk.txt");
        assert_eq!(r.leftover, 0, ".gitignore 已还原，规则重新对齐");
    }

    /// 子模块里也可能有本地新增的忽略规则：子模块内的 clean 必须同样排在 reset 之前，
    /// 否则 reset 先把子模块的 .gitignore 还原、clean 随即删掉它本来在保护的目录。
    #[test]
    fn reset_clean_keeps_submodule_dirs_ignored_locally() {
        let lib = TempRepo::new("resetsubign-lib");
        commit_files(&lib, &[("lib.txt", "base")], "base");
        let repo = TempRepo::new("resetsubign");
        commit_files(&repo, &[("kept.txt", "base")], "base");
        run(
            repo.path(),
            &[
                "-c",
                "protocol.file.allow=always",
                "submodule",
                "add",
                lib.path(),
                "sub",
            ],
        )
        .unwrap();
        run(repo.path(), &["commit", "-q", "-m", "add sub"]).unwrap();

        let sub = repo.0.join("sub");
        // 子模块里本地新增忽略规则（未提交），再放一个受它保护的文件
        std::fs::write(sub.join(".gitignore"), "cache/\n").unwrap();
        std::fs::create_dir_all(sub.join("cache")).unwrap();
        std::fs::write(sub.join("cache").join("keep.bin"), "k").unwrap();

        let r = reset_clean(&repo).expect("有子模块也应当能重置");
        assert!(
            sub.join("cache").join("keep.bin").exists(),
            "子模块里被本地规则保护的目录不能被删"
        );
        // 子模块里那个被保留的未提交 .gitignore 让它依旧是脏的，父仓库显示 ` M sub` —— 如实报告
        assert_eq!(r.leftover, 1, "残留要如实报告");
    }

    /// cherry-pick 停在冲突里也要一次退出（`abort_args` 的这条映射此前没有回归保护）。
    #[test]
    fn reset_clean_aborts_pending_cherry_pick() {
        let repo = TempRepo::new("resetcripick");
        commit_files(&repo, &[("c.txt", "base")], "base");
        let base = branch_name(&repo);
        run(repo.path(), &["checkout", "-q", "-b", "side"]).unwrap();
        commit_files(&repo, &[("c.txt", "side")], "side");
        let side_hash = run(repo.path(), &["rev-parse", "HEAD"]).unwrap().trim().to_string();
        run(repo.path(), &["checkout", "-q", &base]).unwrap();
        commit_files(&repo, &[("c.txt", "main")], "main");
        let _ = run(repo.path(), &["cherry-pick", &side_hash]);
        assert!(porcelain(&repo).contains("UU c.txt"), "应当处于拣选冲突态");

        let r = reset_clean(&repo).expect("拣选冲突也应当能重置");
        assert_eq!(r.aborted.as_deref(), Some("cherry-pick"));
        assert_eq!(read_file(&repo, "c.txt").as_deref(), Some("main"), "回到本分支 HEAD");
        assert_eq!(porcelain(&repo).trim(), "");
        let st = tauri::async_runtime::block_on(git_op_state(repo.path().to_string())).unwrap();
        assert_eq!(st.operation, "", "拣选的中间态应被清除");
    }

    /// revert 停在冲突里同样要一次退出。
    #[test]
    fn reset_clean_aborts_pending_revert() {
        let repo = TempRepo::new("resetrevert");
        commit_files(&repo, &[("a.txt", "1")], "one");
        let first = run(repo.path(), &["rev-parse", "HEAD"]).unwrap().trim().to_string();
        commit_files(&repo, &[("a.txt", "2")], "two");
        // 再改一次，让 first 那次的内容被覆盖 —— 只有这样 revert 才会冲突
        commit_files(&repo, &[("a.txt", "3")], "three");
        let _ = run(repo.path(), &["revert", "--no-edit", &first]);
        assert_eq!(
            tauri::async_runtime::block_on(git_op_state(repo.path().to_string()))
                .unwrap()
                .operation,
            "revert",
            "应当停在撤销冲突态"
        );

        let r = reset_clean(&repo).expect("撤销冲突也应当能重置");
        assert_eq!(r.aborted.as_deref(), Some("revert"));
        assert_eq!(read_file(&repo, "a.txt").as_deref(), Some("3"), "回到 HEAD 版本");
        assert_eq!(porcelain(&repo).trim(), "");
        let st = tauri::async_runtime::block_on(git_op_state(repo.path().to_string())).unwrap();
        assert_eq!(st.operation, "");
    }

    /// 未提交的 `.gitignore` 新规则必须继续生效：clean 若排在 reset 之后，
    /// `reset --hard` 会先把 `.gitignore` 还原成 HEAD 版本、新规则当场失效，
    /// 随后 clean 就删掉它本来在保护的目录 —— 而确认框承诺的正是「忽略的不动」。
    #[test]
    fn reset_clean_keeps_dirs_ignored_by_uncommitted_gitignore() {
        let repo = TempRepo::new("resetign");
        commit_files(&repo, &[(".gitignore", "*.log\n"), ("a.txt", "base")], "base");
        std::fs::create_dir_all(repo.0.join("cache")).unwrap();
        std::fs::write(repo.0.join("cache").join("keep.bin"), "k").unwrap();
        // 本地新加规则（未提交），再放一个真正未跟踪的文件
        write_file(&repo, ".gitignore", "*.log\ncache/\n");
        write_file(&repo, "junk.txt", "j");

        let r = reset_clean(&repo).expect("应当能重置");
        assert!(
            repo.0.join("cache").join("keep.bin").exists(),
            "本地忽略规则保护的目录不能被删"
        );
        assert!(!repo.0.join("junk.txt").exists(), "真正未跟踪的文件要删");
        assert_eq!(r.removed, 1, "只应报告删掉 junk.txt");
        assert_eq!(
            read_file(&repo, ".gitignore").as_deref().map(str::trim),
            Some("*.log"),
            "已跟踪的 .gitignore 回到 HEAD 版本"
        );
        // 规则还原后 cache/ 变成未跟踪：如实报告，不谎报干净
        assert_eq!(r.leftover, 1, "残留要如实报告");
    }

    /// 全局 `core.excludesFile` 里的规则必须仍然生效：我们用 `-c core.excludesFile=<tmp>`
    /// 是**整体覆盖**，漏掉它就会把用户全局忽略的文件当未跟踪删掉，而且报告里一字不提。
    #[test]
    fn reset_clean_honors_global_excludes_file() {
        let repo = TempRepo::new("resetglobal");
        let ignore = repo.0.join("global-ignore");
        std::fs::write(&ignore, "*.log\n").unwrap();
        run(
            repo.path(),
            &["config", "core.excludesFile", &ignore.to_string_lossy()],
        )
        .unwrap();
        commit_files(&repo, &[(".gitignore", "dist/\n"), ("a.txt", "base")], "base");
        std::fs::write(repo.0.join("x.log"), "x").unwrap();
        std::fs::write(repo.0.join("junk.txt"), "j").unwrap();
        std::fs::create_dir_all(repo.0.join("dist")).unwrap();
        std::fs::write(repo.0.join("dist").join("d.js"), "d").unwrap();

        let r = reset_clean(&repo).expect("应当能重置");
        assert!(
            repo.0.join("x.log").exists(),
            "全局忽略规则里的 *.log 必须仍然生效"
        );
        assert!(repo.0.join("dist").join("d.js").exists(), "仓库规则要生效");
        assert!(!repo.0.join("junk.txt").exists(), "真未跟踪的仍要删");
        assert_eq!(r.leftover, 0, "一次点干净: {r:?}");
    }

    /// `core.excludesFile` 写成相对路径时，git 相对**仓库根**解析，而 Rust 的
    /// `read_to_string` 相对**应用进程 cwd**：不换算就会静默丢掉用户的全局规则。
    #[test]
    fn reset_clean_honors_relative_global_excludes_file() {
        let repo = TempRepo::new("resetrelglobal");
        commit_files(&repo, &[(".gitignore", "dist/\n"), ("a.txt", "base")], "base");
        std::fs::write(repo.0.join("myignore"), "*.log\n").unwrap();
        run(repo.path(), &["config", "core.excludesFile", "myignore"]).unwrap();
        std::fs::write(repo.0.join("x.log"), "x").unwrap();
        std::fs::write(repo.0.join("junk.txt"), "j").unwrap();

        let r = reset_clean(&repo).expect("应当能重置");
        assert!(
            repo.0.join("x.log").exists(),
            "相对路径的全局忽略规则必须仍然生效"
        );
        assert!(!repo.0.join("junk.txt").exists(), "真未跟踪的仍要删");
        assert_eq!(r.leftover, 0, "一次点干净: {r:?}");
    }

    /// 只 `git add` 还没提交的 `.gitignore`（status `A `）同样会被 reset 从工作区删掉，
    /// 规则随之消失 —— 按状态码前缀（` M`/`M `/`MM`）判断会漏掉它。
    #[test]
    fn reset_clean_notes_staged_only_gitignore() {
        let repo = TempRepo::new("resetstagedign");
        commit_files(&repo, &[("a.txt", "base")], "base");
        std::fs::write(repo.0.join(".gitignore"), "node_modules/\n").unwrap();
        run(repo.path(), &["add", ".gitignore"]).unwrap();
        std::fs::create_dir_all(repo.0.join("node_modules").join("pkg")).unwrap();
        std::fs::write(repo.0.join("node_modules").join("pkg").join("i.js"), "i").unwrap();

        let r = reset_clean(&repo).expect("应当能重置");
        let note = r.note.clone().unwrap_or_default();
        assert!(
            note.contains(".gitignore 有未提交改动"),
            "只暂存的 .gitignore 也要提示: {note}"
        );
        assert!(
            repo.0.join("node_modules").join("pkg").join("i.js").exists(),
            "这一轮不能删掉它保护的目录"
        );
    }

    /// 仓库内全局忽略文件的名字带 `[` 时，`-e` 会把它当字符类；不转义保护就失效。
    #[test]
    fn reset_clean_escapes_glob_in_kept_excludes_name() {
        let repo = TempRepo::new("resetglobexcl");
        commit_files(&repo, &[("a.txt", "base")], "base");
        std::fs::write(repo.0.join("my[1]ignore"), "*.log\n").unwrap();
        run(repo.path(), &["config", "core.excludesFile", "my[1]ignore"]).unwrap();
        std::fs::write(repo.0.join("x.log"), "x").unwrap();

        let r = reset_clean(&repo).expect("应当能重置");
        assert!(
            repo.0.join("my[1]ignore").exists(),
            "名字带通配字符的全局忽略文件也要保住"
        );
        assert!(repo.0.join("x.log").exists(), "它的规则也要仍然生效");
        assert_eq!(r.leftover, 0, "一次点干净: {r:?}");
    }

    /// 已跟踪的 `.gitignore` 本地被改「宽」时，重置会把新规则还原掉；必须提前提示，
    /// 否则用户照 leftover 提示再点一次就把它保护的目录删了，与确认框承诺相反。
    #[test]
    fn reset_clean_notes_widened_tracked_gitignore() {
        let repo = TempRepo::new("resetwiden");
        commit_files(&repo, &[(".gitignore", "dist/\n"), ("a.txt", "base")], "base");
        std::fs::write(repo.0.join(".gitignore"), "dist/\nnode_modules/\n").unwrap();
        std::fs::create_dir_all(repo.0.join("node_modules").join("pkg")).unwrap();
        std::fs::write(repo.0.join("node_modules").join("pkg").join("i.js"), "i").unwrap();

        let r = reset_clean(&repo).expect("应当能重置");
        let note = r.note.clone().unwrap_or_default();
        assert!(
            note.contains(".gitignore 有未提交改动"),
            "必须提示忽略规则会随重置丢弃: {note}"
        );
        assert!(
            repo.0.join("node_modules").join("pkg").join("i.js").exists(),
            "这一轮不能删掉它保护的目录"
        );
    }

    /// 深层 `.gitignore` 的 `!放行` 要能压过浅层的忽略规则：`ls-tree -r` 是字典序，
    /// `.devcontainer/` 排在根文件之前，不按深度排序就会永远清不掉、不收敛。
    #[test]
    fn reset_clean_deep_negation_overrides_shallow_rule() {
        let repo = TempRepo::new("resetdeepneg");
        commit_files(
            &repo,
            &[
                (".gitignore", "*.log\n"),
                (".devcontainer/.gitignore", "!keep.log\n"),
                ("a.txt", "base"),
            ],
            "base",
        );
        // 工作区规则删掉，保护只能来自 HEAD
        std::fs::remove_file(repo.0.join(".gitignore")).unwrap();
        std::fs::write(repo.0.join(".devcontainer").join("keep.log"), "k").unwrap();
        std::fs::write(repo.0.join("other.log"), "o").unwrap();

        let r = reset_clean(&repo).expect("应当能重置");
        assert!(
            !repo.0.join(".devcontainer").join("keep.log").exists(),
            "深层 ! 放行的文件不该被浅层 *.log 保护住"
        );
        assert!(
            repo.0.join("other.log").exists(),
            "浅层 *.log 仍要保护其他日志"
        );
        assert_eq!(r.leftover, 0, "必须一次点干净: {r:?}");
    }

    /// 未初始化（deinit）的子模块不能被误报「指针漂移」。
    #[test]
    fn reset_clean_skips_deinitialized_submodule() {
        let lib = TempRepo::new("resetdeinit-lib");
        commit_files(&lib, &[("lib.txt", "base")], "base");
        let repo = TempRepo::new("resetdeinit");
        commit_files(&repo, &[("kept.txt", "base")], "base");
        run(
            repo.path(),
            &[
                "-c",
                "protocol.file.allow=always",
                "submodule",
                "add",
                lib.path(),
                "sub",
            ],
        )
        .unwrap();
        run(repo.path(), &["commit", "-q", "-m", "add sub"]).unwrap();
        run(repo.path(), &["submodule", "deinit", "-f", "--", "sub"]).unwrap();

        let r = reset_clean(&repo).expect("应当能重置");
        let note = r.note.clone().unwrap_or_default();
        assert!(
            !note.contains("不一致"),
            "未初始化的子模块不该报指针漂移: {note}"
        );
        assert_eq!(r.leftover, 0, "deinit 的子模块不该留残留: {r:?}");
    }

    /// `kept_ignores` 只认 basename 恰为 `.gitignore` 的条目：被占用而没删掉的
    /// `locked.gitignore` 是真残留，不能被当成「我们主动保留的」吞掉。
    #[test]
    fn count_kept_ignores_matches_only_real_gitignore() {
        let status = [
            "?? .gitignore",
            "?? sub/.gitignore",
            "?? locked.gitignore",
            "?? notes.gitignore",
            "?? dir/",
            " M a.txt",
        ]
        .join("\n");
        assert_eq!(count_kept_ignores(&status), 2, "只数 basename 恰为 .gitignore 的");
    }

    /// 仓库以子目录身份打开时，clean 的 cwd 会决定它只清子目录 —— 根上的未跟踪文件
    /// 永远清不掉，用户看到的是「怎么点都不干净」。必须一律回到仓库根执行。
    #[test]
    fn reset_clean_from_subdir_cleans_repo_root() {
        let repo = TempRepo::new("resetsubdir");
        commit_files(&repo, &[("dir/a.txt", "base")], "base");
        std::fs::create_dir_all(repo.0.join("dir")).unwrap();
        std::fs::write(repo.0.join("dir").join("inner.txt"), "i").unwrap();
        std::fs::write(repo.0.join("root-junk.txt"), "r").unwrap();

        let sub = repo.0.join("dir").to_string_lossy().to_string();
        let r = tauri::async_runtime::block_on(git_reset_clean(sub)).expect("子目录也应当能重置");
        assert_eq!(r.removed, 2, "子目录与仓库根的未跟踪文件都要删掉");
        assert!(!repo.0.join("root-junk.txt").exists(), "根上的文件也必须删");
        assert!(!repo.0.join("dir").join("inner.txt").exists());
        assert_eq!(r.leftover, 0);
    }

    /// `git am` + `MM`（冲突已 add 后又改文件）：第一次 abort 会被拒绝，
    /// 但 reset 之后索引已等于 HEAD，重试就能退出 —— 用户不该需要点第二次。
    #[test]
    fn reset_clean_retries_abort_after_reset() {
        let repo = TempRepo::new("resetammm");
        commit_files(&repo, &[("c.txt", "base")], "base");
        let base = branch_name(&repo);
        run(repo.path(), &["checkout", "-q", "-b", "side"]).unwrap();
        commit_files(&repo, &[("c.txt", "side")], "side");
        let patches = repo.0.join("patches");
        std::fs::create_dir_all(&patches).unwrap();
        run(
            repo.path(),
            &["format-patch", "-1", "-o", patches.to_str().unwrap()],
        )
        .unwrap();
        run(repo.path(), &["checkout", "-q", &base]).unwrap();
        commit_files(&repo, &[("c.txt", "main")], "main");
        let patch = std::fs::read_dir(&patches)
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        let _ = run(repo.path(), &["am", patch.to_str().unwrap()]);
        write_file(&repo, "c.txt", "resolved");
        run(repo.path(), &["add", "c.txt"]).unwrap();
        write_file(&repo, "c.txt", "resolved-again");
        assert!(porcelain(&repo).contains("MM c.txt"));

        let r = reset_clean(&repo).expect("am 的 MM 状态也应一次重置成功");
        assert_eq!(
            r.aborted.as_deref(),
            Some("am"),
            "am 不该被报成 rebase"
        );
        assert_eq!(porcelain(&repo).trim(), "");
        let st = tauri::async_runtime::block_on(git_op_state(repo.path().to_string())).unwrap();
        assert_eq!(st.operation, "", "am 中间态应被清除，不该要求点第二次");
    }

    /// 空仓库（没有 HEAD）也要能用：跳过 reset，只做清理，不能报 ambiguous argument。
    #[test]
    fn reset_clean_works_in_repo_without_head() {
        let repo = TempRepo::new("resetempty");
        write_file(&repo, "a.txt", "A1");
        let r = reset_clean(&repo).expect("空仓库也应当能重置");
        assert_eq!(r.discarded, 0);
        assert_eq!(r.removed, 1);
        assert!(!repo.0.join("a.txt").exists(), "未跟踪文件应被清掉");
    }

    /// 空仓库里**已经暂存**的文件：`reset --hard` 会被跳过，索引得单独清空，
    /// 否则文件留在索引里、磁盘上也还在，报告却说「丢弃了 1 个改动」—— 什么都没做还报功。
    #[test]
    fn reset_clean_clears_staged_files_in_repo_without_head() {
        let repo = TempRepo::new("resetempty2");
        write_file(&repo, "a.txt", "A1");
        run(repo.path(), &["add", "a.txt"]).unwrap();
        assert!(porcelain(&repo).contains("a.txt"));

        let r = reset_clean(&repo).expect("空仓库也应当能重置");
        assert_eq!(r.discarded, 0, "空仓库里没有「已跟踪的改动」可言");
        assert_eq!(r.removed, 1, "清空索引后它变成未跟踪条目");
        assert!(!repo.0.join("a.txt").exists(), "文件应被清掉");
        assert_eq!(porcelain(&repo).trim(), "");
    }

    /// abort 被 git 拒绝（冲突已 add 之后又改动该文件 → status MM）不能让整个重置失败：
    /// 紧随其后的 `reset --hard` 照样能清掉 MERGE_HEAD，降级后应当照常成功。
    #[test]
    fn reset_clean_survives_refused_abort() {
        let repo = TempRepo::new("resetrefused");
        commit_files(&repo, &[("c.txt", "base")], "base");
        let base = branch_name(&repo);
        run(repo.path(), &["checkout", "-q", "-b", "side"]).unwrap();
        commit_files(&repo, &[("c.txt", "side")], "side");
        run(repo.path(), &["checkout", "-q", &base]).unwrap();
        commit_files(&repo, &[("c.txt", "main")], "main");
        let _ = run(repo.path(), &["merge", "--no-edit", "side"]);
        // 解决冲突并暂存，再改这笔 —— 此时 merge --abort 会拒绝执行
        write_file(&repo, "c.txt", "resolved");
        run(repo.path(), &["add", "c.txt"]).unwrap();
        write_file(&repo, "c.txt", "resolved-again");
        assert!(porcelain(&repo).contains("MM c.txt"), "应当是 MM 状态");
        assert!(
            run(repo.path(), &["merge", "--abort"]).is_err(),
            "这个状态下 merge --abort 本身就应当被拒绝（否则这条测试没意义）"
        );

        let r = reset_clean(&repo).expect("abort 被拒绝时也应当能重置");
        assert_eq!(r.aborted.as_deref(), Some("merge"), "仍应报告放弃了合并");
        assert_eq!(porcelain(&repo).trim(), "", "工作区应当干净");
        let git_dir = run(repo.path(), &["rev-parse", "--absolute-git-dir"]).unwrap();
        assert!(
            !std::path::Path::new(git_dir.trim()).join("MERGE_HEAD").exists(),
            "MERGE_HEAD 应当被 reset --hard 清掉"
        );
    }

    /// `git am` 停在冲突里：它与 `rebase --apply` 共用 `rebase-apply` 目录，但只能 `am --abort`
    /// （对 am 跑 `rebase --abort` 会报 `It looks like 'git am' is in progress`）。
    #[test]
    fn reset_clean_aborts_pending_am() {
        let repo = TempRepo::new("resetam");
        commit_files(&repo, &[("c.txt", "base")], "base");
        let base = branch_name(&repo);
        run(repo.path(), &["checkout", "-q", "-b", "side"]).unwrap();
        commit_files(&repo, &[("c.txt", "side")], "side");
        let patches = repo.0.join("patches");
        std::fs::create_dir_all(&patches).unwrap();
        run(
            repo.path(),
            &["format-patch", "-1", "-o", patches.to_str().unwrap()],
        )
        .unwrap();
        run(repo.path(), &["checkout", "-q", &base]).unwrap();
        commit_files(&repo, &[("c.txt", "main")], "main");
        let patch = std::fs::read_dir(&patches)
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        let _ = run(repo.path(), &["am", patch.to_str().unwrap()]);

        let git_dir = run(repo.path(), &["rev-parse", "--absolute-git-dir"]).unwrap();
        assert!(
            std::path::Path::new(git_dir.trim())
                .join("rebase-apply")
                .join("applying")
                .exists(),
            "应当停在 am 中间态"
        );
        assert_eq!(
            tauri::async_runtime::block_on(git_op_state(repo.path().to_string()))
                .unwrap()
                .operation,
            "rebase",
            "am 中间态也要能被识别出来（否则界面显示成「没有进行中的操作」）"
        );

        let r = reset_clean(&repo).expect("am 中间态也应当能重置");
        assert_eq!(
            r.aborted.as_deref(),
            Some("am"),
            "对用户要说清是 am 而不是变基"
        );
        assert_eq!(porcelain(&repo).trim(), "");
        let st = tauri::async_runtime::block_on(git_op_state(repo.path().to_string())).unwrap();
        assert_eq!(st.operation, "", "am 中间态应被清除");
    }

    /// 正在冲突的合并会被先放弃再重置 —— 用户点的是「回到最干净」，不该被拦在半路。
    #[test]
    fn reset_clean_aborts_pending_merge() {
        let repo = TempRepo::new("resetmerge");
        commit_files(&repo, &[("c.txt", "base")], "base");
        let base = branch_name(&repo);
        run(repo.path(), &["checkout", "-q", "-b", "side"]).unwrap();
        commit_files(&repo, &[("c.txt", "side")], "side");
        run(repo.path(), &["checkout", "-q", &base]).unwrap();
        commit_files(&repo, &[("c.txt", "main")], "main");
        let _ = tauri::async_runtime::block_on(git_merge(
            repo.path().to_string(),
            "side".to_string(),
        ));
        assert!(porcelain(&repo).contains("UU c.txt"), "应当处于冲突态");

        let r = reset_clean(&repo).expect("冲突态也应当能重置");
        assert_eq!(r.aborted.as_deref(), Some("merge"), "应报告放弃了合并");
        assert_eq!(read_file(&repo, "c.txt").as_deref(), Some("main"), "回到 HEAD 版本");
        assert_eq!(porcelain(&repo).trim(), "", "冲突状态应被清除");
        let st = tauri::async_runtime::block_on(git_op_state(repo.path().to_string())).unwrap();
        assert_eq!(st.operation, "", "不应再有进行中的操作");
    }

    /// 变基的中间态不会因为 reset --hard 消失，必须显式 --abort。
    #[test]
    fn reset_clean_aborts_pending_rebase() {
        let repo = TempRepo::new("resetrebase");
        commit_files(&repo, &[("c.txt", "base")], "base");
        let base = branch_name(&repo);
        run(repo.path(), &["checkout", "-q", "-b", "side"]).unwrap();
        commit_files(&repo, &[("c.txt", "side")], "side");
        run(repo.path(), &["checkout", "-q", &base]).unwrap();
        commit_files(&repo, &[("c.txt", "main")], "main");
        // 制造一次必然冲突的变基：core.editor=true 防止挂起等编辑器
        let _ = run(
            repo.path(),
            &["-c", "core.editor=true", "rebase", "side"],
        );
        let git_dir = run(repo.path(), &["rev-parse", "--absolute-git-dir"]).unwrap();
        assert!(
            std::path::Path::new(git_dir.trim()).join("rebase-merge").exists()
                || std::path::Path::new(git_dir.trim()).join("rebase-apply").exists(),
            "应当停在变基中间态"
        );

        let r = reset_clean(&repo).expect("变基态也应当能重置");
        assert_eq!(r.aborted.as_deref(), Some("rebase"), "应报告放弃了变基");
        let st = tauri::async_runtime::block_on(git_op_state(repo.path().to_string())).unwrap();
        assert_eq!(st.operation, "", "变基中间态应被清除");
        assert_eq!(porcelain(&repo).trim(), "");
    }
    /// 子目录 `.gitignore` 里不含斜杠的规则是「任意深度」语义：拼上目录前缀后必须补 `**/`，
    /// 否则 `sub/out/` 只护住第一层，`sub/deep/out/` 会被当成未跟踪删掉。
    #[test]
    fn head_ignore_patterns_normalizes_depth_and_skips_noise() {
        let repo = TempRepo::new("ignpat");
        commit_files(
            &repo,
            &[
                (
                    ".gitignore",
                    "# 注释\n\nnode_modules/\n/dist\n**/target\n*.log\n!keep.log\n",
                ),
                ("sub/.gitignore", "out/\nanchored/dir/\n/root-only/\n*.tmp\n"),
            ],
            "base",
        );
        let (pats, _) = head_ignore_patterns(repo.path());
        for want in ["node_modules/", "/dist", "**/target", "*.log"] {
            assert!(pats.iter().any(|p| p == want), "缺失根规则 {want}: {pats:?}");
        }
        // 不含斜杠 → 任意深度；含斜杠或以 `/` 开头 → 保持锚定
        for want in [
            "sub/**/out/",
            "sub/**/*.tmp",
            "sub/anchored/dir/",
            "sub/root-only/",
        ] {
            assert!(pats.iter().any(|p| p == want), "缺失子目录规则 {want}: {pats:?}");
        }
        assert!(
            !pats.iter().any(|p| p.contains("root-only") && p.contains("**")),
            "锚定规则不该被扩成任意深度: {pats:?}"
        );
        // 取反必须保留（否则被 `!` 放行的文件永远清不掉），注释与空行要剔除
        assert!(
            pats.iter().any(|p| p == "!keep.log"),
            "取反规则要保留: {pats:?}"
        );
        assert!(
            !pats.iter().any(|p| p.starts_with('#') || p.trim().is_empty()),
            "注释与空行不该进规则表: {pats:?}"
        );
    }

    /// `!` 取反放行的文件必须真被清掉：只带 `*.log` 不带 `!keep.log` 时，`keep.log` 会被
    /// 当忽略文件保下来，而 `reset --hard` 又把 .gitignore 还原成带 `!` 的样子 ——
    /// 于是它永远留在工作区、leftover 恒为 1，连点多少次都不收敛。
    #[test]
    fn reset_clean_converges_when_gitignore_has_negation() {
        let repo = TempRepo::new("resetneg");
        commit_files(
            &repo,
            &[(".gitignore", "*.log\n!keep.log\n"), ("a.txt", "base")],
            "base",
        );
        // 工作区的 .gitignore 没了，保护只能来自 HEAD 规则
        std::fs::remove_file(repo.0.join(".gitignore")).unwrap();
        std::fs::write(repo.0.join("keep.log"), "k").unwrap();
        std::fs::write(repo.0.join("other.log"), "o").unwrap();

        let r = reset_clean(&repo).expect("应当能重置");
        assert!(
            !repo.0.join("keep.log").exists(),
            "被 ! 放行的文件不是忽略文件，必须清掉"
        );
        assert!(
            repo.0.join("other.log").exists(),
            "*.log 来自 HEAD 规则，仍要保护（宁可少删，多留的由 leftover 报）"
        );
        assert_eq!(r.leftover, 0, "一次点干净: {r:?}");
    }

    /// 父仓库「暂存的 gitlink 改动」（`M  sub`）是真改动，不能被当成「子模块只是工作区脏」跳过。
    #[test]
    fn reset_clean_counts_staged_gitlink_change() {
        let lib = TempRepo::new("resetgl-lib");
        commit_files(&lib, &[("a.txt", "one")], "one");
        std::fs::write(lib.0.join("b.txt"), "two").unwrap();
        run(lib.path(), &["add", "-A"]).unwrap();
        run(lib.path(), &["commit", "-q", "-m", "two"]).unwrap();

        let repo = TempRepo::new("resetgl");
        commit_files(&repo, &[("kept.txt", "base")], "base");
        run(
            repo.path(),
            &[
                "-c",
                "protocol.file.allow=always",
                "submodule",
                "add",
                lib.path(),
                "sub",
            ],
        )
        .unwrap();
        run(repo.path(), &["commit", "-q", "-m", "add sub"]).unwrap();
        // 子模块 HEAD 退回上一个提交 → 父仓库 status 出现 gitlink 差异，再 add 暂存它
        run(&format!("{}/sub", repo.path()), &["checkout", "-q", "HEAD~1"]).unwrap();
        run(repo.path(), &["add", "sub"]).unwrap();
        assert!(
            run(repo.path(), &["status", "--porcelain"])
                .unwrap()
                .contains("M  sub"),
            "前置条件：gitlink 改动已暂存"
        );

        let r = reset_clean(&repo).expect("应当能重置");
        assert_eq!(r.discarded, 1, "暂存的 gitlink 改动应当计入 discarded: {r:?}");
    }

    /// 400 条长规则不能把命令行撑爆（Windows 上限 32767）：clean 必须真的跑起来。
    #[test]
    fn reset_clean_survives_many_long_ignore_rules() {
        let repo = TempRepo::new("resetlong");
        let mut rules = String::new();
        for i in 0..400 {
            rules.push_str(&format!("dir{:03}/{}/\n", i, "x".repeat(70)));
        }
        commit_files(&repo, &[(".gitignore", &rules), ("a.txt", "base")], "base");
        std::fs::write(repo.0.join("junk.txt"), "j").unwrap();

        let r = reset_clean(&repo).expect("长规则不该让 clean 起不来");
        assert!(!repo.0.join("junk.txt").exists(), "clean 必须真的执行");
        assert_eq!(r.leftover, 0, "一次点干净: {r:?}");
    }

    /// 子模块内部的未跟踪文件被删掉时要计入 removed（父仓库 status 看不到它们）。
    #[test]
    fn reset_clean_counts_untracked_files_inside_submodule() {
        let lib = TempRepo::new("resetsubcnt-lib");
        commit_files(&lib, &[("lib.txt", "base")], "base");
        let repo = TempRepo::new("resetsubcnt");
        commit_files(&repo, &[("kept.txt", "base")], "base");
        run(
            repo.path(),
            &[
                "-c",
                "protocol.file.allow=always",
                "submodule",
                "add",
                lib.path(),
                "sub",
            ],
        )
        .unwrap();
        run(repo.path(), &["commit", "-q", "-m", "add sub"]).unwrap();
        std::fs::write(repo.0.join("sub").join("untracked.txt"), "u").unwrap();

        let r = reset_clean(&repo).expect("应当能重置");
        assert!(
            !repo.0.join("sub").join("untracked.txt").exists(),
            "子模块里的未跟踪文件要被清掉"
        );
        assert_eq!(r.removed, 1, "子模块里删掉的文件也要计入 removed: {r:?}");
    }

    /// 子目录 `.gitignore` 被删后，深层目录仍要按 HEAD 里的规则保住。
    #[test]
    fn reset_clean_keeps_deep_dirs_covered_by_subdir_gitignore() {
        let repo = TempRepo::new("resetdeep");
        commit_files(
            &repo,
            &[("sub/.gitignore", "out/\n"), ("sub/a.txt", "base")],
            "base",
        );
        // 删掉子目录规则，再在两层深处建成「应当被忽略」的目录
        std::fs::remove_file(repo.0.join("sub").join(".gitignore")).unwrap();
        let deep = repo.0.join("sub").join("deep").join("out");
        std::fs::create_dir_all(&deep).unwrap();
        std::fs::write(deep.join("f.js"), "keep").unwrap();
        write_file(&repo, "sub/junk.txt", "j");

        let r = reset_clean(&repo).expect("应当能重置");
        assert!(deep.join("f.js").exists(), "深层 ignored 目录不应被删");
        assert!(!repo.0.join("sub").join("junk.txt").exists(), "未跟踪文件应删除");
        assert_eq!(r.leftover, 0);
    }

    /// 子模块自己的 `.gitignore` 被删时，它的 node_modules 也要保住
    /// （顶层 `-e` 只管顶层，子模块必须单独推一遍规则）。
    #[test]
    fn reset_clean_keeps_submodule_ignored_dirs() {
        let lib = TempRepo::new("resetsublib2");
        commit_files(&lib, &[(".gitignore", "node_modules/\n"), ("lib.txt", "base")], "base");
        let repo = TempRepo::new("resetsub2");
        commit_files(&repo, &[("kept.txt", "base")], "base");
        run(
            repo.path(),
            &["-c", "protocol.file.allow=always", "submodule", "add", lib.path(), "sub"],
        )
        .unwrap();
        run(repo.path(), &["commit", "-q", "-m", "add sub"]).unwrap();

        let sub = repo.0.join("sub");
        std::fs::remove_file(sub.join(".gitignore")).unwrap();
        let nm = sub.join("node_modules").join("x");
        std::fs::create_dir_all(&nm).unwrap();
        std::fs::write(nm.join("i.js"), "keep").unwrap();
        std::fs::write(sub.join("junk.txt"), "j").unwrap();

        let r = reset_clean(&repo).expect("有子模块也应当能重置");
        assert!(nm.join("i.js").exists(), "子模块内的 ignored 目录不应被删");
        assert!(!sub.join("junk.txt").exists(), "子模块内未跟踪文件应删除");
        assert_eq!(r.leftover, 0, "子模块应能自己清干净");
        assert_eq!(porcelain(&repo).trim(), "", "顶层不再显示脏");
    }

    /// 子模块路径里有空格时也要清得掉（`submodule status` 的行必须整段切，不能按空白分词）。
    #[test]
    fn reset_clean_handles_submodule_path_with_space() {
        let lib = TempRepo::new("resetspacelib");
        commit_files(&lib, &[("lib.txt", "base")], "base");
        let repo = TempRepo::new("resetspace");
        commit_files(&repo, &[("kept.txt", "base")], "base");
        run(
            repo.path(),
            &[
                "-c",
                "protocol.file.allow=always",
                "submodule",
                "add",
                lib.path(),
                "my lib",
            ],
        )
        .unwrap();
        run(repo.path(), &["commit", "-q", "-m", "add sub"]).unwrap();

        let sub = repo.0.join("my lib");
        std::fs::write(sub.join("junk.txt"), "j").unwrap();

        let r = reset_clean(&repo).expect("含空格的子模块路径也应当能重置");
        assert!(!sub.join("junk.txt").exists(), "含空格的子模块内未跟踪文件应删除");
        assert_eq!(r.leftover, 0, "含空格的子模块应能自己清干净");
    }

    /// 子目录里以 `/` 开头的规则只锚定该目录根：深层同名目录不属于它，
    /// 该删的删掉、不能因为「过度保护」留下永远清不掉的残留。
    #[test]
    fn reset_clean_anchored_rule_stays_anchored() {
        let repo = TempRepo::new("resetanchor");
        commit_files(
            &repo,
            &[("sub/.gitignore", "/root-only/\n"), ("sub/a.txt", "base")],
            "base",
        );
        // 删掉工作区规则，只剩 HEAD 里那条锚定的 `/root-only/`
        std::fs::remove_file(repo.0.join("sub").join(".gitignore")).unwrap();
        let kept = repo.0.join("sub").join("root-only");
        std::fs::create_dir_all(&kept).unwrap();
        std::fs::write(kept.join("keep.js"), "keep").unwrap();
        let deep = repo.0.join("sub").join("deep").join("root-only");
        std::fs::create_dir_all(&deep).unwrap();
        std::fs::write(deep.join("drop.js"), "drop").unwrap();

        let r = reset_clean(&repo).expect("应当能重置");
        assert!(kept.join("keep.js").exists(), "一级的 ignored 目录应保住");
        assert!(!deep.join("drop.js").exists(), "深层同名目录不该被过度保护");
        assert_eq!(r.leftover, 0, "锚定规则不应留下残留");

        // 连点第二次必须仍然干净（残留若存在，这里会一直涨）
        let again = reset_clean(&repo).expect("第二次也应成功");
        assert_eq!(again.leftover, 0, "重复重置必须收敛");
        assert_eq!(porcelain(&repo).trim(), "", "重复重置后仍是干净工作区");
    }

    /// **未提交**的 `.gitignore` 不能被 clean 当未跟踪文件删掉：第一轮它还在替 node_modules
    /// 挡着，删掉之后第二轮就只剩 HEAD 规则（为空）—— 用户看到 leftover 提示再点一次，
    /// node_modules / dist 会被连根删掉。这是真实事故路径，必须钉死。
    #[test]
    fn reset_clean_keeps_uncommitted_gitignore_and_its_ignored_dirs() {
        let repo = TempRepo::new("resetungit");
        commit_files(&repo, &[("a.txt", "base")], "base");
        // .gitignore 只存在于工作区，从未提交
        std::fs::write(repo.0.join(".gitignore"), "node_modules/\ndist/\n").unwrap();
        for d in ["node_modules/x", "dist"] {
            let dir = repo.0.join(d);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("1.js"), "1").unwrap();
        }
        std::fs::write(repo.0.join("junk.txt"), "j").unwrap();

        let first = reset_clean(&repo).expect("第一次应当能重置");
        assert!(
            repo.0.join(".gitignore").exists(),
            "未提交的 .gitignore 不该被当成未跟踪文件删掉"
        );
        assert!(repo.0.join("node_modules/x/1.js").exists(), "第一次不能删 ignored 目录");

        let second = reset_clean(&repo).expect("第二次应当能重置");
        assert!(
            repo.0.join("node_modules/x/1.js").exists(),
            "连点第二次仍然不能删 ignored 目录（旧实现在这里删掉）"
        );
        assert!(repo.0.join("dist/1.js").exists(), "dist 同样要保住");
        assert!(!repo.0.join("junk.txt").exists(), "真正未跟踪的文件仍要删");
        let _ = (first, second);
    }

    /// 子模块停在别的提交（指针漂移）时清不掉，但必须在 `note` 里说清楚，
    /// 不能只让 toast 笼统归咎于「嵌套仓库、子模块等」。
    #[test]
    fn reset_clean_notes_submodule_drift() {
        let lib = TempRepo::new("resetdriftlib");
        commit_files(&lib, &[("lib.txt", "v1")], "v1");
        std::fs::write(lib.0.join("lib.txt"), "v2").unwrap();
        run(lib.path(), &["add", "-A"]).unwrap();
        run(lib.path(), &["commit", "-q", "-m", "v2"]).unwrap();
        let repo = TempRepo::new("resetdrift");
        commit_files(&repo, &[("kept.txt", "base")], "base");
        run(
            repo.path(),
            &[
                "-c",
                "protocol.file.allow=always",
                "submodule",
                "add",
                lib.path(),
                "sub",
            ],
        )
        .unwrap();
        run(repo.path(), &["commit", "-q", "-m", "add sub"]).unwrap();
        // 把子模块停到上一个提交：HEAD 与 gitlink 不一致
        run(&format!("{}/sub", repo.path()), &["checkout", "-q", "HEAD~1"]).unwrap();

        let cur = run(&format!("{}/sub", repo.path()), &["rev-parse", "HEAD"]).unwrap();
        let cur = cur.trim()[..7].to_string();
        let r = reset_clean(&repo).expect("指针漂移不该报错");
        assert_eq!(r.leftover, 1, "指针不一致必然留下残留");
        let note = r.note.unwrap_or_default();
        assert!(note.contains("子模块"), "note 应说明是子模块问题: {note}");
        assert!(note.contains("不一致"), "note 应说明与父仓库记录不一致: {note}");
        assert!(note.contains(&cur), "note 要给出子模块当前提交 {cur}: {note}");
    }

    /// 规则数超过上限被截断时必须给 note —— 截断意味着有一部分 ignored 目录失去保护。
    #[test]
    fn reset_clean_notes_truncated_ignore_rules() {
        let repo = TempRepo::new("resetcapped");
        // 前 400 条只是填充，第 401 条才是保护 node_modules 的那条 —— 被截掉的正是它
        let mut rules = String::new();
        for i in 0..400 {
            rules.push_str(&format!("junk{i}/\n"));
        }
        rules.push_str("fill-a/\nfill-b/\nfill-c/\nfill-d/\nnode_modules/\n");
        commit_files(&repo, &[(".gitignore", &rules), ("a.txt", "base")], "base");
        std::fs::create_dir_all(repo.0.join("node_modules")).unwrap();
        std::fs::write(repo.0.join("node_modules").join("x.js"), "x").unwrap();
        // 工作区的 .gitignore 删掉，保护只能来自 HEAD 规则
        std::fs::remove_file(repo.0.join(".gitignore")).unwrap();

        let r = reset_clean(&repo).expect("应当能重置");
        let note = r.note.unwrap_or_default();
        assert!(note.contains("上限"), "截断要说明: {note}");
        assert!(
            !repo.0.join("node_modules").exists(),
            "被截断的规则没有参与保护，node_modules 会被删——这正是要如实提示的原因"
        );
    }

    /// 刚好 400 条不算截断：不能谎报「规则太多」。
    #[test]
    fn reset_clean_no_truncation_note_at_exactly_max_rules() {
        let repo = TempRepo::new("resetexact");
        let mut rules = String::new();
        for i in 0..400 {
            rules.push_str(&format!("junk{i}/\n"));
        }
        commit_files(&repo, &[(".gitignore", &rules), ("a.txt", "base")], "base");
        let r = reset_clean(&repo).expect("应当能重置");
        let note = r.note.unwrap_or_default();
        assert!(!note.contains("上限"), "刚好 400 条不该报截断: {note}");
    }

    /// 子模块里的规则被截断时，顶层一句都不提 —— 用户不知道子模块的 node_modules 已被删。
    #[test]
    fn reset_clean_notes_truncated_rules_inside_submodule() {
        let mut rules = String::new();
        for i in 0..400 {
            rules.push_str(&format!("junk{i}/\n"));
        }
        rules.push_str("fill-a/\nfill-b/\nfill-c/\nfill-d/\nnode_modules/\n");
        let lib = TempRepo::new("resetsubcap-lib");
        commit_files(&lib, &[(".gitignore", &rules), ("lib.txt", "base")], "base");
        let repo = TempRepo::new("resetsubcap");
        commit_files(&repo, &[("kept.txt", "base")], "base");
        run(
            repo.path(),
            &[
                "-c",
                "protocol.file.allow=always",
                "submodule",
                "add",
                lib.path(),
                "sub",
            ],
        )
        .unwrap();
        run(repo.path(), &["commit", "-q", "-m", "add sub"]).unwrap();

        let r = reset_clean(&repo).expect("有子模块也应当能重置");
        let note = r.note.unwrap_or_default();
        assert!(note.contains("子模块"), "子模块里的截断要单独说明: {note}");
        assert!(note.contains("上限"), "子模块里的截断要说明上限: {note}");
    }

    // ---------- 标签管理 ----------

    #[test]
    fn parse_ls_remote_tags_dedupes_peeled_entries() {
        let out = "\
1111111111111111111111111111111111111111\trefs/tags/v1
2222222222222222222222222222222222222222\trefs/tags/release/1.0
3333333333333333333333333333333333333333\trefs/heads/main
4444444444444444444444444444444444444444\trefs/tags/release/1.0^{}
5555555555555555555555555555555555555555\trefs/tags/v1
";
        assert_eq!(parse_ls_remote_tags(out), vec!["v1", "release/1.0"]);
        assert!(parse_ls_remote_tags("").is_empty());
    }

    #[test]
    fn tag_rename_preserves_light_and_annotated_and_keeps_old_on_failure() {
        let repo = TempRepo::new("tagrename");
        commit_files(&repo, &[("a.txt", "a")], "init");
        let head = run(repo.path(), &["rev-parse", "HEAD"]).unwrap().trim().to_string();
        run(repo.path(), &["tag", "v1"]).unwrap();
        run(repo.path(), &["tag", "-a", "v2", "-m", "release two"]).unwrap();

        let rename = |old: &str, new: &str| {
            tauri::async_runtime::block_on(git_tag_rename(
                repo.path().to_string(),
                old.to_string(),
                new.to_string(),
            ))
        };

        // 轻量标签重命名：指向不变，仍然是轻量标签
        rename("v1", "v1-new").unwrap();
        assert!(run(repo.path(), &["rev-parse", "--verify", "refs/tags/v1"]).is_err());
        assert_eq!(
            run(repo.path(), &["rev-parse", "--verify", "refs/tags/v1-new^{commit}"])
                .unwrap()
                .trim(),
            head
        );
        assert_eq!(
            run(repo.path(), &["cat-file", "-t", "refs/tags/v1-new"]).unwrap().trim(),
            "commit",
            "轻量标签不能变成附注标签"
        );

        // 附注标签重命名：附注信息跟着走
        rename("v2", "v2-new").unwrap();
        assert_eq!(
            run(repo.path(), &["tag", "-l", "--format=%(contents:subject)", "v2-new"])
                .unwrap()
                .trim(),
            "release two"
        );
        assert!(run(repo.path(), &["rev-parse", "--verify", "refs/tags/v2"]).is_err());

        // 与现有标签冲突：报错且原标签不动
        let err = rename("v2-new", "v1-new").unwrap_err();
        assert!(err.contains("已存在同名标签"), "{err}");
        assert!(run(repo.path(), &["rev-parse", "--verify", "refs/tags/v2-new"]).is_ok());
        assert!(run(repo.path(), &["rev-parse", "--verify", "refs/tags/v1-new"]).is_ok());

        // 新名非法：同样不能碰旧标签
        let err = rename("v2-new", "bad name").unwrap_err();
        assert!(err.contains("空格") || err.contains("不合法"), "{err}");
        assert!(run(repo.path(), &["rev-parse", "--verify", "refs/tags/v2-new"]).is_ok());
    }

    #[test]
    fn tag_remote_push_all_list_and_delete_roundtrip() {
        let repo = TempRepo::new("tagremote");
        commit_files(&repo, &[("a.txt", "a")], "init");
        run(repo.path(), &["tag", "v1"]).unwrap();
        run(repo.path(), &["tag", "-a", "v2", "-m", "second"]).unwrap();
        let bare = TempBare::new("tagremote");
        run(repo.path(), &["remote", "add", "origin", bare.path()]).unwrap();

        let path = repo.path().to_string();
        let remote_list = || {
            tauri::async_runtime::block_on(git_tag_remote_list(path.clone())).unwrap()
        };

        // --tags 全推：附注标签的 ^{} 行要去重
        tauri::async_runtime::block_on(git_tag_push_all(path.clone())).unwrap();
        assert_eq!(remote_list(), vec!["v1", "v2"]);

        // 删除远程：本地保留
        tauri::async_runtime::block_on(git_tag_remote_delete(path.clone(), "v1".into())).unwrap();
        assert_eq!(remote_list(), vec!["v2"]);
        assert!(
            run(repo.path(), &["rev-parse", "--verify", "refs/tags/v1"]).is_ok(),
            "删远程不能动本地标签"
        );

        // 远程不存在时给明确提示，而不是把 git 原文抛出去
        let err = tauri::async_runtime::block_on(git_tag_remote_delete(path.clone(), "v1".into()))
            .unwrap_err();
        assert!(err.contains("没有标签"), "{err}");
    }

    // ---------- 独立 blame 视图 ----------

    fn blame_view(
        repo: &TempRepo,
        rev: Option<&str>,
        path: &str,
        force: bool,
    ) -> Result<BlameView, String> {
        tauri::async_runtime::block_on(git_blame_view(
            repo.path().to_string(),
            rev.map(str::to_string),
            path.to_string(),
            force,
        ))
    }

    #[test]
    fn count_lines_handles_empty_and_missing_trailing_newline() {
        assert_eq!(count_lines(b""), 0);
        assert_eq!(count_lines(b"a\n"), 1);
        assert_eq!(count_lines(b"a\nb"), 2);
        assert_eq!(count_lines(b"a\nb\n"), 2);
        assert_eq!(count_lines(b"\n"), 1);
    }

    /// 连续同提交合并成段；内容行里的制表符/特殊字符原样保留；同提交断开后重新开段。
    #[test]
    fn parse_blame_blocks_merges_consecutive_lines() {
        let a = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        let b = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
        let out = format!(
            "{a} 1 1 1\nauthor Alice\nauthor-time 1700000000\nsummary first\n\tone\n\
             {a} 2 2 1\nauthor Alice\nauthor-time 1700000000\nsummary first\n\t\t\ttabbed [x]\n\
             {b} 3 3 1\nauthor Bob\nauthor-time 1700000100\nsummary second\n\tthree\n\
             {a} 4 4 1\nauthor Alice\nauthor-time 1700000000\nsummary first\n\tfour\n"
        );
        let blocks = parse_blame_blocks(&out);
        assert_eq!(blocks.len(), 3, "A 1-2 / B 3 / A 4");
        assert_eq!((blocks[0].start, blocks[0].end), (1, 2));
        assert_eq!(blocks[0].hash, a);
        assert_eq!(blocks[0].author, "Alice");
        assert_eq!(blocks[0].subject, "first");
        assert_eq!(blocks[0].lines[1].text, "\t\ttabbed [x]", "内容里的制表符不能被吞");
        assert_eq!((blocks[1].start, blocks[1].end), (3, 3));
        assert_eq!(blocks[1].author, "Bob");
        assert_eq!((blocks[2].start, blocks[2].end), (4, 4));
        assert_eq!(blocks[2].lines[0].text, "four");
    }

    #[test]
    fn blame_view_groups_worktree_lines_by_commit() {
        let repo = TempRepo::new("blamegroup");
        commit_files(&repo, &[("f.txt", "a\nb\nc\nd\n")], "init");
        commit_files(&repo, &[("f.txt", "a\nB\nC\nd\n")], "second");

        let v = blame_view(&repo, None, "f.txt", false).expect("blame 应成功");
        assert_eq!(v.total_lines, 4);
        assert!(!v.too_large);
        assert_eq!(v.blocks.len(), 3, "第 2、3 行同属第二次提交，应合并为一段");
        let ranges: Vec<(u32, u32)> = v.blocks.iter().map(|b| (b.start, b.end)).collect();
        assert_eq!(ranges, vec![(1, 1), (2, 3), (4, 4)]);
        assert_eq!(v.blocks[0].lines[0].text, "a");
        assert_eq!(v.blocks[1].lines[1].text, "C");
        assert!(v.blocks.iter().all(|b| !b.subject.is_empty()), "应带提交标题");
        assert!(v.blocks.iter().all(|b| b.time > 0), "应带作者时间");
    }

    #[test]
    fn blame_view_supports_rev_and_special_paths() {
        let repo = TempRepo::new("blamespath");
        let path = "目录/报告 [1].txt";
        commit_files(&repo, &[(path, "a\nb\nc\n")], "first");
        commit_files(&repo, &[(path, "a\nB\nc\n")], "second");

        let v = blame_view(&repo, Some("HEAD~1"), path, false).expect("指定版本 blame 应成功");
        assert_eq!(v.total_lines, 3);
        let line2 = v
            .blocks
            .iter()
            .flat_map(|b| b.lines.iter())
            .find(|l| l.line == 2)
            .expect("第 2 行");
        assert_eq!(line2.text, "b", "应读取旧版本内容");
        assert_eq!(v.blocks[0].subject, "first");

        let v = blame_view(&repo, None, path, false).expect("带 []/中文/空格的路径应成功");
        assert_eq!(v.total_lines, 3);
        assert!(!v.blocks.is_empty());
    }

    #[test]
    fn blame_view_asks_before_loading_large_files() {
        let repo = TempRepo::new("blamebig");
        let body = numbered_lines(20_001);
        commit_files(&repo, &[("big.txt", &body)], "init");

        let v = blame_view(&repo, None, "big.txt", false).expect("应返回确认信息而不是报错");
        assert!(v.too_large, "超过 2 万行应先确认");
        assert_eq!(v.total_lines, 20_001);
        assert!(v.blocks.is_empty());

        let v = blame_view(&repo, None, "big.txt", true).expect("确认后应加载");
        assert!(!v.too_large);
        assert_eq!(v.blocks.len(), 1, "同一提交的连续行应合并成一段");
        assert_eq!(v.blocks[0].lines.len(), 20_001);
    }

    // ---------- 批量删除分支 ----------

    #[test]
    fn parse_merged_branches_handles_empty_multiple_and_slash() {
        assert!(parse_merged_branches("").is_empty());
        assert!(parse_merged_branches("\n  \n").is_empty());
        let names = parse_merged_branches("main\nfeature/x\nrelease/1.2\n");
        assert_eq!(names, vec!["main", "feature/x", "release/1.2"]);
    }

    #[test]
    fn merged_branches_lists_only_merged_local_branches() {
        let repo = TempRepo::new("merged");
        commit_files(&repo, &[("a.txt", "a")], "init");
        let base = branch_name(&repo);
        run(repo.path(), &["branch", "feature/merged"]).unwrap();
        run(repo.path(), &["checkout", "-q", "-b", "feature/unmerged"]).unwrap();
        commit_files(&repo, &[("b.txt", "b")], "work");
        run(repo.path(), &["checkout", "-q", &base]).unwrap();

        let names = tauri::async_runtime::block_on(git_merged_branches(
            repo.path().to_string(),
        ))
        .unwrap();
        assert!(names.iter().any(|n| n == &base), "当前分支应在已合并列表: {names:?}");
        assert!(names.iter().any(|n| n == "feature/merged"), "带 / 的已合并分支应返回");
        assert!(!names.iter().any(|n| n == "feature/unmerged"), "未合并分支不应返回");
    }

    #[test]
    fn batch_delete_backend_handles_merged_unmerged_and_nested_remote() {
        let repo = TempRepo::new("batchdel");
        commit_files(&repo, &[("a.txt", "a")], "init");
        let base = branch_name(&repo);
        run(repo.path(), &["branch", "merged-ok"]).unwrap();
        run(repo.path(), &["checkout", "-q", "-b", "feature/unmerged"]).unwrap();
        commit_files(&repo, &[("b.txt", "b")], "work");
        run(repo.path(), &["checkout", "-q", &base]).unwrap();

        let path = repo.path().to_string();
        let del = |name: &str, force: bool| {
            tauri::async_runtime::block_on(git_branch_delete(
                path.clone(),
                name.to_string(),
                force,
            ))
        };

        // 未合并：普通 -d 必须失败且分支保留；-D 才删
        assert!(del("feature/unmerged", false).is_err(), "未合并分支不应被 -d 删掉");
        assert!(run(repo.path(), &["rev-parse", "--verify", "refs/heads/feature/unmerged"]).is_ok());
        del("feature/unmerged", true).expect("-D 应能删除未合并分支");
        assert!(run(repo.path(), &["rev-parse", "--verify", "refs/heads/feature/unmerged"]).is_err());

        // 已合并：普通 -d 即可
        del("merged-ok", false).expect("已合并分支应能用 -d 删除");
        assert!(run(repo.path(), &["rev-parse", "--verify", "refs/heads/merged-ok"]).is_err());

        // 远程：带 / 的嵌套分支名按 remote + short 拆开后能删，且本地分支保留
        let bare = TempBare::new("batchdel");
        run(repo.path(), &["remote", "add", "origin", bare.path()]).unwrap();
        run(repo.path(), &["push", "-q", "origin", "HEAD:refs/heads/feature/nested/x"]).unwrap();
        assert!(run(bare.path(), &["rev-parse", "--verify", "refs/heads/feature/nested/x"]).is_ok());
        tauri::async_runtime::block_on(git_push_delete(
            path.clone(),
            "origin".into(),
            "feature/nested/x".into(),
        ))
        .unwrap();
        assert!(run(bare.path(), &["rev-parse", "--verify", "refs/heads/feature/nested/x"]).is_err());
        assert!(run(repo.path(), &["rev-parse", "--verify", &format!("refs/heads/{base}")]).is_ok());
    }
}

