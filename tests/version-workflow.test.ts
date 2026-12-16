import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openProjectDatabase } from "../src/projects/storage.js";
import { ProjectRepository } from "../src/projects/repository.js";
import { PrototypeRepository } from "../src/prototypes/repository.js";
import { SourceProjectService } from "../src/source-project/service.js";
import { VersionWorkflow } from "../src/source-project/version-workflow.js";
import { compilePage } from "../src/source-project/compiler.js";
import { snapshotDirectory } from "../src/source-project/snapshot.js";
import { pageImpact } from "../src/source-project/source-comparison.js";
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "produck-workflow-")),
    input = join(root, "input");
  mkdirSync(join(input, "src/views"), { recursive: true });
  writeFileSync(
    join(input, "package.json"),
    JSON.stringify({ name: "fixture", dependencies: { vue: "^3.5.0" } }),
  );
  for (const name of ["Items", "Reports"])
    writeFileSync(
      join(input, `src/views/${name}.vue`),
      `<template><h1>${name}</h1><button>新建</button></template>`,
    );
  const db = openProjectDatabase(join(root, "state.sqlite")),
    projects = new ProjectRepository(db, join(root, "workspace-state.json")),
    project = projects.create("项目", root),
    versions = new PrototypeRepository(db, projects),
    source = new SourceProjectService(projects, versions, {} as any),
    workflow = new VersionWorkflow(projects, versions, source);
  return {
    root,
    input,
    db,
    projects,
    project,
    versions,
    source,
    workflow,
    close() {
      db.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
async function seed(f: ReturnType<typeof fixture>, id: string) {
  const s = f.source.state(id),
    snapshot = s.snapshot!;
  f.source.approveMemory(id, "已核对模块职能");
  for (const page of snapshot.pages) {
    const output = await compilePage(
      snapshotDirectory(f.projects.context(id).workspace, snapshot),
      snapshot,
      page,
      { responses: [{ url: "/items", data: [{ name: "示例" }] }] },
    );
    await f.source.seed(
      id,
      {
        snapshot,
        pageId: page.id,
        mocks: { responses: [{ url: "/items", data: [{ name: "示例" }] }] },
        overrides: {},
        files: output.files,
        elements: output.elements,
      },
      undefined,
      true,
    );
  }
}
test("freeze separates data and iteration; comparison reuses baseline rather than later design", async () => {
  const f = fixture();
  try {
    const first = f.projects.createRelease(f.project.id, "V1").id;
    await f.workflow.import(first, f.input);
    await assert.rejects(f.workflow.freeze(first), /审核/);
    await seed(f, first);
    const original = f.source.state(first).candidates;
    await f.workflow.freeze(first);
    assert.equal(f.workflow.state(first).phase, "data");
    assert.throws(() => f.source.import(first, f.input), /不允许/);
    const page = f.source
      .state(first)
      .snapshot!.pages.find((p) => p.file.endsWith("Items.vue"))!;
    const baseline = f.workflow.state(first).baseline!;
    const revisionBefore = JSON.stringify(
      f.source.revision(first, original[page.id]),
    );
    f.workflow.dataset(
      first,
      page.id,
      JSON.stringify({
        responses: [{ url: "/items", data: [{ name: "采集记录" }] }],
      }),
    );
    assert.equal(
      JSON.stringify(f.source.revision(first, original[page.id])),
      revisionBefore,
    );
    assert.equal(
      f.workflow.state(first).baseline!.codeHashes[page.id],
      baseline.codeHashes[page.id],
    );
    await assert.rejects(f.workflow.beginIteration(first, true), /串联/);
    const navigationState = f.workflow.state(first);
    navigationState.navigation = {
      items: [
        {
          id: "menu",
          label: page.title,
          parents: ["业务"],
          url: "https://example.com" + page.route,
          sourceUrl: "https://example.com",
          kind: "menu",
          pageId: page.id,
          reason: "测试观察",
        },
      ],
      visitedUrls: ["https://example.com"],
      confirmed: false,
      updatedAt: new Date().toISOString(),
    };
    f.workflow.save(first, navigationState);
    f.workflow.confirmNavigation(first);
    const combined = await f.workflow.export(first);
    assert.match(readFileSync(combined.path, "utf8"), /系统菜单/);
    assert.equal(
      JSON.stringify(f.source.revision(first, original[page.id])),
      revisionBefore,
    );
    await f.workflow.beginIteration(first, false);
    const copies = f.source.state(first).candidates;
    assert.notEqual(copies[page.id], original[page.id]);
    assert.equal(
      f.versions.read(first, original[page.id]),
      f.versions.read(first, copies[page.id]),
    );
    const r = f.source.revision(first, copies[page.id]);
    await f.source.seed(
      first,
      {
        ...r,
        overrides: {
          [page.file]: "<template><h1>正式设计新增内容</h1></template>",
        },
      },
      copies[page.id],
      true,
    );
    assert(f.workflow.compare(first, page.id).files.length);
    await assert.rejects(
      f.source.edit(first, original[page.id], "修改"),
      /基线只读/,
    );
    const second = f.projects.createRelease(f.project.id, "V2").id;
    writeFileSync(
      join(f.input, "src/views/Reports.vue"),
      "<template><h1>报表有变化</h1></template>",
    );
    await f.workflow.import(second, f.input, first);
    const comparison = f.workflow.state(second).comparison!;
    assert.equal(
      comparison.pages.find((p) => p.pageId === page.id)?.status,
      "reused",
    );
    assert.equal(
      comparison.pages.find((p) => p.file.endsWith("Reports.vue"))?.status,
      "changed",
    );
    const inherited = f.source.state(second).candidates[page.id];
    assert(f.versions.list(second).find((v) => v.id === inherited)?.approved);
    assert.deepEqual(f.source.revision(second, inherited).overrides, {});
    assert.equal(
      f.workflow.state(first).baseline!.candidates[page.id],
      original[page.id],
    );
    const third = f.projects.createRelease(f.project.id, "V3").id;
    await f.workflow.import(third, f.input);
    assert.deepEqual(f.source.state(third).candidates, {});
    assert.equal(f.source.state(third).memory, "");
    const outsider = f.projects.create("其他项目", f.root),
      foreign = f.projects.createRelease(outsider.id, "V1").id;
    await assert.rejects(f.workflow.import(foreign, f.input, first), /同项目/);
    const exported = await f.workflow.export(first);
    assert.equal(
      f.versions.details(first, exported.versionId)?.bundle?.pageIds.length,
      2,
    );
    assert.match(readFileSync(exported.path, "utf8"), /需求说明/);
    f.workflow.notes(first, { pageId: page.id, text: "字段说明" });
    assert.throws(
      () => f.workflow.deliveryHtml(first, exported.versionId),
      /导出/,
    );
    const annotated = await f.workflow.export(first);
    assert.notEqual(annotated.versionId, exported.versionId);
    assert.match(
      f.workflow.deliveryHtml(first, exported.versionId),
      /字段说明/,
    );
  } finally {
    f.close();
  }
});
test("shared styles, route changes and missing dependency records invalidate reuse", () => {
  const page = {
    id: "one",
    file: "src/views/One.vue",
    title: "One",
    route: "/One",
  };
  assert.equal(
    pageImpact(page, ["src/styles/main.css"], [page.file], page, true).status,
    "changed",
  );
  assert.equal(
    pageImpact(page, ["src/router/index.ts"], [page.file], page, true).status,
    "changed",
  );
  assert.equal(pageImpact(page, [], [], page, true).status, "review");
  assert.equal(pageImpact(page, [], [page.file], page, false).status, "review");
});

test("exported wrapper scripts remain valid with multiline and HTML note text", async () => {
  const { exportVersionHtml } =
    await import("../src/prototypes/version-export.js");
  const { Script } = await import("node:vm");
  const html = exportVersionHtml(
    "版本",
    [{ id: "page", title: "页面", html: "<h1>页面</h1>" }],
    [{ id: "note", pageId: "page", text: "多行\n说明 </script>" }],
  );
  for (const script of html.matchAll(/<script>([\s\S]*?)<\/script>/g))
    assert.doesNotThrow(() => new Script(script[1]));
});

test("deleted page tasks stay removed and do not block freezing or reappear through restore", async () => {
  const f = fixture();
  try {
    const id = f.projects.createRelease(f.project.id, "Delete").id;
    await f.workflow.import(id, f.input);
    await seed(f, id);
    const before = f.source.state(id);
    const removed = before.snapshot!.pages[0];
    const revision = f.source.revision(id, before.candidates[removed.id]);
    f.source.deletePage(id, removed.id);
    assert.equal(f.source.state(id).snapshot!.pages.length, 1);
    assert.equal(f.source.state(id).candidates[removed.id], undefined);
    assert.throws(
      () => f.source.restore(id, before.candidates[removed.id]),
      /已删除/,
    );
    await assert.rejects(f.source.seed(id, revision), /已删除/);
    const reopened = new SourceProjectService(
      f.projects,
      f.versions,
      {} as any,
    );
    assert.equal(reopened.state(id).snapshot!.pages.length, 1);
    await f.workflow.freeze(id);
    assert.equal(
      Object.keys(f.workflow.state(id).baseline!.candidates).length,
      1,
    );
    assert.throws(
      () => f.source.deletePage(id, f.source.state(id).snapshot!.pages[0].id),
      /不允许/,
    );
  } finally {
    f.close();
  }
});

test("explicit manual approval permits baseline after failed checks and preserves evidence", async () => {
  const f = fixture();
  try {
    const id = f.projects.createRelease(f.project.id, "人工验收").id;
    await f.workflow.import(id, f.input);
    await seed(f, id);
    (f.source as any).validator = async () => {
      throw Error("must not rerun");
    };
    for (const vid of Object.values(f.source.state(id).candidates)) {
      f.versions.recordCheck(
        id,
        vid,
        "filter",
        "failed",
        "检查误判，人工已核对",
      );
      f.versions.approve(id, vid, true);
    }
    await f.workflow.freeze(id);
    assert.equal(f.workflow.state(id).phase, "data");
    const exported = await f.workflow.export(id);
    assert(exported.versionId);
    for (const vid of Object.values(f.source.state(id).candidates)) {
      assert.equal(f.versions.checks(id, vid)[0].result, "failed");
      assert.equal(f.versions.approval(id, vid)?.mode, "manual");
    }
  } finally {
    f.close();
  }
});
