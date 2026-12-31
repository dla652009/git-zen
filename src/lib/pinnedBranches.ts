// 本地分支置顶：数据模型与 localStorage 形状（纯函数，无 Vue 依赖，便于 node 自检）。
//
// 存储按「真实仓库身份」分组：身份取主工作树的归一化路径，所以同一仓库的主目录与
// 其它 worktree 共用一份置顶列表，不同仓库互不影响。身份还会校验当前目录确实属于
// 这份工作树列表（切仓库后列表可能还是上一个仓库的旧快照），校验不过就是空身份 ——
// 调用方据此只读不写，不会把「加载中」当成「分支都被删了」。
import type { Branch, WorktreeEntry } from "../gitApi";
import { matchBranchesWithNotes, type BranchNotes } from "../branchTree.ts";
import { normPath } from "./worktree.ts";
import type { AliasMap } from "./branchAliases.ts";

/** localStorage 键：{ [仓库身份]: ["main", "release/dev", ...] } */
export const PIN_STORE_KEY = "gz.pinnedBranches";

export type PinStore = Record<string, string[]>;

/** 无原型对象：存储键来自用户可改的 localStorage，不能让 constructor / __proto__ 之类
 *  命中 Object.prototype 上的成员，也不能在写回时改掉原型。 */
function emptyStore(): PinStore {
  return Object.create(null) as PinStore;
}

function cleanName(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * 解析已存数据。坏数据（非对象 / 值不是数组 / 元素不是字符串）逐项丢弃，
 * 旧写入里可能带反斜杠或大小写不一致的仓库键，统一归一化并合并。
 */
export function parsePinStore(raw: unknown): PinStore {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyStore();
  const out = emptyStore();
  for (const [rawKey, rawList] of Object.entries(raw as Record<string, unknown>)) {
    const key = normPath(cleanName(rawKey));
    if (!key || !Array.isArray(rawList)) continue;
    const list = Object.hasOwn(out, key) ? out[key]! : [];
    for (const item of rawList) {
      const name = cleanName(item);
      if (name && !list.includes(name)) list.push(name);
    }
    if (list.length) out[key] = list;
  }
  return out;
}

/** 当前仓库的置顶分支名，按置顶顺序。身份为空（切库加载中）时没有任何置顶。 */
export function pinsOf(store: PinStore, repoKey: string): string[] {
  const key = normPath(repoKey);
  return key && Object.hasOwn(store, key) ? (store[key] ?? []) : [];
}

export function isPinned(store: PinStore, repoKey: string, name: string): boolean {
  return pinsOf(store, repoKey).includes(name);
}

function withList(store: PinStore, repoKey: string, list: string[]): PinStore {
  const key = normPath(repoKey);
  const next = Object.assign(emptyStore(), store);
  if (key) {
    if (list.length) next[key] = list;
    else delete next[key];
  }
  return next;
}

/** 追加到末尾——置顶顺序就是用户点选的顺序，后来的排在后面。 */
export function pinBranch(store: PinStore, repoKey: string, name: string): PinStore {
  const n = name.trim();
  if (!n || !normPath(repoKey)) return store;
  const list = pinsOf(store, repoKey);
  if (list.includes(n)) return store;
  return withList(store, repoKey, [...list, n]);
}

export function unpinBranch(store: PinStore, repoKey: string, name: string): PinStore {
  if (!normPath(repoKey)) return store;
  const list = pinsOf(store, repoKey);
  if (!list.includes(name)) return store;
  return withList(store, repoKey, list.filter((x) => x !== name));
}

/**
 * 应用内重命名成功后迁移置顶项：保持原位置；
 * 目标名已置顶（理论上 git 不允许同名）时只保留一条，避免重复行。
 */
export function renamePinned(
  store: PinStore,
  repoKey: string,
  oldName: string,
  newName: string,
): PinStore {
  const list = pinsOf(store, repoKey);
  const next = newName.trim();
  if (!next || !list.includes(oldName)) return store;
  const out: string[] = [];
  for (const name of list) {
    const v = name === oldName ? next : name;
    if (!out.includes(v)) out.push(v);
  }
  return withList(store, repoKey, out);
}

/** 应用内删除成功后清理置顶项；失败路径不会调用它，所以置顶会原样保留。 */
export function removePinned(store: PinStore, repoKey: string, name: string): PinStore {
  return unpinBranch(store, repoKey, name);
}

/**
 * 仓库身份：主工作树路径（归一化）；没有工作树信息（切库加载中 / 读取失败）时为空。
 *
 * 还必须校验这份列表属于当前目录：关闭选项卡后 `repo` 先切走、工作树列表要等刷新才更新，
 * 这段时间里旧列表会把置顶算到上一个仓库头上。当前目录等于某个工作树，或位于它的子目录
 * （仓库可以以子目录身份打开），才算同一仓库。
 */
export function repoPinKey(worktrees: readonly WorktreeEntry[], repoPath: string): string {
  const main = worktrees.find((w) => w.is_main);
  const self = normPath(repoPath);
  if (!main || !self) return "";
  const belongs = worktrees.some((w) => {
    const p = normPath(w.path);
    return self === p || self.startsWith(p + "/");
  });
  return belongs ? normPath(main.path) : "";
}

/**
 * 当前可见的置顶分支：保持置顶顺序，只保留仍然存在的本地分支。
 * 外部删除后刷新即不显示；存储不在这里修剪，所以空列表（加载中/出错）也不会误删。
 */
export function visiblePinned(
  pins: readonly string[],
  branches: readonly Branch[],
): Branch[] {
  const local = new Map<string, Branch>();
  for (const b of branches) if (!b.remote && !local.has(b.name)) local.set(b.name, b);
  const out: Branch[] = [];
  const seen = new Set<string>();
  for (const name of pins) {
    if (seen.has(name)) continue;
    const b = local.get(name);
    if (b) {
      seen.add(name);
      out.push(b);
    }
  }
  return out;
}

/** 搜索时的置顶结果：和本地树用同一匹配规则，顺序仍是置顶顺序。 */
export function searchPinned(
  pins: readonly string[],
  branches: readonly Branch[],
  query: string,
  notes: BranchNotes = {},
  aliases: AliasMap = {},
): Branch[] {
  return matchBranchesWithNotes(visiblePinned(pins, branches), notes, query, aliases);
}

/**
 * 原树里要渲染的本地分支。
 * 普通浏览保留全部（置顶项在树里原样出现）；搜索时把已经显示在置顶胶囊里的分支剔掉，
 * 保证同一分支在搜索结果中只出现一次。
 */
export function treeBranches(
  pins: readonly string[],
  branches: readonly Branch[],
  query: string,
  notes: BranchNotes = {},
  aliases: AliasMap = {},
): Branch[] {
  const list = matchBranchesWithNotes(branches.filter((b) => !b.remote), notes, query, aliases);
  if (!query.trim()) return list;
  const shown = new Set(searchPinned(pins, branches, query, notes, aliases).map((b) => b.name));
  return list.filter((b) => !shown.has(b.name));
}

/** 某个分支在当前的视图 / 折叠状态下是否会渲染在原树里。 */
export function branchVisibleInTree(
  branch: Branch | undefined,
  treeList: readonly Branch[],
  collapsedGroups: ReadonlySet<string>,
  view: "tree" | "flat",
): boolean {
  if (!branch || collapsedGroups.has("local")) return false;
  if (!treeList.some((b) => b.name === branch.name)) return false;
  if (view === "flat") return true;
  // 目录树里任何一层祖先被折叠，叶子都不渲染
  const parts = branch.name.split("/");
  for (let i = 1; i < parts.length; i++) {
    if (collapsedGroups.has(`local:${parts.slice(0, i).join("/")}`)) return false;
  }
  return true;
}

/**
 * 置顶胶囊的高亮锚点。点击入口只在它仍然是当前分支时才有效：切换失败会回滚
 * `current`，此时不能继续指向没切成的目标胶囊，否则原树又不渲染当前分支（搜索去重 /
 * 折叠）就会让高亮整块消失。
 * 其余情况若原树不渲染当前分支、而置顶胶囊仍在显示它，就把锚点交给胶囊。
 */
export function pinHighlightName(
  clickedPinnedName: string,
  current: Branch | undefined,
  visibleInTree: boolean,
): string {
  if (clickedPinnedName && clickedPinnedName === current?.name) return clickedPinnedName;
  return current && !visibleInTree ? current.name : "";
}
