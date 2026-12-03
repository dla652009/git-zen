// tags.ts 自检：node --experimental-strip-types src/lib/tags.test.ts
//
// 守三件事：
// 1. 标签名校验与 git check-ref-format 的规则一致（特别是 / 分段与 .lock）。
// 2. 重命名前置检查不会在「新名非法/已存在」时放行。
// 3. 右键菜单的禁用态与原因文案覆盖「没有 origin / 检查中 / 检查失败 / 远程没有」。
import assert from "node:assert";
import {
  isValidTagName,
  renameRemoteHint,
  tagMenuAvailability,
  tagNameError,
  validateTagRename,
} from "./tags.ts";

// ---- 合法标签名 ----

for (const name of [
  "v1.0.0",
  "v1",
  "release/1.0",
  "feature/x.y",
  "中文标签",
  "a_b-c",
  "1.0-rc1",
]) {
  assert.equal(tagNameError(name), "", `应合法：${name}`);
  assert.ok(isValidTagName(name), `isValidTagName 应为 true：${name}`);
}

// ---- 非法标签名（逐条对应 git 的规则）----

const bad: Array<[string, string]> = [
  ["", "空名"],
  ["-v1", "以 - 开头"],
  [" v1", "首空格"],
  ["v1 ", "尾空格"],
  ["v 1", "中间空格"],
  ["v1..2", "连续两个点"],
  ["v1@{1}", "含有 @{"],
  ["@", "单个 @"],
  ["/v1", "以 / 开头"],
  ["v1/", "以 / 结尾"],
  ["v1//x", "连续斜杠"],
  ["v1.", "以 . 结尾"],
  [".v1", "分段以 . 开头"],
  ["v1.lock", "以 .lock 结尾"],
  ["release/v1.lock", "分段以 .lock 结尾"],
  ["a~b", "~"],
  ["a^b", "^"],
  ["a:b", ":"],
  ["a?b", "?"],
  ["a*b", "*"],
  ["a[b", "["],
  ["a\\b", "反斜杠"],
  ["a\tb", "控制字符"],
];
for (const [name, why] of bad) {
  assert.notEqual(tagNameError(name), "", `应拒绝（${why}）：${JSON.stringify(name)}`);
  assert.equal(isValidTagName(name), false, `isValidTagName 应为 false（${why}）`);
}

// ---- 重命名前置检查 ----

assert.equal(validateTagRename("v1", "v2", []), "", "合法且不冲突");
assert.equal(validateTagRename("v1", "v1", []), "新标签名与原名称相同");
assert.equal(
  validateTagRename("v1", "v2", ["v2", "v3"]),
  "已存在同名标签「v2」",
  "冲突要指名道姓",
);
assert.equal(
  validateTagRename("v1", "bad name", []),
  "标签名不能包含空格",
  "非法名先于冲突判断",
);

// ---- 菜单可用性 ----

const avail = (over: Partial<Parameters<typeof tagMenuAvailability>[0]>) =>
  tagMenuAvailability({
    hasRemote: true,
    busy: false,
    remoteState: "ready",
    remoteHas: true,
    ...over,
  });

assert.deepEqual(avail({}), {
  rename: true,
  push: true,
  pushAll: true,
  deleteRemote: true,
  deleteRemoteLabel: "删除远程标签",
});

const noRemote = avail({ hasRemote: false });
assert.equal(noRemote.push, false, "没有 origin 不能推送");
assert.equal(noRemote.pushAll, false);
assert.equal(noRemote.deleteRemote, false);
assert.equal(noRemote.deleteRemoteLabel, "删除远程标签（未配置 origin）");
assert.equal(noRemote.rename, true, "没有 origin 仍可重命名本地标签");

const busy = avail({ busy: true });
assert.equal(busy.rename, false, "忙碌时禁用");
assert.equal(busy.push, false);
assert.equal(busy.deleteRemote, false);

const loading = avail({ remoteState: "loading", remoteHas: false });
assert.equal(loading.deleteRemote, false, "检查中不能删远程");
assert.equal(loading.deleteRemoteLabel, "删除远程标签（检查 origin 中…）");
assert.equal(avail({ remoteState: "idle" }).deleteRemoteLabel, "删除远程标签（检查 origin 中…）");

const failed = avail({ remoteState: "error", remoteHas: false });
assert.equal(failed.deleteRemote, false);
assert.equal(failed.deleteRemoteLabel, "删除远程标签（无法读取 origin）");

const absent = avail({ remoteHas: false });
assert.equal(absent.deleteRemote, false, "远程不存在时禁用删除远程");
assert.equal(absent.deleteRemoteLabel, "删除远程标签（origin 无此标签）");
assert.equal(absent.push, true, "远程没有该标签仍然可以推送");

// ---- 重命名提示 ----

assert.match(renameRemoteHint("ready", true), /已存在于 origin/);
assert.match(renameRemoteHint("ready", true), /删除远程旧名/);
assert.match(renameRemoteHint("ready", false), /不在 origin 上/);
assert.match(renameRemoteHint("loading", false), /正在检查 origin/);
assert.match(renameRemoteHint("error", false), /无法读取 origin 状态/);

console.log("✓ tags 自检通过");
