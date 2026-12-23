const { app, BrowserWindow, ipcMain, dialog } = require("electron");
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
app.on("window-all-closed", () => {});
setTimeout(() => {
  console.error("Knowledge UI smoke did not complete");
  app.exit(1);
}, 180000).unref();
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
let server, debugWindow;
(async () => {
  const imageRequests = [];
  let pageReply;
  let editPlans = 0,
    rejectEditPlan = false;
  let knowledgeCalls = 0,
    generations = 0,
    repairAllowed = false;
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const content = JSON.parse(body).messages[0].content;
      const p = Array.isArray(content)
        ? content.find((c) => c.type === "text").text
        : content;
      if (Array.isArray(content))
        imageRequests.push({
          prompt: p,
          images: content.filter((c) => c.type === "image_url"),
        });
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
          html:
            "<html><head><style>/*" +
            "padding".repeat(7500) +
            '*/</style></head><body><aside id="obsolete">多余提示</aside><h1>列表</h1><button id="edit">编辑</button><p id="result">旧值</p><script>document.getElementById("edit").onclick=()=>document.getElementById("result").textContent="旧值";</script></body></html>',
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
        pageReply = JSON.parse(text);
      } else if (p.startsWith("PRODUCK_INDEPENDENT_EDIT\n")) {
        text = JSON.stringify({
          ...pageReply,
          html: pageReply.html.replace(
            'textContent="旧值"',
            'textContent="新值"',
          ),
        });
      } else if (p.startsWith("PRODUCK_INDEPENDENT_EDIT_PLAN")) {
        editPlans++;
        const index = JSON.parse(p.match(/片段索引：([^\n]+)/)[1]);
        text = JSON.stringify({
          chunks: rejectEditPlan
            ? []
            : [index.find((c) => c.ids.includes("obsolete")).id],
        });
      } else if (p.startsWith("PRODUCK_INDEPENDENT_EDIT_PATCH")) {
        const before = p.match(
          /<aside[^>]*id="obsolete"[^>]*>多余提示<\/aside>/,
        )[0];
        text = JSON.stringify({ patches: [{ before, after: "" }] });
      } else if (p.startsWith("PRODUCK_INDEPENDENT_REPAIR_PLAN")) {
        knowledgeCalls--;
        const index = JSON.parse(p.match(/代码片段索引：([^\n]+)/)[1]);
        text = JSON.stringify({
          chunks: repairAllowed
            ? [index.find((c) => c.preview.startsWith("<script")).id]
            : [],
        });
      } else if (p.startsWith("PRODUCK_INDEPENDENT_REPAIR_PATCH")) {
        knowledgeCalls--;
        text = JSON.stringify({
          patches: [
            { before: 'textContent="旧值"', after: 'textContent="新值"' },
          ],
        });
      }
      // Reproduce the real provider: embedded edit instructions would win over the redundant preflight schema.
      if (
        p.startsWith("PRODUCK_CLARIFY_CHECK") &&
        p.includes("PRODUCK_INDEPENDENT_EDIT")
      )
        text = JSON.stringify({ chunks: [7, 8] });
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
      // This smoke exercises the documented no-renderable-foundation fallback. Reuse has its own end-to-end fixture.
      `<template><h1>${name}</h1></template><script setup>import 'unavailable-fixture-renderer'</script>`,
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
  debugWindow = win;
  registerProjectIpc(projects, () => win);
  // Historical independent candidates keep their edit/retry contract. Source-native generation has a separate smoke.
  const defaultGenerate = SourceProjectService.prototype.generate;
  SourceProjectService.prototype.generate = function (
    id,
    page,
    redraw,
    recovered,
  ) {
    return defaultGenerate.call(
      this,
      id,
      page,
      redraw,
      recovered,
      "independent",
    );
  };
  const stopModels = registerModelIpc(models, () => win, projects),
    stop = registerWorkbenchIpc(db, projects, models, () => win);
  ipcMain.handle("app:info", () => ({
    name: "Produck",
    version: "fixture",
    platform: "darwin",
  }));
  await win.loadFile(join(appRoot, "dist/ui/index.html"));
  const js = (s) =>
      wc.executeJavaScript(s).catch((error) => {
        throw new Error(`Renderer evaluation failed: ${s}`, { cause: error });
      }),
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
  const readyVersion = (await read()).candidates[state.snapshot.pages[0].id];
  await wait(
    () =>
      js(
        `document.querySelector('.agent-panel')?.dataset.prototypeVersion === ${JSON.stringify(readyVersion)}`,
      ),
    "latest edited prototype loaded",
  );
  const pixel = await js(
    "(()=>{const c=document.createElement('canvas');c.width=16;c.height=16;c.getContext('2d').fillRect(0,0,16,16);return c.toDataURL('image/png').split(',')[1]})()",
  );
  const paste = (selector) =>
    js(
      `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('input missing');const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(atob(${JSON.stringify(pixel)}),c=>c.charCodeAt(0))],'fixture.png',{type:'image/png'}));e.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));})()`,
    );
  await paste('textarea[aria-label="修改要求"]');
  await wait(
    () => js("!!document.querySelector('.agent-panel .prompt-images img')"),
    "main composer clipboard thumbnail",
  );
  await js(
    "document.querySelector('.agent-panel .prompt-images button').click()",
  );
  assert.equal(
    await js(
      "document.querySelectorAll('.agent-panel .prompt-images img').length",
    ),
    0,
  );
  await click("Talk");
  await wait(
    () => js("!!document.querySelector('.talk-dialog textarea')"),
    "Talk opened",
  );
  await paste(".talk-dialog textarea");
  await wait(
    () => js("!!document.querySelector('.talk-compose .prompt-images img')"),
    "Talk clipboard thumbnail",
  );
  await js("document.querySelector('.talk-compose').requestSubmit()");
  await wait(
    async () =>
      imageRequests.some(
        (r) => r.prompt.includes("Produck Talk") && r.images.length === 1,
      ) &&
      (await js(
        "document.querySelectorAll('.talk-message.assistant').length > 0 && !Array.from(document.querySelectorAll('.talk-compose button')).some(button => button.textContent.includes('停止回复'))",
      )),
    "image-only talk reply",
  );
  assert(
    imageRequests.some(
      (r) => r.prompt.includes("Produck Talk") && r.images.length === 1,
    ),
  );
  const talk = await js(`window.produck.talk.history(${JSON.stringify(id)})`);
  assert.equal(talk.messages[0].images.length, 1);
  await js("document.querySelector('[aria-label=\"关闭 Talk\"]').click()");
  const editPreflights = imageRequests.filter((r) =>
    r.prompt.startsWith("PRODUCK_CLARIFY_CHECK"),
  ).length;
  const baseline = (await read()).candidates[state.snapshot.pages[0].id];
  await wait(
    () => js("!!document.querySelector('.element-editor')"),
    "prototype ready for edit",
  );
  await paste('textarea[aria-label="修改要求"]');
  await wait(
    () =>
      js(
        "document.querySelectorAll('.agent-panel .prompt-images img').length === 1",
      ),
    "first reference",
  );
  await paste('textarea[aria-label="修改要求"]');
  await wait(
    () =>
      js(
        "document.querySelectorAll('.agent-panel .prompt-images img').length === 2",
      ),
    "second reference",
  );
  await paste('textarea[aria-label="修改要求"]');
  await wait(
    () =>
      js(
        "document.querySelectorAll('.agent-panel .prompt-images img').length === 3",
      ),
    "third reference",
  );
  await js(
    `(()=>{const e=document.querySelector('textarea[aria-label="修改要求"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'没有这个多余提示，请删除');e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
  );
  await js(
    "(()=>{const b=document.querySelector('[aria-label=\"发送修改要求\"]');b.click();b.click()})()",
  );
  await wait(
    () =>
      js(
        "document.querySelector('.composer-feedback')?.textContent.includes('已提交')",
      ),
    "visible submission feedback",
  );
  await wait(async () => {
    const s = await read();
    return s.task.action === "edit" && s.task.state === "succeeded";
  }, "large page edit after real submit");
  await wait(
    () =>
      js(
        "document.querySelector('.composer-feedback')?.textContent.includes('修改已保存')",
      ),
    "visible saved feedback",
  );
  const editedId = (await read()).candidates[state.snapshot.pages[0].id];
  assert.notEqual(editedId, baseline);
  const updated = service.revision(id, editedId);
  assert(!updated.independent.html.includes('id="obsolete"'));
  assert(updated.independent.html.includes("padding".repeat(7500)));
  assert(
    imageRequests.some(
      (r) =>
        r.prompt.startsWith("PRODUCK_INDEPENDENT_EDIT_PLAN") &&
        r.images.length === 3,
    ),
  );
  assert(
    imageRequests.some(
      (r) =>
        r.prompt.startsWith("PRODUCK_INDEPENDENT_EDIT_PATCH") &&
        r.images.length === 3,
    ),
  );
  console.log(
    "PASS actual submit: large page plus three images, immediate feedback, bounded edit changes selected markup, unrelated HTML preserved; Talk image persisted",
  );
  assert.equal(editPlans, 1, "double click must submit only once");
  assert.equal(
    imageRequests.filter((r) => r.prompt.startsWith("PRODUCK_CLARIFY_CHECK"))
      .length,
    editPreflights,
    "edits must not perform a conflicting preflight",
  );
  const finishedEdits = await js(
    `window.produck.clarifications.list(${JSON.stringify(id)})`,
  );
  assert(
    finishedEdits.some(
      (r) => r.operation.action === "edit" && r.status === "complete",
    ),
    "edit completion must close the matching operation",
  );
  rejectEditPlan = true;
  await wait(
    () =>
      js(
        "!document.querySelector('textarea[aria-label=\"修改要求\"]').disabled",
      ),
    "composer available",
  );
  await paste('textarea[aria-label="修改要求"]');
  await wait(
    () =>
      js(
        "document.querySelectorAll('.agent-panel .prompt-images img').length === 1",
      ),
    "failure reference retained",
  );
  await js(
    `(()=>{const e=document.querySelector('textarea[aria-label="修改要求"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'再次调整');e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
  );
  await js(
    "(()=>{const b=document.querySelector('[aria-label=\"发送修改要求\"]');b.click();b.click()})()",
  );
  await wait(
    () =>
      js(
        "document.querySelector('.composer .error')?.textContent.includes('保留')",
      ),
    "failure visible beside composer",
  );
  assert.equal(
    await js(
      "document.querySelector('textarea[aria-label=\"修改要求\"]').value",
    ),
    "再次调整",
  );
  assert.equal(
    await js(
      "document.querySelectorAll('.agent-panel .prompt-images img').length",
    ),
    1,
  );
  assert.equal((await read()).candidates[state.snapshot.pages[0].id], editedId);
  console.log(
    "PASS submit failure: local error feedback, prompt and image retained, no replacement of prior candidate",
  );
  await js(
    `window.produck.workbench.recordCheck(${JSON.stringify(id)},${JSON.stringify(editedId)},"filter","failed","fixture: reviewer confirms checker false positive")`,
  );
  await wait(
    () =>
      js(
        "(()=>{const button=[...document.querySelectorAll('button')].find(b=>b.textContent==='人工确认通过'&&!b.disabled);if(!button)return false;button.click();return true})()",
      ),
    "manual approval available",
  );
  await wait(
    async () =>
      (
        await js(`window.produck.workbench.versions(${JSON.stringify(id)})`)
      ).find((v) => v.id === editedId)?.approved,
    "manual approval persisted",
  );
  const accepted = await js(
    `window.produck.workbench.details(${JSON.stringify(id)},${JSON.stringify(editedId)})`,
  );
  assert.equal(accepted.approval.mode, "manual");
  assert(accepted.approval.failedChecks.includes("filter"));
  assert.equal(
    (
      await js(
        `window.produck.workbench.checks(${JSON.stringify(id)},${JSON.stringify(editedId)})`,
      )
    )[0].result,
    "failed",
  );
  console.log(
    "PASS manual approval UI: explicit click bypasses failed check, preserves original evidence and audit record",
  );
  const beforeRestart = await read();
  const beforeVersions = await js(
    `window.produck.workbench.versions(${JSON.stringify(id)})`,
  );
  const originalDialog = dialog.showMessageBox;
  let restartResponse = 0,
    restartDialogs = 0;
  dialog.showMessageBox = async (_win, options) => {
    assert.equal(options.title, "重新绘制全部页面");
    assert.equal(options.defaultId, 0);
    assert.equal(options.cancelId, 0);
    restartDialogs++;
    return { response: restartResponse };
  };
  assert(
    await js(
      `(()=>{const button=[...document.querySelectorAll('button')].find(b=>b.textContent==='重新绘制全部页面');const pending=document.querySelector('.page-review-section[data-approved="false"]');return !!button&&pending?.contains(button)&&[...pending.querySelectorAll('.source-page')].every(p=>!!(p.compareDocumentPosition(button)&Node.DOCUMENT_POSITION_FOLLOWING))})()`,
    ),
    "redraw-all is below pending pages, with a single button",
  );
  assert.equal(
    await js(
      "[...document.querySelectorAll('button')].filter(b=>b.textContent==='重新绘制全部页面').length",
    ),
    1,
  );
  await click("重新绘制全部页面");
  await wait(() => restartDialogs === 1, "restart confirmation cancelled");
  assert.deepEqual((await read()).candidates, beforeRestart.candidates);
  await wait(
    () =>
      js(
        "[...document.querySelectorAll('button')].some(b=>b.textContent==='重新绘制全部页面'&&!b.disabled)",
      ),
    "restart ready",
  );
  restartResponse = 1;
  await click("重新绘制全部页面");
  await wait(
    async () => Object.keys((await read()).candidates).length === 0,
    "restart clears active drawing queue",
  );
  const restarted = await read();
  assert.deepEqual(restarted.knowledge, beforeRestart.knowledge);
  assert.equal(restarted.approvedMemoryHash, beforeRestart.approvedMemoryHash);
  assert.equal(restarted.task, undefined);
  assert.deepEqual(
    await js(`window.produck.workbench.versions(${JSON.stringify(id)})`),
    beforeVersions,
  );
  assert(restarted.archivedPrototypeIds.includes(editedId));
  await wait(
    () =>
      js(
        "[...document.querySelectorAll('.page-task-actions button')].some(b=>b.textContent==='制作独立原型'&&!b.disabled)",
      ),
    "first page available after restart",
  );
  assert.equal(
    await js("document.querySelector('.source-version-tools select').value"),
    "",
  );
  await js(
    `(()=>{const e=document.querySelector('.source-version-tools select');e.value=${JSON.stringify(editedId)};e.dispatchEvent(new Event('change',{bubbles:true}))})()`,
  );
  await wait(
    () =>
      js(
        "document.querySelector('.source-version-tools summary')?.textContent.includes('历史记录可查看')",
      ),
    "archived prototype is history",
  );
  await wait(
    () => js("!!document.querySelector('.prototype-self-check')"),
    "archived prototype finished loading",
  );
  dialog.showMessageBox = originalDialog;
  console.log(
    "PASS restart drawing UI: native cancel unchanged, confirmed reset preserves approved knowledge/source/history, clears current queue, first page available, old prototypes marked historical",
  );
  await wc.loadURL("about:blank");
  stopModels();
  await stop();
  win.destroy();
  db.close();
  server.closeAllConnections();
  server.close();
  app.exit(0);
})().catch(async (e) => {
  console.error(e);
  if (debugWindow)
    console.error(
      await debugWindow.webContents.executeJavaScript(
        "JSON.stringify({composer:document.querySelector('.composer')?.innerText,images:document.querySelectorAll('.agent-panel .prompt-images img').length})",
      ),
    );
  server?.close();
  app.exit(1);
});
