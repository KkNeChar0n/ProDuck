const { app, BrowserWindow, ipcMain } = require("electron");
const {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
} = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const { createServer } = require("node:http");
const assert = require("node:assert/strict");
const root = mkdtempSync(join(tmpdir(), "produck-module-ui-"));
app.setPath("userData", join(root, "app"));
const appRoot = process.env.PRODUCK_TEST_APP_ROOT || resolve(".");
const load = (p) =>
  import(pathToFileURL(join(appRoot, "dist", p + ".js")).href);
async function wait(fn, label) {
  for (let i = 0; i < 250; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error("Timeout: " + label);
}
let server;
(async () => {
  let knowledgeCalls = 0,
    generations = 0,
    repairAllowed = false;
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const p = JSON.parse(body).messages[0].content;
      assert.equal(typeof p, "string");
      assert(p.length < 46000);
      let text = p.startsWith("PRODUCK_CLARIFY_CHECK")
        ? JSON.stringify({
            status: "ready",
            understanding: "按模块理解页面规则",
            unresolved: [],
          })
        : (knowledgeCalls++,
          "## 页面用途\n管理记录，新增后前端列表显示填写内容。\n## 关系\n列表关联新增与详情。\n## 待确认\n暂无。\n## 依据\n当前页面源码展示结构；未观察线上页面。");
      if (p.startsWith("PRODUCK_INDEPENDENT_PAGE")) {
        knowledgeCalls--;
        generations++;
        text = JSON.stringify({
          html: '<html><body><h1>列表</h1><button id="edit">编辑</button><p id="result">旧值</p><script>document.getElementById("edit").onclick=()=>document.getElementById("result").textContent="旧值";</script></body></html>',
          entities: [],
          scenarios: [
            {
              name: "数据",
              purpose: "data",
              steps: [{ action: "expect-text", selector: "h1", value: "列表" }],
            },
            {
              name: "编辑",
              purpose: "flow",
              steps: [
                { action: "click", selector: "#edit" },
                { action: "expect-text", selector: "#result", value: "新值" },
              ],
            },
          ],
        });
      } else if (p.startsWith("PRODUCK_INDEPENDENT_REPAIR_PLAN")) {
        knowledgeCalls--;
        text = JSON.stringify({ chunks: repairAllowed ? [1] : [] });
      } else if (p.startsWith("PRODUCK_INDEPENDENT_REPAIR_PATCH")) {
        knowledgeCalls--;
        text = JSON.stringify({
          patches: [
            { before: 'textContent="旧值"', after: 'textContent="新值"' },
          ],
        });
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end(
        "data: " +
          JSON.stringify({ choices: [{ delta: { content: text } }] }) +
          "\n\ndata: [DONE]\n\n",
      );
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { openProjectDatabase } = await load("projects/storage"),
    { ProjectRepository } = await load("projects/repository"),
    { PrototypeRepository } = await load("prototypes/repository"),
    { SourceProjectService } = await load("source-project/service"),
    { ModelService } = await load("agent/model-service"),
    { registerProjectIpc } = await load("desktop/projects-ipc"),
    { registerModelIpc } = await load("desktop/models-ipc"),
    { registerWorkbenchIpc } = await load("desktop/workbench-ipc");
  await app.whenReady();
  const db = openProjectDatabase(join(root, "db")),
    projects = new ProjectRepository(db, join(root, "state")),
    p = projects.create("模块验收", root),
    id = projects.createRelease(p.id, "V1").id;
  projects.selectRelease(p.id, id);
  const secrets = new Map(),
    models = new ModelService(db, {
      get: async (k) => secrets.get(k),
      set: async (k, v) => secrets.set(k, v),
      delete: async (k) => secrets.delete(k),
    });
  await models.save(id, {
    provider: "openai-compatible",
    endpoint: `http://127.0.0.1:${server.address().port}/v1`,
    model: "fixture",
    token: "synthetic",
  });
  const input = join(root, "input");
  mkdirSync(join(input, "src/views"), { recursive: true });
  writeFileSync(
    join(input, "package.json"),
    '{"dependencies":{"vue":"^3.5.0"}}',
  );
  for (const name of ["Customers", "CustomerCreate", "Reports"])
    writeFileSync(
      join(input, `src/views/${name}.vue`),
      `<template><h1>${name}</h1></template>`,
    );
  const service = new SourceProjectService(
    projects,
    new PrototypeRepository(db, projects),
    models,
  );
  const state = service.import(id, input);
  state.snapshot.pages.forEach((page) => {
    page.moduleId = page.file.includes("Report") ? "reports" : "customers";
    page.moduleTitle = page.moduleId;
  });
  writeFileSync(
    join(projects.context(id).workspace, "source-project/state.json"),
    JSON.stringify(state),
  );
  const win = new BrowserWindow({
      width: 1440,
      height: 960,
      webPreferences: {
        webviewTag: true,
        preload: join(appRoot, "dist/desktop/preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    }),
    wc = win.webContents;
  registerProjectIpc(projects, () => win);
  const stopModels = registerModelIpc(models, () => win, projects),
    stop = registerWorkbenchIpc(db, projects, models, () => win);
  ipcMain.handle("app:info", () => ({
    name: "Produck",
    version: "fixture",
    platform: "darwin",
  }));
  await win.loadFile(join(appRoot, "dist/ui/index.html"));
  const js = (s) => wc.executeJavaScript(s),
    click = (text) =>
      js(
        `(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.includes(${JSON.stringify(text)})&&!b.disabled);if(!b)throw Error('Missing button');b.click()})()`,
      ),
    read = () =>
      js(`window.produck.sourceProject.state(${JSON.stringify(id)})`);
  await wait(
    () => js("!!document.querySelector('#workbench-controls .source-steps')"),
    "workflow",
  );
  await click("2 理解产品");
  await wait(
    () => js("!!document.querySelector('.module-understanding')"),
    "knowledge UI",
  );
  await click("生成模块框架");
  await wait(async () => !!(await read()).knowledge, "framework saved");
  assert.equal(knowledgeCalls, 0);
  await click("开始理解：");
  await wait(
    () => js("!!document.querySelector('.module-review')"),
    "first module review",
  );
  let s = await read();
  const first = s.knowledge.modules[0],
    expected = first.pageIds.length;
  assert.equal(knowledgeCalls, expected);
  assert.equal(s.knowledge.modules[1].status, "pending");
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(knowledgeCalls, expected, "no automatic next module");
  await js(
    `(()=>{const e=document.querySelector('.module-review textarea.source-memory');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,e.value+'\\n用户确认：新增立即显示在列表');e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
  );
  await click("审批通过当前模块");
  await wait(
    async () => (await read()).knowledge.modules[0].status === "approved",
    "first approval persisted",
  );
  assert.equal(knowledgeCalls, expected);
  await wait(
    () =>
      js(
        "[...document.querySelectorAll('button')].some(b=>b.textContent.includes('开始理解：')&&!b.disabled)",
      ),
    "next manual start",
  );
  await click("开始理解：");
  await wait(
    () => js("!!document.querySelector('.module-review')"),
    "second module review",
  );
  await click("审批通过当前模块");
  await wait(
    async () => !!(await read()).approvedMemoryHash,
    "all modules approved",
  );
  assert.equal(knowledgeCalls, 3);
  const index = JSON.parse(
    readFileSync(
      join(
        projects.context(id).workspace,
        "source-project/knowledge/index.json",
      ),
      "utf8",
    ),
  );
  assert(JSON.stringify(index).includes("用户确认：新增立即显示在列表"));
  await click("全部模块已审批，进入绘制");
  await wait(
    () => js("document.body.innerText.includes('逐页制作')"),
    "draw stage",
  );
  console.log(
    "PASS module knowledge UI: framework, sequential page understanding, human-edited approval, no automatic next module, persisted searchable entries and drawing gate",
  );
  const generated = await js(
    `window.produck.sourceProject.generate(${JSON.stringify(id)},${JSON.stringify(state.snapshot.pages[0].id)})`,
  );
  assert.equal(generated.task.state, "failed");
  assert.equal(generations, 1);
  const records = await js(
    `window.produck.clarifications.list(${JSON.stringify(id)})`,
  );
  const failed = records.find(
    (r) => r.status === "failed" && r.operation.action === "generate",
  );
  assert(failed, "failure card should retain its retry operation");
  await js(
    `window.produck.clarifications.retry(${JSON.stringify(id)},${JSON.stringify(failed.id)})`,
  );
  await wait(async () => {
    const s = await read();
    return s.task.action === "validate" && s.task.state === "failed";
  }, "first repair attempt remains resumable");
  await wait(async () => {
    const r = (
      await js(`window.produck.clarifications.list(${JSON.stringify(id)})`)
    ).find((r) => r.id === failed.id);
    return r.updatedAt > failed.updatedAt;
  }, "failure card updated");
  assert.equal(generations, 1);
  repairAllowed = true;
  await js(
    `window.produck.clarifications.retry(${JSON.stringify(id)},${JSON.stringify(failed.id)})`,
  );
  await wait(
    async () => (await read()).task.state === "succeeded",
    "failed card resumes local repair",
  );
  assert.equal(generations, 1, "retry must not regenerate page");
  assert.equal(
    (
      await js(`window.produck.clarifications.list(${JSON.stringify(id)})`)
    ).find((r) => r.id === failed.id).status,
    "complete",
  );
  console.log(
    "PASS failed task card: candidate fingerprint change resumes saved HTML, local patch passes real self-test, no second generation",
  );
  await wc.loadURL("about:blank");
  stopModels();
  await stop();
  win.destroy();
  db.close();
  server.closeAllConnections();
  server.close();
  app.exit(0);
})().catch((e) => {
  console.error(e);
  server?.close();
  app.exit(1);
});
