import type { CloudHttpClient } from "./httpClient";
import type { FlowRunSummary, PipelineBinding } from "../shared/types";

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}
function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

export function parsePipelineList(raw: unknown): PipelineBinding[] {
  if (!Array.isArray(raw)) return [];
  const out: PipelineBinding[] = [];
  for (const item of raw) {
    const r = asRecord(item);
    if (!r) continue;
    const pipelineId = num(r.pipelineId);
    const name = str(r.pipelineName);
    if (pipelineId === null || !name) continue;
    out.push({ pipelineId, pipelineName: name });
  }
  return out;
}

/**
 * 最近一次运行：404 视为“无运行记录”，与真实错误区分；
 * 状态未知枚举原样保留，由 UI 安全显示。
 */
export async function fetchLatestPipelineRun(
  client: CloudHttpClient,
  orgId: string,
  pipelineId: number,
): Promise<{ run: FlowRunSummary | null; hasRunRecord: boolean }> {
  try {
    const { data } = await client.getOne<unknown>({
      op: "flow.latestRun",
      path:
        "/flow/organizations/" +
        encodeURIComponent(orgId) +
        "/pipelines/" +
        pipelineId +
        "/runs/latestPipelineRun",
    });
    const r = asRecord(data);
    if (!r) return { run: null, hasRunRecord: false };
    const runId = num(r.pipelineRunId);
    if (runId === null) return { run: null, hasRunRecord: true };
    const stages: { name: string; status: string }[] = [];
    if (Array.isArray(r.stages)) {
      for (const s of r.stages) {
        const sr = asRecord(s);
        if (!sr) continue;
        const si = asRecord(sr.stageInfo);
        const name = str(sr.name) ?? str(si?.name) ?? "";
        const status = str(si?.status) ?? str(sr.status) ?? "";
        if (name) stages.push({ name, status });
      }
    }
    return {
      hasRunRecord: true,
      run: {
        pipelineId,
        pipelineRunId: runId,
        status: str(r.status) ?? "UNKNOWN",
        createTimeMs: num(r.createTime),
        updateTimeMs: num(r.updateTime),
        webUrl: "https://flow.aliyun.com/pipelines/" + pipelineId + "/builds/" + runId,
        stages,
        triggerLabel: null,
      },
    };
  } catch (e) {
    if (e instanceof Error && "code" in e && (e as { code: string }).code === "NOT_FOUND") {
      return { run: null, hasRunRecord: false };
    }
    throw e;
  }
}
