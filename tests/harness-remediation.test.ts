import { test } from "node:test";
import assert from "node:assert/strict";
import { structuredReply } from "../src/agent/structured.js";
import { readableRequest } from "../src/source-project/reference-policy.js";
import { boundedLayout } from "../src/source-project/reference-evidence.js";
import { canOpenReference } from "../src/source-project/reference-agent.js";
import { clarificationDisplay } from "../src/contracts/clarification-display.js";
import type { ClarificationRecord } from "../src/contracts/clarification.js";

test("reference entry classification permits nested history but blocks execution and writes", () => {
  for (const text of [
    "历史",
    "查看执行细节",
    "查看执行历史",
    "关闭执行历史",
    "查询",
    "查看详情",
  ])
    assert(canOpenReference({ kind: "button", text }), text);
  for (const text of [
    "执行",
    "立即执行",
    "执行任务",
    "确认删除",
    "保存",
    "提交",
    "确认支付",
  ])
    assert(!canOpenReference({ kind: "button", text }), text);
});
test("POST queries require an active query, read endpoint and narrow scalar payload", () => {
  const url = "https://example.test/api/items/query";
  assert(readableRequest("POST", url, '{"keyword":"sample","page":1}', true));
  assert(!readableRequest("POST", url, '{"keyword":"sample"}', false));
  for (const body of ['{"action":"delete"}', '{"rows":[]}', "null", "[]", "{"])
    assert(!readableRequest("POST", url, body, true), body);
  assert(
    !readableRequest("POST", "https://example.test/delete", '{"id":1}', true),
  );
  assert(!readableRequest("DELETE", url, undefined, true));
});
test("layout budgeting retains whole elements and counts omitted records", () => {
  const layout = JSON.stringify({
    viewport: { width: 800 },
    elements: [
      { id: 1, text: "x".repeat(1000) },
      { id: 2, text: "small" },
    ],
  });
  const result = JSON.parse(boundedLayout(layout, 200));
  assert.deepEqual(result.elements, [{ id: 2, text: "small" }]);
  assert.equal(result.omitted, 1);
  assert.equal(JSON.parse(boundedLayout("{truncated")).elements.length, 0);
});
test("structured replies retry malformed content and contract failures, not transport failures", async () => {
  let calls = 0;
  const result = await structuredReply(
    "original contract",
    async (prompt) => {
      assert(prompt.includes("original contract"));
      return ["prose instead of JSON", '{"patches":[]}', '{"patches":[1]}'][
        calls++
      ];
    },
    (value) => {
      if (!value.patches?.length) throw Error("empty result");
      return value;
    },
  );
  assert.equal(calls, 3);
  assert.deepEqual(result.patches, [1]);
  calls = 0;
  await assert.rejects(
    structuredReply(
      "x",
      async () => {
        calls++;
        throw Error("cancelled");
      },
      (v) => v,
    ),
    /cancelled/,
  );
  assert.equal(calls, 1);
});
test("only latest page workflow is actionable while old errors remain inspectable", () => {
  const row = (
    id: string,
    status: ClarificationRecord["status"],
    date: string,
    pageId = "page",
  ): ClarificationRecord => ({
    id,
    releaseId: "r",
    key: id,
    status,
    updatedAt: date,
    error: "failure",
    history: [],
    operation: {
      kind: "source",
      action: "edit",
      snapshotId: "s",
      fingerprint: id,
      pageId,
    },
  });
  const rows = [
    row("old", "failed", "2026-01-01"),
    row("new", "failed", "2026-01-02"),
    row("other", "pending", "2026-01-03", "other"),
  ];
  const shown = clarificationDisplay(rows);
  assert.deepEqual(
    shown.current.map((r) => r.id),
    ["new", "other"],
  );
  assert.deepEqual(
    shown.historical.map((r) => r.id),
    ["old"],
  );
  assert.deepEqual(
    clarificationDisplay([
      ...rows,
      row("done", "complete", "2026-01-04"),
    ]).current.map((r) => r.id),
    ["other"],
  );
});

test("source workflow owns the active retry button instead of duplicating clarification controls", () => {
  const record: ClarificationRecord = {
    id: "one",
    releaseId: "r",
    key: "key",
    status: "failed",
    updatedAt: "2026",
    history: [],
    error: "failure",
    operation: {
      kind: "source",
      action: "generate",
      snapshotId: "s",
      pageId: "p",
      fingerprint: "f",
    },
  };
  const shown = clarificationDisplay([record], {
    snapshotId: "s",
    pageId: "p",
    state: "failed",
  });
  assert.equal(shown.current.length, 0);
  assert.equal(shown.historical.length, 1);
  assert.equal(
    clarificationDisplay([record], {
      snapshotId: "s",
      pageId: "other",
      state: "failed",
    }).current.length,
    1,
  );
});

test("completed generation stage is reused only while source, memory, evidence and task remain identical", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { randomUUID } = await import("node:crypto");
  const { SourceProjectService } =
    await import("../src/source-project/service.js");
  const root = mkdtempSync(join(tmpdir(), "produck-stage-"));
  const service = new SourceProjectService(
    { context: () => ({ workspace: root }) } as any,
    {} as any,
    {} as any,
  ) as any;
  let calls = 0;
  service.ask = async () => {
    calls++;
    return '{"value":"result"}';
  };
  const state = {
    snapshot: { id: "s" },
    candidates: {},
    memory: "approved",
    task: { checkpointId: randomUUID(), pageId: "p", action: "generate" },
  };
  const validate = (v: any) => {
    assert.equal(v.value, "result");
    return v;
  };
  const signal = new AbortController().signal;
  try {
    await service.askObject(
      "r",
      state,
      "generate",
      signal,
      "repair",
      validate,
      true,
    );
    await service.askObject(
      "r",
      state,
      "generate",
      signal,
      "repair",
      validate,
      true,
    );
    assert.equal(calls, 1);
    state.memory = "new approved rule";
    await service.askObject(
      "r",
      state,
      "generate",
      signal,
      "repair",
      validate,
      true,
    );
    assert.equal(calls, 2);
    (state as any).references = { p: { observationId: randomUUID() } };
    await service.askObject(
      "r",
      state,
      "generate",
      signal,
      "repair",
      validate,
      true,
    );
    assert.equal(calls, 3);
    state.task.checkpointId = randomUUID();
    await service.askObject(
      "r",
      state,
      "generate",
      signal,
      "repair",
      validate,
      true,
    );
    assert.equal(calls, 4);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("explicit empty-state contract is retained and cannot replace populated assertions in repair", async () => {
  const { parseScenarios } =
    await import("../src/contracts/prototype-scenarios.js");
  const { mergeScenarioRepairs } =
    await import("../src/source-project/repair-contract.js");
  const empty = parseScenarios([
    {
      name: "empty",
      purpose: "data",
      initialData: "empty",
      steps: [
        { action: "expect-hidden", selector: "tbody tr" },
        { action: "expect-text", selector: "#empty", value: "暂无数据" },
      ],
    },
  ]);
  assert.equal(empty[0].initialData, "empty");
  assert.throws(
    () =>
      mergeScenarioRepairs([{ ...empty[0], initialData: "populated" }], empty),
    /不能改变/,
  );
});

test("transient planner reads retry three times, but authentication failures and cancellation do not", async () => {
  const { retryTransient } = await import("../src/agent/transient-retry.js");
  let calls = 0;
  const notices: string[] = [];
  const result = await retryTransient(
    async () => {
      if (++calls <= 3) throw Error("HTTP 503");
      return "recovered";
    },
    new AbortController().signal,
    (message) => notices.push(message),
  );
  assert.equal(result, "recovered");
  assert.equal(calls, 4);
  assert.equal(notices.length, 3);
  calls = 0;
  await assert.rejects(
    retryTransient(async () => {
      calls++;
      throw Error("模型鉴权失败");
    }, new AbortController().signal),
    /鉴权/,
  );
  assert.equal(calls, 1);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    retryTransient(async () => {
      calls++;
      return "unexpected";
    }, controller.signal),
  );
  assert.equal(calls, 1);
});
