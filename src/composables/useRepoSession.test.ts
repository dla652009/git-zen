// 延迟 Tauri IPC，直接验证仓库会话的写回顺序，不挂载组件。
import assert from "node:assert/strict";
import { effectScope, nextTick, ref } from "vue";
import type { Branch } from "../gitApi.ts";
import { useRepoSession } from "./useRepoSession.ts";
import type { RepoCache } from "./useRepoCache.ts";

const a = "C:/repos/A";
const b = "C:/repos/B";
const branch = (name: string): Branch => ({
  name, current: true, remote: false, ahead: 0, behind: 0, upstream: "",
});
const branchReads = new Map<string, ((rows: Branch[]) => void)[]>();
const fetches: string[] = [];
const storage = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: { getItem: (key: string) => storage.get(key) ?? null, setItem: storage.set.bind(storage) },
});
Object.assign(globalThis, {
  window: {
    __TAURI_INTERNALS__: {
      invoke(cmd: string, { repo }: { repo: string }) {
        switch (cmd) {
          case "git_branches":
            return new Promise<Branch[]>((resolve) => {
              const queue = branchReads.get(repo) ?? [];
              queue.push(resolve);
              branchReads.set(repo, queue);
            });
          case "git_status": return { branch: repo, ahead: 0, behind: 0, files: [] };
          case "git_log": return [{ hash: repo }];
          case "git_op_state": return { kind: repo };
          case "git_tag_list":
          case "git_worktree_list":
          case "git_submodule_list": return [];
          case "git_remote_url": return `remote:${repo}`;
          case "git_fetch":
            fetches.push(repo);
            throw new Error("offline");
          default: throw new Error(`Unexpected IPC: ${cmd}`);
        }
      },
    },
  },
});

function resolveBranches(path: string, name: string) {
  const resolve = branchReads.get(path)?.shift();
  assert.ok(resolve, `Expected pending branch read for ${path}`);
  resolve([branch(name)]);
}

const scope = effectScope();
const repo = ref(b);
const branchList = ref<Branch[]>([]);
const historyLoading = ref(false);
const status = ref(null);
const commits = ref([]);
const cache = new Map<string, RepoCache>();
const errors: string[] = [];
const session = scope.run(() => useRepoSession({
  repo, status, commits, branchList, historyLoading,
  tags: ref([]), worktrees: ref([]), busy: ref(false), historyMode: ref("current"),
  historyFilePath: ref(null), fileHistoryModal: ref(null), filter: ref(""), mruPaths: ref([]),
  remoteRaw: ref(""), remoteLink: ref(""),
  cacheGet: (path) => cache.get(path) ?? null,
  cachePeek: (path) => cache.get(path),
  cachePut: (path, data) => cache.set(path, data),
  showError: (message) => errors.push(message),
}))!;

try {
  const old = session.activate(a);
  await nextTick();
  // 模拟 App 关闭活动 A 后直接切到 B 再刷新，不经过 activate。
  repo.value = b;
  const refresh = session.refresh();
  resolveBranches(b, "B-topic");
  await refresh;
  assert.equal(session.branchSnapshotPath.value, b);
  resolveBranches(a, "A-stale-topic");
  await old;
  assert.deepEqual(
    [repo.value, session.branchSnapshotPath.value, branchList.value.map((row) => row.name)],
    [b, b, ["B-topic"]],
  );

  // 生产入口：B 的完整刷新先结束，A 晚到既不能改快照，也不能触发后台 fetch。
  const oldA = session.activate(a);
  await nextTick();
  const closeA = session.activate(b, { afterClose: true });
  assert.equal(historyLoading.value, true);
  assert.equal(session.branchSnapshotPath.value, "");
  await nextTick();
  resolveBranches(b, "B-refreshed-topic");
  await closeA;
  assert.equal(historyLoading.value, false);
  resolveBranches(a, "A-closed-topic");
  await oldA;
  assert.equal(session.branchSnapshotPath.value, b);
  assert.equal(branchList.value[0]?.name, "B-refreshed-topic");
  assert.equal(status.value?.branch, b);
  assert.equal(commits.value[0]?.hash, b);
  assert.deepEqual(fetches, []);

  // 重开同路径：旧 A 后返回时，新 A 仍在读；不发布旧结果也不提前关遮罩。
  const firstA = session.activate(a);
  await nextTick();
  const backToB = session.activate(b, { afterClose: true });
  await nextTick();
  const reopenedA = session.activate(a);
  await nextTick();
  resolveBranches(a, "A-before-reopen");
  resolveBranches(b, "B-obsolete-close");
  await Promise.all([firstA, backToB]);
  assert.equal(repo.value, a);
  assert.equal(historyLoading.value, true);
  assert.equal(session.branchSnapshotPath.value, "");
  assert.deepEqual(branchList.value, []);
  resolveBranches(a, "A-new-topic");
  await reopenedA;
  assert.equal(historyLoading.value, false);
  assert.equal(session.branchSnapshotPath.value, a);
  assert.equal(branchList.value[0]?.name, "A-new-topic");
  assert.deepEqual(fetches, [a]);

  // 缓存命中的正常切换仍秒开；最后一个标签关闭后，正在飞的缓存刷新不能回填。
  await session.activate(b);
  assert.equal(historyLoading.value, false);
  assert.equal(session.branchSnapshotPath.value, b);
  assert.equal(branchList.value[0]?.name, "B-refreshed-topic");
  await session.activate("", { afterClose: true });
  resolveBranches(b, "B-after-last-close");
  await nextTick();
  assert.equal(repo.value, "");
  assert.equal(storage.get("gz.repo"), "");
  assert.equal(historyLoading.value, false);
  assert.equal(session.fetchingRemote.value, false);
  assert.equal(session.branchSnapshotPath.value, "");
  assert.deepEqual(branchList.value, []);
  assert.equal(status.value, null);
  assert.equal(session.op.value, null);
  assert.deepEqual(commits.value, []);
  assert.deepEqual(fetches, [a, b]);
  assert.deepEqual(errors, []);
} finally {
  scope.stop();
}
console.log("useRepoSession.test.ts: all assertions passed");
