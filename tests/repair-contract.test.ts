import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizePatch,
  mergeScenarioRepairs,
  technicalPrompt,
} from "../src/source-project/repair-contract.js";
import { parseScenarios } from "../src/contracts/prototype-scenarios.js";
test("accept explicit patch aliases without accepting conflicting instructions", () => {
  assert.deepEqual(
    normalizePatch({ file: "src/Page.vue", find: "old", replace: "new" }),
    { path: "src/Page.vue", before: "old", after: "new" },
  );
  assert.throws(
    () => normalizePatch({ path: "a", file: "b", before: "x", after: "y" }),
    /冲突/,
  );
});
test("selector repair keeps business assertions and cannot drop existing scenarios", () => {
  const original = parseScenarios([
    {
      name: "data",
      purpose: "data",
      steps: [{ action: "expect-count", selector: ".rows", min: 3 }],
    },
    {
      name: "validation",
      purpose: "validation",
      steps: [
        { action: "click", selector: "#save" },
        { action: "expect-text", selector: ".bad", value: "必填" },
      ],
    },
  ]);
  const correction = {
    ...original[1],
    steps: original[1].steps.map((s) =>
      s.selector === ".bad" ? { ...s, selector: ".toast" } : s,
    ),
  };
  assert.equal(
    mergeScenarioRepairs(original, [correction])[1].steps[1].selector,
    ".toast",
  );
  assert.equal(mergeScenarioRepairs(original, []).length, 2);
  assert.throws(
    () =>
      mergeScenarioRepairs(original, [
        {
          ...original[0],
          steps: [{ action: "expect-count", selector: ".rows", min: 1 }],
        },
      ]),
    /不能改变/,
  );
});
test("technical context stays below model-service limit and declares omitted source", () => {
  const text = technicalPrompt("PRODUCK_SELF_REPAIR\n" + "x".repeat(90000));
  assert(text.length < 50000);
  assert(text.startsWith("PRODUCK_SELF_REPAIR"));
  assert.match(text, /不得假定或修改/);
});
