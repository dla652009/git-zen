// 本地分支备注：数据模型与 localStorage 形状（纯函数，无 Vue 依赖，便于 node 自检）。
//
// 存储按「真实仓库身份」分组，身份与置顶共用 repoPinKey：同一仓库的主目录与其它
// worktree 共用一份备注，不同仓库互不影响。备注只是本机界面偏好，不写进 git notes /
// config，也不会随仓库同步。身份为空（切库加载中 / 读取失败）时调用方只读不写。
import type { WorktreeEntry } from "../gitApi";
import { repoPinKey } from "./pinnedBranches.ts";
import { normPath } from "./worktree.ts";

/** localStorage 键：{ [仓库身份]: { [分支名]: 备注 } } */
export const NOTE_STORE_KEY = "gz.branchNotes";

/** 备注最大长度（按字符计，避免截断代理对） */
export const NOTE_MAX = 60;

export type NoteMap = Record<string, string>;
export type NoteStore = Record<string, NoteMap>;

/** 无原型对象：键来自用户可改的 localStorage，不能让 constructor / __proto__ 之类
 *  命中 Object.prototype 上的成员，也不能在写回时改掉原型。 */
function emptyStore(): NoteStore {
  return Object.create(null) as NoteStore;
}
function emptyNotes(): NoteMap {
  return Object.create(null) as NoteMap;
}

function cleanName(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** 备注归一化：trim 后按字符截到 NOTE_MAX；空串代表没有备注。 */
export function cleanNote(v: unknown): string {
  if (typeof v !== "string") return "";
  return Array.from(v.trim()).slice(0, NOTE_MAX).join("");
}

/**
 * 解析已存数据。坏数据（非对象 / 值不是对象 / 分支名或备注不是字符串）逐项丢弃，
 * 旧写入里可能带反斜杠或大小写不一致的仓库键，统一归一化并合并。
 */
export function parseNoteStore(raw: unknown): NoteStore {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyStore();
  const out = emptyStore();
  for (const [rawKey, rawNotes] of Object.entries(raw as Record<string, unknown>)) {
    const key = normPath(cleanName(rawKey));
    if (!key || !rawNotes || typeof rawNotes !== "object" || Array.isArray(rawNotes)) continue;
    const notes = Object.hasOwn(out, key) ? out[key]! : emptyNotes();
    for (const [rawName, rawNote] of Object.entries(rawNotes as Record<string, unknown>)) {
      const name = cleanName(rawName);
      // 旧备注是只读兼容数据：解析、重命名和删除其他记录都不能改正文。
      const note = typeof rawNote === "string" ? rawNote : "";
      if (name && note) notes[name] = note;
    }
    if (Object.keys(notes).length) out[key] = notes;
  }
  return out;
}

/** 当前仓库的全部备注。身份为空（切库加载中）时没有任何备注。 */
export function notesOf(store: NoteStore, repoKey: string): NoteMap {
  const key = normPath(repoKey);
  return key && Object.hasOwn(store, key) ? (store[key] ?? emptyNotes()) : emptyNotes();
}

export function noteOf(store: NoteStore, repoKey: string, name: string): string {
  const notes = notesOf(store, repoKey);
  return Object.hasOwn(notes, name) ? (notes[name] ?? "") : "";
}

function withNotes(store: NoteStore, repoKey: string, notes: NoteMap): NoteStore {
  const key = normPath(repoKey);
  const next = Object.assign(emptyStore(), store);
  if (key) {
    if (Object.keys(notes).length) next[key] = notes;
    else delete next[key];
  }
  return next;
}

/** 写备注；空串即删除。没有仓库身份或分支名时原样返回（只读不写）。 */
export function setNote(
  store: NoteStore,
  repoKey: string,
  name: string,
  note: string,
): NoteStore {
  const key = normPath(repoKey);
  const n = cleanName(name);
  if (!key || !n) return store;
  const v = cleanNote(note);
  const notes = Object.assign(emptyNotes(), notesOf(store, key));
  if (!v) {
    if (!Object.hasOwn(notes, n)) return store;
    delete notes[n];
  } else {
    if (notes[n] === v) return store;
    notes[n] = v;
  }
  return withNotes(store, key, notes);
}

export function removeNote(store: NoteStore, repoKey: string, name: string): NoteStore {
  return setNote(store, repoKey, name, "");
}

/**
 * 应用内重命名成功后迁移备注：旧名的备注跟着新名走。
 * 目标名已有备注时保留目标那份（git 通常也不允许同名，这里只保证不会出现两份）。
 */
export function renameNote(
  store: NoteStore,
  repoKey: string,
  oldName: string,
  newName: string,
): NoteStore {
  const key = normPath(repoKey);
  const oldN = cleanName(oldName);
  const newN = cleanName(newName);
  if (!key || !oldN || !newN || oldN === newN) return store;
  const notes = notesOf(store, key);
  if (!Object.hasOwn(notes, oldN)) return store;
  const next = Object.assign(emptyNotes(), notes);
  const moved = next[oldN]!;
  delete next[oldN];
  if (!Object.hasOwn(next, newN) || !next[newN]) next[newN] = moved;
  return withNotes(store, key, next);
}

/** 仓库身份与置顶共用一份实现；单独命名让调用点读起来知道这是备注的身份。 */
export function repoNoteKey(worktrees: readonly WorktreeEntry[], repoPath: string): string {
  return repoPinKey(worktrees, repoPath);
}
