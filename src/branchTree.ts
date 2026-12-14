// 分支前缀树：把分支名按 / 切开，相同前缀自动合并成可折叠节点
import type { Branch } from "./gitApi";

export interface BNode {
  seg: string; // 本段名字
  path: string; // 全路径，作折叠 key
  children: BNode[];
  count: number; // 后代叶子数
  // 有值即叶子。远程树副本 name 已剥掉远程前缀用于展示/嵌套，
  // 操作需要完整引用名 → 附带 originName（origin/release/dev），见 App.remoteNodes
  branch?: Branch & { originName?: string };
}

/** 模糊搜索：按完整分支名做子串匹配（不区分大小写）。空查询原样返回。 */
export function matchBranches(list: Branch[], query: string): Branch[] {
  const q = query.trim().toLowerCase();
  if (!q) return list;
  return list.filter((b) => b.name.toLowerCase().includes(q));
}

/** 本地分支备注：分支名 → 备注（远程分支没有备注） */
export type BranchNotes = Readonly<Record<string, string>>;

/** 分支搜索同时匹配分支名与备注；远程分支只按名字匹配。空查询原样返回。 */
export function matchBranchesWithNotes(
  list: Branch[],
  notes: BranchNotes,
  query: string,
): Branch[] {
  const q = query.trim().toLowerCase();
  if (!q) return list;
  return list.filter((b) => {
    if (b.name.toLowerCase().includes(q)) return true;
    if (b.remote) return false;
    const note = Object.hasOwn(notes, b.name) ? (notes[b.name] ?? "") : "";
    return note.toLowerCase().includes(q);
  });
}

/** 完整引用名：远程树里的副本 `name` 已剥前缀只用于展示，
 *  真正要操作（合并/删除/检出）的是 originName。 */
export function fullName(b: Branch): string {
  return (b as Branch & { originName?: string }).originName ?? b.name;
}

/** 远程分支按「第一段」分组：origin/x、upstream/y 各自成组。
 *  过滤掉 origin/HEAD 这类符号引用（曾导致空分支项，切换报 empty pathspec）。 */
export function groupRemotes(list: Branch[]): [string, Branch[]][] {
  const map = new Map<string, Branch[]>();
  for (const b of list.filter((x) => x.remote)) {
    if (!b.name.includes("/") || b.name.endsWith("/HEAD")) continue;
    const prefix = b.name.split("/")[0];
    if (!map.has(prefix)) map.set(prefix, []);
    map.get(prefix)!.push(b);
  }
  return [...map.entries()].filter(([, group]) => group.length > 0);
}

/** 远程组内建树：先剥掉远程前缀，避免顶层又出现一次 origin。
 *  剥前缀的副本必须带 originName —— 合并/删除要作用于完整跟踪分支；
 *  曾因在已剥名的 name 上再剥一次前缀，双击 release/dev 被 checkout 成 pathspec 'dev'
 *  （见 docs/BUGS.md 远程分支切换）。 */
export function remoteNodesOf(list: Branch[], prefix: string): BNode[] {
  const local = list.map((b) => ({ ...b, name: b.name.slice(prefix.length + 1), originName: b.name }));
  return buildNodes(local, `remote:${prefix}:`);
}

export function buildNodes(branches: Branch[], keyPrefix = ""): BNode[] {
  const root: BNode = { seg: "", path: "", children: [], count: 0 };
  for (const b of branches) {
    const parts = b.name.split("/");
    let cur = root;
    parts.forEach((seg, i) => {
      // keyPrefix 命名空间：本地/远程的折叠状态互不干扰（同前缀如 dla 分别记忆）
      const path = keyPrefix + parts.slice(0, i + 1).join("/");
      let child = cur.children.find((c) => c.seg === seg);
      if (!child) {
        child = { seg, path, children: [], count: 0 };
        cur.children.push(child);
      }
      child.count++;
      cur = child;
    });
    cur.branch = b;
  }
  return root.children;
}
