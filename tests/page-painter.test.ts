import { createHash } from "node:crypto";
import {
  planPageBaseline,
  applyPagePatches,
  parsePagePatch,
} from "../src/prototypes/page-baseline.js";
import {
  planRegions,
  fillRegionSlots,
} from "../src/prototypes/region-layout.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  pageRegions,
  assembleRegions,
  PagePainter,
} from "../src/prototypes/page-painter.js";
import { ProjectRepository } from "./fixtures/legacy-projects.js";
import { openProjectDatabase } from "../src/projects/storage.js";
import { PrototypeRepository } from "../src/prototypes/repository.js";
import { saveCapture } from "../src/projects/captures.js";
import type { DiscoveryRun } from "../src/contracts/discovery.js";
const html = (label: string) =>
  `<!doctype html><html><head><style>button{color:red}</style></head><body><button id="r0_button">${label}</button><script>document.querySelector('button').onclick=()=>document.querySelector('button').textContent='clicked';</script></body></html>`;
const large = Array.from(
  { length: 40 },
  (_, i) => `<section><h2>模块${i}</h2><p>${"内容".repeat(900)}</p></section>`,
).join("");
function setup(legacy = true) {
  const root = mkdtempSync(join(tmpdir(), "produck-paint-"));
  const db = openProjectDatabase(join(root, "db"));
  const projects = new ProjectRepository(db, join(root, "state"));
  const project = projects.create("A", root);
  const versions = new PrototypeRepository(db, projects);
  const capture = saveCapture(
    project.workspace,
    {
      title: "页面",
      url: "https://example.com/a",
      html: `<html><body>${large}</body></html>`,
      text: "页面",
      structure: "[]",
      actions: [],
      capturedAt: new Date().toISOString(),
    },
    new Uint8Array(),
    false,
  );
  const run = {
    id: "run",
    projectId: project.id,
    releaseId: project.id,
    goal: "了解模块",
    captureIds: [capture.id],
    steps: [
      {
        captureId: capture.id,
        module: "A",
        observation: "页面",
        result: "已观察",
      },
    ],
    pageTasks: [],
  } as unknown as DiscoveryRun;
  if (legacy) {
    const plan = planRegions(capture);
    run.pageTasks = [
      {
        id: "legacy",
        key: createHash("sha256")
          .update(
            JSON.stringify([
              "",
              capture.url,
              "A",
              capture.html || capture.structure,
              capture.text,
            ]),
          )
          .digest("hex"),
        captureId: capture.id,
        title: capture.title,
        module: "A",
        state: "pending",
        layout: { version: 1, template: plan.template },
        parts: plan.parts.map((p) => ({ ...p, state: "pending" })),
      },
    ];
  }
  return {
    root,
    db,
    projects,
    project,
    versions,
    capture,
    run,
    close() {
      db.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
test("large DOM splits into bounded regions retaining all semantic text", () => {
  const parts = pageRegions({
    html: `<html><body><main>${large}</main></body></html>`,
    text: "",
    structure: "[]",
  });
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => JSON.stringify(p).length <= 10000));
  for (let i = 0; i < 40; i++) assert.ok(parts.join("").includes(`模块${i}`));
  assert.ok(
    pageRegions({ text: "x".repeat(50000), structure: "", html: undefined })
      .length > 1,
  );
});
test("region assembly keeps controls, scopes selectors and isolates scripts", () => {
  const output = assembleRegions("页面", [html("A"), html("B")]);
  assert.match(output, /@scope \(#produck-region-0\)/);
  assert.match(output, /root.querySelector.bind/);
  assert.match(output, /produck-region-1/);
  assert.match(output, />A<\/button>/);
  assert.match(output, />B<\/button>/);
});
test("failed page resumes only unfinished regions and cannot cross release boundaries", async () => {
  const f = setup();
  try {
    let calls = 0,
      fail = true;
    const painter = new PagePainter(f.projects, f.versions, async (prompt) => {
      calls++;
      assert.ok(prompt.length <= 16000);
      if (calls === 2 && fail) throw new Error("鉴权失败");
      return html(`区域${calls}`);
    });
    await assert.rejects(
      painter.paint(
        f.project.id,
        f.run,
        f.capture.id,
        new AbortController().signal,
        () => {},
      ),
      /鉴权/,
    );
    assert.equal(f.run.pageTasks![0].parts[0].state, "done");
    assert.equal(f.run.pageTasks![0].state, "failed");
    const n = f.run.pageTasks![0].parts.length;
    fail = false;
    const version = await painter.paint(
      f.project.id,
      f.run,
      f.capture.id,
      new AbortController().signal,
      () => {},
    );
    assert.equal(calls, n + 1);
    assert.equal(f.run.pageTasks![0].state, "done");
    assert.ok(f.versions.read(f.project.id, version).includes("区域1"));
    await painter.paint(
      f.project.id,
      f.run,
      f.capture.id,
      new AbortController().signal,
      () => {},
    );
    assert.equal(calls, n + 1);
    await assert.rejects(
      painter.paint(
        "foreign",
        f.run,
        f.capture.id,
        new AbortController().signal,
        () => {},
      ),
      /不属于/,
    );
  } finally {
    f.close();
  }
});
test("truncated region automatically subdivides, cancellation preserves finished parts", async () => {
  const f = setup();
  try {
    let calls = 0;
    const painter = new PagePainter(f.projects, f.versions, async () => {
      calls++;
      if (calls === 1) return "<html>incomplete";
      return html("done");
    });
    const initial = planRegions(f.capture).parts.length;
    await painter.paint(
      f.project.id,
      f.run,
      f.capture.id,
      new AbortController().signal,
      () => {},
    );
    assert.ok(f.run.pageTasks![0].parts.length > initial);
    assert.ok(f.run.pageTasks![0].parts.every((p) => p.state === "done"));
    const controller = new AbortController();
    controller.abort();
    const next = { ...structuredClone(f.run), pageTasks: [] };
    await assert.rejects(
      painter.paint(
        f.project.id,
        next,
        f.capture.id,
        controller.signal,
        () => {},
      ),
    );
    assert.equal(next.pageTasks[0].state, "failed");
  } finally {
    f.close();
  }
});

test("region layout retains shell parents and stable slots through nested splitting", () => {
  const source = {
    html: `<html><body><div style="display:flex;flex-direction:row"><aside style="width:220px">菜单</aside><main style="flex:1"><header>工具栏</header><section>${"<p>正文</p>".repeat(30)}</section></main></div></body></html>`,
    text: "",
    structure: "",
  };
  const plan = planRegions(source, 1000);
  assert.match(plan.template, /grid-template-columns:220px minmax\(0,1fr\)/);
  assert.equal(
    (plan.template.match(/data-produck-slot=/g) || []).length,
    plan.parts.length,
  );
  const html = assembleRegions(
    "page",
    plan.parts.map((p, i) => `<html><body><button>${i}</button></body></html>`),
    { template: plan.template, slotIds: plan.parts.map((p) => p.id) },
  );
  assert.match(html, /grid-column:2/);
  assert.match(html, /data-produck-layout/);
  const replacement = fillRegionSlots(plan.template, {
    [plan.parts[0].id]: '<div data-produck-slot="sub"></div>',
  });
  assert.match(
    fillRegionSlots(replacement, { sub: "<b>replacement</b>" }),
    /replacement/,
  );
  assert.throws(
    () => fillRegionSlots(plan.template, { foreign: "x" }),
    /不存在/,
  );
});

test("redrawing a completed legacy page uses its capture and preserves the old candidate", async () => {
  const f = setup();
  try {
    const painter = new PagePainter(f.projects, f.versions, async (prompt) =>
      prompt.startsWith("PRODUCK_PAGE_PATCH")
        ? JSON.stringify({
            replacements: [],
            appendHtml: "",
            css: "",
            script: "/* candidate */",
          })
        : html("candidate"),
    );
    const first = await painter.paint(
      f.project.id,
      f.run,
      f.capture.id,
      new AbortController().signal,
      () => {},
    );
    const previous = structuredClone(f.run.pageTasks![0]);
    f.run.pageTasks!.push({
      ...previous,
      id: "redraw",
      baselineId: first,
      repaint: true,
      layout: undefined,
      parts: [],
      versionId: undefined,
      state: "pending",
    });
    const next = await painter.paint(
      f.project.id,
      f.run,
      f.capture.id,
      new AbortController().signal,
      () => {},
    );
    assert.notEqual(first, next);
    assert.equal(
      f.versions.list(f.project.id).find((v) => v.id === next)!.baselineId,
      first,
    );
    assert.equal(f.run.pageTasks![0].versionId, first);
    assert.equal(f.run.pageTasks!.at(-1)!.layout?.version, 2);
    assert(f.versions.read(f.project.id, first).includes("candidate"));
  } finally {
    f.close();
  }
});

const patch = {
  replacements: [],
  appendHtml: "",
  css: "",
  script: "/* local simulation */",
};
test("new large page preserves complete baseline in one model call and reuses completed output", async () => {
  const f = setup(false);
  let calls = 0;
  try {
    const painter = new PagePainter(f.projects, f.versions, async (prompt) => {
      calls++;
      assert(prompt.startsWith("PRODUCK_PAGE_PATCH"));
      assert(prompt.length < 30000);
      assert(!prompt.includes("米白背景"));
      return JSON.stringify(patch);
    });
    const id = await painter.paint(
      f.project.id,
      f.run,
      f.capture.id,
      new AbortController().signal,
      () => {},
    );
    assert.equal(calls, 1);
    assert.equal(f.run.pageTasks![0].layout?.version, 2);
    const output = f.versions.read(f.project.id, id);
    for (let i = 0; i < 40; i++) assert(output.includes(`模块${i}`));
    assert(output.includes("内容".repeat(900)));
    await painter.paint(
      f.project.id,
      f.run,
      f.capture.id,
      new AbortController().signal,
      () => {},
    );
    assert.equal(calls, 1);
  } finally {
    f.close();
  }
});
test("patch validation protects common shell and preserves layout boxes and existing scripts", () => {
  const source = {
    html: '<html><body><aside style="width:241px">menu</aside><main style="margin-left:241px"><button>新增</button></main></body></html>',
    text: "",
    structure: "",
  };
  const plan = planPageBaseline(source),
    index = JSON.parse(plan.parts[0].input);
  const side = index.find((n: any) => n.tag === "aside"),
    button = index.find((n: any) => n.tag === "button");
  assert.throws(
    () =>
      parsePagePatch(
        JSON.stringify({
          ...patch,
          replacements: [{ target: side.id, html: "bad" }],
        }),
        plan.parts[0].input,
      ),
    /共同外壳/,
  );
  const edited = applyPagePatches(plan.template, [
    {
      ...patch,
      script: `document.querySelector('[data-produck-node="${button.id}"]').onclick=()=>{};`,
    },
  ]);
  const next = planPageBaseline({ ...source, html: edited }, true);
  assert(next.template.includes("width:241px"));
  assert(next.template.includes("margin-left:241px"));
  assert(next.template.includes(`[data-produck-node="${button.id}"]`));
  assert.equal(
    JSON.parse(next.parts[0].input).find((n: any) => n.tag === "button").id,
    button.id,
  );
});
test("complex pages split on at most four semantic roots, not rows; failed patches resume", async () => {
  const input = {
    html: `<html><body><main>${"<button>filter</button>".repeat(220)}</main><dialog open>${'<input placeholder="value">'.repeat(220)}</dialog></body></html>`,
    text: "",
    structure: "",
  };
  const plan = planPageBaseline(input);
  assert.equal(plan.parts.length, 2);
  const f = setup(false);
  let calls = 0,
    fail = true;
  try {
    const c = saveCapture(
      f.project.workspace,
      {
        ...input,
        title: "complex",
        url: "https://example.com/b",
        capturedAt: new Date().toISOString(),
        actions: [],
      },
      new Uint8Array(),
      false,
    );
    f.run.captureIds.push(c.id);
    const painter = new PagePainter(f.projects, f.versions, async () => {
      calls++;
      if (calls === 2 && fail) throw new Error("鉴权失败");
      return JSON.stringify(patch);
    });
    await assert.rejects(
      painter.paint(
        f.project.id,
        f.run,
        c.id,
        new AbortController().signal,
        () => {},
      ),
      /鉴权/,
    );
    assert.equal(f.run.pageTasks![0].parts[0].state, "done");
    fail = false;
    await painter.paint(
      f.project.id,
      f.run,
      c.id,
      new AbortController().signal,
      () => {},
    );
    assert.equal(calls, 3);
  } finally {
    f.close();
  }
});

test("visual drift gets one bounded repair and preserves the original candidate baseline", async () => {
  const f = setup(false);
  let calls = 0,
    reviews = 0;
  try {
    const painter = new PagePainter(
      f.projects,
      f.versions,
      async (prompt) => {
        calls++;
        if (calls === 2) assert(prompt.includes("布局或交互运行错误"));
        return JSON.stringify(patch);
      },
      0,
      async () => {
        reviews++;
        return {
          layoutIssues: reviews === 1 ? ["main x 从 232 变为 0"] : [],
          path: "test.html",
        };
      },
    );
    await painter.paint(
      f.project.id,
      f.run,
      f.capture.id,
      new AbortController().signal,
      () => {},
    );
    assert.equal(calls, 2);
    assert.equal(reviews, 2);
    assert.equal(f.run.pageTasks![0].state, "done");
    assert(f.run.pageTasks![0].repair?.outputPath);
  } finally {
    f.close();
  }
});
test("legacy fixed shell recovers only unambiguous measured offsets", () => {
  const plan = planPageBaseline({
    html: '<html><body><aside style="position:fixed;width:232px">menu</aside><header style="position:fixed;width:1208px">title</header></body></html>',
    text: "",
    structure: JSON.stringify([
      { tag: "ASIDE", box: { x: 0, y: 0 } },
      { tag: "HEADER", box: { x: 232, y: 0 } },
    ]),
  });
  assert(plan.template.includes("left:232px;top:0px"));
});

test("stopping a hung model releases painter and ignores late response", async () => {
  const f = setup(false);
  const controller = new AbortController();
  let resolve!: (s: string) => void;
  try {
    const painter = new PagePainter(
      f.projects,
      f.versions,
      async (_p, _s, _c, _scope, progress) => {
        progress?.(24);
        return new Promise((r) => {
          resolve = r;
        });
      },
    );
    const pending = painter.paint(
      f.project.id,
      f.run,
      f.capture.id,
      controller.signal,
      () => {},
    );
    assert.equal(f.run.pageTasks![0].parts[0].characters, 24);
    assert(f.run.pageTasks![0].parts[0].requestedAt);
    controller.abort();
    await assert.rejects(pending);
    assert.equal(f.run.pageTasks![0].state, "failed");
    assert.match(f.run.pageTasks![0].error!, /已停止/);
    resolve(JSON.stringify(patch));
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(f.versions.list(f.project.id).length, 0);
  } finally {
    f.close();
  }
});

test("manual page registration does not call the model; selected page alone is painted", async () => {
  const f = setup(false);
  let calls = 0;
  try {
    const painter = new PagePainter(
      f.projects,
      f.versions,
      async () => {
        calls++;
        return JSON.stringify(patch);
      },
      0,
    );
    await painter.paint(
      f.project.id,
      f.run,
      f.capture.id,
      new AbortController().signal,
      () => {},
      true,
    );
    assert.equal(calls, 0);
    assert.equal(f.run.pageTasks!.length, 1);
    assert.equal(f.run.pageTasks![0].state, "pending");
    assert.equal(f.versions.list(f.project.id).length, 0);
    await painter.paint(
      f.project.id,
      f.run,
      f.capture.id,
      new AbortController().signal,
      () => {},
    );
    assert.equal(calls, 1);
    assert.equal(f.run.pageTasks![0].state, "done");
    assert.equal(f.versions.list(f.project.id)[0].approved, false);
  } finally {
    f.close();
  }
});

test("selected element stays in the bounded patch index even after many controls", () => {
  const body = Array.from(
    { length: 250 },
    (_, i) => `<button data-produck-id="element-${i}">操作${i}</button>`,
  ).join("");
  const plan = planPageBaseline(
    { html: `<html><body>${body}</body></html>`, text: "", structure: "[]" },
    true,
    false,
    ["element-249"],
  );
  assert(
    JSON.parse(plan.parts[0].input).some(
      (e: { elementId: string }) => e.elementId === "element-249",
    ),
  );
  assert(plan.template.includes("element-0"));
  assert(plan.template.includes("element-249"));
});
