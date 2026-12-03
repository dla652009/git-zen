// remotes.ts 自检：node --experimental-strip-types src/lib/remotes.test.ts
import assert from "node:assert";
import {
  isValidRemoteName,
  parseRemoteVerbose,
  remoteNameError,
  renameDefaultRemotePref,
  resolveDefaultRemote,
  sanitizeRemotePrefs,
  setDefaultRemotePref,
} from "./remotes.ts";

// ---- 解析 git remote -v ----

{
  const out = [
    "origin\thttps://example.com/a.git (fetch)",
    "origin\thttps://example.com/a.git (push)",
    "upstream\tgit@example.com:b.git (fetch)",
    "upstream\tgit@example.com:b.git (push)",
    "pushonly\t/tmp/only.git (push)",
  ].join("\n");
  assert.deepEqual(parseRemoteVerbose(out), [
    { name: "origin", url: "https://example.com/a.git" },
    { name: "upstream", url: "git@example.com:b.git" },
    { name: "pushonly", url: "/tmp/only.git" },
  ]);
}

{
  // 同一个远程配了第二个 fetch URL 时，取第一个（列表只回答「它指向哪」）
  const out = [
    "origin\thttps://first.example/a.git (fetch)",
    "origin\thttps://second.example/a.git (fetch)",
  ].join("\n");
  assert.deepEqual(parseRemoteVerbose(out), [
    { name: "origin", url: "https://first.example/a.git" },
  ]);
}

{
  // 空输出与杂行不能造出半条记录
  assert.deepEqual(parseRemoteVerbose(""), []);
  assert.deepEqual(parseRemoteVerbose("not a remote line\n\n"), []);
}

// ---- 远程名校验（对齐 git remote add 的实测规则）----

for (const name of ["origin", "upstream", "foo/bar", "中文远程", "release-1.0", "@", "HEAD"]) {
  assert.equal(remoteNameError(name), "", `应合法：${name}`);
  assert.ok(isValidRemoteName(name), `isValidRemoteName 应为 true：${name}`);
}

const bad: Array<[string, string]> = [
  ["", "空名"],
  [" origin", "首空格"],
  ["origin ", "尾空格"],
  ["-x", "以 - 开头"],
  ["foo bar", "中间空格"],
  [".foo", "分段以 . 开头"],
  ["foo/", "以 / 结尾"],
  ["/foo", "以 / 开头"],
  ["foo//bar", "连续斜杠"],
  ["foo..bar", "连续两个点"],
  ["foo.", "以 . 结尾"],
  ["foo.lock", "以 .lock 结尾"],
  ["a/b.lock/x", "某个分段以 .lock 结尾"],
  ["foo@{x", "含有 @{"],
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
  assert.notEqual(remoteNameError(name), "", `应拒绝（${why}）：${JSON.stringify(name)}`);
  assert.equal(isValidRemoteName(name), false, `isValidRemoteName 应为 false（${why}）`);
}

// ---- 默认远程解析 ----

assert.equal(resolveDefaultRemote(["origin", "upstream"], "upstream"), "upstream");
assert.equal(resolveDefaultRemote(["origin", "upstream"], ""), "origin");
assert.equal(resolveDefaultRemote(["origin", "upstream"], "gone"), "origin", "存的名字失效时回退 origin");
assert.equal(resolveDefaultRemote(["upstream"], "gone"), "", "没有 origin 也不乱选第一个");
assert.equal(resolveDefaultRemote([], "origin"), "");

// ---- 本机偏好清理与改名 ----

{
  const prefs = sanitizeRemotePrefs({
    "/repo/a": "upstream",
    "/repo/b": "  origin  ",
    "/repo/c": "",
    "/repo/d": 42,
    bad: "foo bar",
  });
  assert.deepEqual(prefs, { "/repo/a": "upstream", "/repo/b": "origin" });

  const set = setDefaultRemotePref(prefs, "/repo/c", "fork");
  assert.equal(set["/repo/c"], "fork");
  assert.equal(prefs["/repo/c"], undefined, "不能改入参");

  const cleared = setDefaultRemotePref(set, "/repo/c", "  ");
  assert.equal(cleared["/repo/c"], undefined, "空值 = 清除");

  const renamed = renameDefaultRemotePref(set, "/repo/a", "upstream", "fork");
  assert.equal(renamed["/repo/a"], "fork");
  const untouched = renameDefaultRemotePref(set, "/repo/b", "upstream", "fork");
  assert.equal(untouched["/repo/b"], "origin", "只改指向被重命名远程的那个仓库");

  assert.deepEqual(sanitizeRemotePrefs(null), {});
  assert.deepEqual(sanitizeRemotePrefs(["origin"]), {});
}

console.log("remotes.test.ts 全部通过（解析 / 名校验 / 默认远程 / 偏好清理）");
