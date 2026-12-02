import { test } from "node:test";
import assert from "node:assert/strict";
import { pendingPageReview } from "../src/prototypes/page-gate.js";
import type { DiscoveryRun } from "../src/contracts/discovery.js";
import type { PrototypeVersion } from "../src/contracts/workbench.js";
test("next page requires latest descendant approval; current page remains editable", () => {
  const run = {
    pageTasks: [
      { id: "a", captureId: "capture-a", versionId: "a", title: "A" },
      { id: "b", captureId: "capture-b" },
    ],
  } as DiscoveryRun;
  const root = {
    id: "a",
    baselineId: null,
    approved: false,
  } as PrototypeVersion;
  assert.equal(pendingPageReview(run, [root], "capture-b")?.id, "a");
  assert.equal(pendingPageReview(run, [root], "capture-a"), undefined);
  root.approved = true;
  assert.equal(pendingPageReview(run, [root], "capture-b"), undefined);
  const edit = {
    id: "edit",
    baselineId: "a",
    approved: false,
  } as PrototypeVersion;
  assert.equal(pendingPageReview(run, [edit, root], "capture-b")?.id, "a");
  edit.approved = true;
  assert.equal(pendingPageReview(run, [edit, root], "capture-b"), undefined);
});
