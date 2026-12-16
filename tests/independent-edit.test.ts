import { test } from "node:test";
import assert from "node:assert/strict";
import { editIndependentChunks } from "../src/source-project/independent-edit.js";
import { independentResult } from "../src/source-project/independent.js";
import { repairChunks } from "../src/source-project/independent-repair.js";
import type { Revision } from "../src/source-project/service.js";
function fixture() {
  return {
    ...independentResult({
      html:
        "<html><head><style>/*" +
        "padding".repeat(10000) +
        '*/</style></head><body><h1>列表</h1><aside id="remove">删除的提示</aside></body></html>',
      entities: [],
      scenarios: Array.from({ length: 30 }, (_, i) => ({
        name: `数据${i}`,
        purpose: "data",
        steps: [{ action: "expect-text", selector: "h1", value: "列表" }],
      })),
    }),
    pageId: "p",
  } as Revision;
}
test("large page with 30 scenarios edits bounded chunks and preserves unrelated code and tests", async () => {
  const rev = fixture(),
    original = structuredClone(rev);
  const chunk = repairChunks(rev.independent!.html).find((c) =>
    c.text.includes('id="remove"'),
  )!;
  let calls = 0;
  const next = await editIndependentChunks(
    rev,
    "按附图删除提示",
    undefined,
    async (prompt, execution) => {
      calls++;
      assert(prompt.length < 20000);
      assert(!prompt.includes("padding".repeat(10000)));
      if (!execution) return { chunks: [chunk.id] };
      return {
        patches: [
          {
            before: chunk.text.match(/<aside[^>]+>删除的提示<\/aside>/)![0],
            after: "",
          },
        ],
      };
    },
  );
  assert.equal(calls, 2);
  assert(!next.independent!.html.includes('id="remove"'));
  assert(next.independent!.html.includes("padding".repeat(10000)));
  assert.deepEqual(next.scenarios, rev.scenarios);
  assert.deepEqual(rev, original);
});
test("invalid patch retries stay local; no partial mutation is saved on failure", async () => {
  const rev = fixture(),
    original = structuredClone(rev);
  let calls = 0;
  await assert.rejects(
    editIndependentChunks(
      rev,
      "删除提示",
      undefined,
      async (_prompt, execution) => {
        if (!execution) return { chunks: [0] };
        calls++;
        return { patches: [{ before: "absent", after: "" }] };
      },
    ),
    /不唯一|不在/,
  );
  assert.equal(calls, 3);
  assert.deepEqual(rev, original);
});
test("edit test changes require reasons and preserve unspecified scenarios", async () => {
  const rev = fixture();
  const next = await editIndependentChunks(
    rev,
    "删除已取消的功能测试",
    undefined,
    async (_prompt, execution) =>
      execution
        ? {
            patches: [],
            testChanges: [
              { name: "数据0", reason: "对应用户取消的功能", scenario: null },
            ],
          }
        : { chunks: [0] },
  );
  assert.equal(next.scenarios!.length, 29);
  assert.deepEqual(next.scenarios, rev.scenarios!.slice(1));
});
