import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { independentResult } from "../src/source-project/independent.js";
import { recoverGeneration } from "../src/source-project/generation-recovery.js";
import { openProjectDatabase } from "../src/projects/storage.js";
import { ProjectRepository } from "../src/projects/repository.js";
import { PrototypeRepository } from "../src/prototypes/repository.js";
import { SourceProjectService } from "../src/source-project/service.js";
const value = (size = 31453) => ({
  html:
    "<html><head><style>/*" +
    "x".repeat(size) +
    "*/</style></head><body><h1>演示</h1></body></html>",
  entities: [],
  scenarios: [
    {
      name: "数据",
      purpose: "data",
      steps: [{ action: "expect-text", selector: "h1", value: "演示" }],
    },
  ],
});
test("complete pages above 30K and 90K are artifacts, not context errors; malformed and oversized output have distinct failures", () => {
  for (const size of [31453, 95000])
    assert(independentResult(value(size)).independent.html.length > size);
  assert.throws(
    () => independentResult({ ...value(), html: "<html><body>" }),
    /HTML 不完整/,
  );
  assert.throws(
    () => independentResult({ ...value(), html: undefined }),
    /未返回页面 HTML/,
  );
  assert.throws(() => independentResult(value(1024 * 1024)), /1 MiB/);
  assert.throws(
    () =>
      independentResult({
        ...value(),
        html: '<html><script>fetch("/private")</script></html>',
      }),
    /网络请求/,
  );
});
test("recovery requires unchanged confirmed task, exact page, complete unredacted output and matching time", () => {
  const target = {
    pageId: "p",
    snapshotId: "s",
    fingerprint: "f",
    startedAt: "2026-12-15T03:00:00.000Z",
  };
  const r: any = {
    status: "completed",
    input: 'PRODUCK_INDEPENDENT_PAGE\n当前页：{"id":"p"}',
    output: JSON.stringify(value()),
    startedAt: "2026-12-15T03:01:00.000Z",
    inputTruncated: false,
    outputTruncated: false,
  };
  const c: any = {
    status: "failed",
    operation: { kind: "source", action: "generate", ...target },
    updatedAt: "2026-12-15T03:02:00.000Z",
  };
  assert.equal(recoverGeneration([r], [c], target), r.output);
  for (const patch of [
    { outputTruncated: true },
    { inputTruncated: true },
    { status: "cancelled" },
    { startedAt: "2026-12-14T03:01:00.000Z" },
    { output: "[凭证已隐藏]" + r.output },
    { input: 'PRODUCK_INDEPENDENT_PAGE\n当前页：{"id":"other"}' },
    { output: '{"html":"cut' },
  ])
    assert.equal(
      recoverGeneration([{ ...r, ...patch }], [c], target),
      undefined,
    );
  assert.equal(
    recoverGeneration([r], [c], { ...target, fingerprint: "changed" }),
    undefined,
  );
  assert.equal(recoverGeneration([r, r], [c], target), undefined);
});
test("retry recovers an old size-rejected complete page into a self-checked candidate without a model request", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "produck-size-recovery-")),
    db = openProjectDatabase(join(root, "db"));
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  const projects = new ProjectRepository(db, join(root, "state")),
    p = projects.create("恢复", root),
    id = projects.createRelease(p.id, "V1").id,
    versions = new PrototypeRepository(db, projects);
  let checked = 0;
  const service = new SourceProjectService(
    projects,
    versions,
    {} as any,
    async () => {
      checked++;
      return {
        status: "passed",
        runtimeVersion: "fixture",
        checkedAt: new Date().toISOString(),
        steps: [],
        errors: [],
        repairs: 0,
        coverage: "fixture",
      };
    },
  );
  service.attachReference(id, {
    sample: {
      url: "https://example.test/list",
      title: "列表",
      text: "列表",
      tables: [],
      links: [],
    },
    layout: "[]",
    screenshot: "aGVsbG8=",
  });
  service.approveMemory(id, "已确认用途");
  const s = service.state(id),
    page = s.snapshot!.pages[0],
    workspace = projects.context(id).workspace;
  s.task = {
    state: "failed",
    action: "generate",
    pageId: page.id,
    message: "独立原型需要完整 HTML，且每页不超过30000字符；请缩小到当前页面",
    characters: 40000,
    startedAt: "2026-12-15T03:00:00.000Z",
  };
  writeFileSync(
    join(workspace, "source-project/state.json"),
    JSON.stringify(s),
  );
  mkdirSync(join(workspace, "agent"));
  mkdirSync(join(workspace, "clarifications"));
  writeFileSync(
    join(workspace, "agent/model-work.json"),
    JSON.stringify([
      {
        status: "completed",
        input: `PRODUCK_INDEPENDENT_PAGE\n当前页：${JSON.stringify(page)}`,
        output: JSON.stringify(value()),
        inputTruncated: false,
        outputTruncated: false,
        startedAt: "2026-12-15T03:01:00.000Z",
      },
    ]),
  );
  writeFileSync(
    join(workspace, "clarifications/records.json"),
    JSON.stringify([
      {
        status: "failed",
        operation: {
          kind: "source",
          action: "generate",
          pageId: page.id,
          snapshotId: s.snapshot!.id,
          fingerprint: service.fingerprint(id),
        },
        updatedAt: "2026-12-15T03:02:00.000Z",
      },
    ]),
  );
  (service as any).ask = () => {
    throw Error("Must not regenerate");
  };
  const next = await service.retry(id);
  assert.equal(next.task!.state, "succeeded", next.task!.message);
  assert.equal(checked, 1);
  assert(
    service.revision(id, next.candidates[page.id]).independent!.html.length >
      30000,
  );
});
