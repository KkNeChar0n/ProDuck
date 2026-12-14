const { app, BrowserWindow } = require("electron");
const { mkdtempSync, existsSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");
const root = mkdtempSync(join(tmpdir(), "produck-delete-startup-"));
app.setPath("userData", root);
const applicationRoot = process.env.PRODUCK_TEST_APP_ROOT || resolve(".");
const load = (p) =>
  import(pathToFileURL(join(applicationRoot, "dist", p + ".js")).href);
(async () => {
  const { openProjectDatabase } = await load("projects/storage");
  const { ProjectRepository } = await load("projects/repository");
  const { ProjectDeletion } = await load("projects/deletion");
  const db = openProjectDatabase(join(root, "projects.sqlite"));
  const projects = new ProjectRepository(
    db,
    join(root, "workspace-state.json"),
  );
  const project = projects.create("待删除项目", root);
  const release = projects.createRelease(project.id, "待删除版本");
  projects.selectRelease(project.id, release.id);
  const source = join(root, "original-source.txt");
  writeFileSync(source, "keep");
  new ProjectDeletion(db, projects, { delete: async () => {} }, root).request(
    "project",
    project.id,
  );
  db.close();
  // Real production entry: startup must finish deletion before exposing any UI/services.
  await load("desktop/main");
  let ready = false;
  for (let i = 0; i < 200; i++) {
    const win = BrowserWindow.getAllWindows()[0];
    if (win && !win.webContents.isLoading()) {
      ready = await win.webContents
        .executeJavaScript(
          "Boolean(window.produck && document.body.innerText.includes('创建第一个项目'))",
        )
        .catch(() => false);
      if (ready) break;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  assert(ready, "production startup should display empty project state");
  assert(!existsSync(project.workspace));
  assert(!existsSync(join(root, "pending-deletion.json")));
  assert(existsSync(source));
  console.log(
    "PASS production startup: queued deletion completed before UI; empty state and original source preserved",
  );
  app.quit();
})().catch((e) => {
  console.error(e);
  app.exit(1);
});
