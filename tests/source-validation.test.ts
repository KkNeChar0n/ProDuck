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
  } finally {
    f.close();
  }
});
