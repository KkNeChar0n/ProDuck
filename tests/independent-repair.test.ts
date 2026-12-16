import { test } from "node:test";
import assert from "node:assert/strict";
import {
  repairIndependent,
  repairChunks,
  patchChunk,
} from "../src/source-project/independent-repair.js";
import { independentResult } from "../src/source-project/independent.js";
import type { Revision } from "../src/source-project/service.js";
import type { PrototypeValidation } from "../src/contracts/prototype-validation.js";
const base = () =>
  ({
    ...independentResult({
      html:
        "<html><head><style>" +
        "/* large style */".repeat(1400) +
        '</style></head><body><h1>列表</h1><button id="edit">编辑</button><div id="result">旧值</div><script>document.querySelector("#edit").onclick=()=>document.querySelector("#result").textContent="新值";</script></body></html>',
      entities: [],
      scenarios: Array.from({ length: 10 }, (_, i) => ({
        name: `数据${i}`,
        purpose: "data",
        steps: [{ action: "expect-text", selector: "h1", value: "列表" }],
      })),
    }),
    snapshot: { pages: [] },
    pageId: "p",
    overrides: {},
    elements: {},
    files: [],
  }) as unknown as Revision;
const report = (errors: string[]) =>
  ({
    status: "failed",
    runtimeVersion: "fixture",
    checkedAt: "now",
    steps: [],
    errors,
    repairs: 0,
    coverage: "fixture",
  }) as PrototypeValidation;
test("missing test repairs only scenarios, keeps large HTML and data byte-for-byte and adds beyond ten tests", async () => {
  const rev = base();
  let calls = 0;
  const next = await repairIndependent(
    rev,
    report(["自检用例未覆盖主要入口：编辑"]),
    async (prompt) => {
      calls++;
      assert(prompt.startsWith("PRODUCK_INDEPENDENT_REPAIR_TESTS"));
      assert(prompt.length < 20000);
      assert(!prompt.includes("large style"));
      return {
        scenarios: [
          {
            name: "编辑后结果",
            purpose: "flow",
            steps: [
              { action: "click", selector: "#edit" },
              { action: "expect-text", selector: "#result", value: "新值" },
            ],
          },
        ],
      };
    },
  );
  assert.equal(calls, 1);
  assert.equal(next.independent!.html, rev.independent!.html);
  assert.equal(next.mocks, rev.mocks);
  assert.equal(next.scenarios!.length, 11);
  assert.deepEqual(next.scenarios!.slice(0, 10), rev.scenarios);
});
test("runtime repair selects a script chunk and applies an exact local patch without dropping tests", async () => {
  const rev = base(),
    chunk = repairChunks(rev.independent!.html).find((c) =>
      c.text.startsWith("<script"),
    )!;
  let calls = 0;
  const next = await repairIndependent(
    rev,
    report(["编辑结果错误"]),
    async (prompt) => {
      calls++;
      assert(prompt.length < 30000);
      return prompt.startsWith("PRODUCK_INDEPENDENT_REPAIR_PLAN")
        ? { chunks: [chunk.id] }
        : {
            patches: [
              { before: 'textContent="新值"', after: 'textContent="修复值"' },
            ],
          };
    },
  );
  assert.equal(calls, 2);
  assert.match(next.independent!.html, /修复值/);
  assert.deepEqual(next.scenarios, rev.scenarios);
  assert.throws(
    () => patchChunk("a a", [{ before: "a", after: "b" }]),
    /不唯一/,
  );
  await assert.rejects(
    repairIndependent(rev, report(["错误"]), async () => ({ chunks: [999] })),
    /有效片段/,
  );
});

test("patch formatting errors are corrected internally before giving up", async () => {
  const rev = base();
  const chunk = repairChunks(rev.independent!.html).find((c) =>
    c.text.startsWith("<script"),
  )!;
  let patches = 0;
  const repaired = await repairIndependent(
    rev,
    report(["编辑结果错误"]),
    async (prompt) => {
      if (prompt.startsWith("PRODUCK_INDEPENDENT_REPAIR_PLAN"))
        return { chunks: [chunk.id] };
      patches++;
      if (patches === 1) return { patches: "wrong shape" };
      assert.match(prompt, /上一回复未应用/);
      return {
        patches: [
          { before: 'textContent="新值"', after: 'textContent="修复值"' },
        ],
      };
    },
  );
  assert.equal(patches, 2);
  assert.match(repaired.independent!.html, /修复值/);
  assert.deepEqual(repaired.scenarios, rev.scenarios);
});
