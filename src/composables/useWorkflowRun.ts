// 工作流执行：确认弹窗（运行时输入）→ 逐步 execStep → 进度弹窗与失败重试。
// 从 App.vue 抽出来的第三批：外部只注入「当前仓库、状态、busy、刷新」这几个 App 状态，
// git 调用、AI 提示词、设置都是无状态模块，直接 import。

import { ref, type Ref } from "vue";
import * as api from "../gitApi";
import {
  pullWithDefaultRemote,
  pushWithDefaultRemote,
} from "../remoteOps";
import type { Status } from "../gitApi";
import { AI_PROMPTS, aiComplete, aiUnavailableReason, clipForAI } from "../ai";
import { parseBranchPrefixes, settings } from "../settings";
import { defaultBranchPrefix, flowInputSlots } from "../workflow";
import { composeBranchName } from "../lib/branchName";
import type { BranchRef, InputSlot, Workflow, WorkflowStep } from "../workflow";
import { humanize } from "../lib/errors";
import { toast } from "../components/ui";
import { t } from "../i18n/index.ts";

/** 单步状态：pending/running/done/skip/fail；失败标红停住保留弹窗，成功自动关 */
export type WfStepState = { state: "pending" | "running" | "done" | "skip" | "fail"; note: string };

/**
 * 一步执行完的结局。
 * 早前用「返回字符串 = 跳过」表达，但那把两件事混成一个：**跳过**（没做事，如
 * 「无改动」「分支本来就不存在」）与**成功但有话要说**（如「已快进到远程」）。
 * 后者被标成 skip 会让整条流程看起来「什么都没做」。
 */
export interface StepOutcome {
  /** 写进步骤行的备注 */
  note?: string;
  /** true = 这步没执行实质动作（跳过），进度里显示为 skip */
  skipped?: boolean;
}

/** 批次里一个仓库的状态。done/fail 与 WfRunState 里的步骤状态并存：
    整行失败时步骤状态仍保留，用来指出卡在哪一步 */
export type WfBatchRowState = "pending" | "running" | "done" | "fail" | "skipped";

export interface WfBatchRow extends WfRunState {
  path: string;
  name: string;
  /**
   * 该仓库起始分支，`$起始分支` 与「切回起始分支」都靠它。
   * `null` = 还没取过。**不能用空串当哨兵**：游离 HEAD 的仓库分支本来就是空串，
   * 那会让「重试不重取起始分支」这条规矩在这个场景失效，还会把 `checkout("")` 打出去
   */
  startBranch: string | null;
  state: WfBatchRowState;
}

export interface WfBatchTarget {
  path: string;
  name: string;
}

/** 一次执行的进度（单仓库与批次里的单行同一形状） */
export interface WfRunState {
  states: WfStepState[];
  error: string;
  failIndex: number;
  repoChanged: boolean;
}

export function useWorkflowRun(opts: {
  repo: Ref<string>;
  status: Ref<Status | null>;
  busy: Ref<boolean>;
  runningAction: Ref<string>;
  refresh: () => Promise<void>;
  /** 批次跑完后回调（App 用来重取「所有仓库」总览行；单仓库入口不需要） */
  onBatchDone?: () => void | Promise<void>;
  /** 工作流内成功 Fetch 后回调（同步远程状态新鲜度；App 注入会话层的记录函数） */
  onFetchSuccess?: (repo: string) => void;
  /**
   * 打开新建 MR 页。构造 URL、判断主机是否认识都在 App 侧（`buildMrUrl` + origin 都在那儿），
   * 这里只传「哪个仓库、哪两个分支、标题是什么」，返回值决定这一步算成功还是失败。
   * 抛错 = 主机认不出来（该报错）；正常返回 = 页面已交给系统浏览器。
   */
  openMr?: (p: {
    repo: string;
    src: string;
    dst: string;
    title?: string;
  }) => void | Promise<void>;
  /** 工作流成功删除本地分支后回调（App 用来清理该仓库的置顶项） */
  onBranchDeleted?: (repo: string, name: string) => void | Promise<void>;
}) {
  // 执行确认：解析步骤预览 + 运行时输入当场填；起始分支在执行开始时记录。
  // 每个需要输入的步骤各占一个输入框 —— 早前所有步骤共用同一个值，
  // 「先切到 A、再合并 B」这种流程根本配不出来
  const wfConfirm = ref<{ wf: Workflow; slots: InputSlot[]; targets?: WfBatchTarget[] } | null>(null);
  // 批次专用：某个仓库失败就停止后面的仓库。默认不勾 —— 一次点击尽量把能做的都做掉，
  // 个别仓库失败（比如同名分支已存在）不该连累其余的
  const wfStopOnFail = ref(false);
  const wfInputs = ref<Record<number, string>>({});
  // 每个「新建分支」槽当前选中的前缀。候选来自「个性化 → 分支前缀」——
  // 用户不该在流程里手写前缀，那是设置里配过一次的东西。
  // 初始值取管理里给该步骤配的前缀；没配就用设置里的第一个（与「创建分支」弹窗同规矩）
  const wfPrefixes = ref<Record<number, string>>({});
  function runFlow(wf: Workflow) {
    if (!opts.repo.value || opts.busy.value) return;
    openConfirm(wf, undefined);
  }
  /** 多仓库入口：先选流程，再对选中的仓库逐个执行（确认框里当场填输入） */
  function runFlowForRepos(wf: Workflow, targets: WfBatchTarget[]) {
    if (opts.busy.value || !targets.length) return;
    openConfirm(wf, targets);
  }
  function openConfirm(wf: Workflow, targets?: WfBatchTarget[]) {
    const slots = flowInputSlots(wf);
    const configured = parseBranchPrefixes(settings.branchPrefix);
    wfInputs.value = {};
    wfPrefixes.value = {};
    wfStopOnFail.value = false;
    for (const s of slots) {
      if (s.branch) wfPrefixes.value[s.index] = defaultBranchPrefix(s.branch.prefix, configured);
    }
    wfConfirm.value = targets ? { wf, slots, targets } : { wf, slots };
  }
  // 新建分支槽的占位符跟着选中的前缀走：选了 feat/ 就该看到「feat/分支名」
  function slotPlaceholder(s: InputSlot): string {
    return s.branch
      ? t("workflow.slot.branchPlaceholder", { prefix: wfPrefixes.value[s.index] ?? "" })
      : s.placeholder;
  }
  // 有任一必填槽为空就不放行（按钮同时置灰，这里是回车路径的兜底）
  function flowInputsReady(): boolean {
    return (wfConfirm.value?.slots ?? []).every((s) => (wfInputs.value[s.index] ?? "").trim());
  }
  function confirmFlow() {
    const c = wfConfirm.value;
    if (!c) return;
    if (!flowInputsReady()) return;
    wfConfirm.value = null;
    if (c.targets?.length) {
      void runFlowBatch(c.wf, c.targets, { ...wfInputs.value }, { ...wfPrefixes.value }, wfStopOnFail.value);
      return;
    }
    void executeFlow(c.wf, { ...wfInputs.value }, { ...wfPrefixes.value });
  }

  // 进度：pending/running/done/skip/fail；失败标红停住保留弹窗，成功自动关
  const wfRun = ref<{
    wf: Workflow;
    start: string;
    states: WfStepState[];
    error: string;
    /** 失败步骤的下标；-1 = 没失败 */
    failIndex: number;
    /** 因切走仓库而中止：不给「重试」，起点分支属于另一个仓库，重试没有意义 */
    repoChanged: boolean;
    /** 本次执行用的运行时输入，重试时原样复用 */
    inputs: Record<number, string>;
    /** 本次执行选中的分支前缀（按步骤下标），重试时同样原样复用 ——
        重试可能发生在很久之后，那时设置里的前缀列表可能已经变了 */
    prefixes: Record<number, string>;
  } | null>(null);
  // 进度弹窗是否可见。执行期间允许把它关掉（多步操作可能跑很久），
  // 状态本身留在 wfRun 里继续更新 —— 早前直接把 wfRun 置空，下一步循环就会读到 null 崩掉
  const wfRunOpen = ref(false);

  /**
   * AI 生成提交信息失败时的兜底输入框。
   * 执行流就地停在这一步等用户填 —— 不重跑整条流程（前面的 checkout/merge 已经生效），
   * 也不假装成功（那会提交一条自动编的信息）。
   * resolve 得到填写内容 = 继续；null = 用户取消，按失败处理。
   */
  const wfAsk = ref<{
    /** 失败原因，展示在输入框上方 */
    reason: string;
    draft: string;
  } | null>(null);
  let askResolve: ((v: string | null) => void) | null = null;

  function askCommitMessage(reason: string): Promise<string | null> {
    // 同时只允许一个：上一步不可能并发执行两次
    if (askResolve) askResolve(null);
    wfAsk.value = { reason, draft: "" };
    return new Promise((resolve) => {
      askResolve = resolve;
    });
  }
  function answerAsk(value: string | null) {
    const resolve = askResolve;
    askResolve = null;
    wfAsk.value = null;
    resolve?.(value);
  }
  /** 执行被外部中止（切仓库/关弹窗）时，别让一个永远不 resolve 的 Promise 吊着 */
  function cancelAsk() {
    if (askResolve) answerAsk(null);
  }

  /**
   * 在**指定仓库**上顺序跑流程步骤：不读 opts.repo / opts.status，起点分支由调用方给。
   * 单仓库入口与「多仓库批次」共用这一份内核 —— 前者靠 guard 拦「执行期间切走仓库」，
   * 后者传恒 null（批次在启动时就锁定了 path 列表，用户切 tab 不该中止它）。
   * 返回 false = 有步骤失败（失败下标与文案写在 run 上）。
   */
  async function runSteps(
    path: string,
    wf: Workflow,
    run: WfRunState,
    inputs: Record<number, string>,
    prefixes: Record<number, string>,
    startBranch: string,
    fromIndex: number,
    guard: () => string | null,
  ): Promise<boolean> {
    for (let i = fromIndex; i < wf.steps.length; i++) {
      const st = run.states[i]!;
      // 每步开始前校验仓库身份：切走即中止，否则后续步骤会在别的仓库上 commit/push
      const blocked = guard();
      if (blocked) {
        st.state = "fail";
        run.error = blocked;
        run.repoChanged = true;
        return false;
      }
      st.state = "running";
      try {
        // 后面的步骤是否还依赖起始分支：只有依赖时才不许删它（先切走再删是合法流程）
        const needsStart = wf.steps.slice(i + 1).some(
          (s) => s.kind === "switchBack" || ("ref" in s && s.ref.mode === "start"),
        );
        const out = await execStep(
          path,
          wf.steps[i]!,
          inputs[i] ?? "",
          prefixes[i] ?? "",
          startBranch,
          needsStart,
          () => guard() === null,
        );
        st.note = out.note ?? "";
        st.state = out.skipped ? "skip" : "done";
      } catch (e) {
        st.state = "fail";
        const h = humanize(String(e));
        run.error = h.msg + (h.detail ? `\n${h.detail}` : "");
        run.failIndex = i;
        return false; // 出错即停：后续保持 pending；merge 冲突正好停在目标分支待处理
      }
    }
    return true;
  }

  // resume：从失败的那一步接着跑。startBranch 必须沿用第一次的 —— 流程可能已经切走了分支，
  // 重新记录会把「切回起始分支」指到错误的目标上
  async function executeFlow(
    wf: Workflow,
    inputs: Record<number, string>,
    prefixes: Record<number, string>,
    resume?: { fromIndex: number; startBranch: string },
  ) {
    if (opts.busy.value || !opts.repo.value) return;
    // 锁定仓库：多步执行期间用户可能切走（Ctrl+Tab / 关标签都不看 busy）
    const path = opts.repo.value;
    // 刚切仓库时 status 还是 null，这时取起始分支会拿到空串、被当成「游离 HEAD」报错；
    // 先拉一次，让「未知」不要伪装成「没有分支」
    if (!resume && !opts.status.value) await opts.refresh();
    const startBranch = resume?.startBranch ?? opts.status.value?.branch ?? "";
    const fromIndex = resume?.fromIndex ?? 0;
    opts.busy.value = true;
    opts.runningAction.value = "workflow";
    const prev = wfRun.value;
    wfRun.value = {
      wf,
      start: startBranch,
      // 重试时保留已完成的步骤，只把它们之后的重置为 pending
      states:
        resume && prev
          ? prev.states.map((s, i) => (i >= fromIndex ? { state: "pending" as const, note: "" } : s))
          : wf.steps.map(() => ({ state: "pending" as const, note: "" })),
      error: "",
      failIndex: -1,
      repoChanged: false,
      inputs: { ...inputs },
      prefixes: { ...prefixes },
    };
    wfRunOpen.value = true;
    // 循环里一律用这个局部引用，不再读 wfRun.value：那个 ref 会被界面置空（关弹窗），
    // 而循环体在 await 之后还要继续写状态。run 是同一个响应式代理，界面照常更新。
    const run = wfRun.value;
    let ok = true;
    try {
      ok = await runSteps(path, wf, run, inputs, prefixes, startBranch, fromIndex, () =>
        opts.repo.value !== path ? t("workflow.err.repoChanged") : null,
      );
      await opts.refresh();
    } finally {
      opts.busy.value = false;
      opts.runningAction.value = "";
    }
    if (ok) {
      wfRun.value = null;
      wfRunOpen.value = false;
      toast(t("workflow.toast.done"));
    } else if (!wfRunOpen.value) {
      // 执行期间被关掉了，但失败了得让用户看见。把 run 挂回去：它可能已被置空
      wfRun.value = run;
      wfRunOpen.value = true;
    }
  }

  // 关掉进度弹窗：执行中只是把它藏起来（状态继续更新），空闲时才真的清掉
  function closeWfRun() {
    wfRunOpen.value = false;
    if (!opts.busy.value) wfRun.value = null;
  }

  // 从失败的那一步接着跑：前面的 checkout/merge 已经生效，不必重做
  function retryFlow() {
    const r = wfRun.value;
    if (!r || r.failIndex < 0 || opts.busy.value) return;
    void executeFlow(r.wf, r.inputs, r.prefixes, { fromIndex: r.failIndex, startBranch: r.start });
  }

  // path = 流程启动时锁定的仓库：每步都用它，而不是现读 repo.value，
  // 这样中途切了仓库也不会把 git 操作落到别的仓库上。
  // alive()：这一步跑完（可能等了 30s AI）之后，本次执行是否仍有效 —— 单仓库靠它拦切走，
  // 批次里恒 true（批次的仓库列表在启动时固定）。
  async function execStep(
    path: string,
    step: WorkflowStep,
    inputBranch: string,
    inputPrefix: string,
    startBranch: string,
    startNeededLater: boolean,
    alive: () => boolean = () => true,
  ): Promise<StepOutcome> {
    const refName = (r: BranchRef) =>
      r.mode === "fixed" ? (r.name ?? "") : r.mode === "start" ? startBranch : inputBranch;
    /** 问用户要一条提交信息；取消则抛错（步骤失败、流程停住，可重试） */
    async function askWhy(reason: string): Promise<string | null> {
      const manual = await askCommitMessage(reason);
      if (manual === null) throw new Error(t("workflow.err.askCancelled", { reason }));
      return manual.trim();
    }

    // 前端先拦：空分支名会被后端 check_positional 挡成「分支名不能为空」，
    // 前端知道空的原因（游离 HEAD），能说清该怎么办
    const usesStart = step.kind === "switchBack" || ("ref" in step && step.ref?.mode === "start");
    if (usesStart && !startBranch) {
      throw new Error(t("workflow.err.detachedHead"));
    }
    switch (step.kind) {
      case "checkout":
        // 目标不存在 → git 报错中止（要建分支就在流程里放"新建分支"原语）
        await api.checkout(path, refName(step.ref));
        return {};
      case "checkoutRemote": {
        const name = step.name.trim();
        if (!name) throw new Error(t("workflow.err.checkoutRemoteEmpty"));
        // 先 fetch：这个节点的语义是「拿到远程那份」，用旧的 origin/* 引用就失去意义了。
        // fetch 失败 = 网络问题，要单独报出来，别让用户以为分支有问题
        await api.fetchAll(path);
        opts.onFetchSuccess?.(path);
        const note = await api.checkoutRemote(path, name);
        // 后端返回人话（已快进 / 有 N 个未推送提交 / 与远程一致）。
        // 这是**成功**带备注，不是跳过 —— 标成 skip 会让整条流程看起来什么都没做
        return { note };
      }
      case "pull":
        await pullWithDefaultRemote(path);
        return {};
      case "push": {
        // 现读分支名：流程里前面的 checkout 步骤已经切走了，status.value 还停在流程开始时的值，
        // 拿它当参数会让 git_push 的「无上游自动 -u」给一个不相干的分支建立跟踪
        const st = await api.status(path);
        await pushWithDefaultRemote(path, st.branch);
        return {};
      }
      case "merge":
        await api.merge(path, refName(step.ref)); // 冲突 → 报错停留，后续步骤不执行
        return {};
      case "createBranch": {
        // 名字写死时直接用（输入槽已经不生成，inputBranch 是空串）；
        // 否则用确认弹窗里当场填的（可能是手打，也可能是「AI 生成」回填的）+ 当场选的前缀。
        // 拼接走 composeBranchName：与确认框里那行最终分支名预览是同一个函数，
        // 名字已含前缀时也不重复加（完全可能有人把全名粘进来）
        const fixed = step.name?.trim();
        // 写死名字时，步骤里配的 prefix 视为分支名的一部分（describeStep 也这么展示），
        // 所以只在「运行时输入」的分支上补前缀，免得固定名被加两遍前缀
        const name = composeBranchName(fixed ? "" : inputPrefix, fixed || inputBranch);
        if (!name) throw new Error(t("workflow.err.createBranchEmpty"));
        await api.branchCreate(path, name);
        return {};
      }
      case "createMr": {
        if (!opts.openMr) throw new Error(t("workflow.err.mrUnavailable"));
        const dst = step.dst.trim();
        if (!dst) throw new Error(t("workflow.err.mrNoDst"));
        // src 留空 = 当前分支。现读而不是用 status.value：流程里前面的 checkout 已经切走了，
        // 那个 ref 还停在流程开始时的分支上（与 push 步骤同一个坑）
        const src = step.src?.trim() || (await api.status(path)).branch;
        if (!src) throw new Error(t("workflow.err.mrNoSrc"));
        // App 侧构造不出 URL 时会抛错，让这一步如实失败，而不是静默开个首页
        await opts.openMr({ repo: path, src, dst, title: step.title?.trim() || undefined });
        return { note: t("workflow.note.mrOpened", { src, dst }) };
      }
      case "switchBack": {
        // 起始分支可能已经被前面的「删除分支」步骤删掉：那时 checkout 只会甩一句英文
        // pathspec，而且删除已经发生、重试永远停在这一步
        const list = await api.branches(path);
        if (!list.some((b) => !b.remote && b.name === startBranch)) {
          throw new Error(t("workflow.err.startBranchGone", { branch: startBranch }));
        }
        await api.checkout(path, startBranch);
        return {};
      }
      case "deleteBranch": {
        const name = step.name.trim();
        if (!name) throw new Error(t("workflow.err.deleteBranchEmpty"));
        // 用分支列表把名字解析成「规范名」再删：git 的 -D 对大小写不敏感（Windows 上
        // feature/x 能删掉 Feature/X 的同一个 ref 文件），而 status.branch 是原始大小写，
        // 直接字符串比较会漏掉这种情况 —— 删掉当前分支后 HEAD 变 unborn，后续提交直接断历史
        const list = await api.branches(path);
        const local = list.filter((b) => !b.remote);
        const exact = local.find((b) => b.name === name);
        const ci = local.filter((b) => b.name.toLowerCase() === name.toLowerCase());
        const hit = exact ?? (ci.length === 1 ? ci[0] : undefined);
        // 清理步骤是「有就删」的语义：本来就不在 = 目的已达成，跳过而不是卡住整条流程
        if (!hit) return { note: t("workflow.note.branchMissing", { name }), skipped: true };
        const st = await api.status(path);
        if (hit.name === st.branch) {
          throw new Error(t("workflow.err.deleteCurrent", { branch: hit.name }));
        }
        if (hit.name === startBranch && startNeededLater) {
          throw new Error(t("workflow.err.deleteStartNeeded", { branch: hit.name }));
        }
        await api.branchDelete(path, hit.name, true);
        await opts.onBranchDeleted?.(path, hit.name);
        return {};
      }
      case "deleteRemoteBranch": {
        // 远程删除只作用于 origin：push --delete 找不到分支时会直接报错，不会静默成功。
        // 分支名原样传，不剥 origin/ 前缀 —— 远程上真存在名叫 origin/foo 的分支时，
        // 剥掉会把「另一个同名分支」删掉，而 git 自己完全能精确删 origin/foo。
        const name = step.name.trim();
        if (!name) throw new Error(t("workflow.err.deleteRemoteEmpty"));
        // 只接受分支名本身：refs/tags/v1 这类 refspec 会把远程 tag 删掉，:x / +x / foo:bar
        // git 自己会拒，但错误是英文，这里先统一挡掉
        if (/^refs\//.test(name) || name.includes(":") || name.startsWith("+")) {
          throw new Error(t("workflow.err.deleteRemoteRefspec"));
        }
        try {
          await api.pushDelete(path, "origin", name);
        } catch (e) {
          const raw = String(e);
          const missing = /remote ref does not exist|unable to delete/i.test(raw);
          // 旧习惯会把 origin/ 前缀一起填进来：报「远程没有这个分支」时补一句怎么改。
          // 这条提示比「跳过」有用得多——名字写错了却静默跳过，用户会以为删成功了
          if (name.startsWith("origin/") && missing) {
            const plain = name.slice("origin/".length);
            throw new Error(t("workflow.err.originPrefix", { name, plain }));
          }
          // 与本地删除同一语义：远程上本来就没有 = 目的已达成
          if (missing) return { note: t("workflow.note.remoteMissing", { name }), skipped: true };
          throw e;
        }
        return {};
      }
      case "commitPush": {
        if (!(await api.status(path)).files.length) {
          return { note: t("workflow.note.noChanges"), skipped: true };
        }

        // 取提交信息的三种来路，优先级：固定信息 → AI → 手填兜底。
        // AI 这条路上任何一环失败都不直接判死整条流程：前面的 checkout/merge 已经生效，
        // 为「生成不出信息」丢掉整次执行太亏，改成问用户要一句继续。
        let msg = step.msgSource === "fixed" ? (step.message ?? "").trim() : "";

        if (step.msgSource === "ai") {
          const why = aiUnavailableReason();
          if (why) {
            // 压根没得谈（开关关着/没配 Key）：先把话说清楚，不先暂存再去撞墙
            msg = (await askWhy(why)) ?? "";
            await api.stage(path, ["."]);
          } else {
            // 自动全部暂存（git add . 连删除/重命名一起收，免解析 porcelain 路径）
            await api.stage(path, ["."]);
            const diff = await api.diff(path, ["."], true);
            try {
              // 统一规范由提示词固定，不再取近期提交推断风格
              msg = await aiComplete(
                AI_PROMPTS.commitMessage.system(settings.aiCommitLang),
                AI_PROMPTS.commitMessage.user(clipForAI(diff)),
              );
            } catch (e) {
              // 前置检查过了但调用仍失败（网络断、配额耗尽、模型下线）：
              // 文件已经暂存好了，这时让用户手填一句比整次执行作废划算
              msg =
                (await askWhy(
                  t("workflow.err.aiGenerateFailed", { msg: humanize(String(e)).msg }),
                )) ?? "";
            }
          }
        } else {
          await api.stage(path, ["."]);
        }

        // 手填可能等了几分钟，是最容易被切仓库/切分支的窗口：
        // 提交前重新取一次分支，别用工位已经过期的快照往错误的分支上推
        const branchNow = (await api.status(path)).branch;
        if (!alive()) throw new Error(t("workflow.err.repoChanged"));
        if (!msg) throw new Error(t("workflow.err.emptyMessage"));
        await api.commit(path, msg);
        await pushWithDefaultRemote(path, branchNow); // 无上游时用默认远程建立跟踪
        return {};
      }
      default:
        // 加了新的步骤原语却漏了执行分支：这里报出来，不要静默「什么都没做」
        throw new Error(t("workflow.err.unknownStep", { kind: (step as { kind: string }).kind }));
    }
  }

  // ---------- 多仓库批次 ----------

  // 批次状态与单仓库的 wfRun 完全独立：两者不会同时跑（共用 busy 锁），
  // 但共用同一个内核 runSteps。cur 指向「正在跑的仓库」，弹窗用它决定默认展开哪一行
  const wfBatch = ref<{
    wf: Workflow;
    rows: WfBatchRow[];
    inputs: Record<number, string>;
    prefixes: Record<number, string>;
    stopOnFail: boolean;
    cur: number;
    done: boolean;
  } | null>(null);
  const wfBatchOpen = ref(false);

  function rowOf(t: WfBatchTarget): WfBatchRow {
    return {
      path: t.path,
      name: t.name,
      startBranch: null,
      states: [],
      error: "",
      failIndex: -1,
      repoChanged: false,
      state: "pending",
    };
  }

  /** 跑一行；返回是否成功。startBranch 现取（总览里的分支可能已经过时） */
  async function runBatchRow(wf: Workflow, row: WfBatchRow, fromIndex: number, batch: {
    inputs: Record<number, string>;
    prefixes: Record<number, string>;
  }): Promise<boolean> {
    row.state = "running";
    row.error = "";
    row.failIndex = -1;
    if (row.startBranch === null) {
      try {
        row.startBranch = (await api.status(row.path)).branch;
      } catch (e) {
        row.state = "fail";
        row.error = humanize(String(e)).msg;
        return false;
      }
    }
    // 重试时保留已完成的步骤，其余回到 pending
    row.states = wf.steps.map((_, i) =>
      i < fromIndex ? row.states[i] ?? { state: "done" as const, note: "" } : { state: "pending" as const, note: "" },
    );
    try {
      // guard 恒 null：批次启动时就固定了仓库列表，用户切 tab 不该中止它
      const ok = await runSteps(
        row.path,
        wf,
        row,
        batch.inputs,
        batch.prefixes,
        row.startBranch ?? "",
        fromIndex,
        () => null,
      );
      row.state = ok ? "done" : "fail";
      return ok;
    } catch (e) {
      row.state = "fail";
      row.error = humanize(String(e)).msg;
      return false;
    }
  }

  /**
   * 对多个仓库串行执行同一个流程。
   * 为什么串行：共用一套 git 索引锁与同一条网络，并发只会让失败更难归因；
   * 「全部拉取」也是这个做法（App.vue 的 pullAllRepos）。
   */
  async function runFlowBatch(
    wf: Workflow,
    targets: WfBatchTarget[],
    inputs: Record<number, string>,
    prefixes: Record<number, string>,
    stopOnFail: boolean,
  ) {
    if (opts.busy.value || !targets.length) return;
    opts.busy.value = true;
    opts.runningAction.value = "workflow";
    wfBatch.value = {
      wf,
      rows: targets.map(rowOf),
      inputs: { ...inputs },
      prefixes: { ...prefixes },
      stopOnFail,
      cur: -1,
      done: false,
    };
    wfBatchOpen.value = true;
    const batch = wfBatch.value;
    try {
      for (let i = 0; i < batch.rows.length; i++) {
        const row = batch.rows[i]!;
        batch.cur = i;
        const ok = await runBatchRow(wf, row, 0, batch);
        if (!ok && stopOnFail) {
          for (let j = i + 1; j < batch.rows.length; j++) batch.rows[j]!.state = "skipped";
          break;
        }
      }
      // 弹窗可能在跑的时候就被关掉了（长批次很常见），所以结果也给一条 toast
      reportBatch(batch);
    } finally {
      batch.cur = -1;
      batch.done = true;
      opts.busy.value = false;
      opts.runningAction.value = "";
    }
    // 当前仓库的行也刷新一次（批次可能就改了它）
    await afterBatch();
  }

  /**
   * 批次收尾的结果可见性：有失败/跳过就把弹窗重新打开（否则失败原因、失败步骤、
   * 重试入口全在看不见的地方，只剩一条数不出是谁挂了的 toast），并报一条带仓库名的 toast。
   * 首跑、单行重试、继续剩余三个入口都走这里 —— 规则只有一套，入口不同不该有不同待遇。
   */
  function reportBatch(batch: { wf: Workflow; rows: WfBatchRow[] }, kind: "run" | "retry" | "resume" = "run") {
    const done = batch.rows.filter((r) => r.state === "done").length;
    const failRows = batch.rows.filter((r) => r.state === "fail");
    const skipped = batch.rows.filter((r) => r.state === "skipped").length;
    if (!failRows.length && !skipped) {
      // 重试/继续只动了少部分行，不能说成「整批又跑了一遍」
      toast(
        kind === "run"
          ? t("workflow.toast.batchDone", { name: batch.wf.name, count: done })
          : t("workflow.toast.batchRerun", { name: batch.wf.name, count: done }),
      );
      return;
    }
    wfBatchOpen.value = true;
    const names = failRows.map((r) => r.name);
    const bits = [t("workflow.batch.okPart", { count: done })];
    if (failRows.length) {
      const shown =
        names.slice(0, 3).join(t("workflow.sep.list")) +
        (names.length > 3 ? t("workflow.batch.moreNames") : "");
      bits.push(t("workflow.batch.failPart", { count: failRows.length, names: shown }));
    }
    if (skipped) bits.push(t("workflow.batch.notRunPart", { count: skipped }));
    toast(
      t("workflow.toast.batchSummary", {
        name: batch.wf.name,
        summary: bits.join(t("workflow.sep.clause")),
      }),
      "warn",
    );
  }

  // 收尾：刷新当前仓库 + 让总览重取行。失败不该盖掉已经跑完的批次结果
  async function afterBatch() {
    try {
      await opts.refresh();
      await opts.onBatchDone?.();
    } catch {
      /* 收尾失败静默：批次结果已经写在 wfBatch 上了 */
    }
  }

  /** 单个仓库重跑（只重跑它自己，不影响已完成的其它行） */
  async function retryBatchRow(index: number) {
    const batch = wfBatch.value;
    if (!batch || opts.busy.value) return;
    const row = batch.rows[index];
    if (!row || row.state === "pending" || row.state === "running") return;
    opts.busy.value = true;
    opts.runningAction.value = "workflow";
    batch.done = false;
    batch.cur = index;
    try {
      // 从头重跑，但起始分支沿用首轮记录：失败点可能已在切分支之后，
      // 这时现取会记成「失败现场所在的分支」，$起始分支与「切回起始分支」都会指错
      await runBatchRow(batch.wf, row, 0, batch);
    } finally {
      batch.cur = -1;
      batch.done = true;
      opts.busy.value = false;
      opts.runningAction.value = "";
    }
    reportBatch(batch);
    await afterBatch();
  }

  /** 把「失败即停」跳过的仓库接着跑完；说好顺序跑，所以一次一个 */
  async function resumeBatchSkipped() {
    const batch = wfBatch.value;
    if (!batch || opts.busy.value) return;
    const rest = batch.rows.filter((r) => r.state === "skipped");
    if (!rest.length) return;
    opts.busy.value = true;
    opts.runningAction.value = "workflow";
    batch.done = false;
    try {
      for (const row of rest) {
        batch.cur = batch.rows.indexOf(row);
        const ok = await runBatchRow(batch.wf, row, 0, batch);
        // 剩下仍是 skipped 的行保持原样，按钮会再出现一次
        if (!ok && batch.stopOnFail) break;
      }
    } finally {
      batch.cur = -1;
      batch.done = true;
      opts.busy.value = false;
      opts.runningAction.value = "";
    }
    reportBatch(batch, "resume");
    await afterBatch();
  }

  // 关弹窗：执行中只是隐藏（状态留在 wfBatch 里继续更新），跑完才真正清空
  function closeWfBatch() {
    wfBatchOpen.value = false;
    if (!opts.busy.value) wfBatch.value = null;
  }

  return {
    wfConfirm,
    wfInputs,
    wfPrefixes,
    wfStopOnFail,
    runFlowForRepos,
    wfRun,
    wfRunOpen,
    runFlow,
    flowInputsReady,
    slotPlaceholder,
    confirmFlow,
    closeWfRun,
    retryFlow,
    wfBatch,
    wfBatchOpen,
    runFlowBatch,
    retryBatchRow,
    resumeBatchSkipped,
    closeWfBatch,
    // AI 失败兜底：执行流就地停下等用户填一句提交信息
    wfAsk,
    answerAsk,
  };
}
