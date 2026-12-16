import { test } from "node:test";
import assert from "node:assert/strict";
import {
  generateFromFoundation,
  foundationRegions,
} from "../src/source-project/foundation-generator.js";
const shell = {
  html: '<!doctype html><html><head><style>.original{color:rgb(1,2,3);display:grid}</style></head><body data-pf="n1"><main data-pf="n2" class="original"><h1 data-pf="n3">客户</h1><button data-pf="n4">新增</button><p data-pf="n5">占位</p></main></body></html>',
  nodes: 5,
  viewport: { width: 1440, height: 900 },
  notes: [],
};
const origin = { kind: "browser" as const, nodes: 5, notes: [] };
test("foundation generation preserves original stylesheet and untouched structure, never sends CSS or requests full HTML", async () => {
  const prompts: string[] = [];
  const result = await generateFromFoundation(
    shell,
    origin,
    "已确认需求",
    async (p) => {
      prompts.push(p);
      if (p.startsWith("PRODUCK_INDEPENDENT_REUSE_PLAN"))
        return { regions: ["n2"] };
      if (p.startsWith("PRODUCK_INDEPENDENT_REUSE_PATCH"))
        return {
          patches: [{ before: ">占位</p>", after: ">示例</p>" }],
          bindings: "新增按钮[data-pf=n4]",
        };
      return {
        script:
          "document.querySelector('button').addEventListener('click',()=>{document.querySelector('p').textContent='新记录'})",
        entities: [],
        scenarios: [
          {
            name: "展示",
            purpose: "data",
            steps: [{ action: "expect-text", selector: "h1", value: "客户" }],
          },
        ],
      };
    },
    () => {},
  );
  assert.match(
    result.independent.html,
    /\.original\{color:rgb\(1,2,3\);display:grid\}/,
  );
  assert.match(result.independent.html, /data-pf="n3"[^>]*>客户/);
  assert.match(result.independent.html, />示例<\/p>/);
  assert.equal(result.independent.foundation?.kind, "browser");
  assert(prompts.every((p) => !p.includes("rgb(1,2,3)")));
  assert.equal(prompts.length, 3);
});
test("invalid patches and attempts to replace full page are rejected rather than falling back to redraw", async () => {
  await assert.rejects(
    generateFromFoundation(
      shell,
      origin,
      "",
      async (p) =>
        p.includes("REUSE_PLAN")
          ? { regions: ["n2"] }
          : { patches: [{ before: "not present", after: "x" }] },
      () => {},
    ),
    /不唯一|不在/,
  );
  await assert.rejects(
    generateFromFoundation(
      shell,
      origin,
      "",
      async (p) =>
        p.includes("REUSE_PLAN")
          ? { regions: [] }
          : { html: "<html>replacement</html>", script: "noop()" },
      () => {},
    ),
    /整页/,
  );
  assert(shell.html.includes("占位"));
});
test("region index excludes styles and partitions large nested DOM without overlapping patches", () => {
  const html =
    "<html><head><style>" +
    "x".repeat(20000) +
    '</style></head><body data-pf="root"><main data-pf="main">' +
    Array.from(
      { length: 15 },
      (_, i) => `<section data-pf="r${i}"><p>${"x".repeat(1000)}</p></section>`,
    ).join("") +
    "</main></body></html>";
  const regions = foundationRegions(html);
  assert.equal(regions.length, 15);
  assert(
    regions.every((r) => r.html.length < 9000 && !r.html.includes("<style")),
  );
  assert(regions.every((r, i) => !i || regions[i - 1].end <= r.start));
});

test("large reused CSS stays out of interaction repair context and script remains addressable", async () => {
  const { repairIndependent } =
    await import("../src/source-project/independent-repair.js");
  const html =
    "<html><head><style>/*" +
    "visual ".repeat(60000) +
    '*/</style></head><body><p>old</p><script>document.querySelector("p").textContent="old";</script></body></html>';
  const revision: any = {
    independent: { html, foundation: origin },
    mocks: { responses: [], demo: { entities: [], handlers: [], version: 1 } },
    scenarios: [
      {
        name: "内容",
        purpose: "data",
        steps: [{ action: "expect-text", selector: "p", value: "new" }],
      },
    ],
  };
  const fixed = await repairIndependent(
    revision,
    { errors: ["内容未更新"] } as any,
    async (p) => {
      if (p.startsWith("PRODUCK_INDEPENDENT_REPAIR_PLAN")) {
        const index = JSON.parse(p.split("代码片段索引：")[1]);
        assert(index.every((c: any) => !c.preview.includes("visual")));
        return {
          chunks: [index.find((c: any) => c.preview.startsWith("<script")).id],
        };
      }
      return {
        patches: [{ before: 'textContent="old"', after: 'textContent="new"' }],
      };
    },
  );
  assert(fixed.independent!.html.includes('textContent="new"'));
  assert(fixed.independent!.html.includes("visual ".repeat(60000)));
  assert.equal(fixed.independent!.foundation?.kind, "browser");
});
