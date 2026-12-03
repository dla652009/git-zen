// M12 最小工作流引擎的数据层：固定原语 + 顺序执行 + 出错即停。
// 刻意不做条件/循环/变量赋值——那是一键流与自动化平台的分界线（见 docs/archive/TASKS.md「明确不做」）。
// 执行器在 App.vue（依赖 api/status/AI），本文件只放可独立自检的纯逻辑。

import { t, type MessageKey } from "./i18n/index.ts";

// 分支引用：固定名 / $起始分支（进入工作流时记录的当前分支）/ 运行时输入（确认阶段填写）
export type BranchRefMode = "fixed" | "start" | "ask";
export interface BranchRef {
  mode: BranchRefMode;
  name?: string; // 仅 mode === "fixed" 需要
  /** 仅 mode === "ask"：填给用户看的说明，用作输入框的标签与占位符 */
  label?: string;
}

// 步骤原语（全部复用现有 git 命令，零新增 Rust）
export type WorkflowStep =
  | { kind: "checkout"; ref: BranchRef }
  // 从 origin 检出分支（名字写死）。与 checkout 的区别：checkout 只管「切到这个名字」，
  // 本地已有同名分支时只切换、不保证是最新；这个节点保证「拿到远程那份」：
  // 先 fetch，本地没有就建跟踪分支，本地已落后则快进（有本地新提交就只切换，不丢东西）。
  | { kind: "checkoutRemote"; name: string }
  | { kind: "pull" }
  // 有未提交改动时自动全部暂存再提交推送；工作区干净时跳过。
  // AI 生成信息失败 = 步骤失败中止（可重跑）
  | { kind: "commitPush"; msgSource: "ai" | "fixed"; message?: string }
  | { kind: "push" } // 推送当前分支（发布类流程在 merge 之后需要独立推送）
  | { kind: "merge"; ref: BranchRef } // 合并目标到当前分支；冲突即失败停留
  // 分支名可以写死（建发版、环境类固定名字的分支），也可以运行时输入。
  // 写死时不再弹输入框 —— 每次跑都要手打同一个名字纯属浪费。
  | { kind: "createBranch"; prefix?: string; name?: string }
  // 清理类原语：名字在编辑流程时写死（「跑完删掉 feature/xxx」是固定意图），强制 -D。
  // 目标不存在时**跳过**而不是失败：清理步骤常常是「有就删」的意图，
  // 第一次跑已经删掉了、重跑或换个仓库再跑时不该卡住整条流程。
  // 这条语义写死，不做成配置 —— 一个「有就删」的清理动作没有「不存在就报错」的合理场景。
  | { kind: "deleteBranch"; name: string }
  // 远程删除固定走 origin：多远程的仓库极少见，需要时先手动 fetch 确认
  | { kind: "deleteRemoteBranch"; name: string }
  // 打开新建 MR 页（预填源/目标分支，可选预填标题）。
  // 注意这不是「创建」：平台创建 MR 要走 API + token 授权，本应用只用系统 git 凭据，
  // 拿不到 API token。所以这一步把预填好的页面打开，最后一步的「Create」由用户点。
  // src 留空 = 用当前分支（流程里前面的 checkout 已经切过去了）。
  | { kind: "createMr"; dst: string; src?: string; title?: string }
  | { kind: "switchBack" };

export interface Workflow {
  id: string;
  name: string;
  steps: WorkflowStep[];
  /** 钉在工具栏上：常用流程不必每次展开下拉（最多 3 个，见 App.vue 的 pinnedFlows） */
  pinned?: boolean;
}

export function newFlowId(): string {
  return `wf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

// 步骤的人话描述（确认框 / 进度 / 管理弹窗共用）；startBranch 提供时展示实际分支名
export function describeStep(s: WorkflowStep, startBranch?: string): string {
  const refLabel = (r: BranchRef) =>
    r.mode === "fixed"
      ? r.name || t("workflow.step.branchEmpty")
      : r.mode === "start"
        ? startBranch
          ? t("workflow.ref.startWith", { branch: startBranch })
          : t("workflow.ref.start")
        : r.label?.trim() || t("workflow.ref.runtime");
  switch (s.kind) {
    case "checkout":
      return t("workflow.step.checkout", { ref: refLabel(s.ref) });
    case "checkoutRemote":
      return t("workflow.step.checkoutRemote", {
        name: s.name.trim() ? `origin/${s.name.trim()}` : t("workflow.step.branchEmpty"),
      });
    case "pull":
      return t("workflow.step.pull");
    case "push":
      return t("workflow.step.push");
    case "merge":
      return t("workflow.step.merge", { ref: refLabel(s.ref) });
    case "createBranch": {
      const fixed = s.name?.trim();
      if (fixed) {
        return t("workflow.step.createBranchFixed", {
          name: s.prefix?.trim() ? s.prefix.trim() + fixed : fixed,
        });
      }
      return s.prefix
        ? t("workflow.step.createBranchDynamicPrefix", { prefix: s.prefix })
        : t("workflow.step.createBranchDynamic");
    }
    case "switchBack":
      return startBranch
        ? t("workflow.step.switchBackWith", { branch: startBranch })
        : t("workflow.step.switchBack");
    // 「不存在则跳过」写在这里：确认弹窗是用户唯一一次通读整套动作的机会，
    // 让他提前知道「这条不会因为分支已删而失败」
    case "deleteBranch":
      return t("workflow.step.deleteBranch", {
        name: s.name.trim() || t("workflow.step.branchEmpty"),
      });
    case "deleteRemoteBranch": {
      const name = s.name.trim();
      // 名字已带 origin/ 就原样显示：拼两遍会写成 origin/origin/foo，看着像删错了对象
      const full = name.startsWith("origin/") ? name : `origin/${name}`;
      return t("workflow.step.deleteRemoteBranch", {
        name: name ? full : t("workflow.step.branchEmpty"),
      });
    }
    case "createMr": {
      const dst = s.dst.trim();
      const src = s.src?.trim();
      const from = src ? src : t("workflow.step.createMrCurrent");
      return t("workflow.step.createMr", {
        from,
        dst: dst || t("workflow.step.createMrNoDst"),
      });
    }
    case "commitPush":
      return s.msgSource === "ai"
        ? t("workflow.step.commitPushAi")
        : t("workflow.step.commitPushFixed", {
            message: s.message || t("workflow.step.messageEmpty"),
          });
  }
}

// 运行时输入的槽位：每个需要输入的步骤一个，按步骤下标定位。
// 早期版本只有一个共享输入值，于是「切到 X 分支 → 合并 Y 分支」这种流程配不出来
// （两个 ask 引用只能填同一个名字），只能把其中一个改成写死的分支名。
export interface InputSlot {
  /** 步骤下标，执行时用它把填的值取回来 */
  index: number;
  /** 输入框的短标签 */
  label: string;
  placeholder: string;
  /**
   * 仅「新建分支」步骤：这一槽填的是分支名，界面上要给它配一个前缀下拉。
   * 存的是管理里为该步骤配置的前缀，作为下拉的初始选中项；候选列表由界面层从
   * 「个性化 → 分支前缀」取 —— 那是设置，纯逻辑层不该 import。
   */
  branch?: { prefix: string };
}

export function flowInputSlots(wf: Workflow): InputSlot[] {
  const slots: InputSlot[] = [];
  wf.steps.forEach((s, index) => {
    const at = t("workflow.slot.stepIndex", { n: index + 1 });
    if (s.kind === "createBranch") {
      // 名字写死就不再占输入槽：确认弹窗里少一个空白输入框，
      // 也避免用户以为「这里能改名字」—— 改名字要去编辑流程
      if (s.name?.trim()) return;
      const prefix = s.prefix?.trim() ?? "";
      slots.push({
        index,
        label: t("workflow.slot.branchName", { step: at }),
        placeholder: t("workflow.slot.branchPlaceholder", { prefix }),
        branch: { prefix },
      });
    } else if ((s.kind === "checkout" || s.kind === "merge") && s.ref.mode === "ask") {
      slots.push({
        index,
        label: t(s.kind === "checkout" ? "workflow.slot.checkout" : "workflow.slot.merge", {
          step: at,
        }),
        placeholder: s.ref.label?.trim() || t("workflow.slot.defaultBranchPlaceholder"),
      });
    }
  });
  return slots;
}

// 是否需要运行时输入
export function flowNeedsInput(wf: Workflow): boolean {
  return flowInputSlots(wf).length > 0;
}

/**
 * 「新建分支」槽在确认弹窗里的初始前缀。
 * 步骤里配的优先于设置里的第一个 —— 步骤是**这一步**的意图，设置是全局偏好。
 * 都没有就是「无前缀」。抽出来是为了把这条优先级钉住：顺序反了会悄悄换掉建出来的分支名。
 */
export function defaultBranchPrefix(stepPrefix: string, configured: string[]): string {
  return stepPrefix || configured[0] || "";
}

// 首次启动种子模板（深拷贝：用户编辑不能改到种子常量）
// 名字存键而不是文案：seedWorkflows() 按「首次启动时」的语言落盘，之后就是用户数据
const SEEDS: { id: string; nameKey: MessageKey; steps: WorkflowStep[] }[] = [
  {
    id: "seed-new-branch",
    nameKey: "workflow.seed.newBranch",
    steps: [
      { kind: "checkout", ref: { mode: "fixed", name: "master" } },
      { kind: "pull" },
      { kind: "createBranch" },
    ],
  },
  {
    id: "seed-release-dev",
    nameKey: "workflow.seed.releaseDev",
    steps: [
      { kind: "commitPush", msgSource: "ai" },
      { kind: "checkout", ref: { mode: "fixed", name: "release/dev" } },
      { kind: "merge", ref: { mode: "start" } },
      { kind: "push" },
      { kind: "switchBack" },
    ],
  },
];

export function seedWorkflows(): Workflow[] {
  return SEEDS.map((s) => ({
    id: s.id,
    name: t(s.nameKey),
    steps: JSON.parse(JSON.stringify(s.steps)) as WorkflowStep[],
  }));
}
