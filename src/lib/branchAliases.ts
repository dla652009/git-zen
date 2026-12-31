// 本地显示别名：键始终是真实分支名，仓库键由 repoAliasKey 提供。
import type { Branch, WorktreeEntry } from "../gitApi";

const onWindows = /^Win/i.test(globalThis.navigator?.platform ?? "");

function aliasPath(path: string, windows = onWindows): string {
  // 盘符和反斜杠开头的 UNC 不是 POSIX 绝对路径；// 则必须按宿主区分。
  const winPath = /^[a-z]:[/\\]|^\\\\/i.test(path) || (windows && /^[/\\]{2}/.test(path));
  const value = winPath ? path.replace(/\\/g, "/").toLowerCase() : path;
  return value.replace(/\/+$/, "") || (value.startsWith("/") ? "/" : "");
}

export function repoAliasKey(worktrees: readonly WorktreeEntry[], repoPath: string, windows = onWindows): string {
  const main = worktrees.find((w) => w.is_main);
  const self = aliasPath(repoPath, windows);
  if (!main || !self) return "";
  const belongs = worktrees.some((w) => {
    const path = aliasPath(w.path, windows);
    return !!path && (self === path || self.startsWith(path.endsWith("/") ? path : path + "/"));
  });
  return belongs ? aliasPath(main.path, windows) : "";
}

export const ALIAS_STORE_KEY = "gz.branchAliases";
export const ALIAS_MAX = 24;
export type AliasMap = Readonly<Record<string, string>>;
export type AliasStore = Record<string, AliasMap>;

type AliasError = "empty" | "singleLine" | "tooLong" | "collision";

function foldBranchText(value: string): string {
  return value.normalize("NFC").toLowerCase().normalize("NFC");
}

export function metadataOf(values: Readonly<Record<string, string>>, name: string): string {
  return Object.hasOwn(values, name) ? (values[name] ?? "") : "";
}

function aliasDraft(raw: string): { value: string; count: number; error: AliasError | null } {
  const value = raw.trim();
  const count = Array.from(value).length;
  // 先检查原文：不能用 trim 把首尾的换行或控制字符悄悄删掉。
  const error = /[\p{Cc}\u2028\u2029]/u.test(raw) ? "singleLine"
    : !value ? "empty" : count > ALIAS_MAX ? "tooLong" : null;
  return { value, count, error };
}

export function validateAlias(raw: string, name: string, aliases: AliasMap, branches: readonly Branch[]) {
  const draft = aliasDraft(raw);
  if (draft.error) return draft;
  const folded = foldBranchText(draft.value);
  if (Object.entries(aliases).some(([ref, alias]) => ref !== name && foldBranchText(alias) === folded)
    || branches.some((b) => !b.remote && b.name !== name && foldBranchText(b.name) === folded)) {
    return { ...draft, error: "collision" as const };
  }
  return draft;
}

function emptyMap<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

function isRecord(raw: unknown): raw is Record<string, unknown> {
  return !!raw && typeof raw === "object" && !Array.isArray(raw);
}

export function parseAliasStore(raw: unknown): AliasStore {
  const out = emptyMap<AliasMap>();
  if (!isRecord(raw)) return out;
  for (const [path, bucket] of Object.entries(raw)) {
    const key = aliasPath(path); // 路径尾部的空格在 POSIX 上可能是目录名的一部分。
    if (!key || !isRecord(bucket)) continue;
    const values = Object.assign(emptyMap<string>(), out[key]);
    const used = new Set(Object.values(values).map(foldBranchText));
    for (const [name, alias] of Object.entries(bucket)) {
      if (!name || name.trim() !== name || typeof alias !== "string" || Object.hasOwn(values, name)) continue;
      const { value, error } = aliasDraft(alias);
      const folded = foldBranchText(value);
      if (error || used.has(folded)) continue;
      values[name] = value;
      used.add(folded);
    }
    if (Object.keys(values).length) out[key] = values;
  }
  return out;
}

export function aliasesOf(store: AliasStore, key: string): AliasMap {
  const path = aliasPath(key);
  return path && Object.hasOwn(store, path) ? store[path]! : emptyMap<string>();
}

function withAliases(store: AliasStore, key: string, values: AliasMap): AliasStore {
  const next = Object.assign(emptyMap<AliasMap>(), store);
  if (Object.keys(values).length) next[key] = values;
  else delete next[key];
  return next;
}

export function setAlias(store: AliasStore, repoKey: string, name: string, raw: string, branches: readonly Branch[]): AliasStore {
  const key = aliasPath(repoKey);
  if (!key || !branches.some((b) => !b.remote && b.name === name)) return store;
  const aliases = aliasesOf(store, key);
  const { value, error } = validateAlias(raw, name, aliases, branches);
  if (error || metadataOf(aliases, name) === value) return store;
  return withAliases(store, key, Object.assign(emptyMap<string>(), aliases, { [name]: value }));
}

export function removeAlias(store: AliasStore, repoKey: string, name: string): AliasStore {
  const key = aliasPath(repoKey);
  const aliases = aliasesOf(store, key);
  if (!key || !metadataOf(aliases, name)) return store;
  const next = Object.assign(emptyMap<string>(), aliases);
  delete next[name];
  return withAliases(store, key, next);
}

export function renameAlias(store: AliasStore, repoKey: string, from: string, to: string): AliasStore {
  const key = aliasPath(repoKey);
  const aliases = aliasesOf(store, key);
  const alias = metadataOf(aliases, from);
  if (!key || !to || from === to) return store;
  // Git 已成功重命名，目的名残留的别名不属于新分支（即使源分支没有别名）。
  if (!alias) return removeAlias(store, key, to);
  const next = Object.assign(emptyMap<string>(), aliases);
  delete next[from];
  next[to] = alias;
  return withAliases(store, key, next);
}

export function aliasScopeMatches(opened: { path: string; key: string }, current: { path: string; key: string }): boolean {
  // 同主工作树共享持久数据，不共享弹窗草稿。
  return !!opened.key && opened.key === current.key && opened.path === current.path;
}

export function persistAliasStore(storage: Pick<Storage, "setItem">, store: AliasStore): void {
  storage.setItem(ALIAS_STORE_KEY, JSON.stringify(store));
}

export function remoteBranchShortName(name: string): string {
  return name.replace(/^[^/]+\//, "");
}

/** Ctrl+B 按原始 ref 排名；远程短名只是搜索标题，不算真名精确匹配。 */
export function branchMatchRank(b: Branch, alias: string, note: string, query: string): number {
  if (!query) return 0;
  const ref = b.remote ? b.name.toLowerCase() : foldBranchText(b.name);
  const q = b.remote ? query.toLowerCase() : foldBranchText(query);
  const display = b.remote ? remoteBranchShortName(ref) : foldBranchText(alias);
  if (ref === q) return 0;
  if (!b.remote && display === q) return 1;
  if (ref.startsWith(q) || display.startsWith(q)) return 2;
  if (ref.includes(q) || display.includes(q)) return 3;
  return !b.remote && !alias && foldBranchText(note).includes(q) ? 4 : Infinity;
}

export function rankBranchMatches<T extends Branch>(list: readonly T[], query: string, aliases: AliasMap, notes: AliasMap): T[] {
  const q = query.trim();
  return list
    .map((b) => ({ b, rank: branchMatchRank(b, metadataOf(aliases, b.name), metadataOf(notes, b.name), q) }))
    .filter(({ rank }) => Number.isFinite(rank))
    .sort((a, b) => a.rank - b.rank)
    .map(({ b }) => b);
}
