import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  existsSync,
  writeFileSync,
  symlinkSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ProjectDeletion } from "../src/projects/deletion.js";
import { ProjectRepository } from "../src/projects/repository.js";
import { openProjectDatabase } from "../src/projects/storage.js";
import { PrototypeRepository } from "../src/prototypes/repository.js";
function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "produck-delete-"));
  const db = openProjectDatabase(join(root, "projects.sqlite"));
  const projects = new ProjectRepository(
    db,
    join(root, "workspace-state.json"),
  );
  const project = projects.create("删除测试", root),
    other = projects.create("保留项目", root);
  const a = projects.createRelease(project.id, "V1"),
    b = projects.createRelease(project.id, "V2");
  const secrets = new Map<string, string>();
  const credentials = {
    set: async (id: string, value: string) => {
      secrets.set(id, value);
    },
    get: async (id: string) => secrets.get(id) ?? null,
    delete: async (id: string) => {
      secrets.delete(id);
    },
  };
  const deletion = new ProjectDeletion(db, projects, credentials, root);
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  return {
    root,
    db,
    projects,
    project,
    other,
    a,
    b,
    secrets,
    credentials,
    deletion,
  };
}
test("delete release clears files and relational records; preserves sibling copy, sources and model", async (t) => {
  const f = fixture(t),
    versions = new PrototypeRepository(f.db, f.projects);
  const original = versions.create(f.a.id, "<html>demo</html>", []);
  versions.approve(f.a.id, original.id);
  const copy = versions.create(f.b.id, "<html>copy</html>", []);
  f.db
    .prepare("UPDATE artifact_versions SET baseline_id=? WHERE id=?")
    .run(original.id, copy.id);
  f.db
    .prepare("INSERT INTO task_runs VALUES(?,?,?, ?, ?)")
    .run("run", f.project.id, "failed", "now", f.a.id);
  f.db
    .prepare("INSERT INTO step_runs VALUES(?,?,?,?,?)")
    .run("step", "run", "failed", null, null);
  f.db
    .prepare("INSERT INTO sync_receipts VALUES(?,?,?,?,?,?)")
    .run("receipt", "step", "feishu", "remote", "done", "{}");
  f.db
    .prepare("INSERT INTO model_profiles VALUES(?,?,?,?,?,?)")
    .run(f.project.id, "openai", "url", "model", "token", "default");
  const source = join(f.project.workspace, "sources", "handoff.md");
  writeFileSync(source, "keep");
  f.projects.selectRelease(f.project.id, f.a.id);
  f.deletion.request("release", f.a.id);
  assert(
    existsSync(f.projects.context(f.a.id).workspace),
    "queue must not delete while tasks can still run",
  );
  await f.deletion.resume();
  assert(!existsSync(join(f.project.workspace, f.a.relativePath)));
  assert(existsSync(source));
  assert.equal(versions.read(f.b.id, copy.id), "<html>copy</html>");
  assert.equal(
    f.db
      .prepare("SELECT baseline_id FROM artifact_versions WHERE id=?")
      .get(copy.id)?.baseline_id,
    null,
  );
  for (const table of ["task_runs", "step_runs", "sync_receipts", "approvals"])
    assert.equal(
      f.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n,
      0,
    );
  assert.equal(f.projects.state().activeReleaseId, f.b.id);
  assert(
    f.db.prepare("SELECT id FROM model_profiles WHERE id=?").get(f.project.id),
  );
});
test("delete project removes all versions, dedicated credentials and browser profiles; keeps other project and original source", async (t) => {
  const f = fixture(t);
  f.secrets.set("private", "secret");
  f.secrets.set("shared", "keep");
  f.db
    .prepare("INSERT INTO model_profiles VALUES(?,?,?,?,?,?)")
    .run(f.project.id, "openai", "url", "model", "private", "default");
  for (const [id, project] of [
    ["c1", f.project.id],
    ["c2", f.other.id],
  ])
    f.db
      .prepare("INSERT INTO connections VALUES(?,?,?,?,?)")
      .run(id, project, "feishu", "{}", "shared");
  const profile = join(f.root, "reference-browser", f.a.id);
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, "cookies"), "private");
  const source = join(f.root, "original.vue");
  writeFileSync(source, "keep");
  symlinkSync(source, join(f.project.workspace, "source-link"));
  f.projects.selectRelease(f.project.id, f.a.id);
  f.deletion.request("project", f.project.id);
  await f.deletion.resume();
  assert(!existsSync(f.project.workspace));
  assert(!existsSync(profile));
  assert(existsSync(source));
  assert(existsSync(f.other.workspace));
  assert.equal(f.projects.state().activeProjectId, f.other.id);
  assert.equal(f.secrets.has("private"), false);
  assert.equal(f.secrets.get("shared"), "keep");
  assert.equal(f.projects.releases(f.other.id).length, 0);
  assert.equal(await f.deletion.resume(), false);
});
test("legacy root release deletion preserves project shared material and newer versions", async (t) => {
  const f = fixture(t);
  f.db
    .prepare("INSERT INTO releases VALUES(?,?,?,?,?,?)")
    .run(f.project.id, f.project.id, "默认版本", "", "", "now");
  const owned = join(f.project.workspace, "source-project");
  mkdirSync(owned);
  writeFileSync(join(owned, "state.json"), "{}");
  const shared = join(f.project.workspace, "memory", "keep.md");
  writeFileSync(shared, "keep");
  f.deletion.request("release", f.project.id);
  await f.deletion.resume();
  assert(!existsSync(owned));
  assert(existsSync(shared));
  assert(existsSync(f.projects.context(f.a.id).workspace));
  assert(f.projects.get(f.project.id));
});
test("failed credential cleanup retains deletion journal and retries safely", async (t) => {
  const f = fixture(t);
  f.db
    .prepare("INSERT INTO model_profiles VALUES(?,?,?,?,?,?)")
    .run(f.project.id, "openai", "url", "model", "token", "default");
  let fails = true;
  f.credentials.delete = async () => {
    if (fails) throw Error("locked");
  };
  f.deletion.request("project", f.project.id);
  await assert.rejects(f.deletion.resume(), /locked/);
  assert(existsSync(f.project.workspace));
  assert(existsSync(join(f.root, "pending-deletion.json")));
  fails = false;
  await f.deletion.resume();
  assert(!existsSync(f.project.workspace));
});
test("active browser prevents deletion before files or credentials are touched", async (t) => {
  const f = fixture(t);
  const profile = join(f.root, "reference-browser", f.a.id);
  mkdirSync(profile, { recursive: true });
  symlinkSync(`host-${process.pid}`, join(profile, "SingletonLock"));
  f.deletion.request("project", f.project.id);
  await assert.rejects(f.deletion.resume(), /独立 Chrome/);
  assert(existsSync(f.project.workspace));
  rmSync(join(profile, "SingletonLock"));
  await f.deletion.resume();
  assert(!existsSync(profile));
});
test("reject unsafe root and version paths without deleting original files", async (t) => {
  const f = fixture(t);
  f.db
    .prepare("UPDATE releases SET relative_path='../original' WHERE id=?")
    .run(f.a.id);
  f.deletion.request("release", f.a.id);
  await assert.rejects(f.deletion.resume(), /版本目录异常/);
  assert(existsSync(f.project.workspace));
});
test("missing workspace and last project can be deleted, yielding empty selection", async (t) => {
  const f = fixture(t);
  rmSync(f.project.workspace, { recursive: true });
  f.deletion.request("project", f.project.id);
  await f.deletion.resume();
  f.deletion.request("project", f.other.id);
  await f.deletion.resume();
  assert.equal(f.projects.state().activeProjectId, null);
  assert.equal(f.projects.state().activeReleaseId, null);
});
