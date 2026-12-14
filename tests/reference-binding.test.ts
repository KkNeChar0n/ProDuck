import { ClarificationService } from "../src/clarification/service.js";
import { ReferenceQuestion } from "../src/source-project/reference-agent.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { matchReferencePage } from "../src/source-project/visual-reference.js";
import { SourceProjectService } from "../src/source-project/service.js";
import { ProjectRepository } from "../src/projects/repository.js";
import { PrototypeRepository } from "../src/prototypes/repository.js";
import { openProjectDatabase } from "../src/projects/storage.js";
import type { SourcePage } from "../src/contracts/source-project.js";
const page = (id: string, route: string): SourcePage => ({
  id,
  route,
  title: id,
  file: "src/views/" + id + ".vue",
});
test("reference route matching handles exact, query, hash, dynamic and ambiguous routes", () => {
  const pages = [page("list", "/items"), page("detail", "/items/:id")];
  for (const url of [
    "https://example.test/items",
    "https://example.test/items/?page=2",
    "https://example.test/#/items?filter=active",
  ])
    assert.equal(matchReferencePage(pages, url)?.id, "list");
  assert.equal(
    matchReferencePage(pages, "https://example.test/items/123")?.id,
    "detail",
  );
  assert.equal(
    matchReferencePage(pages, "https://example.test/unseen"),
    undefined,
  );
  assert.equal(
    matchReferencePage(
      [...pages, page("new", "/items/new")],
      "https://example.test/items/new",
    )?.id,
    "new",
  );
  const tabs = [
    page("active", "/items?tab=active"),
    page("archived", "/items?tab=archived"),
  ];
  assert.equal(
    matchReferencePage(tabs, "https://example.test/items?tab=archived")?.id,
    "archived",
  );
  assert.throws(
    () => matchReferencePage(tabs, "https://example.test/items"),
    /多个页面/,
  );
  assert.throws(
    () =>
      matchReferencePage(
        [...pages, page("duplicate", "/items")],
        "https://example.test/items",
      ),
    /多个页面/,
  );
});
test("reading without a selected page binds an imported route and keeps approvals and page count", async () => {
  const root = mkdtempSync(join(tmpdir(), "produck-reference-binding-")),
    input = join(root, "input");
  mkdirSync(join(input, "src/views"), { recursive: true });
  writeFileSync(
    join(input, "package.json"),
    '{"dependencies":{"vue":"^3.5.0"}}',
  );
  writeFileSync(
    join(input, "src/views/Items.vue"),
    "<template><h1>记录列表</h1></template>",
  );
  const db = openProjectDatabase(join(root, "db.sqlite"));
  try {
    const projects = new ProjectRepository(db, join(root, "workspace.json")),
      p = projects.create("参考绑定", root),
      id = projects.createRelease(p.id, "V1").id,
      source = new SourceProjectService(
        projects,
        new PrototypeRepository(db, projects),
        {} as any,
      );
    source.import(id, input);
    const before = source.approveMemory(id, "已审核理解"),
      target = before.snapshot!.pages[0];
    const visual = {
      sample: {
        url: "https://example.test/#" + target.route + "?page=2",
        title: "在线列表",
        text: "记录列表",
        tables: [],
        links: [],
      },
      layout: "[]",
      screenshot: "aGVsbG8=",
    };
    const result = source.attachReference(id, visual);
    assert.equal(result.snapshot!.pages.length, before.snapshot!.pages.length);
    assert.equal(result.lastReferencePageId, target.id);
    assert(result.references?.[target.id]);
    assert.equal(result.approvedMemoryHash, before.approvedMemoryHash);
    const reread = source.attachReference(id, visual);
    assert.equal(reread.snapshot!.pages.length, 1);
    const added = source.attachReference(id, {
      ...visual,
      sample: { ...visual.sample, url: "https://example.test/new-page" },
    });
    assert.equal(added.snapshot!.pages.length, 2);
    assert.equal(added.approvedMemoryHash, undefined);
    const manual = source.attachReference(
      id,
      visual,
      added.lastReferencePageId,
    );
    assert.equal(manual.lastReferencePageId, added.lastReferencePageId);
    assert.equal(manual.snapshot!.pages.length, 2);
    source.configureReference(id, {
      url: "https://example.test",
      authorized: true,
    });
    const reimported = source.import(id, input);
    assert.equal(reimported.browserReference?.authorized, true);
    source.approveMemory(id, "已审核理解");
    source.setReferencePreparation(async (_id, _pageId, options) => {
      assert.equal(source.state(id).task?.state, "running");
      options.progress("正在自动打开目标页面");
      assert.match(source.state(id).task!.message, /自动打开/);
      assert.throws(
        () =>
          source.configureReference(id, {
            url: "https://other.test",
            authorized: false,
          }),
        /停止/,
      );
      source.cancel(id);
      options.signal.throwIfAborted();
    });
    const stopped = await source.generate(id, reimported.snapshot!.pages[0].id);
    assert.equal(stopped.task?.state, "cancelled");
    assert.deepEqual(stopped.candidates, {});
    const clarifications = new ClarificationService(projects, {} as any);
    const questioning = new SourceProjectService(
      projects,
      new PrototypeRepository(db, projects),
      {} as any,
      undefined,
      clarifications,
    );
    questioning.setReferencePreparation(async () => {
      throw new ReferenceQuestion({
        question: "新增入口在列表还是独立菜单？",
        reason: "无法确定目标页面",
        options: ["列表中的新增按钮", "独立菜单", "本页仅按源码绘制"],
      });
    });
    const paused = await questioning.generate(
      id,
      reimported.snapshot!.pages[0].id,
    );
    assert.equal(paused.task?.state, "waiting-input");
    assert.deepEqual(paused.candidates, {});
    assert.equal(clarifications.list(id)[0].status, "pending");
    assert.match(clarifications.list(id)[0].question!.question, /新增入口/);
    const cancelImport = source.import(id, input);
    source.approveMemory(id, "已审核理解");
    source.setReferencePreparation(async () => {
      source.cancel(id);
      return visual;
    });
    const cancelledReference = await source.generate(
      id,
      cancelImport.snapshot!.pages[0].id,
    );
    assert.equal(cancelledReference.task?.state, "cancelled");
    assert.equal(
      cancelledReference.references,
      undefined,
      "cancelled browser result must not persist",
    );
    assert.deepEqual(cancelledReference.candidates, {});
    const staleState = source.state(id);
    staleState.task = {
      state: "failed",
      action: "validate",
      baselineId: "old",
      message: "旧错误",
      characters: 0,
      startedAt: "2026-01-01T00:00:00Z",
    };
    writeFileSync(
      join(projects.context(id).workspace, "source-project/state.json"),
      JSON.stringify(staleState),
    );
    const staleService = new SourceProjectService(
      projects,
      {
        details: () => ({ sourceProject: { snapshotId: "older-snapshot" } }),
      } as any,
      {} as any,
    );
    assert.match(staleService.state(id).task!.retryBlocked!, /重新导入源码/);
    await assert.rejects(staleService.retry(id), /返回当前页面清单/);
    assert.equal(
      staleService.state(id).task!.startedAt,
      staleState.task.startedAt,
    );
    const matchingService = new SourceProjectService(
      projects,
      {
        details: () => ({
          sourceProject: { snapshotId: staleState.snapshot!.id },
        }),
      } as any,
      {} as any,
    );
    assert.equal(matchingService.state(id).task!.retryBlocked, undefined);
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});
