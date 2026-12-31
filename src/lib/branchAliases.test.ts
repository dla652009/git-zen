// node --experimental-strip-types src/lib/branchAliases.test.ts
import assert from "node:assert/strict";
import { ref } from "vue";
import type { Branch, WorktreeEntry } from "../gitApi.ts";
import { useSwitcher } from "../composables/useSwitcher.ts";
import { matchBranchesWithNotes, buildNodes } from "../branchTree.ts";
import { noteOf, notesOf, parseNoteStore, removeNote, renameNote } from "./branchNotes.ts";
import { repoPinKey, searchPinned, treeBranches } from "./pinnedBranches.ts";
import {
  ALIAS_MAX, ALIAS_STORE_KEY, aliasScopeMatches, aliasesOf, metadataOf, parseAliasStore,
  persistAliasStore, rankBranchMatches, removeAlias, renameAlias, repoAliasKey, setAlias, validateAlias,
} from "./branchAliases.ts";

const branch = (name: string, remote = false): Branch => ({
  name, remote, current: false, upstream: "", ahead: 0, behind: 0,
});
const wt = (path: string, is_main: boolean): WorktreeEntry => ({
  path, is_main, head: "", branch: "", detached: false, locked: false,
  lock_reason: "", prunable: false, prunable_reason: "", missing: false,
});
const main = "C:/work/repo", linked = "C:/work/linked", other = "C:/work/other";
const worktrees = [wt(main, true), wt(linked, false)];
const key = repoAliasKey(worktrees, "C:\\WORK\\REPO\\", true);
const linkedKey = repoAliasKey(worktrees, "c:/work/linked/subdir", true);
const otherKey = repoAliasKey([wt(other, true)], other, true);
assert.equal(key, repoPinKey(worktrees, main), "Windows 盘符路径保留已有存储键");
const unc = [wt("\\\\Server\\Share\\Repo", true), wt("//server/Share/Linked", false)];
assert.equal(repoAliasKey(unc, "//SERVER/share/repo", true), "//server/share/repo");
assert.equal(repoAliasKey(unc, "\\\\SERVER\\share\\linked\\child", true), "//server/share/repo");
assert.equal(repoAliasKey(unc, "//SERVER/share/linked-extra", true), "");
assert.equal(repoAliasKey([wt("//Server/Share/Repo", true)], "//server/share/repo", false), "", "POSIX 的 // 路径不折叠大小写");
assert.equal(key, linkedKey);
assert.notEqual(key, otherKey);
assert.equal(repoAliasKey([wt(linked, false)], linked), "");
assert(aliasScopeMatches({ path: main, key }, { path: main, key: linkedKey }));
assert(!aliasScopeMatches({ path: main, key }, { path: linked, key: linkedKey }));
assert(!aliasScopeMatches({ path: main, key: "" }, { path: main, key: "" }));

assert.equal(ALIAS_STORE_KEY, "gz.branchAliases");
for (const bad of [null, [], 42, "invalid JSON data"]) assert.equal(Object.keys(parseAliasStore(bad)).length, 0);
const parsed = parseAliasStore({
  "C:\\work\\repo": { main: "  Café  ", bad: 99, blank: " ", long: "字".repeat(25), lines: "a\nb", dup: "CAFE\u0301" },
  "c:/work/repo/": { feature: "研发", main: "忽略重复键" },
  "": { main: "bad" }, broken: ["bad"],
});
assert.deepEqual({ ...aliasesOf(parsed, key) }, { main: "Café", feature: "研发" });
const special = parseAliasStore(JSON.parse('{"__proto__":{"__proto__":"别名"},"constructor":{"constructor":"构造"}}'));
assert.equal(Object.getPrototypeOf(special), null);
assert.equal(Object.getPrototypeOf(aliasesOf(special, "__proto__")), null);
assert.equal(metadataOf(aliasesOf(special, "__proto__"), "__proto__"), "别名");
assert.equal(metadataOf(aliasesOf(special, "constructor"), "constructor"), "构造");
assert.equal(metadataOf({}, "constructor"), "");

const locals = [branch("main"), branch("feature/order"), branch("__proto__"), branch("constructor"), branch("origin/only", true)];
const check = (text: string, name = "feature/order") => validateAlias(text, name, aliasesOf(parsed, key), locals);
assert.deepEqual(check(`  ${"🙂".repeat(ALIAS_MAX)}  `), { value: "🙂".repeat(24), count: 24, error: null });
assert.equal(check("🙂".repeat(25)).error, "tooLong");
for (const value of ["\nhello", "hello\r", "hello\t", "a\0b", "a\u0085b", "a\u2028b", "a\u2029b"]) {
  assert.equal(check(value).error, "singleLine", JSON.stringify(value));
}
assert.equal(check("   ").error, "empty");
assert.equal(check("MaIn").error, "collision");
assert.equal(check("cafe\u0301").error, "collision");
assert.equal(check("CAFE\u0301", "main").error, null, "自己的别名可改大小写");
assert.equal(check("feature/order").error, null, "允许与自己的 Git 名相同");
assert.equal(check("origin/only").error, null, "不与远程分支做冲突判定");

const original = setAlias(parsed, key, "__proto__", "  特殊键  ", locals);
assert.equal(metadataOf(aliasesOf(original, linkedKey), "__proto__"), "特殊键");
assert.equal(metadataOf(aliasesOf(original, otherKey), "__proto__"), "");
const store = setAlias(original, otherKey, "__proto__", "特殊键", locals);
assert.notEqual(store, original, "不同仓库可以使用相同别名");
for (const [id, name, value] of [["", "__proto__", "新名"], [key, "missing", "新名"], [key, "origin/only", "新名"], [key, "__proto__", ""], [key, "__proto__", "MAIN"]]) {
  assert.equal(setAlias(store, id, name, value, locals), store);
}
assert.equal(removeAlias(store, "", "__proto__"), store);
assert.equal(renameAlias(store, "", "__proto__", "constructor"), store);
assert.equal(renameAlias(store, key, "missing", "constructor"), store);
const moved = renameAlias(store, linkedKey, "__proto__", "constructor");
assert.equal(metadataOf(aliasesOf(moved, key), "__proto__"), "");
assert.equal(metadataOf(aliasesOf(moved, key), "constructor"), "特殊键");
const cleaned = removeAlias(moved, key, "constructor");
assert.equal(metadataOf(aliasesOf(cleaned, key), "constructor"), "");
assert.equal(metadataOf(aliasesOf(cleaned, otherKey), "__proto__"), "特殊键");
assert.equal(metadataOf(aliasesOf(store, key), "__proto__"), "特殊键", "迁移、清理不修改原快照");

let written = "";
persistAliasStore({ setItem: (name, value) => { assert.equal(name, ALIAS_STORE_KEY); written = value; } }, moved);
assert.deepEqual(parseAliasStore(JSON.parse(written)), moved);
assert.throws(() => persistAliasStore({ setItem: () => { throw new Error("quota"); } }, moved), /quota/);

// old 已在外部删除，应用内把无别名的 topic 改成 old 时不能继承残留别名。
const stale = parseAliasStore({ [key]: { old: "旧分支别名" }, [otherKey]: { old: "另一个仓库" } });
const renamed = renameAlias(stale, linkedKey, "topic", "old");
assert.equal(metadataOf(aliasesOf(renamed, key), "old"), "");
assert.equal(metadataOf(aliasesOf(renamed, otherKey), "old"), "另一个仓库");
const withTopic = setAlias(stale, key, "topic", "源分支别名", [branch("topic")]);
assert.deepEqual({ ...aliasesOf(renameAlias(withTopic, key, "topic", "old"), key) }, { old: "源分支别名" });

const plainPath = "/repo", spacedPath = "/repo ";
const plainKey = repoAliasKey([wt(plainPath, true)], plainPath);
const spacedKey = repoAliasKey([wt(spacedPath, true)], spacedPath);
assert.equal(plainKey, plainPath);
assert.equal(spacedKey, spacedPath);
assert.equal(repoAliasKey([wt(plainPath, true)], spacedPath), "");
assert.equal(repoAliasKey([wt(spacedPath, true)], plainPath), "");
let posixStore = setAlias(parseAliasStore({}), plainKey, "topic", "普通目录", [branch("topic")]);
posixStore = setAlias(posixStore, spacedKey, "topic", "带空格目录", [branch("topic")]);
persistAliasStore({ setItem: (_, value) => { written = value; } }, posixStore);
const reloaded = parseAliasStore(JSON.parse(written));
assert.deepEqual(reloaded, posixStore);
assert.equal(metadataOf(aliasesOf(reloaded, plainKey), "topic"), "普通目录");
assert.equal(metadataOf(aliasesOf(reloaded, spacedKey), "topic"), "带空格目录");
assert.equal(metadataOf(aliasesOf(removeAlias(reloaded, plainKey, "topic"), spacedKey), "topic"), "带空格目录");

const slashPath = "/tmp/a/b", backslashPath = "/tmp/a\\b", linkedPosix = "/tmp/linked\\tree ";
const slashTree = [wt(slashPath, true)];
const backslashTree = [wt(backslashPath, true), wt(linkedPosix, false)];
const slashKey = repoAliasKey(slashTree, slashPath);
const backslashKey = repoAliasKey(backslashTree, backslashPath);
const linkedPosixKey = repoAliasKey(backslashTree, linkedPosix + "/subdir");
assert.equal(repoPinKey(slashTree, slashPath), repoPinKey(backslashTree, backslashPath), "原置顶键会碰撞且保持兼容");
assert.equal(repoAliasKey(slashTree, backslashPath), "");
assert.equal(repoAliasKey(backslashTree, slashPath), "");
assert.equal(repoAliasKey(backslashTree, "/tmp/linked/tree /subdir"), "");
assert.equal(backslashKey, backslashPath);
assert.equal(linkedPosixKey, backslashKey);
assert.equal(slashKey, slashPath);
const isolated = setAlias(setAlias(parseAliasStore({}), slashKey, "topic", "斜杠仓库", [branch("topic")]),
  linkedPosixKey, "topic", "反斜杠仓库", [branch("topic")]);
const readBack = (saved: typeof isolated) => {
  persistAliasStore({ setItem: (_, value) => { written = value; } }, saved);
  return parseAliasStore(JSON.parse(written));
};
const isolatedReload = readBack(isolated);
assert.deepEqual({ ...aliasesOf(isolatedReload, slashKey) }, { topic: "斜杠仓库" });
assert.deepEqual({ ...aliasesOf(isolatedReload, backslashKey) }, { topic: "反斜杠仓库" });
const isolatedRenamed = readBack(renameAlias(isolatedReload, linkedPosixKey, "topic", "renamed"));
assert.deepEqual({ ...aliasesOf(isolatedRenamed, backslashKey) }, { renamed: "反斜杠仓库" });
assert.deepEqual(aliasesOf(isolatedRenamed, slashKey), aliasesOf(isolatedReload, slashKey));
assert.deepEqual(aliasesOf(removeAlias(isolatedRenamed, backslashKey, "renamed"), slashKey), aliasesOf(isolatedReload, slashKey));

const note = `  ${"旧备注正文🙂".repeat(25)}\n另一行  `;
const legacy = parseNoteStore({ [key]: { "feature/order": note, main: "另一条" } });
assert.equal(noteOf(legacy, linkedKey, "feature/order"), note);
const legacyMoved = renameNote(legacy, key, "feature/order", "renamed");
assert.equal(noteOf(removeNote(legacyMoved, key, "main"), key, "renamed"), note);
assert.equal(noteOf(legacy, key, "feature/order"), note);
assert.equal(validateAlias(note, "feature/order", {}, locals).error, "singleLine");
assert.equal(validateAlias(note.replace("\n", " "), "feature/order", {}, locals).error, "tooLong");

const list = [branch("legacy"), branch("fix/order-a"), branch("feature/order"), branch("fix/order-b"), branch("prefix"), branch("order"), branch("remote-note", true), branch("remote-alias", true)];
const aliases = { "feature/order": "Order", prefix: "Order Page", "remote-alias": "Order" };
const notes = { legacy: "order", "feature/order": "secret old note", "remote-note": "order" };
const names = (list: Branch[]) => list.map((b) => b.name);
assert.deepEqual(names(rankBranchMatches(list, " ORDER ", aliases, notes)), ["order", "feature/order", "prefix", "fix/order-a", "fix/order-b", "legacy"]);
assert.deepEqual(rankBranchMatches(list, "", aliases, notes), list, "空搜索保持输入顺序");
assert.deepEqual(rankBranchMatches(list, "secret", aliases, notes), [], "有别名时不搜索旧备注");
assert.deepEqual(names(rankBranchMatches(list, "secret", {}, notes)), ["feature/order"], "移除别名后旧备注恢复搜索");
assert.deepEqual(names(rankBranchMatches([branch("topic")], "cafe\u0301", { topic: "Café" }, {})), ["topic"]);
assert.deepEqual(names(matchBranchesWithNotes(locals, notesOf(legacy, key), "另一行", {})), ["feature/order"]);
assert.deepEqual(names(matchBranchesWithNotes(locals, notesOf(legacy, key), "另一行", { "feature/order": "新名" })), []);
const pins = ["feature/order"];
assert.deepEqual(names(searchPinned(pins, list, "order", notes, aliases)), pins);
const filteredTree = treeBranches(pins, list, "order", notes, aliases);
assert.deepEqual(names(filteredTree), ["legacy", "fix/order-a", "fix/order-b", "prefix", "order"]);
assert.equal(buildNodes(treeBranches(pins, list, "", notes, aliases)).find((n) => n.seg === "feature")?.children[0].path, "feature/order");
// 焦点回退依据真实的过滤结果：改名或移除后，旧查询在胶囊和树里都没有该行。
const topicList = [branch("topic")];
assert.deepEqual(names(searchPinned(["topic"], topicList, "旧名", {}, { topic: "旧名" })), ["topic"]);
for (const changed of [{ topic: "新名" }, {}]) {
  assert.deepEqual(searchPinned(["topic"], topicList, "旧名", {}, changed), []);
  assert.deepEqual(treeBranches(["topic"], topicList, "旧名", {}, changed), []);
}

// 直接走 Ctrl+B 的计算结果和选择回调：搜索完整 ref，checkout 仍用原 DWIM 短名。
const switcher = useSwitcher({
  repos: ref([]),
  branchList: ref([branch("origin/pay", true), branch("feature/pay"), branch("origin/release/pay", true), branch("origin/HEAD", true)]),
  branchNotes: ref({}),
  branchAliases: ref({ "feature/pay": "pay" }),
  hasRepo: () => true,
  onPickRepo: () => {},
  onPickBranch: (b) => picked.push(b.name),
});
const picked: string[] = [];
switcher.openBranchSwitcher();
assert.equal(switcher.bsResults.value.length, 3);
switcher.bsQuery.value = "pay";
assert.deepEqual(names(switcher.bsResults.value), ["feature/pay", "pay", "release/pay"]);
switcher.bsQuery.value = "origin/pay";
assert.deepEqual(switcher.bsResults.value.map((b) => b.originName), ["origin/pay"]);
switcher.pickBranch(switcher.bsResults.value[0]!);
switcher.bsQuery.value = "lease/pa";
assert.deepEqual(names(switcher.bsResults.value), ["release/pay"]);
switcher.pickBranch(switcher.bsResults.value[0]!);
assert.deepEqual(picked, ["pay", "release/pay"]);

console.log("branchAliases.test.ts 全部通过");
