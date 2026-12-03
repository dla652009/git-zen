// 多 remote：解析 `git remote -v`、校验远程名、解析「默认远程」。
//
// 默认远程只影响**本应用发起且当前分支没有上游**的 push / pull ——
// 有上游时 git 自己会路由，这里不参与，也绝不改写已有上游。
// 存的是本机偏好（gz.defaultRemotes，按仓库路径），不是 git 配置。

import type { RemoteEntry } from "../gitApi";

/** `git remote -v` 的一行是 `name<TAB>url (fetch)`；同一远程可能同时有 fetch/push 两行 */
export function parseRemoteVerbose(output: string): RemoteEntry[] {
  const seen = new Map<string, { url: string; fetch: boolean }>();
  for (const line of output.split(/\r?\n/)) {
    const m = line.match(/^(.+?)\t(.+) \((fetch|push)\)$/);
    if (!m) continue;
    const [, name, url, kind] = m;
    const prev = seen.get(name);
    // 优先展示 fetch 地址：push 可以是另一个 URL（pushurl），但列表里「这个远程指向哪」看 fetch 更稳
    if (!prev || (kind === "fetch" && !prev.fetch)) {
      seen.set(name, { url: url.trim(), fetch: kind === "fetch" });
    }
  }
  return [...seen.entries()].map(([name, v]) => ({ name, url: v.url }));
}

/**
 * 远程名规则对齐 `git remote add`：不能有空白的、控制字符，不能以 - 开头，
 * 不能含 `~ ^ : ? * [ \`，不能有 `..` / `@{`，路径分段不能为空、不能以 . 开头或 .lock 结尾。
 * （git 允许尾随点，但 check-ref-format 不允许；这里从严，避免建出后续 fetch 会别扭的名字。）
 */
export function remoteNameError(raw: string): string {
  const name = raw;
  if (!name) return "远程名不能为空";
  if (name !== name.trim()) return "远程名不能以空格开头或结尾";
  if (name.startsWith("-")) return "远程名不能以 - 开头";
  if (name.startsWith("/")) return "远程名不能以 / 开头";
  if (name.endsWith("/")) return "远程名不能以 / 结尾";
  if (name.endsWith(".")) return "远程名不能以 . 结尾";
  if (name.includes("//")) return "远程名不能包含连续斜杠";
  if (name.includes("..")) return "远程名不能包含 ..";
  if (name.includes("@{")) return "远程名不能包含 @{";
  if (/[\s~^:?*[\\\]]/.test(name)) return "远程名不能包含空白或 ~ ^ : ? * [ \\ 等字符";
  for (const seg of name.split("/")) {
    if (!seg) return "远程名的路径分段不能为空";
    if (seg.startsWith(".")) return "远程名的路径分段不能以 . 开头";
    if (seg.endsWith(".lock")) return "远程名的路径分段不能以 .lock 结尾";
  }
  return "";
}

export function isValidRemoteName(name: string): boolean {
  return remoteNameError(name) === "";
}

/**
 * 解析实际生效的默认远程：
 * 显式设置且仍存在 → 用它；否则有 origin 就用 origin（保持旧行为）；都没有 → 空串。
 * 不返回「第一个 remote」：删掉 origin 后静默改推另一个远程，比报错更危险。
 */
export function resolveDefaultRemote(
  names: readonly string[],
  saved: string | null | undefined,
): string {
  const list = names.filter(Boolean);
  const wanted = (saved ?? "").trim();
  if (wanted && list.includes(wanted)) return wanted;
  if (list.includes("origin")) return "origin";
  return "";
}

/** 清理本机存下的 per-repo 默认远程映射：只保留合法的非空字符串 */
export function sanitizeRemotePrefs(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [repo, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== "string") continue;
    const name = value.trim();
    if (name && isValidRemoteName(name)) out[repo] = name;
  }
  return out;
}

/** 设置/清除某仓库的默认远程；返回新对象，不改入参 */
export function setDefaultRemotePref(
  prefs: Record<string, string>,
  repo: string,
  name: string,
): Record<string, string> {
  const next = { ...prefs };
  const clean = name.trim();
  if (clean && isValidRemoteName(clean)) next[repo] = clean;
  else delete next[repo];
  return next;
}

/** 远程改名后同步本机偏好；删远程后由调用方负责清（这里只处理改名） */
export function renameDefaultRemotePref(
  prefs: Record<string, string>,
  repo: string,
  oldName: string,
  newName: string,
): Record<string, string> {
  if (prefs[repo] !== oldName) return { ...prefs };
  return setDefaultRemotePref(prefs, repo, newName);
}
