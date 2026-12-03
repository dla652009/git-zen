// 本应用发起的 push / pull 统一在这里解析「默认远程」。
//
// 默认远程只用于**当前分支没有上游**的操作：后端先跑普通 push/pull，
// 只有 git 报 no upstream / no tracking information 时才用这个远程兜底。
// 有上游的操作完全不受影响 —— 这是产品约束，不是实现巧合。
import * as api from "./gitApi";
import { readJsonObject } from "./lib/safeJson";
import { resolveDefaultRemote, sanitizeRemotePrefs } from "./lib/remotes";

const KEY = "gz.defaultRemotes";

/** per-repo 默认远程映射（本机偏好，不进 git 配置） */
export function readDefaultRemotePrefs(): Record<string, string> {
  return sanitizeRemotePrefs(readJsonObject<Record<string, unknown>>(KEY, {}));
}

export function writeDefaultRemotePrefs(prefs: Record<string, string>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // 存储不可用时只影响下次启动的默认值，不该让远程操作失败
  }
}

/**
 * 解析某仓库实际生效的默认远程。远程列表读不到时退回「存下的名字 / origin」，
 * 让推送本身按原有错误路径报出来，而不是在这里吞掉。
 */
export async function defaultRemoteName(repo: string): Promise<string> {
  const saved = readDefaultRemotePrefs()[repo] ?? "";
  try {
    const list = await api.remoteList(repo);
    return resolveDefaultRemote(
      list.map((r) => r.name),
      saved,
    );
  } catch {
    return saved || "origin";
  }
}

export async function pushWithDefaultRemote(repo: string, branch: string): Promise<void> {
  await api.push(repo, branch, await defaultRemoteName(repo));
}

export async function pullWithDefaultRemote(repo: string): Promise<void> {
  await api.pull(repo, await defaultRemoteName(repo));
}
