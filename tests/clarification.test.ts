import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openProjectDatabase } from "../src/projects/storage.js";
import { ProjectRepository } from "./fixtures/legacy-projects.js";
import { implementationQuestion } from "../src/clarification/policy.js";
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
test("legacy answer rebinding preserves history and releases the matching resumed source task", () => {
  const f = fixture([]);
  const sourceOp = {
    kind: "source" as const,
    action: "understand" as const,
    snapshotId: "snapshot",
    pageId: "page",
    fingerprint: "old",
  };
  assert.throws(
    () =>
      f.service.pause(f.p.id, sourceOp, {
        blocking: true,
        question: "怎么推进？",
        reason: "页面缺失",
        options: ["本地模拟"],
      }),
    NeedsInputError,
  );
  const record = f.service.list(f.p.id)[0];
  f.service.answer(f.p.id, record.id, record.question!.id, {
    text: "放一个模拟确认通过按钮",
  });
  f.service.fail(f.p.id, record.id, "旧问题失效");
  const next = f.service.rebindSourceFingerprint(f.p.id, record.id, "new");
  assert.equal(next.history[0].answer, "放一个模拟确认通过按钮");
  assert.doesNotThrow(() =>
    f.service.assertAvailable(f.p.id, { ...sourceOp, fingerprint: "new" }),
  );
  assert(
    f.service
      .history(f.p.id, { ...sourceOp, fingerprint: "new" })
      .includes("模拟确认通过"),
  );
});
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

test("implementation questions are corrected before asking the PM", async () => {
  const f = fixture([
    {
      status: "needs_input",
      question:
        "能否补充 src/views/OrgLibrary.vue 中 rows、total 和 refresh 的实现片段？",
      options: ["提供源码", "提供数据契约"],
    },
    {
      status: "needs_input",
      question: "请提供原状态列的实际列键或 #cell 渲染片段",
      options: ["列键", "渲染片段"],
    },
    {
      ...ready,
      understanding: "校验后新增前端记录，关闭弹窗并在列表显示，编辑回显一致",
    },
  ]);
  const result = await f.service.ensure(
    f.p.id,
    op,
    "现在实现前端新增",
    new AbortController().signal,
  );
  assert.match(result, /新增前端记录/);
  assert.equal(f.service.list(f.p.id)[0].status, "ready");
  assert.equal(f.service.list(f.p.id)[0].question, undefined);
});
test("repeated technical questions fail without creating a user question", async () => {
  const bad = {
    status: "needs_input",
    question: "能否补充 OrgLibrary.vue 的源码？",
    options: ["提供源码"],
  };
  const f = fixture([bad, bad, bad]);
  await assert.rejects(
    f.service.ensure(f.p.id, op, "新增前端数据", new AbortController().signal),
    /不需要提供接口或代码/,
  );
  assert.equal(f.service.list(f.p.id)[0].status, "failed");
  assert.equal(f.service.list(f.p.id)[0].question, undefined);
});
test("preflight cannot defer an explicitly requested local interaction", async () => {
  const f = fixture([
    {
      ...ready,
      understanding: "本轮仅记录付款规则，待能查看完整项目后再实现联动",
    },
    {
      ...ready,
      understanding: "点击模拟支付，关闭弹窗并将状态列改为已支付，隐藏去支付",
    },
  ]);
  const operation = {
    kind: "source" as const,
    action: "edit" as const,
    snapshotId: "s",
    fingerprint: "f",
    pageId: "p",
  };
  const result = await f.service.ensure(
    f.p.id,
    operation,
    "现在实现本地模拟支付",
    new AbortController().signal,
  );
  assert.match(result, /状态列改为已支付/);
  assert.equal(f.service.list(f.p.id)[0].question, undefined);
});

test("self-test does not ask to downgrade to form preview", async () => {
  const f = fixture([
    {
      status: "needs_input",
      question:
        "组织资料库本次自检是只覆盖当前可操作的页面和表单预览，还是保留完整离线业务流程作为验收范围？",
      options: ["只覆盖预览", "完整流程"],
    },
    { ...ready, understanding: "验证新增后列表出现记录和编辑回显" },
  ]);
  const operation = {
    kind: "source" as const,
    action: "validate" as const,
    snapshotId: "s",
    fingerprint: "f",
    pageId: "p",
  };
  const result = await f.service.ensure(
    f.p.id,
    operation,
    "验证完整前端交互",
    new AbortController().signal,
  );
  assert.match(result, /编辑回显/);
  assert.equal(f.service.list(f.p.id)[0].question, undefined);
});

test("a corrected generation reply does not leave a false failed question", async () => {
  const f = fixture([ready]);
  await f.service.ensure(
    f.p.id,
    op,
    "实现本地新增",
    new AbortController().signal,
  );
  assert.throws(
    () =>
      f.service.inspect(
        f.p.id,
        op,
        JSON.stringify({
          clarification: { question: "请提供 refresh 实现片段" },
        }),
      ),
    /不需要提供接口或代码/,
  );
  assert.equal(f.service.list(f.p.id)[0].status, "ready");
  f.service.finish(f.p.id, op);
  assert.equal(f.service.list(f.p.id)[0].status, "complete");
});

test("technical field questions without a request verb are corrected", async () => {
  const f = fixture([
    {
      status: "needs_input",
      question:
        "订单列表里的已支付对应哪个字段和值，现有的 canPay 如何判断已支付订单不再显示去支付？",
      options: ["补充字段和值"],
    },
    { ...ready, understanding: "模拟支付后状态列显示已支付，隐藏去支付" },
  ]);
  const result = await f.service.ensure(
    f.p.id,
    op,
    "模拟支付只更新状态",
    new AbortController().signal,
  );
  assert.match(result, /状态列显示已支付/);
  assert.equal(f.service.list(f.p.id)[0].question, undefined);
});

test("browser-reference choices do not become a request to supply source", () => {
  const f = fixture([]);
  assert.throws(
    () =>
      f.service.pause(f.p.id, op, {
        question: "还没有确认目标页面，你希望怎么继续？",
        reason: "需要确认页面对应关系",
        options: ["补充页面入口", "本页仅按源码绘制"],
      }),
    NeedsInputError,
  );
  assert.equal(f.service.list(f.p.id)[0].status, "pending");
});

test("choosing between source and browser versions is a product question, not a source request", () => {
  const value = {
    blocking: true,
    question:
      "当前路由显示的是拖拽画布版，而源码节选描述的是分步版。请确认原型应以哪一版为准？",
    options: [
      "以当前路由可见的拖拽画布版为准",
      "仅依据源码节选绘制带流程模板区块的分步版",
    ],
  };
  assert.equal(implementationQuestion(value), false);
  const f = fixture([]);
  assert.throws(() => f.service.pause(f.p.id, op, value), NeedsInputError);
  assert.equal(f.service.list(f.p.id)[0].status, "pending");
  assert(implementationQuestion({ question: "请提供缺失部分的源码" }));
  assert.equal(
    implementationQuestion({
      question:
        "能否提供一条可从应用管理进入「证书关联应用」的证书记录，或确认仅依据源码绘制该页面？",
      options: ["提供可进入「证书关联应用」的证书记录", "确认仅依据源码绘制"],
    }),
    false,
  );
  assert(implementationQuestion({ question: "提供记录，或者提供该页源码" }));
});

test("already supplied source is a reference, while fresh requests for implementation remain blocked", () => {
  const questions = [
    "打开 /register 后仍显示仪表盘，未能看到创建账户页面。是否仅依据提供的源码绘制注册页原型？",
    "是否同意仅依据提供的 RegisterView 源码绘制注册页，并将返回做成本地原型交互？",
    "是否仅依据已提供的源码绘制原型，还是补充注册页截图？",
    "仅依据你已经提供过的源码绘制，可以吗？",
    "使用此前上传的源码继续，是否同意？",
  ];
  for (const question of questions) {
    assert.equal(implementationQuestion({ question }), false, question);
    const f = fixture([]);
    const sourceOp = {
      kind: "source" as const,
      action: "understand" as const,
      snapshotId: "snapshot",
      pageId: "register",
      fingerprint: "fixture",
    };
    assert.throws(
      () =>
        f.service.pause(f.p.id, sourceOp, {
          blocking: true,
          question,
          reason: "线上未显示注册页",
          options: ["仅依据源码绘制原型", "补充截图"],
        }),
      NeedsInputError,
    );
    assert.equal(f.service.list(f.p.id)[0].question?.question, question);
  }
  for (const question of [
    "请提供注册页源码",
    "请上传缺失的源码",
    "请补充已提供的源码缺少的接口定义",
    "已有源码但请提供返回数据契约",
  ])
    assert(implementationQuestion({ question }), question);
});

test("missing business rules in source remain a legitimate product question", async () => {
  const f = fixture([
    {
      status: "needs_input",
      question: "组织名称是否必填？",
      reason: "源码中没有说明是否必填，需要确认",
      options: ["必填", "选填"],
    },
  ]);
  await assert.rejects(
    f.service.ensure(
      f.p.id,
      op,
      "组织资料表单规则",
      new AbortController().signal,
    ),
    NeedsInputError,
  );
  assert.equal(f.service.list(f.p.id)[0].status, "pending");
});

test("minor source decisions proceed as reviewable assumptions, only explicit blockers pause", async () => {
  const operation = {
    kind: "source" as const,
    action: "generate" as const,
    snapshotId: "s",
    fingerprint: "f",
    pageId: "p",
  };
  const minor = fixture([
    { ...question, blocking: false, question: "新增后返回列表还是留在详情？" },
  ]);
  const result = await minor.service.ensure(
    minor.p.id,
    operation,
    "制作用户列表",
    new AbortController().signal,
  );
  assert.match(result, /合理默认/);
  assert.equal(minor.service.list(minor.p.id)[0].status, "ready");
  assert.equal(minor.service.list(minor.p.id)[0].question, undefined);
  const blocked = fixture([
    { ...question, blocking: true, question: "本次要制作哪一个产品？" },
  ]);
  await assert.rejects(
    blocked.service.ensure(
      blocked.p.id,
      operation,
      "无法确认目标",
      new AbortController().signal,
    ),
    NeedsInputError,
  );
  assert.equal(blocked.service.list(blocked.p.id)[0].status, "pending");
});

test("answer images persist and reach preflight without base64 filling text history", async () => {
  const f = fixture([question, ready]);
  await assert.rejects(
    f.service.ensure(f.p.id, op, "目标", new AbortController().signal),
    NeedsInputError,
  );
  const record = f.service.list(f.p.id)[0];
  const images = [
    {
      mediaType: "image/png" as const,
      base64:
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jk1sAAAAASUVORK5CYII=",
    },
  ];
  f.service.answer(f.p.id, record.id, record.question!.id, { images });
  assert.deepEqual(f.service.images(f.p.id, op), images);
  assert(!f.service.history(f.p.id, op).includes(images[0].base64));
  const request: any = {};
  f.models.request = async () => request;
  await f.service.ensure(f.p.id, op, "结合附图", new AbortController().signal);
  assert.deepEqual(request.images, images);
});

test("source preflight cannot stall drawing by repeatedly demanding implementation details", async () => {
  const bad = {
    status: "needs_input",
    question: "请提供接口地址和源码",
    options: ["提供源码"],
  };
  const f = fixture([bad, bad, bad]);
  const operation = {
    kind: "source" as const,
    action: "generate" as const,
    snapshotId: "s",
    fingerprint: "f",
    pageId: "p",
  };
  const result = await f.service.ensure(
    f.p.id,
    operation,
    "新增后列表显示填写的数据",
    new AbortController().signal,
  );
  assert.match(result, /继续制作/);
  assert.equal(f.service.list(f.p.id)[0].status, "ready");
  assert.equal(f.service.list(f.p.id)[0].question, undefined);
});

test("direct source edit execution keeps answers and images without invoking a second output schema", async () => {
  const f = fixture([]);
  const operation = {
    kind: "source" as const,
    action: "edit" as const,
    snapshotId: "s",
    fingerprint: "f",
    pageId: "p",
    baselineId: "b",
    prompt: "删除附图中的提示",
  };
  f.models.request = async () => {
    throw Error("redundant preflight must not run");
  };
  const context = f.service.beginExecution(f.p.id, operation);
  assert.match(context, /此前的回答/);
  assert.equal(f.service.list(f.p.id)[0].status, "ready");
  assert.equal(
    f.service.inspect(f.p.id, operation, '{"chunks":[7,8]}'),
    '{"chunks":[7,8]}',
  );
  assert.throws(
    () =>
      f.service.inspect(
        f.p.id,
        operation,
        JSON.stringify({ clarification: { ...question, blocking: true } }),
      ),
    NeedsInputError,
  );
  assert.throws(
    () => f.service.beginExecution(f.p.id, operation),
    NeedsInputError,
  );
  const record = f.service.list(f.p.id)[0];
  f.service.answer(f.p.id, record.id, record.question!.id, {
    text: "只改当前页面",
  });
  assert.match(f.service.beginExecution(f.p.id, operation), /只改当前页面/);
  f.service.finish(f.p.id, operation);
  assert.equal(f.service.list(f.p.id)[0].status, "complete");
});

test("retrying a failed direct edit clears obsolete error and can finish its record", () => {
  const f = fixture([]);
  const operation = {
    kind: "source" as const,
    action: "edit" as const,
    snapshotId: "s",
    fingerprint: "f",
    pageId: "p",
    baselineId: "b",
  };
  f.service.beginExecution(f.p.id, operation);
  f.service.failOperation(f.p.id, operation, "旧预检返回了chunks");
  assert.equal(f.service.list(f.p.id)[0].status, "failed");
  f.service.beginExecution(f.p.id, operation);
  assert.equal(f.service.list(f.p.id)[0].error, undefined);
  f.service.finish(f.p.id, operation);
  assert.equal(f.service.list(f.p.id)[0].status, "complete");
});
