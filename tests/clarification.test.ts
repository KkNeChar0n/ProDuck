import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openProjectDatabase } from "../src/projects/storage.js";
import { ProjectRepository } from "./fixtures/legacy-projects.js";
import {
  ClarificationService,
  NeedsInputError,
} from "../src/clarification/service.js";
function fixture(replies: unknown[]) {
  const root = mkdtempSync(join(tmpdir(), "produck-clarify-"));
  const db = openProjectDatabase(join(root, "db"));
  const projects = new ProjectRepository(db, join(root, "state"));
  const p = projects.create("A", root),
    other = projects.create("B", root);
  const models = { request: async () => ({}) as any };
  const stream = async function* () {
    yield JSON.stringify(replies.shift());
  };
  const service = new ClarificationService(projects, models, stream);
  return { service, p, other, projects, models, stream };
}
const op = { kind: "agent" as const, runId: "run" };
const question = {
  status: "needs_input",
  question: "哪种范围？",
  reason: "范围不明",
  options: ["当前页", "所有页"],
};
const ready = {
  status: "ready",
  understanding: "只修改当前页",
  unresolved: [],
};
test("multi-round questions survive restart, reject stale answers, and gate work until ready", async () => {
  const f = fixture([
    question,
    { ...question, question: "保留哪些规则？" },
    ready,
  ]);
  let service = f.service,
    writes = 0;
  const run = async () => {
    await service.ensure(f.p.id, op, "修改页面", new AbortController().signal);
    writes++;
    service.finish(f.p.id, op);
  };
  await assert.rejects(run, NeedsInputError);
  assert.equal(writes, 0);
  const first = service.list(f.p.id)[0];
  service = new ClarificationService(f.projects, f.models, f.stream);
  assert.equal(service.list(f.p.id)[0].question?.id, first.question?.id);
  assert.throws(
    () =>
      service.answer(f.other.id, first.id, first.question!.id, { text: "x" }),
    /不属于/,
  );
  assert.throws(
    () =>
      service.answer(f.p.id, first.id, first.question!.id, {
        optionId: "wrong",
      }),
    /选项/,
  );
  assert.throws(
    () => service.assertAvailable(f.p.id, { kind: "agent", runId: "other" }),
    /请先/,
  );
  service.answer(f.p.id, first.id, first.question!.id, {
    optionId: first.question!.options[0].id,
    text: "只改当前页的布局",
  });
  assert.throws(
    () =>
      service.answer(f.p.id, first.id, first.question!.id, { text: "重复" }),
    /过期/,
  );
  await assert.rejects(run, NeedsInputError);
  assert.equal(writes, 0);
  const second = service.list(f.p.id)[0];
  assert.notEqual(second.question!.id, first.question!.id);
  service.answer(f.p.id, second.id, second.question!.id, {
    text: "保留全部前端校验",
  });
  await run();
  assert.equal(writes, 1);
  const done = service.list(f.p.id)[0];
  assert.equal(done.status, "complete");
  assert.equal(done.history.length, 2);
  assert.match(done.history[0].answer, /当前页.*\n补充：只改/);
});
test("malformed readiness and in-generation questions cannot be interpreted as artifacts", async () => {
  const f = fixture([
    { status: "ready", understanding: "猜一下", unresolved: ["范围"] },
  ]);
  await assert.rejects(
    () => f.service.ensure(f.p.id, op, "任务", new AbortController().signal),
    /需求检查未能完成/,
  );
  const r = f.service.list(f.p.id)[0];
  f.service.cancel(f.p.id, r.id);
  assert.throws(
    () =>
      f.service.inspect(
        f.p.id,
        op,
        JSON.stringify({ clarification: question }),
      ),
    NeedsInputError,
  );
  assert.equal(f.service.list(f.p.id)[0].status, "pending");
});
test("nested operations retain owning run and cannot mark it complete", async () => {
  const f = fixture([ready]);
  const child = {
    kind: "document" as const,
    versionId: "v",
    stateIds: [],
    goal: "g",
  };
  await f.service.within(op, async () => {
    await f.service.ensure(f.p.id, child, "task", new AbortController().signal);
    f.service.finish(f.p.id, child);
  });
  assert.deepEqual(f.service.list(f.p.id)[0].operation, op);
  assert.equal(f.service.list(f.p.id)[0].status, "ready");
  f.service.finish(f.p.id, op);
  assert.equal(f.service.list(f.p.id)[0].status, "complete");
});

test("preflight receives late interaction evidence instead of asking for already imported code", async () => {
  const f = fixture([ready]);
  f.models.request = async (_id?: string, prompt?: string) => {
    assert.match(prompt!, /已有新增页跳转 goCreateOrder/);
    assert.match(prompt!, /不调用真实后端/);
    return {} as any;
  };
  await f.service.ensure(
    f.p.id,
    op,
    "索引" + "x".repeat(19000) + "已有新增页跳转 goCreateOrder",
    new AbortController().signal,
  );
  assert.equal(f.service.list(f.p.id)[0].status, "ready");
});

test("technical requests are not presented as product clarification", async () => {
  const f = fixture([
    {
      status: "needs_input",
      question: "请提供新增接口地址和请求参数",
      reason: "需要确认响应格式",
      options: ["提供接口文档", "解释后端方法"],
    },
  ]);
  await assert.rejects(
    () =>
      f.service.ensure(
        f.p.id,
        op,
        "新增前端记录",
        new AbortController().signal,
      ),
    /不需要提供接口/,
  );
  const record = f.service.list(f.p.id)[0];
  assert.equal(record.status, "failed");
  assert.equal(record.question, undefined);
});
test("product questions about API management remain allowed", async () => {
  const f = fixture([
    {
      status: "needs_input",
      question: "接口管理页面新增成功后返回列表，还是留在详情？",
      reason: "页面去向未明确",
      options: ["返回列表", "留在详情"],
    },
  ]);
  await assert.rejects(
    () =>
      f.service.ensure(f.p.id, op, "调整页面", new AbortController().signal),
    NeedsInputError,
  );
  assert.equal(f.service.list(f.p.id)[0].status, "pending");
});

test("execution failure updates the record without inventing a requirement question", async () => {
  const f = fixture([ready]);
  await f.service.ensure(f.p.id, op, "前端新增", new AbortController().signal);
  f.service.failOperation(f.p.id, op, "页面实现未完成");
  const r = f.service.list(f.p.id)[0];
  assert.equal(r.status, "failed");
  assert.equal(r.question, undefined);
});
