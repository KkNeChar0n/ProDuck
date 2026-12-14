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
  boundedRelations,
  retrieveKnowledge,
} from "../src/source-project/knowledge.js";

test("module approvals gate progress, cover pages beyond twelve and retrieve reviewed edits without rereading source", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "produck-knowledge-")),
    input = join(root, "input");
  mkdirSync(join(input, "src/views"), { recursive: true });
  writeFileSync(
    join(input, "package.json"),
    '{"dependencies":{"vue":"^3.5.0"}}',
  );
  for (let i = 0; i < 15; i++)
    writeFileSync(
      join(input, `src/views/Page${i}.vue`),
      `<template><h1>页面${i}</h1></template>`,
    );
  const db = openProjectDatabase(join(root, "db"));
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  const projects = new ProjectRepository(
      db,
      join(root, "workspace-state.json"),
    ),
    p = projects.create("知识", root),
    id = projects.createRelease(p.id, "V1").id;
  const service = new SourceProjectService(
    projects,
    new PrototypeRepository(db, projects),
    {} as any,
  );
  const state = service.import(id, input);
  state.snapshot!.pages.forEach((p, i) => {
    p.moduleId = i < 7 ? "m1" : "m2";
    p.moduleTitle = i < 7 ? "模块一" : "模块二";
  });
  const statePath = join(
    projects.context(id).workspace,
    "source-project/state.json",
  );
  writeFileSync(statePath, JSON.stringify(state));
  let calls = 0,
    failAt = 3;
  (service as any).ask = async (_id: string, s: any, prompt: string) => {
    assert(prompt.startsWith("PRODUCK_KNOWLEDGE_PAGE"));
    assert(prompt.length < 30000);
    calls++;
    if (calls === failAt) throw Error("临时故障");
    return `页面 ${s.task.pageId}：用途、交互、关联与待确认项。`;
  };
  let next = service.prepareKnowledge(id);
  assert.equal(calls, 0);
  assert.equal(next.knowledge!.modules.length, 2);
  next = await service.understand(id);
  assert.equal(next.task!.state, "failed");
  assert.equal(Object.keys(next.knowledge!.modules[0].pages).length, 2);
  failAt = -1;
  next = await service.retry(id);
  assert.equal(calls, 8);
  assert.equal(next.knowledge!.modules[0].status, "review");
  assert.equal(Object.keys(next.knowledge!.modules[1].pages).length, 0);
  assert.throws(() => service.understand(id), /审批/);
  assert.throws(() => service.approveMemory(id, "跳过"), /逐模块/);
  assert.throws(
    () => service.approveModule(id, "m2", { summary: "跳过", pages: [] }),
    /跳过/,
  );
  const first = next.knowledge!.modules[0];
  next = service.approveModule(id, first.id, {
    summary: "已确认模块规则",
    pages: first.pageIds.map((pageId) => ({
      pageId,
      markdown:
        first.pages[pageId].markdown +
        "已确认说明。".repeat(750) +
        " 用户确认：邀请立即加入列表。",
    })),
  });
  assert.equal(next.approvedMemoryHash, undefined);
  assert.equal(calls, 8, "approval never starts model work");
  next = await service.understand(id);
  assert.equal(calls, 16, "all 15 pages processed, only failed page retried");
  const second = next.knowledge!.modules[1];
  next = service.approveModule(id, second.id, {
    summary: "第二模块",
    pages: second.pageIds.map((pageId) => ({
      pageId,
      markdown: second.pages[pageId].markdown,
    })),
  });
  assert(next.approvedMemoryHash);
  const page = next.snapshot!.pages[0];
  const result = retrieveKnowledge(next.knowledge, next.snapshot!.id, page)!;
  assert.match(result.text, /邀请立即加入列表/);
  assert(
    result.text.indexOf("邀请立即加入列表") > 3500,
    "current-page rules after the old global prefix remain available",
  );
  assert(!result.text.includes("第二模块"));
  assert.equal(retrieveKnowledge(next.knowledge, "wrong", page), null);
  const sourceCopy = join(
    projects.context(id).workspace,
    "source-project",
    next.snapshot!.id,
    page.file,
  );
  rmSync(sourceCopy);
  assert.match(
    (service as any).independentContext(id, next, page.id),
    /邀请立即加入列表/,
  );
  const reopened = new SourceProjectService(
    projects,
    new PrototypeRepository(db, projects),
    {} as any,
  );
  assert.equal(reopened.state(id).knowledge!.modules[1].status, "approved");
  assert(
    readFileSync(
      join(
        projects.context(id).workspace,
        "source-project/knowledge/index.json",
      ),
      "utf8",
    ).includes("邀请立即加入列表"),
  );
});

test("large module relation index remains bounded and preserves target beyond first pages", () => {
  const rows = Array.from({ length: 150 }, (_, i) => ({
    id: String(i),
    title: `页面${i}`,
    route: `/page/${i}`,
    related: Array.from({ length: 150 }, (_, n) => String(n)),
  }));
  const text = boundedRelations(rows, "149");
  assert(text.length <= 6000);
  const parsed = JSON.parse(text);
  assert.equal(parsed.pages[0].id, "149");
  assert(parsed.omitted > 0);
  assert.equal(parsed.pages[0].related.length, 8);
});
