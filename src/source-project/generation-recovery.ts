import type { ModelWorkRecord } from "../contracts/models.js";
import type { ClarificationRecord } from "../contracts/clarification.js";
/** Recovery is limited to a completed, unredacted reply belonging to this unchanged failed task. */
export function recoverGeneration(
  records: ModelWorkRecord[],
  confirmations: ClarificationRecord[],
  target: {
    pageId: string;
    snapshotId: string;
    fingerprint: string;
    startedAt: string;
  },
) {
  const confirmed = confirmations.some(
    (r) =>
      r.status === "failed" &&
      r.operation.kind === "source" &&
      r.operation.action === "generate" &&
      r.operation.pageId === target.pageId &&
      r.operation.snapshotId === target.snapshotId &&
      r.operation.fingerprint === target.fingerprint &&
      r.updatedAt >= target.startedAt,
  );
  if (!confirmed) return undefined;
  const matches = records
    .filter(
      (r) =>
        r.status === "completed" &&
        !r.inputTruncated &&
        !r.outputTruncated &&
        r.startedAt >= target.startedAt &&
        r.input.startsWith("PRODUCK_INDEPENDENT_PAGE\n") &&
        !/\[(?:凭证已隐藏|已隐藏)\]/.test(r.output),
    )
    .filter((r) => {
      try {
        return (
          JSON.parse(r.input.match(/当前页：(\{[^\n]+\})/u)?.[1] || "null")
            ?.id === target.pageId
        );
      } catch {
        return false;
      }
    });
  if (matches.length !== 1) return undefined;
  const text = matches[0].output;
  try {
    const parsed = JSON.parse(
      text
        .trim()
        .replace(/^```(?:json)?\s*/, "")
        .replace(/\s*```$/, ""),
    );
    return typeof parsed.html === "string" && /<\/html\s*>/i.test(parsed.html)
      ? text
      : undefined;
  } catch {
    return undefined;
  }
}
