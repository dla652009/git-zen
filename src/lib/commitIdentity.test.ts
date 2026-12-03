// 提交身份预设自检：node --experimental-strip-types src/lib/commitIdentity.test.ts
//
// 覆盖预设增删改、当前关联、实际配置比对、校验与坏数据回退。
// 真实 git config 写入仍需桌面人工验收。
import assert from "node:assert";
import {
  activePresetOf,
  addPreset,
  compareIdentity,
  emptyIdentityStore,
  hasErrors,
  isValidEmail,
  loadIdentityStore,
  parseIdentityStore,
  removePreset,
  setActivePreset,
  updatePreset,
  validateIdentity,
  validatePresetDraft,
  type IdentityPreset,
  type IdentityStore,
} from "./commitIdentity.ts";

const p = (id: string, label = id): IdentityPreset => ({
  id,
  label,
  name: `名字-${id}`,
  email: `${id}@example.com`,
});

// ---- 邮箱与字段校验 ----
assert.equal(isValidEmail("a@b"), true);
assert.equal(isValidEmail("x.y@example.com"), true);
assert.equal(isValidEmail(" a@b "), true);
for (const bad of ["", "a", "a@", "@b", "a@b@c", "a b@c", "a@b c"]) {
  assert.equal(isValidEmail(bad), false, `应判为非法邮箱: ${bad}`);
}

let e = validatePresetDraft({ label: "", name: "", email: "" });
assert.equal(e.label, "请填写预设名称");
assert.equal(e.name, "请填写名称");
assert.equal(e.email, "请填写邮箱");
assert.equal(hasErrors(e), true);

e = validatePresetDraft({ label: "工作", name: "安少", email: "a@b@c" });
assert.equal(e.label, undefined);
assert.equal(e.name, undefined);
assert.match(e.email!, /单 @/);
assert.equal(hasErrors(e), true);

assert.equal(hasErrors(validatePresetDraft({ label: "工作", name: "安少", email: "a@b" })), false);

// 仓库身份：两项都空 = 合法（这次不写入）；只填一项 = 报另一项
assert.equal(hasErrors(validateIdentity({ name: "", email: "" })), false);
assert.equal(validateIdentity({ name: "安少", email: "" }).email, "请填写邮箱");
assert.equal(validateIdentity({ name: "", email: "a@b" }).name, "请填写名称");
assert.equal(hasErrors(validateIdentity({ name: "安少", email: "a@b" })), false);
assert.equal(validateIdentity({ name: "安少", email: "bad" }).email !== undefined, true);

// ---- 坏数据回退 ----
assert.deepEqual(parseIdentityStore(null), emptyIdentityStore());
assert.deepEqual(parseIdentityStore([]), emptyIdentityStore());
assert.deepEqual(parseIdentityStore("nope"), emptyIdentityStore());
assert.deepEqual(loadIdentityStore("{not json"), emptyIdentityStore());
assert.deepEqual(loadIdentityStore("null"), emptyIdentityStore());
assert.deepEqual(loadIdentityStore(""), emptyIdentityStore());

const parsed = parseIdentityStore({
  presets: [
    { id: "ok", label: " 工作 ", name: " 安少 ", email: " a@b " },
    { id: "ok", label: "重复", name: "x", email: "x@y" },
    { id: "bad-mail", label: "x", name: "x", email: "x@y@z" },
    { id: "no-label", label: " ", name: "x", email: "x@y" },
    { id: 3, label: "x", name: "x", email: "x@y" },
    null,
  ],
  active: {
    "/repo/a": "ok",
    "/repo/b": "missing",
    "  ": "ok",
    "/repo/c": 7,
  },
});
assert.equal(parsed.presets.length, 1);
assert.deepEqual(parsed.presets[0], { id: "ok", label: "工作", name: "安少", email: "a@b" });
assert.deepEqual({ ...parsed.active }, { "/repo/a": "ok" });

// ---- 增删改 ----
let store: IdentityStore = emptyIdentityStore();
store = addPreset(store, { label: " 工作 ", name: " 安少 ", email: " a@b " }, "p1");
assert.deepEqual(store.presets, [{ id: "p1", label: "工作", name: "安少", email: "a@b" }]);

store = addPreset(store, { label: "个人", name: "安少", email: "me@home" }, "p2");
store = updatePreset(store, "p1", { label: "公司", name: "安少", email: "work@corp" });
assert.deepEqual(store.presets.find((x) => x.id === "p1"), {
  id: "p1",
  label: "公司",
  name: "安少",
  email: "work@corp",
});
assert.equal(store.presets.find((x) => x.id === "p2")?.label, "个人");
// 改不存在的 id 不增不减
assert.equal(updatePreset(store, "nope", { label: "x", name: "x", email: "x@y" }).presets.length, 2);

// ---- 当前关联 ----
store = setActivePreset(store, "/repo/a", "p1");
store = setActivePreset(store, "/repo/b", "p2");
assert.equal(activePresetOf(store, "/repo/a")?.label, "公司");
assert.equal(activePresetOf(store, "/repo/b")?.label, "个人");
assert.equal(activePresetOf(store, "/repo/none"), null);
store = setActivePreset(store, "/repo/a", null);
assert.equal(activePresetOf(store, "/repo/a"), null);
assert.equal(activePresetOf(store, "/repo/b")?.label, "个人");

// ---- 删除：解除关联但不碰其他仓库，也不产生任何身份写入 ----
store = setActivePreset(store, "/repo/a", "p1");
store = setActivePreset(store, "/repo/b", "p1");
const removed = removePreset(store, "p1");
assert.equal(removed.store.presets.some((x) => x.id === "p1"), false);
assert.deepEqual(removed.unlinked.sort(), ["/repo/a", "/repo/b"]);
assert.equal(activePresetOf(removed.store, "/repo/a"), null);
assert.equal(activePresetOf(removed.store, "/repo/b"), null);
assert.equal(removed.store.presets.length, 1);
// 删除不存在的 id：不报错、不解关联
const untouched = removePreset(removed.store, "p1");
assert.deepEqual(untouched.unlinked, []);
assert.equal(untouched.store.presets.length, removed.store.presets.length);

// ---- 实际配置比对 ----
const preset = p("p1", "工作");
assert.deepEqual(compareIdentity({ name: "名字-p1", email: "p1@example.com" }, preset), {
  source: "preset",
  matchesPreset: true,
  presetLabel: "工作",
  name: "名字-p1",
  email: "p1@example.com",
});
assert.equal(
  compareIdentity({ name: " 名字-p1 ", email: " p1@example.com " }, preset).source,
  "preset",
  "两侧空白应被忽略",
);
const manual = compareIdentity({ name: "别人", email: "other@x" }, preset);
assert.equal(manual.source, "manual");
assert.equal(manual.matchesPreset, false);
assert.equal(manual.presetLabel, "工作");
assert.equal(compareIdentity({ name: "别人", email: "other@x" }, null).source, "manual");
assert.equal(compareIdentity({ name: "", email: "" }, preset).source, "none");
// 只配一半也按 manual 处理，UI 要能提示不完整
const half = compareIdentity({ name: "安少", email: "" }, preset);
assert.equal(half.source, "manual");
assert.equal(half.name, "安少");
assert.equal(half.email, "");

console.log("commitIdentity.test.ts OK");
