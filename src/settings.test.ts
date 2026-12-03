// settings.ts 自检：node --experimental-strip-types src/settings.test.ts
//
// 用 Vite 的 SSR 模块加载器在 Node 里真实执行 src/settings.ts，再给全局补一套
// 内存 localStorage / window / document 桩。重复加载同一个模块（不同查询串）等价于
// 「重启应用」：重新走 load()，从 localStorage 恢复。
//
// 守四件事：
// 1. 旧存储没有 aiBranchRule 字段时安全回退空串（默认生成规则）。
// 2. 字段类型不对（手改 localStorage）也回退空串。
// 3. 写入后 localStorage 里立即出现该值，重新加载能恢复。
// 4. 清空后同样落盘为空串，重新加载仍是默认规则。
import assert from "node:assert";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const KEY = "gz.settings";
const root = fileURLToPath(new URL("..", import.meta.url));
const store = new Map<string, string>();

// 只实现 settings.ts / safeJson.ts 真正用到的接口
globalThis.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => {
    store.set(k, String(v));
  },
  removeItem: (k: string) => {
    store.delete(k);
  },
  clear: () => store.clear(),
  key: () => null,
  length: 0,
} as unknown as Storage;

globalThis.window = {
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
} as unknown as Window & typeof globalThis;

const rootEl = {
  dataset: {} as Record<string, string>,
  style: {
    fontFamily: "",
    fontSize: "",
    removeProperty(_key: string) {},
  },
};
globalThis.document = {
  // Vue 的 runtime-dom 在模块初始化时会 createElement("template")
  createElement: () => ({ content: {}, innerHTML: "" }),
  createElementNS: () => ({ style: {} }),
  documentElement: rootEl,
  querySelector: () => null,
  addEventListener() {},
  removeEventListener() {},
} as unknown as Document;

const server = await createServer({
  configFile: false,
  root,
  logLevel: "silent",
  server: { middlewareMode: true },
  appType: "custom",
});

type LoadedSettings = { aiBranchRule: string; fontSize: number; language: string };
let seq = 0;

/** 每次用不同模块 id 重新执行 settings.ts，等价于重启后重新 load() */
async function loadSettings(): Promise<LoadedSettings> {
  const mod = await server.ssrLoadModule(`/src/settings.ts?restart=${seq++}`);
  return mod.settings as LoadedSettings;
}

/** 等 settings 的 deep watch（默认 pre flush）跑完 persist */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const readSaved = () => JSON.parse(store.get(KEY) ?? "{}") as Record<string, unknown>;

try {
  // ---- 旧存储：没有 aiBranchRule 键 ----
  store.clear();
  store.set(KEY, JSON.stringify({ themeMode: "light", fontSize: 16 }));
  let s = await loadSettings();
  assert.equal(s.aiBranchRule, "", "旧存储缺字段应回退空串");
  assert.equal(s.fontSize, 16, "旧存储的其它字段照常恢复");

  // ---- 脏值：类型不对 ----
  store.set(KEY, JSON.stringify({ aiBranchRule: 42 }));
  s = await loadSettings();
  assert.equal(s.aiBranchRule, "", "非字符串应回退空串");

  // ---- 写入 → 立即持久化 → 重启恢复 ----
  store.clear();
  s = await loadSettings();
  assert.equal(s.aiBranchRule, "", "全新存储默认空串");
  s.aiBranchRule = "PROJ-123-功能简述";
  await flush();
  assert.equal(readSaved().aiBranchRule, "PROJ-123-功能简述", "修改后应写入 localStorage");

  s = await loadSettings();
  assert.equal(s.aiBranchRule, "PROJ-123-功能简述", "重启后应恢复命名规则");

  // ---- 清空 → 立即持久化 → 重启回到默认规则 ----
  s.aiBranchRule = "";
  await flush();
  assert.equal(readSaved().aiBranchRule, "", "清空后应持久化为空串");

  s = await loadSettings();
  assert.equal(s.aiBranchRule, "", "重启后应恢复默认生成规则");

  // ---- 界面语言：默认中文、en 恢复、脏值回中文、写入后持久化 ----
  store.clear();
  s = await loadSettings();
  assert.equal(s.language, "zh", "全新存储默认中文");
  store.set(KEY, JSON.stringify({ language: "en" }));
  s = await loadSettings();
  assert.equal(s.language, "en", "重启后应恢复英文");
  store.set(KEY, JSON.stringify({ language: "fr" }));
  s = await loadSettings();
  assert.equal(s.language, "zh", "无法识别的语言应回退中文");

  store.clear();
  s = await loadSettings();
  s.language = "en";
  await flush();
  assert.equal(readSaved().language, "en", "切换语言后应写入 localStorage");
  s = await loadSettings();
  assert.equal(s.language, "en", "重启后界面语言应为英文");

  console.log("settings.test.ts 全部通过（旧记录 fallback / 写入恢复 / 清空恢复 / 语言持久化）");
} finally {
  await server.close();
}
