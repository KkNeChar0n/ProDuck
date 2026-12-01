import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openProjectDatabase } from "../src/projects/storage.js";
import { ProjectRepository } from "../src/projects/repository.js";
import { ModelService } from "../src/agent/model-service.js";
import { ModelWorkLog } from "../src/agent/work-log.js";
test("work context preserves live output, redacts credentials, isolates versions and survives restart", async () => {
  const root = mkdtempSync(join(tmpdir(), "produck-work-")),
    db = openProjectDatabase(join(root, "db"));
  try {
    const projects = new ProjectRepository(db, join(root, "state")),
      p = projects.create("通用产品", root),
      a = projects.createRelease(p.id, "V1"),
      b = projects.createRelease(p.id, "V2");
    const secrets = new Map<string, string>();
    const models = new ModelService(db, {
      set: async (k, v) => {
        secrets.set(k, v);
      },
      get: async (k) => secrets.get(k) ?? null,
      delete: async (k) => {
        secrets.delete(k);
      },
    });
    await models.save(p.id, {
      provider: "openai-compatible",
      endpoint: "https://example.com/v1",
      model: "test",
      token: "private-token-value",
    });
    const logs = new ModelWorkLog(projects);
    models.observeWork((scope, event) => logs.record(scope, event));
    const request = await models.request(
      a.id,
      'PRODUCK_PAGE_PATCH\napi_token="private-token-value"\n页面依据：客户列表',
    );
    request.onWork!({
      id: "r",
      type: "start",
      text: request.prompt,
      model: "test",
      imageCount: 1,
    });
    request.onWork!({
      id: "r",
      type: "delta",
      text: "客户列表 private-token-",
    });
    request.onWork!({ id: "r", type: "delta", text: "value 完成" });
    assert.equal(logs.list(a.id)[0].status, "streaming");
    assert.equal(logs.list(b.id).length, 0);
    assert.throws(() => logs.read(b.id, "r"), /不存在/);
    const detail = logs.read(a.id, "r");
    assert(detail.input.includes("页面依据"));
    assert(!JSON.stringify(detail).includes("private-token-value"));
    assert(detail.output.includes("完成"));
    request.onWork!({ id: "r", type: "completed" });
    const saved = readFileSync(
      join(projects.context(a.id).workspace, "agent/model-work.json"),
      "utf8",
    );
    assert(!saved.includes("private-token-value"));
    const restored = new ModelWorkLog(projects);
    assert.equal(restored.read(a.id, "r").status, "completed");
    logs.record(a.id, {
      id: "waiting",
      type: "start",
      text: "hello",
      model: "test",
    });
    assert.equal(
      new ModelWorkLog(projects).read(a.id, "waiting").status,
      "interrupted",
    );
    for (let i = 0; i < 15; i++) {
      logs.record(a.id, {
        id: `item-${i}`,
        type: "start",
        text: "x".repeat(70000),
      });
      logs.record(a.id, {
        id: `item-${i}`,
        type: "delta",
        text: "y".repeat(70000),
      });
      logs.record(a.id, { id: `item-${i}`, type: "completed" });
    }
    assert(logs.list(a.id).length <= 12);
    assert(logs.read(a.id, "item-14").inputTruncated);
    assert(logs.read(a.id, "item-14").outputTruncated);
    assert.equal(logs.read(a.id, "item-14").output.length, 60000);
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});
