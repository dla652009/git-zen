// 分支置顶自检：node --experimental-strip-types src/lib/pinnedBranches.test.ts
//
// 覆盖存储形状、仓库身份、置顶顺序、搜索去重、重命名迁移与删除清理。
// 这些函数都是纯函数；真实 checkout / worktree 行为仍需桌面人工验收。
import assert from "node:assert";
import type { Branch, WorktreeEntry } from "../gitApi.ts";
import {
  PIN_STORE_KEY,
  branchVisibleInTree,
  isPinned,
  parsePinStore,
  pinBranch,
  pinHighlightName,
  pinsOf,
  removePinned,
  renamePinned,
  repoPinKey,
  searchPinned,
  treeBranches,
  unpinBranch,
  visiblePinned,
} from "./pinnedBranches.ts";

const b = (name: string, extra: Partial<Branch> = {}): Branch => ({
  name,
  current: false,
  remote: false,
  ahead: 0,
  behind: 0,
  upstream: "",
  ...extra,
});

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

// ---- 存储键与坏数据 ----
assert.equal(PIN_STORE_KEY, "gz.pinnedBranches", "存储键固定，改名会让老用户的置顶丢失");

assert.deepEqual(parsePinStore(null), {}, "null 回退空表");
assert.deepEqual(parsePinStore([]), {}, "数组不是合法存储");
assert.deepEqual(parsePinStore("x"), {}, "字符串不是合法存储");
assert.deepEqual(
  parsePinStore({
    "C:\\work\\repo": ["main", " main ", 42, "", null, "release/dev", "main"],
    "C:/work/repo/": ["dev"],
    bad: "not-an-array",
    "": ["x"],
  }),
  { "c:/work/repo": ["main", "release/dev", "dev"] },
  "键归一化合并、元素去空白去重、坏值逐项丢弃",
);

// ---- 仓库身份：同一仓库的 worktree 共用主工作树键 ----
const main = wt("C:/work/repo", true);
const alpha = wt("C:/work/repo-alpha", false);
assert.equal(repoPinKey([main, alpha], "C:/work/repo-alpha"), "c:/work/repo", "worktree 共用主工作树身份");
assert.equal(repoPinKey([alpha, main], "C:/work/repo"), "c:/work/repo", "主工作树不在第一条也认得出");
assert.equal(repoPinKey([], "C:/work/repo"), "", "加载中 / 读取失败没有身份，不能误写");
assert.equal(repoPinKey([alpha], "C:/work/repo-alpha"), "", "只有从属 worktree 时仍等主工作树信息");
assert.equal(repoPinKey([main, alpha], "C:/work/repo/src"), "c:/work/repo", "以子目录打开仓库也认得出");
assert.equal(repoPinKey([main, alpha], "C:/work/other"), "", "旧仓库的工作树列表不能算到新目录头上");

// ---- 置顶顺序 / 取消 ----
let store = parsePinStore({});
store = pinBranch(store, "c:/work/repo", "main");
store = pinBranch(store, "c:/work/repo", "release/dev");
store = pinBranch(store, "c:/work/repo", "main");
assert.deepEqual(pinsOf(store, "C:\\work\\repo"), ["main", "release/dev"], "按点选顺序、不重复");
assert.equal(isPinned(store, "c:/work/repo", "main"), true);
assert.equal(isPinned(store, "c:/work/repo", "dev"), false);
assert.equal(pinBranch(store, "", "dev"), store, "没有仓库身份时拒绝写入");
assert.deepEqual(pinsOf(store, "c:/work/other"), [], "不同仓库彼此隔离");

const before = store;
store = unpinBranch(store, "c:/work/repo", "main");
assert.deepEqual(pinsOf(store, "c:/work/repo"), ["release/dev"]);
assert.deepEqual(pinsOf(before, "c:/work/repo"), ["main", "release/dev"], "纯函数不改入参");

// ---- 重命名迁移：保留位置；失败路径不调用 ----
let renamed = renamePinned(store, "c:/work/repo", "release/dev", "release/prod");
assert.deepEqual(pinsOf(renamed, "c:/work/repo"), ["release/prod"], "重命名后置顶跟随");
assert.deepEqual(
  pinsOf(renamePinned(store, "c:/work/repo", "nope", "x"), "c:/work/repo"),
  ["release/dev"],
  "旧名字不在置顶里时不变",
);
const both = pinBranch(store, "c:/work/repo", "release/prod");
assert.deepEqual(
  pinsOf(renamePinned(both, "c:/work/repo", "release/dev", "release/prod"), "c:/work/repo"),
  ["release/prod"],
  "目标已在置顶时合并成一条",
);

// ---- 删除清理 ----
assert.deepEqual(
  pinsOf(removePinned(store, "c:/work/repo", "release/dev"), "c:/work/repo"),
  [],
  "删除成功后清理对应项",
);

// ---- 可见项：外部删除后不显示，但存储保留 ----
const branches = [b("main"), b("release/dev"), b("feature/x"), b("origin/main", { remote: true })];
const pins = ["gone", "release/dev", "origin/main", "main", "release/dev"];
assert.deepEqual(
  visiblePinned(pins, branches).map((x) => x.name),
  ["release/dev", "main"],
  "只显示仍存在的本地分支，保持置顶顺序，远程项不参与",
);
assert.deepEqual(pinsOf(store, "c:/work/repo"), ["release/dev"], "空列表 / 缺失项不修剪存储");

// ---- 搜索去重 ----
const searchPins = ["main", "release/dev"];
const all = [b("main"), b("release/dev"), b("release/dev-old"), b("feature/login")];
assert.deepEqual(
  searchPinned(searchPins, all, "release").map((x) => x.name),
  ["release/dev"],
  "置顶搜索结果按置顶顺序",
);
assert.deepEqual(
  treeBranches(searchPins, all, "release").map((x) => x.name),
  ["release/dev-old"],
  "搜索时置顶项从原树剔除，同一分支只出现一次",
);
assert.deepEqual(
  treeBranches(searchPins, all, "").map((x) => x.name),
  ["main", "release/dev", "release/dev-old", "feature/login"],
  "普通浏览保留原树中的全部本地分支",
);
assert.deepEqual(
  treeBranches(searchPins, all, "MAIN").map((x) => x.name),
  [],
  "不区分大小写的命中同样去重",
);

// ---- 备注参与搜索：置顶与主树用同一套匹配 ----
const notes = { "release/dev": "发布前检查", "feature/login": "登录价格页" };
assert.deepEqual(
  searchPinned(searchPins, all, "价格", notes).map((x) => x.name),
  [],
  "置顶分支没有备注命中时不显示",
);
assert.deepEqual(
  treeBranches(searchPins, all, "价格", notes).map((x) => x.name),
  ["feature/login"],
  "主树按备注命中",
);
assert.deepEqual(
  treeBranches(searchPins, all, "发布", { "main": "发布主线", "release/dev": "发布前检查" }).map((x) => x.name),
  [],
  "置顶分支按备注命中后从主树剔除，同一分支只出现一次",
);
assert.deepEqual(
  searchPinned(searchPins, all, "发布", { "main": "发布主线", "release/dev": "发布前检查" }).map((x) => x.name),
  ["main", "release/dev"],
  "置顶区同样命中备注，保持置顶顺序",
);

// ---- 坏存储里的原型成员名：不能让启动抛错或污染原型 ----
const protoBad = parsePinStore(
  JSON.parse('{"constructor":["main"],"toString":["x"],"__proto__":["p"]}'),
);
assert.equal(Object.getPrototypeOf(protoBad), null, "解析结果用无原型对象");
assert.deepEqual(pinsOf(protoBad, "constructor"), ["main"], "constructor 作为自有键安全保留");
assert.deepEqual(pinsOf(protoBad, "toString"), ["x"], "toString 作为自有键安全保留");
assert.deepEqual(pinsOf(protoBad, "__proto__"), ["p"], "原型名键当普通数据处理");
assert.equal(Object.getPrototypeOf(parsePinStore(null)), null, "空输入也保持无原型");
assert.deepEqual(
  pinsOf(pinBranch(parsePinStore(null), "__proto__", "x"), "__proto__"),
  ["x"],
  "空气存储追加原型名键也走正常写路径",
);
assert.deepEqual(
  pinsOf(pinBranch(protoBad, "constructor", "main"), "constructor"),
  ["main"],
  "写入原型成员名同样落在自有属性上",
);
const protoAdded = pinBranch(protoBad, "__proto__", "q");
assert.deepEqual(pinsOf(protoAdded, "__proto__"), ["p", "q"], "向原型名键追加仍走正常写路径");
assert.equal(Object.getPrototypeOf(protoAdded), null, "追加后仍保持无原型");
assert.deepEqual(pinsOf(parsePinStore(null), "constructor"), [], "空存储读取原型成员名不崩");

// ---- 当前分支在原树不渲染时，高亮锚点交给置顶胶囊 ----
const cur = b("release/dev", { current: true });
assert.equal(branchVisibleInTree(cur, [cur], new Set(), "tree"), true, "正常树视图可见");
assert.equal(
  branchVisibleInTree(cur, [cur], new Set(["local"]), "tree"),
  false,
  "本地组收起后不可见",
);
assert.equal(
  branchVisibleInTree(cur, [cur], new Set(["local:release"]), "tree"),
  false,
  "祖先目录折叠后不可见",
);
assert.equal(
  branchVisibleInTree(cur, [cur], new Set(["local:release"]), "flat"),
  true,
  "平铺模式没有目录层",
);
assert.equal(branchVisibleInTree(cur, [], new Set(), "tree"), false, "搜索去重后原树没有它");
assert.equal(pinHighlightName("", cur, false), "release/dev", "原树不渲染时交给置顶胶囊");
assert.equal(pinHighlightName("", cur, true), "", "原树渲染时仍由原树行打锚点");
assert.equal(pinHighlightName("release/dev", cur, true), "release/dev", "点击入口仍是当前分支时优先置顶胶囊");
assert.equal(
  pinHighlightName("main", cur, false),
  "release/dev",
  "切换失败回滚后不能停在没切成的目标行，应回落到当前分支",
);
assert.equal(pinHighlightName("main", cur, true), "", "失败且原树可见时回到原树行");

// ---- 持久化往返：JSON 读回后形状不变 ----
const roundTrip = parsePinStore(JSON.parse(JSON.stringify(renamed)));
assert.deepEqual(roundTrip, renamed, "JSON 往返后存储形状稳定");

console.log("pinnedBranches.test.ts 全部通过");
