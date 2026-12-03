import { existsSync, readFileSync } from "node:fs";
import { atomicWrite, projectPath } from "../projects/storage.js";
import type { VersionWorkflowState } from "../contracts/version-workflow.js";
export function readWorkflow(workspace: string): VersionWorkflowState {
  const path = projectPath(workspace, "source-project/workflow.json");
  return existsSync(path)
    ? JSON.parse(readFileSync(path, "utf8"))
    : { phase: "understand", datasets: {}, notes: [] };
}
export function saveWorkflow(workspace: string, state: VersionWorkflowState) {
  atomicWrite(
    projectPath(workspace, "source-project/workflow.json"),
    JSON.stringify(state, null, 2),
  );
}
export function requirePhase(
  workspace: string,
  allowed: VersionWorkflowState["phase"][],
) {
  if (!allowed.includes(readWorkflow(workspace).phase))
    throw new Error(
      "当前阶段不允许修改现状源码，请在正式迭代副本中调整，或创建新版本重新导入。",
    );
}
