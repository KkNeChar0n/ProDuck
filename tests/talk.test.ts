import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openProjectDatabase } from "../src/projects/storage.js";
import { ProjectRepository } from "../src/projects/repository.js";
import { TalkService } from "../src/talk/service.js";
import type { ModelRequest } from "../src/agent/model-client.js";
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "produck-talk-"));
  const db = openProjectDatabase(join(root, "db.sqlite"));
  const projects = new ProjectRepository(db, join(root, "state.json"));
  const p = projects.create("Talk test", root);
  const a = projects.createRelease(p.id, "A").id,
    b = projects.createRelease(p.id, "B").id;
  const prompts: string[] = [];
  const models = {
    async request(
      _id: string,
      prompt: string,
      signal?: AbortSignal,
    ): Promise<ModelRequest> {
      prompts.push(prompt);
      return {
        provider: "openai",
        endpoint: "http://localhost",
        model: "fixture",
        token: "fixture",
        prompt,
        signal,
      };
    },
  };
  return {
    root,
    projects,
    a,
    b,
    prompts,
    models,
    close() {
      db.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
test("Talk persists per release, includes recent discussion, has no tools and leaves prototypes unchanged", async () => {
  const f = fixture();
  try {
    const artifact = join(
      f.projects.context(f.a).workspace,
      "prototypes",
      "baseline.html",
    );
    writeFileSync(artifact, "unchanged");
    const service = new TalkService(
      f.projects,
      f.models,
      () => {},
      async function* (input) {
        assert.equal(input.probeTool, false);
        assert.equal(input.onWork, undefined);
        yield "讨论建议";
      },
    );
    await service.send(f.a, "请修改页面", { stage: "prototype" });
    await service.send(f.a, "继续聊", {});
    assert.match(f.prompts[1], /讨论建议/);
    assert.match(f.prompts[1], /禁止执行任何任务/);
    assert.equal(service.history(f.b).messages.length, 0);
    assert.equal(
      new TalkService(f.projects, f.models).history(f.a).messages.length,
      4,
    );
    assert.equal(readFileSync(artifact, "utf8"), "unchanged");
  } finally {
    f.close();
  }
});
test("Talk retains failures and interrupted partial replies, rejects duplicate active requests and isolates cancellation", async () => {
  const f = fixture();
  try {
    const failed = new TalkService(
      f.projects,
      f.models,
      () => {},
      async function* () {
        yield "部分";
        throw new Error("fixture failure");
      },
    );
    await failed.send(f.a, "问题", {});
    assert.equal(failed.history(f.a).messages.at(-1)?.status, "failed");
    let started!: () => void;
    const ready = new Promise<void>((r) => (started = r));
    const service = new TalkService(
      f.projects,
      f.models,
      () => {},
      async function* (input) {
        yield "处理中";
        started();
        await new Promise<void>((resolve) =>
          input.signal!.addEventListener("abort", () => resolve(), {
            once: true,
          }),
        );
      },
    );
    const pending = service.send(f.b, "另一个版本", {});
    await ready;
    await assert.rejects(service.send(f.b, "重复", {}), /等待/);
    service.cancel(f.a);
    assert.equal(service.history(f.b).messages.at(-1)?.status, "streaming");
    assert.equal(
      new TalkService(f.projects, f.models).history(f.b).messages.at(-1)
        ?.status,
      "interrupted",
    );
    service.cancel(f.b);
    await pending;
    assert.equal(service.history(f.b).messages.at(-1)?.status, "cancelled");
  } finally {
    f.close();
  }
});

test("Talk retains image messages per version and sends pixels without tools", async () => {
  const f = fixture();
  try {
    const images = [
      {
        mediaType: "image/png" as const,
        base64:
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jk1sAAAAASUVORK5CYII=",
      },
    ];
    const service = new TalkService(
      f.projects,
      f.models,
      () => {},
      async function* (input) {
        assert.deepEqual(input.images, images);
        assert(!input.prompt.includes(images[0].base64));
        assert.equal(input.probeTool, false);
        yield "图片讨论";
      },
    );
    await service.send(f.a, "这张图怎么看", { images });
    assert.deepEqual(
      new TalkService(f.projects, f.models).history(f.a).messages[0].images,
      images,
    );
    assert.equal(service.history(f.b).messages.length, 0);
  } finally {
    f.close();
  }
});
