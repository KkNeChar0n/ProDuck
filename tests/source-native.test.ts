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
import { assertSourceVisualsUnchanged } from "../src/source-project/source-visual-lock.js";
import { openProjectDatabase } from "../src/projects/storage.js";
import { ProjectRepository } from "../src/projects/repository.js";
import { PrototypeRepository } from "../src/prototypes/repository.js";
import { SourceProjectService } from "../src/source-project/service.js";

test("runtime adaptation cannot replace template or CSS but may replace source script", () => {
  const original =
    '<template><button class="original">新增</button></template><script setup>const active=false</script><style scoped>.original{display:grid}</style>';
  assert.doesNotThrow(() =>
    assertSourceVisualsUnchanged(
      "Page.vue",
      original,
      original.replace("active=false", "active=true"),
    ),
  );
  assert.throws(
    () =>
      assertSourceVisualsUnchanged(
        "Page.vue",
        original,
        original.replace('class="original"', 'class="new"'),
      ),
    /原模板/,
  );
  assert.throws(
    () =>
      assertSourceVisualsUnchanged(
        "Page.vue",
        original,
        original.replace("display:grid", "display:block"),
      ),
    /原模板/,
  );
  assert.throws(
    () =>
      assertSourceVisualsUnchanged(
        "style.css",
        "p{color:red}",
        "p{color:blue}",
      ),
    /样式/,
  );
});
test("default source generation bypasses DOM snapshots, corrects visual patch attempts, preserves source and previous candidate", async () => {
  const root = mkdtempSync(join(tmpdir(), "produck-native-")),
    input = join(root, "input");
  mkdirSync(join(input, "src/views"), { recursive: true });
  writeFileSync(
    join(input, "package.json"),
    '{"dependencies":{"vue":"^3.5.0"}}',
  );
  const original =
    '<template><h1>原页面</h1><p>{{message}}</p></template><script setup>const message="initial"</script><style>h1{color:rgb(12,34,56)}</style>';
  writeFileSync(join(input, "src/views/Items.vue"), original);
  const db = openProjectDatabase(join(root, "db")),
    projects = new ProjectRepository(db, join(root, "state")),
    p = projects.create("fixture", root),
    id = projects.createRelease(p.id, "V1").id,
    versions = new PrototypeRepository(db, projects),
    source = new SourceProjectService(projects, versions, {} as any);
  try {
    source.setFoundationRenderer(async () => {
      throw Error("snapshot path must never execute");
    });
    const state = source.import(id, input),
      page = state.snapshot!.pages[0];
    source.approveMemory(id, "原页面展示模拟值");
    let calls = 0;
    (source as any).ask = async (_id: string, _state: any, prompt: string) => {
      assert(prompt.startsWith("PRODUCK_SOURCE_NATIVE_ADAPT"));
      calls++;
      if (calls === 1) return "说明正文而非JSON";
      return JSON.stringify({
        mocks: { responses: [] },
        patches:
          calls === 2
            ? [
                {
                  path: page.file,
                  before: "<h1>原页面</h1>",
                  after: "<h1>重新画</h1>",
                },
              ]
            : [
                {
                  path: page.file,
                  before: 'message="initial"',
                  after: 'message="本地数据"',
                },
              ],
        scenarios: [
          {
            name: "展示",
            purpose: "data",
            steps: [
              { action: "expect-text", selector: "p", value: "本地数据" },
            ],
          },
        ],
      });
    };
    const made = await source.generate(id, page.id);
    assert.equal(made.task?.state, "succeeded", made.task?.message);
    assert.equal(calls, 3);
    const vid = made.candidates[page.id],
      revision = source.revision(id, vid);
    assert(revision.sourceNative);
    assert(!revision.independent);
    assert.equal(versions.details(id, vid)?.foundation?.kind, "source-native");
    assert.equal(readFileSync(join(input, page.file), "utf8"), original);
    assert(revision.overrides[page.file].includes("<h1>原页面</h1>"));
    let requestLength = 0;
    (source as any).models = {
      request: async (_id: string, prompt: string) => {
        requestLength = prompt.length;
        assert(prompt.includes("用户修改要求：修复详情入口"));
        assert(!prompt.includes("unrelated-module-marker"));
        throw Error("captured bounded provider request");
      },
    };
    const editState = structuredClone(made);
    editState.task!.action = "edit";
    editState.snapshot!.pages.push(
      ...Array.from({ length: 500 }, (_, i) => ({
        ...page,
        id: `unrelated-${i}`,
        moduleId: "unrelated",
        title: "unrelated-module-marker".repeat(20),
      })),
    );
    await assert.rejects(
      (SourceProjectService.prototype as any).ask.call(
        source,
        id,
        editState,
        "PRODUCK_SOURCE_EDIT_PATCH\n用户修改要求：修复详情入口\n" +
          "local source\n".repeat(700),
        new AbortController().signal,
        "repair",
      ),
      /captured bounded/,
    );
    assert(requestLength < 20000);
    (source as any).ask = async () => {
      throw Error("provider unavailable");
    };
    const failed = await source.generate(id, page.id, true);
    assert.equal(failed.task?.state, "failed");
    assert.equal(failed.candidates[page.id], vid);
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("menu seed comes from source route sample and explicit storage readers, not invented navigation", async () => {
  const { routeStorageSeeds } =
    await import("../src/source-project/source-visual-lock.js");
  const sample = [{ name: "items", path: "/items", meta: { title: "记录" } }];
  assert.deepEqual(
    routeStorageSeeds([
      { path: "src/data/routers.sample.json", source: JSON.stringify(sample) },
      {
        path: "src/Sidebar.vue",
        source: "const value=sessionStorage.getItem('dynamicRoutes')",
      },
    ]),
    { session: { dynamicRoutes: JSON.stringify(sample) } },
  );
  assert.deepEqual(
    routeStorageSeeds([
      { path: "src/data/routers.sample.json", source: JSON.stringify(sample) },
    ]),
    {},
  );
});
