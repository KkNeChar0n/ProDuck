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
import { sourceRuntimeVersion } from "../src/source-project/compiler.js";
import type { PrototypeValidation } from "../src/contracts/prototype-validation.js";
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "produck-repair-")),
    input = join(root, "input");
  mkdirSync(join(input, "src/views"), { recursive: true });
  writeFileSync(
    join(input, "package.json"),
    JSON.stringify({ dependencies: { vue: "^3.5.0" } }),
  );
  writeFileSync(
    join(input, "src/views/Items.vue"),
    "<template><h1>BUG_TEXT</h1><button>新增</button></template>",
  );
  const db = openProjectDatabase(join(root, "db.sqlite")),
    projects = new ProjectRepository(db, join(root, "workspace.json")),
    project = projects.create("测试", root),
    id = projects.createRelease(project.id, "V1").id;
  const versions = new PrototypeRepository(db, projects);
  let stubborn = false,
    repairs = 0;
  const source = new SourceProjectService(
    projects,
    versions,
    {} as any,
    async (html) => ({
      status: stubborn || !html.includes("FIXED_TEXT") ? "failed" : "passed",
      runtimeVersion: sourceRuntimeVersion,
      checkedAt: new Date().toISOString(),
      errors:
        stubborn || !html.includes("FIXED_TEXT")
          ? ["fixture runtime error"]
          : [],
      steps: [],
      repairs: 0,
      coverage: "fixture",
    }),
  );
  (source as any).ask = async (_id: string, _state: any, prompt: string) => {
    if (!prompt.startsWith("PRODUCK_SELF_REPAIR"))
      return JSON.stringify({ responses: [] });
    repairs++;
    return JSON.stringify({
      patches: stubborn
        ? []
        : [
            {
              path: "src/views/Items.vue",
              before: "BUG_TEXT",
              after: "FIXED_TEXT",
            },
          ],
    });
  };
  // Exercise compatibility repairs for previously compiled source prototypes.
  // New independent generation has its own contract and integration suite.
  source.generate = (source as any).generateLegacy.bind(source);
  source.import(id, input);
  source.approveMemory(id, "已审核");
  return {
    root,
    input,
    id,
    db,
    source,
    versions,
    get repairs() {
      return repairs;
    },
    stubborn() {
      stubborn = true;
    },
    close() {
      db.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
test("self repair produces validated candidate while original source remains intact", async () => {
  const f = fixture();
  try {
    const page = f.source.state(f.id).snapshot!.pages[0];
    const result = await f.source.generate(f.id, page.id);
    assert.equal(result.task?.state, "succeeded");
    assert.equal(f.repairs, 1);
    const vid = result.candidates[page.id],
      details = f.versions.details(f.id, vid)!;
    assert.equal(details.selfValidation?.status, "passed");
    assert.equal(details.selfValidation?.repairs, 1);
    f.source.assertValidated(f.id, vid);
    f.versions.approve(f.id, vid);
    assert(
      readFileSync(join(f.input, "src/views/Items.vue"), "utf8").includes(
        "BUG_TEXT",
      ),
    );
    const rechecked = await f.source.validate(f.id, vid);
    assert.notEqual(rechecked.candidates[page.id], vid);
    assert.equal(rechecked.task?.state, "succeeded");
  } finally {
    f.close();
  }
});
test("initial generation can add offline interaction and scoped feedback before validation", async () => {
  const f = fixture();
  try {
    (f.source as any).ask = async (
      _id: string,
      _state: any,
      prompt: string,
    ) => {
      assert.match(prompt, /未勾选时显示该业务实际的校验错误/);
      return JSON.stringify({
        responses: [],
        patches: [
          {
            path: "src/views/Items.vue",
            before: "BUG_TEXT",
            after: "FIXED_TEXT",
          },
        ],
      });
    };
    const page = f.source.state(f.id).snapshot!.pages[0];
    const result = await f.source.generate(f.id, page.id);
    assert.equal(result.task?.state, "succeeded");
    const revision = f.source.revision(f.id, result.candidates[page.id]);
    assert.equal(revision.selfValidation?.repairs, 0);
    assert.match(revision.overrides[page.file], /FIXED_TEXT/);
    assert.deepEqual(revision.mocks, { responses: [] });
    assert.match(readFileSync(join(f.input, page.file), "utf8"), /BUG_TEXT/);
  } finally {
    f.close();
  }
});
test("remaking a page keeps the current mock setup and source edits without a model round trip", async () => {
  const f = fixture();
  const mocks = {
    responses: [{ url: "/check", method: "post", data: { matched: false } }],
    session: { "preview.scenario": "1" },
  };
  try {
    let calls = 0;
    (f.source as any).ask = async () => {
      calls++;
      assert.equal(calls, 1);
      return JSON.stringify({
        ...mocks,
        patches: [
          {
            path: "src/views/Items.vue",
            before: "BUG_TEXT",
            after:
              'FIXED_TEXT</h1><label><input type="checkbox">模拟验证通过</label><h1>',
          },
        ],
      });
    };
    const page = f.source.state(f.id).snapshot!.pages[0];
    const first = await f.source.generate(f.id, page.id);
    const firstId = first.candidates[page.id];
    const firstRevision = f.source.revision(f.id, firstId);
    const second = await f.source.generate(f.id, page.id);
    const secondId = second.candidates[page.id];
    assert.equal(second.task?.state, "succeeded");
    assert.notEqual(secondId, firstId);
    assert.equal(
      f.versions.list(f.id).find((v) => v.id === secondId)?.baselineId,
      firstId,
    );
    const secondRevision = f.source.revision(f.id, secondId);
    assert.deepEqual(secondRevision.mocks, mocks);
    assert.deepEqual(secondRevision.overrides, firstRevision.overrides);
    assert.match(secondRevision.overrides[page.file], /模拟验证通过/);
    assert.equal(calls, 1);

    f.stubborn();
    const failed = await f.source.generate(f.id, page.id);
    assert.equal(failed.task?.state, "failed");
    assert.match(failed.task?.message ?? "", /已保留当前原型/);
    assert.equal(failed.candidates[page.id], secondId);
    assert.equal(f.versions.list(f.id).length, 2);
    assert.equal(calls, 1);
  } finally {
    f.close();
  }
});
test("two unsuccessful repairs preserve failed evidence and block approval", async () => {
  const f = fixture();
  try {
    f.stubborn();
    const page = f.source.state(f.id).snapshot!.pages[0];
    const result = await f.source.generate(f.id, page.id);
    assert.equal(result.task?.state, "failed");
    assert.equal(f.repairs, 2);
    const vid = result.candidates[page.id];
    assert(vid);
    assert.equal(
      f.versions.details(f.id, vid)?.selfValidation?.history?.length,
      3,
    );
    assert.throws(() => f.versions.approve(f.id, vid), /自检失败/);
    assert.throws(() => f.source.assertValidated(f.id, vid), /自检修复/);
    const report = f.versions.details(f.id, vid)?.selfValidation;
    f.versions.approve(f.id, vid, true);
    f.source.acknowledgeReview(f.id, vid);
    assert.doesNotThrow(() => f.source.assertValidated(f.id, vid));
    assert.equal(f.source.state(f.id).task?.reviewedVersionId, vid);
    assert.deepEqual(f.versions.details(f.id, vid)?.selfValidation, report);
    assert.equal(f.versions.details(f.id, vid)?.approval?.mode, "manual");
    const copy = f.versions.restore(f.id, vid);
    assert.equal(f.versions.details(f.id, copy.id)?.approval, undefined);
    assert.throws(() => f.source.assertValidated(f.id, copy.id));
    f.versions.recordCheck(f.id, vid, "filter", "failed", "重新发现问题");
    assert.equal(f.versions.approval(f.id, vid), undefined);
    assert.throws(() => f.source.assertValidated(f.id, vid));
  } finally {
    f.close();
  }
});

test("module queue blocks create before list without asking model", async () => {
  const f = fixture();
  try {
    writeFileSync(
      join(f.input, "src/views/OrderCreate.vue"),
      "<template><h1>新增订单</h1></template>",
    );
    writeFileSync(
      join(f.input, "src/views/OrderMgmt.vue"),
      "<template><h1>订单管理</h1></template>",
    );
    const state = f.source.import(f.id, f.input);
    f.source.approveMemory(f.id, "确认模块顺序");
    let calls = 0;
    (f.source as any).ask = async () => {
      calls++;
      throw new Error("must not call model");
    };
    const result = await f.source.generate(
      f.id,
      state.snapshot!.pages.find((p) => p.file.endsWith("OrderCreate.vue"))!.id,
    );
    assert.equal(result.task?.state, "failed");
    assert.match(result.task!.message, /请先制作/);
    assert.equal(calls, 0);
    assert.deepEqual(result.candidates, {});
  } finally {
    f.close();
  }
});

test("interaction scenarios persist and self repair cannot replace them to bypass failures", async () => {
  const f = fixture();
  const scenarios = [
    {
      name: "实际数据",
      purpose: "data",
      steps: [{ action: "expect-text", selector: "h1", value: "FIXED_TEXT" }],
    },
  ];
  let checks = 0;
  (f.source as any).validator = async (
    _html: string,
    _signal: AbortSignal,
    received: unknown,
  ) => {
    assert.deepEqual(JSON.parse(JSON.stringify(received)), scenarios);
    checks++;
    return {
      status: checks === 1 ? "failed" : "passed",
      runtimeVersion: sourceRuntimeVersion,
      checkedAt: new Date().toISOString(),
      steps: [],
      errors: checks === 1 ? ["示例数据未展示"] : [],
      repairs: 0,
      coverage: "fixture",
      scenarioCount: 1,
    };
  };
  (f.source as any).ask = async (_id: string, _state: any, prompt: string) =>
    JSON.stringify(
      prompt.startsWith("PRODUCK_SELF_REPAIR")
        ? {
            patches: [
              {
                path: "src/views/Items.vue",
                before: "BUG_TEXT",
                after: "FIXED_TEXT",
              },
            ],
            scenarios: [],
          }
        : { responses: [], scenarios },
    );
  try {
    const p = f.source.state(f.id).snapshot!.pages[0];
    const result = await f.source.generate(f.id, p.id);
    assert.equal(result.task?.state, "succeeded", result.task?.message);
    assert.equal(checks, 2);
    await f.source.seed(
      f.id,
      f.source.revision(f.id, result.candidates[p.id]),
      result.candidates[p.id],
      true,
    );
    assert.equal(checks, 3, "iteration copies run the same scenarios");
    assert.deepEqual(
      f.source.revision(f.id, result.candidates[p.id]).scenarios,
      scenarios,
    );
  } finally {
    f.close();
  }
});

test("malformed scenarios repair locally without losing generated code or mocks", async () => {
  const f = fixture();
  let repairs = 0;
  const scenarios = [
    {
      name: "演示数据",
      purpose: "data",
      steps: [{ action: "expect-text", selector: "h1", value: "FIXED_TEXT" }],
    },
  ];
  try {
    (f.source as any).ask = async (
      _id: string,
      _state: unknown,
      prompt: string,
    ) => {
      if (prompt.startsWith("PRODUCK_TEST_PLAN_REPAIR")) {
        repairs++;
        assert.match(prompt, /purpose 只能是/);
        return JSON.stringify({ scenarios });
      }
      return JSON.stringify({
        responses: [],
        patches: [
          {
            path: "src/views/Items.vue",
            before: "BUG_TEXT",
            after: "FIXED_TEXT",
          },
        ],
        scenarios: [{ ...scenarios[0], purpose: "interaction" }],
      });
    };
    const page = f.source.state(f.id).snapshot!.pages[0];
    const result = await f.source.generate(f.id, page.id);
    assert.equal(result.task?.state, "succeeded", result.task?.message);
    assert.equal(repairs, 1);
    const revision = f.source.revision(f.id, result.candidates[page.id]);
    assert.deepEqual(JSON.parse(JSON.stringify(revision.scenarios)), scenarios);
    assert.match(revision.overrides[page.file], /FIXED_TEXT/);
    assert.deepEqual(revision.mocks, { responses: [] });
  } finally {
    f.close();
  }
});

test("scenario format repair stops after three retries without publishing a candidate", async () => {
  const f = fixture();
  let repairs = 0;
  try {
    (f.source as any).ask = async (
      _id: string,
      _state: unknown,
      prompt: string,
    ) => {
      if (prompt.startsWith("PRODUCK_TEST_PLAN_REPAIR")) {
        repairs++;
        return "invalid json";
      }
      return JSON.stringify({ responses: [], scenarios: [{ name: "bad" }] });
    };
    const result = await f.source.generate(
      f.id,
      f.source.state(f.id).snapshot!.pages[0].id,
    );
    assert.equal(result.task?.state, "failed");
    assert.match(result.task!.message, /自检准备失败.*3 次.*无需补充需求/);
    assert.equal(repairs, 3);
    assert.deepEqual(result.candidates, {});
  } finally {
    f.close();
  }
});

test("scenario preparation recovers malformed JSON and honors cancellation", async () => {
  const f = fixture();
  try {
    const state = { ...f.source.state(f.id), task: { state: "running" } };
    const controller = new AbortController();
    const scenarios = [
      {
        name: "数据",
        purpose: "data",
        steps: [{ action: "expect-count", selector: "li", min: 3 }],
      },
    ];
    (f.source as any).ask = async () => JSON.stringify({ scenarios });
    const result = await (f.source as any).prepareScenarios(
      f.id,
      state,
      () => {
        throw new Error("invalid JSON");
      },
      controller.signal,
    );
    assert.deepEqual(JSON.parse(JSON.stringify(result)), scenarios);
    let calls = 0;
    (f.source as any).ask = async () => {
      calls++;
      controller.abort();
      return JSON.stringify({ scenarios });
    };
    await assert.rejects(
      (f.source as any).prepareScenarios(
        f.id,
        state,
        () => [],
        controller.signal,
      ),
      /abort/i,
    );
    assert.equal(calls, 1);
  } finally {
    f.close();
  }
});

test("technical test planning and repair never enter product clarification, even when model asks to reduce acceptance", async () => {
  const f = fixture();
  const originalFetch = globalThis.fetch;
  try {
    // Exercise the actual ask implementation instead of the fixture override.
    delete (f.source as any).ask;
    let preflights = 0,
      questions = 0,
      calls = 0;
    (f.source as any).clarifications = {
      ensure: async () => {
        preflights++;
        throw Error("must not ask");
      },
      inspect: () => {
        questions++;
        throw Error("must not ask");
      },
    };
    (f.source as any).models = {
      request: async (_id: string, prompt: string, signal: AbortSignal) => ({
        provider: "openai-compatible",
        endpoint: "http://127.0.0.1:1/v1",
        model: "fixture",
        token: "fixture",
        prompt,
        signal,
      }),
    };
    globalThis.fetch = async () => {
      calls++;
      const content = JSON.stringify(
        calls === 1
          ? { clarification: { question: "能否接受仅预览？" } }
          : { patches: [] },
      );
      return new Response(
        "data: " +
          JSON.stringify({ choices: [{ delta: { content } }] }) +
          "\n\ndata: [DONE]\n\n",
        { headers: { "Content-Type": "text/event-stream" } },
      );
    };
    const state = {
      ...f.source.state(f.id),
      task: { state: "running", action: "validate", baselineId: "fixture" },
    };
    for (const phase of ["repair", "test-plan"]) {
      const result = await (f.source as any).ask(
        f.id,
        state,
        "PRODUCK_SELF_REPAIR\n已明确新增应写入列表",
        new AbortController().signal,
        phase,
      );
      assert.deepEqual(JSON.parse(result), { patches: [] });
    }
    assert.equal(calls, 3);
    assert.equal(preflights, 0);
    assert.equal(questions, 0);
  } finally {
    globalThis.fetch = originalFetch;
    f.close();
  }
});

test("test planning failure enters interaction repair and preserves a failed candidate if repair is exhausted", async () => {
  const f = fixture();
  let repairs = 0;
  try {
    (f.source as any).clarifications = {
      assertAvailable() {},
      finish() {},
      failOperation() {},
    };
    (f.source as any).ask = async (
      _id: string,
      _state: unknown,
      prompt: string,
      _signal: AbortSignal,
      phase: string,
    ) => {
      if (prompt.startsWith("PRODUCK_TEST_PLAN")) {
        assert.equal(phase, "test-plan");
        throw Error("缺少完整交互，不能生成可执行用例");
      }
      if (prompt.startsWith("PRODUCK_SELF_REPAIR")) {
        assert.equal(phase, "repair");
        repairs++;
        return JSON.stringify({ patches: [] });
      }
      return JSON.stringify({ responses: [] });
    };
    const p = f.source.state(f.id).snapshot!.pages[0];
    const result = await f.source.generate(f.id, p.id);
    assert.equal(repairs, 2);
    assert.equal(result.task?.state, "failed");
    assert.match(result.task!.message, /已保留失败候选/);
    assert(result.candidates[p.id]);
    assert.throws(
      () => f.source.assertValidated(f.id, result.candidates[p.id]),
      /自检修复/,
    );
  } finally {
    f.close();
  }
});

test("empty list prepares three records before test planning, without asking the user", async () => {
  const f = fixture();
  const order: string[] = [];
  try {
    writeFileSync(
      join(f.input, "src/views/Items.vue"),
      "<template><h1>BUG_TEXT</h1><table><tbody></tbody></table></template>",
    );
    f.source.import(f.id, f.input);
    f.source.approveMemory(f.id, "已确认");
    const state = f.source.state(f.id);
    state.snapshot!.pages[0].role = "其他";
    (f.source as any).save(f.id, state);
    (f.source as any).clarifications = {
      assertAvailable() {},
      finish() {},
      failOperation() {},
    };
    (f.source as any).ask = async (
      _id: string,
      _state: unknown,
      prompt: string,
      _signal: AbortSignal,
      phase: string,
    ) => {
      if (prompt.startsWith("PRODUCK_PREPARE_DEMO")) {
        order.push("prepare");
        assert.equal(phase, "repair");
        return JSON.stringify({
          patches: [
            {
              path: "src/views/Items.vue",
              before: "BUG_TEXT",
              after: "FIXED_TEXT",
            },
          ],
          mocks: {
            responses: [
              {
                url: "/items",
                method: "get",
                data: [
                  { id: 1, name: "示例甲" },
                  { id: 2, name: "示例乙" },
                  { id: 3, name: "示例丙" },
                ],
              },
            ],
          },
        });
      }
      if (prompt.startsWith("PRODUCK_TEST_PLAN")) {
        order.push("test");
        return JSON.stringify({
          scenarios: [
            {
              name: "数据",
              purpose: "data",
              steps: [
                { action: "expect-text", selector: "h1", value: "FIXED_TEXT" },
              ],
            },
          ],
        });
      }
      return JSON.stringify({
        responses: [{ url: "/items", method: "get", data: [] }],
      });
    };
    const result = await f.source.generate(f.id, state.snapshot!.pages[0].id);
    assert.equal(result.task?.state, "succeeded", result.task?.message);
    assert.deepEqual(order, ["prepare", "test"]);
  } finally {
    f.close();
  }
});

test("failed repairs keep the application error in final report and attempt history", async () => {
  const f = fixture();
  try {
    (f.source as any).ask = async (
      _id: string,
      _state: unknown,
      prompt: string,
    ) => {
      if (prompt.startsWith("PRODUCK_SELF_REPAIR"))
        throw Error("fixture patch mismatch");
      return JSON.stringify({ responses: [] });
    };
    const page = f.source.state(f.id).snapshot!.pages[0];
    const result = await f.source.generate(f.id, page.id);
    assert.equal(result.task?.state, "failed");
    assert.match(result.task!.message, /fixture patch mismatch/);
    const report = f.source.revision(
      f.id,
      result.candidates[page.id],
    ).selfValidation!;
    assert(
      report.history?.some((h) =>
        h.errors.some((e) => e.includes("fixture patch mismatch")),
      ),
    );
  } finally {
    f.close();
  }
});
