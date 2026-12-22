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
import {
  ClarificationService,
  NeedsInputError,
} from "../src/clarification/service.js";

test("redraw can return to an existing module; restart preserves latest knowledge and history but resets active approvals and queue", async () => {
  const root = mkdtempSync(join(tmpdir(), "produck-restart-")),
    input = join(root, "input");
  mkdirSync(join(input, "src/views"), { recursive: true });
  writeFileSync(
    join(input, "package.json"),
    '{"dependencies":{"vue":"^3.5.0"}}',
  );
  for (const name of ["Accounts", "Orders", "Products"])
    writeFileSync(
      join(input, `src/views/${name}.vue`),
      `<template><h1>${name}</h1></template>`,
    );
  const db = openProjectDatabase(join(root, "db"));
  const projects = new ProjectRepository(db, join(root, "state")),
    project = projects.create("test", root),
    id = projects.createRelease(project.id, "V1").id;
  const versions = new PrototypeRepository(db, projects),
    source = new SourceProjectService(projects, versions, {} as any);
  try {
    const imported = source.import(id, input),
      [first, second, third] = imported.snapshot!.pages;
    assert.notEqual(first.moduleId, second.moduleId);
    source.approveMemory(id, "最新理解：新增后列表立即展示记录");
    let requests = 0;
    (source as any).ask = async (
      _id: string,
      _state: unknown,
      prompt: string,
    ) => {
      assert(prompt.includes("最新理解：新增后列表立即展示记录"));
      requests++;
      return JSON.stringify({
        mocks: { responses: [] },
        patches: [],
        scenarios: [
          {
            name: "展示",
            purpose: "data",
            steps: [{ action: "expect-count", selector: "h1", min: 1 }],
          },
        ],
      });
    };
    const a = await source.generate(id, first.id);
    assert.equal(a.task?.state, "succeeded", a.task?.message);
    versions.approve(id, a.candidates[first.id], true);
    const b = await source.generate(id, second.id);
    assert.equal(b.task?.state, "succeeded");
    const returned = await source.generate(id, first.id, true);
    assert.equal(returned.task?.state, "succeeded", returned.task?.message);
    const blocked = await source.generate(id, third.id);
    assert.equal(blocked.task?.state, "failed");
    assert.match(blocked.task!.message, /请先验收/);
    source.deletePage(id, third.id);
    const before = source.state(id),
      old = versions.list(id).map((v) => ({
        id: v.id,
        html: versions.read(id, v.id),
        approved: v.approved,
      }));
    const clarifications = new ClarificationService(projects, {} as any);
    (source as any).clarifications = clarifications;
    assert.throws(
      () =>
        clarifications.pause(
          id,
          {
            kind: "source",
            action: "generate",
            snapshotId: before.snapshot!.id,
            pageId: first.id,
            fingerprint: source.fingerprint(id),
          },
          {
            blocking: true,
            question: "确认调整方向？",
            options: ["原样保留", "调整布局"],
          },
        ),
      NeedsInputError,
    );
    (source as any).running.set(id, new AbortController());
    assert.throws(() => source.restartDrawing(id), /先停止/);
    (source as any).running.delete(id);
    const restarted = source.restartDrawing(id);
    assert.deepEqual(restarted.candidates, {});
    assert.equal(restarted.task, undefined);
    for (const key of [
      "snapshot",
      "memory",
      "approvedMemoryHash",
      "knowledge",
      "references",
      "deletedPageIds",
    ])
      assert.deepEqual((restarted as any)[key], (before as any)[key]);
    assert.equal(clarifications.list(id)[0].status, "cancelled");
    assert.equal(versions.list(id).length, old.length);
    for (const item of old) {
      assert(restarted.archivedPrototypeIds?.includes(item.id));
      assert.equal(versions.read(id, item.id), item.html);
      assert.equal(
        versions.list(id).find((v) => v.id === item.id)?.approved,
        item.approved,
      );
    }
    assert.equal((await source.generate(id, second.id)).task?.state, "failed");
    const next = await source.generate(id, first.id);
    assert.equal(next.task?.state, "succeeded", next.task?.message);
    assert(!old.some((v) => v.id === next.candidates[first.id]));
    assert.equal(versions.list(id)[0].approved, false);
    assert(requests >= 4);
    assert(readFileSync(join(input, first.file), "utf8").includes("<h1>"));
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});
