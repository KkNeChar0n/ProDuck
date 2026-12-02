import type { DiscoveryRun } from "../contracts/discovery.js";
import type { PrototypeVersion } from "../contracts/workbench.js";
import { latestDescendant } from "./lineage.js";
/** Approval always belongs to the newest candidate, never an older ancestor. */
export function pendingPageReview(
  run: DiscoveryRun,
  versions: PrototypeVersion[],
  captureId?: string,
) {
  return (run.pageTasks ?? []).find((task) => {
    if (!task.versionId || task.captureId === captureId) return false;
    const latest = latestDescendant(versions, task.versionId);
    return !versions.find((v) => v.id === latest)?.approved;
  });
}
