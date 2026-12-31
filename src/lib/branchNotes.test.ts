// 分支备注自检：node --experimental-strip-types src/lib/branchNotes.test.ts
//
// 覆盖存储形状、坏数据、超长截断、空串删除、重命名迁移、仓库/分支隔离与无身份只读。
// 这些函数都是纯函数；真实行内编辑与桌面交互仍需人工验收。
import assert from "node:assert";
import type { WorktreeEntry } from "../gitApi.ts";
import {
  NOTE_MAX,
  NOTE_STORE_KEY,
  cleanNote,
  noteOf,
  notesOf,
  parseNoteStore,
  removeNote,
  renameNote,
  repoNoteKey,
  setNote,
} from "./branchNotes.ts";

const wt = (path: string, isMain: boolean): WorktreeEntry => ({
  path,
  head: "0".repeat(40),
  branch: "",
  detached: false,
  locked: false,
  lock_reason: "",
  prunable: false,
  prunable_reason: "",
  is_main: isMain,
  missing: false,
});

// ---- 存储键 ----
assert.equal(NOTE_STORE_KEY, "gz.branchNotes", "存储键固定");

// ---- 坏数据与归一化 ----
assert.deepEqual(parseNoteStore(null), {}, "null 回退空表");
assert.deepEqual(parseNoteStore([]), {}, "数组不是合法存储");
assert.deepEqual(parseNoteStore("x"), {}, "字符串不是合法存储");
assert.deepEqual(
  parseNoteStore({
    "C:\\work\\repo": { main: "  主线  ", bad: 7, "": "y" },
    "C:/work/repo/": { " release/dev ": "发布分支" },
    other: "not-an-object",
    "": { main: "x" },
  }),
  { "c:/work/repo": { main: "  主线  ", "release/dev": "发布分支" } },
  "仓库键归一化合并、分支名 trim、坏值逐项丢弃",
);

// ---- trim 与超长截断 ----
assert.equal(cleanNote("  hello  "), "hello", "两端空白被去掉");
assert.equal(Array.from(cleanNote("x".repeat(NOTE_MAX + 1))).length, NOTE_MAX, "超长截到 60 字符");
assert.equal(cleanNote("😀".repeat(NOTE_MAX + 1)).length, NOTE_MAX * 2, "按字符而不是 UTF-16 单元截断");
assert.equal(cleanNote(42), "", "非字符串备注视为空");

// ---- 读写基础：同仓库不同分支互不影响 ----
let store = parseNoteStore({});
store = setNote(store, "c:/work/repo", "main", "  主线  ");
store = setNote(store, "c:/work/repo", "release/dev", "发布");
assert.equal(noteOf(store, "C:\\work\\repo", "main"), "主线", "仓库键与分支名都归一化");
assert.equal(noteOf(store, "c:/work/repo", "release/dev"), "发布");
assert.equal(noteOf(store, "c:/work/repo", "feature/x"), "", "没备注的分支返回空串");
assert.deepEqual(notesOf(store, "c:/work/repo"), { main: "主线", "release/dev": "发布" });

// ---- 空串删除 ----
store = setNote(store, "c:/work/repo", "main", "   ");
assert.equal(noteOf(store, "c:/work/repo", "main"), "", "空串即删除");
assert.equal(noteOf(store, "c:/work/repo", "release/dev"), "发布", "删除一个分支不影响另一个");
const beforeRemove = store;
store = removeNote(store, "c:/work/repo", "release/dev");
assert.equal(noteOf(store, "c:/work/repo", "release/dev"), "", "removeNote 清理备注");
assert.equal(noteOf(beforeRemove, "c:/work/repo", "release/dev"), "发布", "纯函数不改入参");
assert.equal(removeNote(store, "c:/work/repo", "nope"), store, "没有备注时返回原对象");
store = setNote(store, "c:/work/repo", "main", "主线");
assert.equal(setNote(store, "c:/work/repo", "main", "主线"), store, "写入相同备注时返回原对象");

// ---- 不同仓库隔离 ----
store = setNote(store, "c:/work/repo", "main", "A 仓库");
store = setNote(store, "c:/work/other", "main", "B 仓库");
assert.equal(noteOf(store, "c:/work/repo", "main"), "A 仓库");
assert.equal(noteOf(store, "c:/work/other", "main"), "B 仓库");
assert.deepEqual(notesOf(store, "c:/work/unknown"), {}, "未知仓库没有备注");

// ---- 无身份只读不写 ----
assert.equal(setNote(store, "", "main", "x"), store, "没有仓库身份时拒绝写入");
assert.equal(removeNote(store, "", "main"), store, "没有仓库身份时拒绝删除");
assert.equal(renameNote(store, "", "main", "master"), store, "没有仓库身份时拒绝迁移");
assert.equal(setNote(store, "c:/work/repo", "  ", "x"), store, "空分支名不写入");

// ---- 重命名迁移 ----
let renamed = renameNote(store, "c:/work/repo", "main", "master");
assert.equal(noteOf(renamed, "c:/work/repo", "master"), "A 仓库", "备注跟着新名走");
assert.equal(noteOf(renamed, "c:/work/repo", "main"), "", "旧名不再保留");
assert.equal(noteOf(renamed, "c:/work/other", "main"), "B 仓库", "其它仓库不受影响");
assert.equal(
  renameNote(store, "c:/work/repo", "nope", "x"),
  store,
  "旧名没有备注时不变",
);
assert.equal(
  renameNote(store, "c:/work/repo", "main", "main"),
  store,
  "同名重命名不变",
);

// 目标名已有备注：保留目标那份，旧名删除（保证同一分支只有一份）
const both = setNote(store, "c:/work/repo", "master", "目标备注");
const merged = renameNote(both, "c:/work/repo", "main", "master");
assert.equal(noteOf(merged, "c:/work/repo", "master"), "目标备注", "目标已有备注时保留目标");
assert.equal(noteOf(merged, "c:/work/repo", "main"), "", "迁移后旧名清理");

// ---- 仓库身份与置顶共用 ----
const main = wt("C:/work/repo", true);
const alpha = wt("C:/work/repo-alpha", false);
assert.equal(repoNoteKey([main, alpha], "C:/work/repo-alpha"), "c:/work/repo", "worktree 共用主工作树身份");
assert.equal(repoNoteKey([], "C:/work/repo"), "", "加载中没有身份");

// ---- 原型成员名：不能让存储污染原型或启动抛错 ----
const proto = parseNoteStore(JSON.parse('{"__proto__":{"__proto__":"x","constructor":"y"}}'));
assert.equal(Object.getPrototypeOf(proto), null, "解析结果用无原型对象");
assert.equal(noteOf(proto, "__proto__", "__proto__"), "x", "__proto__ 分支名当普通数据");
assert.equal(noteOf(proto, "__proto__", "constructor"), "y", "constructor 分支名当普通数据");
assert.equal(Object.getPrototypeOf(notesOf(proto, "__proto__")), null, "备注表也无原型");
const protoWritten = setNote(proto, "__proto__", "toString", "z");
assert.equal(noteOf(protoWritten, "__proto__", "toString"), "z", "写入原型成员名走正常路径");
assert.equal(Object.getPrototypeOf(protoWritten), null, "写入后仍保持无原型");

// ---- JSON 往返 ----
const roundTrip = parseNoteStore(JSON.parse(JSON.stringify(protoWritten)));
assert.deepEqual(roundTrip, protoWritten, "JSON 往返后存储形状稳定");

console.log("branchNotes.test.ts 全部通过");
