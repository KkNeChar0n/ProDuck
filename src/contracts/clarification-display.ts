import type { ClarificationRecord } from "./clarification.js";
/** One actionable card per page workflow; older failures remain readable, never erased. */
export function clarificationDisplay(
  records: ClarificationRecord[],
  activeSource?: { snapshotId?: string; pageId?: string; state: string },
) {
  const latest = new Map<string, string>();
  const key = (r: ClarificationRecord) =>
    r.operation.kind === "source"
      ? `${r.operation.snapshotId}:${r.operation.pageId ?? "module"}:${r.operation.action === "understand" ? "understand" : "drawing"}`
      : r.id;
  for (const r of [...records].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  ))
    if (!latest.has(key(r))) latest.set(key(r), r.id);
  const current = records.filter(
    (r) =>
      ["pending", "failed", "answered"].includes(r.status) &&
      latest.get(key(r)) === r.id &&
      !(
        r.operation.kind === "source" &&
        r.status === "failed" &&
        activeSource?.snapshotId === r.operation.snapshotId &&
        activeSource?.pageId === r.operation.pageId &&
        ["failed", "cancelled", "running", "succeeded"].includes(
          activeSource.state,
        )
      ),
  );
  const historical = records.filter(
    (r) => !current.includes(r) && (r.history.length || r.error),
  );
  return { current, historical };
}
