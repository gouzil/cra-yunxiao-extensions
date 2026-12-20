export interface LabelStyle {
  label: string;
  tone: "neutral" | "ok" | "warn" | "danger" | "info";
}

const NEUTRAL: LabelStyle = { label: "未知", tone: "neutral" };

/** MR 状态显示：未知枚举安全显示原始值。 */
export function mrStateLabel(state: string, workInProgress: boolean): LabelStyle {
  if (workInProgress || state === "DRAFT") return { label: "草稿", tone: "neutral" };
  switch (state) {
    case "UNDER_REVIEW":
      return { label: "评审中", tone: "info" };
    case "TO_BE_MERGED":
      return { label: "待合并", tone: "ok" };
    case "MERGED":
      return { label: "已合并", tone: "ok" };
    case "CLOSED":
      return { label: "已关闭", tone: "neutral" };
    default:
      return { label: state || "未知", tone: "neutral" };
  }
}

/** CI 检查状态显示。 */
export function ciStateLabel(state: string): LabelStyle {
  switch (state) {
    case "PASS":
      return { label: "通过", tone: "ok" };
    case "FAIL":
      return { label: "失败", tone: "danger" };
    case "RUNNING":
    case "IN_PROGRESS":
      return { label: "运行中", tone: "info" };
    case "PENDING":
    case "WAIT":
      return { label: "等待中", tone: "warn" };
    case "CANCELED":
    case "CANCELLED":
      return { label: "已取消", tone: "neutral" };
    case "SKIP":
    case "SKIPPED":
      return { label: "跳过", tone: "neutral" };
    case "ERROR":
      return { label: "错误", tone: "danger" };
    case "TIMEOUT":
      return { label: "超时", tone: "warn" };
    case "":
      return { label: "无状态", tone: "neutral" };
    default:
      return { label: state, tone: "neutral" };
  }
}

/** Flow 运行状态显示。 */
export function runStatusLabel(status: string): LabelStyle {
  switch (status) {
    case "SUCCESS":
      return { label: "成功", tone: "ok" };
    case "FAIL":
    case "FAILED":
      return { label: "失败", tone: "danger" };
    case "RUNNING":
      return { label: "运行中", tone: "info" };
    case "CANCELED":
    case "CANCELLED":
      return { label: "已取消", tone: "neutral" };
    case "WAIT":
    case "WAITING":
      return { label: "等待中", tone: "warn" };
    case "SKIP":
    case "SKIPPED":
      return { label: "跳过", tone: "neutral" };
    case "ERROR":
      return { label: "错误", tone: "danger" };
    case "PAUSED":
      return { label: "已暂停", tone: "warn" };
    case "":
      return { label: "无状态", tone: "neutral" };
    default:
      return { label: status, tone: "neutral" };
  }
}

export { NEUTRAL };
