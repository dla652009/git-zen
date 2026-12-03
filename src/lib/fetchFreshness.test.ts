// fetchFreshness 自检：node --experimental-strip-types src/lib/fetchFreshness.test.ts
//
// 覆盖：成功记录、失败不覆盖、切库/切 worktree 隔离、无记录空态、相对时间分档。
// 真实 Tauri 窗口里的 fetch 失败与重试仍需桌面人工验收。
import assert from "node:assert";
import {
  createFetchFreshnessStore,
  fetchFreshnessLabel,
  readFetchFreshness,
  recordFetchFailure,
  recordFetchSuccess,
  shouldShowFetchRetry,
} from "./fetchFreshness.ts";

const NOW = 1_700_000_000_000;
const store = createFetchFreshnessStore();

// ---- 成功记录：路径会归一化（斜杠方向 / 尾斜杠 / 盘符大小写） ----
recordFetchSuccess(store, "C:/work/repo", NOW - 60_000);
assert.deepEqual(
  readFetchFreshness(store, "c:\\work\\repo\\"),
  { lastSuccessAt: NOW - 60_000, failed: false },
  "成功时间按归一化路径读取",
);
assert.equal(shouldShowFetchRetry(readFetchFreshness(store, "C:/work/repo")), false);

// ---- 失败不覆盖上次成功时间 ----
recordFetchFailure(store, "C:/work/repo");
assert.deepEqual(
  readFetchFreshness(store, "C:/work/repo"),
  { lastSuccessAt: NOW - 60_000, failed: true },
  "失败保留成功时间并标失败",
);
assert.equal(shouldShowFetchRetry(readFetchFreshness(store, "C:/work/repo")), true);

// 再次成功后清除失败标记并推进时间
recordFetchSuccess(store, "C:/work/repo", NOW);
assert.deepEqual(
  readFetchFreshness(store, "C:/work/repo"),
  { lastSuccessAt: NOW, failed: false },
  "成功清除失败标记",
);

// ---- 切库 / 切 worktree 不串台 ----
recordFetchSuccess(store, "C:/work/other", NOW - 120_000);
recordFetchFailure(store, "C:/work/repo-feature");
assert.equal(
  readFetchFreshness(store, "C:/work/repo").lastSuccessAt,
  NOW,
  "另一个仓库的成功不改变本仓库时间",
);
assert.deepEqual(
  readFetchFreshness(store, "C:/work/repo-feature"),
  { lastSuccessAt: null, failed: true },
  "worktree 首次失败不会借用主仓库的成功时间",
);
assert.equal(
  readFetchFreshness(store, "C:/work/other").lastSuccessAt,
  NOW - 120_000,
  "第三仓库独立记录",
);

// ---- 无记录空态：不编造时间 ----
const missing = readFetchFreshness(store, "C:/work/never-fetched");
assert.deepEqual(missing, { lastSuccessAt: null, failed: false });
assert.equal(fetchFreshnessLabel(missing, NOW), "尚未获取");
assert.equal(shouldShowFetchRetry(missing), false);

// ---- 相对时间分档（复用 relDate 的口径） ----
const labelAt = (ageMs: number) => {
  recordFetchSuccess(store, "C:/work/tier", NOW - ageMs);
  return fetchFreshnessLabel(readFetchFreshness(store, "C:/work/tier"), NOW);
};
assert.equal(labelAt(30_000), "刚刚获取", "30 秒内");
assert.equal(labelAt(5 * 60_000), "5 分钟前获取", "分钟档");
assert.equal(labelAt(2 * 3600_000), "2 小时前获取", "小时档");
assert.equal(labelAt(3 * 86400_000), "3 天前获取", "天档");

// 失败后缀与成功时间并存
recordFetchFailure(store, "C:/work/tier");
assert.equal(
  fetchFreshnessLabel(readFetchFreshness(store, "C:/work/tier"), NOW),
  "3 天前获取（本次获取失败）",
  "失败时保留上次成功时间并注明本次失败",
);

// 空仓库键（加载中 / 尚未打开）不写入、不崩
recordFetchSuccess(store, "   ", NOW);
recordFetchFailure(store, "");
assert.deepEqual(readFetchFreshness(store, ""), { lastSuccessAt: null, failed: false });
assert.equal(store.size, 4, "空键不产生记录");

console.log("fetchFreshness.test.ts: all assertions passed");
