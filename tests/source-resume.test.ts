import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { SourceProjectService } from "../src/source-project/service.js";

test("capturing browser evidence preserves task identity and accepts matching legacy answers", () => {
  let state: any = {
    snapshot: { id: "snapshot", files: [], pages: [] },
    candidates: {},
    memory: "approved product rules",
    references: {},
    task: {
      pageId: "page",
      action: "understand",
      startedAt: "2026-12-18T09:46:39.204Z",
    },
  };
  const service = Object.create(SourceProjectService.prototype);
  service.state = () => state;
  const original = service.fingerprint("fixture");
  const legacy = createHash("sha256")
    .update(
      JSON.stringify({
        snapshot: state.snapshot,
        candidates: state.candidates,
        memory: state.memory,
        approvedMemoryHash: undefined,
        knowledge: undefined,
        references: {},
      }),
    )
    .digest("hex");
  const op = {
    kind: "source",
    action: "understand",
    snapshotId: "snapshot",
    pageId: "page",
    fingerprint: legacy,
  };
  state.references.page = { capturedAt: "2026-12-18T09:46:45.221Z" };
  assert.equal(service.fingerprint("fixture"), original);
  assert(service.matchesOperation("fixture", op));
  state.memory = "user changed requirements";
  assert(!service.matchesOperation("fixture", op));
  state.memory = "approved product rules";
  state.snapshot.id = "replacement-source";
  assert(!service.matchesOperation("fixture", op));
  state.snapshot.id = "snapshot";
  state.references.page.capturedAt = "2026-12-18T08:00:00.000Z";
  assert(!service.matchesOperation("fixture", op));
});
