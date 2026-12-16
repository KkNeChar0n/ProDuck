const { app, BrowserWindow, dialog, webContents } = require("electron");
const {
  existsSync,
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
const applicationRoot = process.env.PRODUCK_TEST_APP_ROOT || resolve(".");
const root = mkdtempSync(join(tmpdir(), "produck-source-desktop-")),
  input = join(root, "source");
mkdirSync(join(input, "src/views"), { recursive: true });
mkdirSync(join(input, "src/layouts"));
mkdirSync(join(input, "public"));
writeFileSync(
  join(input, "package.json"),
  JSON.stringify({ name: "sample-product", dependencies: { vue: "^3.5.0" } }),
);
writeFileSync(join(input, "src/main.js"), "import './style.css'");
writeFileSync(
  join(input, "src/style.css"),
  "body{margin:0;font:14px system-ui;background:#f6f7f9;color:#223}button,input{font:inherit;padding:8px;border:1px solid #ccd;border-radius:5px}button{cursor:pointer;background:#fff}",
);
writeFileSync(
  join(input, "src/layouts/MainLayout.vue"),
  `<template><aside style="position:fixed;width:180px;height:100vh;background:#24364b;color:white;padding:20px;box-sizing:border-box">Sample product<p>客户</p><img src="/logo.svg" width="40"></aside><main style="margin-left:180px;padding:30px"><router-view/></main></template>`,
);
writeFileSync(
  join(input, "public/logo.svg"),
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="18" fill="#aacc88"/></svg>',
);
const page = `<template><section><h1>客户管理</h1><button id="to-report" @click="router.push({name:'Reports',query:{from:'customers'}})">查看报表</button><button id="add" @click="open=true">新建客户</button><p class="customer-row" v-for="item in items" :key="item.id">{{item.name}}</p><dialog :open="open"><label>名称<input id="name" v-model="name"></label><button id="save" @click="save">保存</button><button @click="open=false">取消</button></dialog><form id="offline-form" @submit.prevent="advance"><input id="offline-email" type="email" required v-model="offlineEmail"><button id="offline-next">下一步</button></form><p id="offline-error">{{offlineError}}</p><p id="offline-step">{{offlineStep}}</p></section></template><script setup>import {useRouter} from 'vue-router';const router=useRouter();import {ref,onMounted} from 'vue';import axios from 'axios';import Cookies from 'js-cookie';if(Cookies.get('preview-user')!==undefined)throw new Error('cookie leaked across previews');Cookies.set('preview-user','mock-only');if(Cookies.get('preview-user')!=='mock-only')throw new Error('cookie write failed');Cookies.remove('preview-user');if(Cookies.get('preview-user')!==undefined)throw new Error('cookie remove failed');const offlineEmail=ref(''),offlineError=ref(''),offlineStep=ref(1);async function advance(){if(offlineEmail.value==='blocked@example.com'){offlineError.value='该邮箱不允许提交';return}await axios.post('/offline-submit-not-configured',{email:offlineEmail.value});offlineStep.value=2}const items=ref([]),name=ref(''),open=ref(false);onMounted(async()=>{items.value=(await axios.get('/items')).data});async function save(){items.value.push((await axios.post('/items',{name:name.value})).data);open.value=false}</script><style scoped>h1{font-size:24px}dialog{position:fixed;top:25%;border:1px solid #ccd;border-radius:12px;padding:30px}label{display:block;margin-bottom:20px}</style>`;
writeFileSync(join(input, "src/views/Customers.vue"), page);
writeFileSync(
  join(input, "src/views/Reports.vue"),
  "<template><h1>报表</h1><p id=route-from>{{route.query.from}}</p></template><script setup>import {useRoute} from 'vue-router';const route=useRoute()</script>",
);
writeFileSync(join(input, "src/.env"), "PRIVATE_FIXTURE=not-imported");
app.setPath("userData", join(root, "profile"));
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] });
let server,
  held = false,
  fail = false,
  requestCount = 0,
  clarificationRounds = 2;
const mocks = {
  responses: [
    {
      url: "/offline-submit-not-configured",
      method: "post",
      data: { success: true },
    },
  ],
  demo: {
    version: 1,
    entities: [
      {
        id: "customers",
        key: "id",
        rows: [
          { id: 1, name: "示例客户" },
          { id: 2, name: "客户乙" },
          { id: 3, name: "客户丙" },
        ],
      },
    ],
    handlers: [
      {
        url: "/items",
        method: "get",
        entity: "customers",
        action: "list",
        response: "$rows",
      },
      {
        url: "/items",
        method: "post",
        entity: "customers",
        action: "create",
        response: "$record",
      },
    ],
  },
};
async function wait(check, label = "condition") {
  for (let i = 0; i < 180; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("Timed out: " + label);
}
(async () => {
  server = createServer((req, res) => {
    if (req.method === "GET") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(
        `<html><head><title>${req.url.includes("reports") ? "报表" : "客户管理"}</title></head><body><nav><div role="group" aria-label="业务中心"><a href="/live/customers">客户管理</a><a href="/live/reports">报表</a></div></nav><h1>线上关系验证页面</h1></body></html>`,
      );
      return;
    }
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      requestCount++;
      if (held) return;
      if (fail) {
        res.writeHead(503);
        res.end("fixture unavailable");
        return;
      }
      const data = JSON.parse(body),
        rawContent = data.messages?.[0]?.content ?? "",
        prompt =
          typeof rawContent === "string"
            ? rawContent
            : rawContent
                .filter((p) => p.type === "text")
                .map((p) => p.text)
                .join("\n");
      let content = prompt.startsWith("PRODUCK_CLARIFY_CHECK")
        ? JSON.stringify({
            status: "ready",
            understanding: "按已审核源码完成离线演示并保留前端校验",
            unresolved: [],
          })
        : prompt.startsWith("PRODUCK_KNOWLEDGE_PAGE")
          ? "# 产品理解\n管理客户名单。客户模块支持列表、新建和保存；后端业务规则待确认。"
          : prompt.startsWith("对原型副本")
            ? JSON.stringify({
                patches: [
                  {
                    path: "src/views/Customers.vue",
                    before: "新建客户",
                    after: "新增客户",
                  },
                ],
              })
            : prompt.includes("PRD 草稿")
              ? "# 客户管理 PRD\n## 目标\n管理客户名单。\n## 验收\n新增后显示模拟结果。"
              : JSON.stringify(mocks);
      if (prompt.startsWith("PRODUCK_TEST_PLAN")) {
        const scenarios = prompt.includes("当前页面 src/views/Reports.vue")
          ? [
              {
                name: "报表页面内容",
                purpose: "data",
                steps: [
                  { action: "expect-text", selector: "h1", value: "报表" },
                ],
              },
            ]
          : [
              {
                name: "列表演示记录",
                purpose: "data",
                steps: [
                  { action: "expect-count", selector: ".customer-row", min: 3 },
                  {
                    action: "expect-text",
                    selector: ".customer-row:first-of-type",
                    value: "示例客户",
                  },
                ],
              },
              {
                name: "新增后列表增加",
                purpose: "flow",
                steps: [
                  { action: "click", selector: "#add" },
                  { action: "fill", selector: "#name", value: "演示新增" },
                  { action: "click", selector: "#save" },
                  { action: "expect-count", selector: ".customer-row", min: 4 },
                  {
                    action: "expect-text",
                    selector: ".customer-row:nth-of-type(4)",
                    value: "演示新增",
                  },
                ],
              },
              {
                name: "必填邮箱校验",
                purpose: "validation",
                steps: [
                  { action: "fill", selector: "#offline-email", value: "" },
                  { action: "click", selector: "#offline-next" },
                  { action: "expect-invalid", selector: "#offline-email" },
                  {
                    action: "expect-text",
                    selector: "#offline-step",
                    value: "1",
                  },
                ],
              },
              {
                name: "有效邮箱继续",
                purpose: "flow",
                steps: [
                  {
                    action: "fill",
                    selector: "#offline-email",
                    value: "demo@example.com",
                  },
                  { action: "click", selector: "#offline-next" },
                  {
                    action: "expect-text",
                    selector: "#offline-step",
                    value: "2",
                  },
                ],
              },
              {
                name: "关联报表",
                purpose: "flow",
                steps: [
                  { action: "click", selector: "#to-report" },
                  { action: "expect-route", value: "/Reports?from=customers" },
                ],
              },
            ];
        content = JSON.stringify({ scenarios });
      }
      if (
        prompt.startsWith("PRODUCK_CLARIFY_CHECK") &&
        clarificationRounds > 0
      ) {
        content = JSON.stringify({
          status: "needs_input",
          blocking: true,
          question:
            clarificationRounds === 2
              ? "两份交接资料描述的是不同产品，本次以哪份目标为准？"
              : "两套核心流程互相冲突，本次采用哪一套？",
          reason: "缺少关键目标，无法选择应制作的产品和核心流程",
          options: ["以当前版本已确认规则为准", "先补充目标"],
        });
        clarificationRounds--;
      }
      if (prompt.startsWith("PRODUCK_NAVIGATION")) {
        const pages = JSON.parse(
          prompt.split("页面：")[1].split("\n观察证据：")[0],
        );
        const evidence = JSON.parse(prompt.split("\n观察证据：")[1]);
        content = JSON.stringify({
          matches: evidence.map((i) => ({
            id: i.id,
            pageId: pages.find((p) => p.title === i.label)?.id ?? null,
            reason: "fixture title match",
          })),
        });
      }
      if (prompt.startsWith("你是 Produck Talk"))
        content =
          "可以先讨论当前客户页面的布局，建议保持列表与新增入口清晰。这里仅讨论，不修改原型。";
      res.setHeader("Content-Type", "text/event-stream");
      res.end(
        "data: " +
          JSON.stringify({ choices: [{ delta: { content } }] }) +
          "\n\ndata: [DONE]\n\n",
      );
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  if (process.argv.includes("--without-cli")) {
    const empty = join(root, "empty-path");
    mkdirSync(empty);
    process.env.PATH = empty;
  }
  const [
    { openProjectDatabase },
    { ProjectRepository },
    { ModelService },
    { registerProjectIpc },
    { registerModelIpc },
    { registerWorkbenchIpc },
  ] = await Promise.all(
    [
      "projects/storage",
      "projects/repository",
      "agent/model-service",
      "desktop/projects-ipc",
      "desktop/models-ipc",
      "desktop/workbench-ipc",
    ].map(
      (p) =>
        import(pathToFileURL(join(applicationRoot, "dist", p + ".js")).href),
    ),
  );
  await app.whenReady();
  const db = openProjectDatabase(join(root, "db")),
    projects = new ProjectRepository(db, join(root, "state"));
  const credentials = new Map();
  const models = new ModelService(db, {
    get: async (k) => credentials.get(k),
    set: async (k, v) => credentials.set(k, v),
    delete: async (k) => credentials.delete(k),
  });
  const window = new BrowserWindow({
    width: 1440,
    height: 960,
    show: true,
    webPreferences: {
      webviewTag: true,
      preload: join(applicationRoot, "dist/desktop/preload.cjs"),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  const wc = window.webContents;
  wc.on("console-message", (e) => {
    if (e.level === "error") console.error("renderer:", e.message);
  });
  const deletionRequests = [];
  registerProjectIpc(
    projects,
    () => window,
    (kind, id) => deletionRequests.push({ kind, id }),
  );
  const stopModels = registerModelIpc(models, () => window, projects);
  // This suite retains the historical compiled-prototype workflow fixtures.
  // independent-prototype-smoke exercises the production default separately.
  const { SourceProjectService: LegacyFixtureService } = await import(
    pathToFileURL(join(applicationRoot, "dist/source-project/service.js")).href
  );
  LegacyFixtureService.prototype.generate =
    LegacyFixtureService.prototype.generateLegacy;
  const stop = registerWorkbenchIpc(db, projects, models, () => window);
  require("electron").ipcMain.handle("app:info", () => ({
    name: "Produck",
    version: "test",
    platform: process.platform,
  }));
  await window.loadFile(join(applicationRoot, "dist/ui/index.html"));
  const invoke = (method, ...args) => {
    console.log("CALL", method);
    return wc.executeJavaScript(
      `window.produck.${method}(${args.map((a) => (a === undefined ? "undefined" : JSON.stringify(a))).join(",")})`,
    );
  };
  let state = await invoke("projects.create", "源码验证项目");
  const project = state.projects[0];
  state = await invoke("releases.create", project.id, "V1.0.0");
  const id = state.activeReleaseId;
  await models.save(id, {
    provider: "openai-compatible",
    endpoint: `http://127.0.0.1:${server.address().port}/v1`,
    model: "fixture",
    token: "synthetic-source-test",
  });
  const reloaded = new Promise((r) => wc.once("did-finish-load", r));
  wc.reload();
  await reloaded;
  await wait(
    () =>
      wc.executeJavaScript(
        "!!document.querySelector('#workbench-controls .source-steps')",
      ),
    "right workflow",
  );
  assert.equal(
    await wc.executeJavaScript("typeof window.produck.discovery"),
    "undefined",
  );
  assert.equal(
    await wc.executeJavaScript("typeof window.produck.workbench.open"),
    "undefined",
  );
  assert.equal(
    await wc.executeJavaScript(
      "!!document.querySelector('[aria-label=本地项目目录]')",
    ),
    false,
  );
  assert.equal(
    await wc.executeJavaScript("!!document.querySelector('.composer')"),
    false,
  );
  assert.equal(
    await wc.executeJavaScript("!!document.querySelector('.model-work')"),
    false,
  );
  await wc.executeJavaScript(
    "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('跳过，暂无交接资料')).click()",
  );
  await wait(
    () =>
      wc.executeJavaScript(
        "!!document.querySelector('[aria-label=本地项目目录]')",
      ),
    "source directory belongs to understanding",
  );
  const imported = await invoke("sourceProject.import", id, input);
  assert.equal(imported.snapshot.pages.length, 2);
  assert(!imported.snapshot.files.some((f) => f.path.includes(".env")));
  const pageId = imported.snapshot.pages.find((p) =>
      p.file.endsWith("/Customers.vue"),
    ).id,
    otherId = imported.snapshot.pages.find((p) =>
      p.file.endsWith("/Reports.vue"),
    ).id;
  assert(imported.snapshot.pages.every((p) => p.description && p.reviewHint));
  // Reproduce the user's default selection: existing source page + read current URL.
  await wait(
    () =>
      wc.executeJavaScript(
        "document.querySelector('[aria-label=\"参考对应的页面\"]')?.options.length===3",
      ),
    "reference page index",
  );
  const referenceUrl =
    "http://127.0.0.1:" +
    server.address().port +
    imported.snapshot.pages.find((p) => p.id === pageId).route;
  await wc.executeJavaScript(
    `(()=>{const panel=document.querySelector('[aria-label="浏览器视觉参考"]');panel.open=true;panel.querySelectorAll('details').forEach(d=>d.open=true);const input=panel.querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(referenceUrl)});input.dispatchEvent(new Event('input',{bubbles:true}))})()`,
  );
  await wc.executeJavaScript(
    "[...document.querySelectorAll('[aria-label=\"浏览器视觉参考\"] button')].find(b=>b.textContent==='打开参考 Chrome').click()",
  );
  await wait(
    () =>
      wc.executeJavaScript(
        "document.querySelector('[aria-label=\"浏览器视觉参考\"] [role=status]')?.textContent.includes('Chrome 已打开')",
      ),
    "reference Chrome opened",
  );
  assert.equal(
    await wc.executeJavaScript(
      "document.querySelector('[aria-label=\"参考对应的页面\"]').value",
    ),
    "",
  );
  await wc.executeJavaScript(
    "[...document.querySelectorAll('[aria-label=\"浏览器视觉参考\"] button')].find(b=>b.textContent==='已登录，允许自动浏览').click()",
  );
  await wait(
    async () =>
      (await invoke("sourceProject.state", id)).browserReference?.authorized,
    "one-time browser authorization",
  );
  assert.equal(
    Object.keys((await invoke("sourceProject.state", id)).references || {})
      .length,
    0,
    "authorization does not capture the current page",
  );
  await wc.executeJavaScript(
    "[...document.querySelectorAll('[aria-label=\"浏览器视觉参考\"] button')].find(b=>b.textContent==='关闭自动浏览').click()",
  );
  await wait(
    async () =>
      !(await invoke("sourceProject.state", id)).browserReference?.authorized,
    "browser authorization revoked",
  );
  const beforeReferenceRequests = requestCount;
  await wc.executeJavaScript(
    "[...document.querySelectorAll('[aria-label=\"浏览器视觉参考\"] button')].find(b=>b.textContent==='读取当前页作为补充').click()",
  );
  await wait(
    () =>
      wc.executeJavaScript(
        "document.querySelector('[aria-label=\"浏览器视觉参考\"] [role=status]')?.textContent.includes('已保存「客户管理」')",
      ),
    "default capture visibly bound to existing page",
  );
  const referenceState = await invoke("sourceProject.state", id);
  assert.equal(referenceState.snapshot.pages.length, 2);
  assert.equal(referenceState.lastReferencePageId, pageId);
  assert(referenceState.references[pageId]);
  assert.equal(requestCount, beforeReferenceRequests);
  const referenceStatePath = join(
    projects.context(id).workspace,
    "source-project/state.json",
  );
  const ambiguous = structuredClone(referenceState);
  ambiguous.snapshot.pages.push({
    ...ambiguous.snapshot.pages.find((p) => p.id === pageId),
    id: "ambiguous-page",
    title: "另一客户页面",
  });
  writeFileSync(referenceStatePath, JSON.stringify(ambiguous));
  await wait(
    () =>
      wc.executeJavaScript(
        "document.querySelector('[aria-label=\"参考对应的页面\"]')?.options.length===4",
      ),
    "ambiguous route fixture",
  );
  await wc.executeJavaScript(
    "[...document.querySelectorAll('[aria-label=\"浏览器视觉参考\"] button')].find(b=>b.textContent==='读取当前页作为补充').click()",
  );
  await wait(
    () =>
      wc.executeJavaScript(
        "document.querySelector('[aria-label=\"浏览器视觉参考\"] [role=alert]')?.textContent.includes('多个页面')",
      ),
    "capture failure visible next to buttons",
  );
  writeFileSync(referenceStatePath, JSON.stringify(referenceState));
  console.log(
    "PASS reference UI: default URL binding, success feedback, no duplicate page and visible ambiguity error",
  );

  const statePath = join(
    projects.context(id).workspace,
    "source-project/state.json",
  );
  const legacyState = JSON.parse(readFileSync(statePath, "utf8"));
  for (const p of legacyState.snapshot.pages) {
    delete p.description;
    delete p.reviewHint;
  }
  writeFileSync(statePath, JSON.stringify(legacyState));
  const upgraded = await invoke("sourceProject.state", id);
  assert(
    upgraded.snapshot.pages.every((p) => p.description && p.reviewHint),
    "existing projects get descriptions",
  );
  await invoke("sourceProject.prepareKnowledge", id);
  let result = await invoke("sourceProject.understand", id);
  assert.equal(result.task.state, "waiting-input");
  assert.deepEqual(result.candidates, {});
  await wait(
    () =>
      wc.executeJavaScript(
        "!!document.querySelector('.clarification-card input[type=radio]')",
      ),
    "clarification choices visible",
  );
  await wc.executeJavaScript(
    "document.querySelector('.clarification-card input[type=radio]').click(); document.querySelector('.clarification-card form').requestSubmit()",
  );
  await wait(
    () =>
      wc.executeJavaScript(
        "document.querySelector('.clarification-card')?.innerText.includes('两套核心流程互相冲突')",
      ),
    "follow-up question visible",
  );
  await wc.executeJavaScript(
    `(() => { const t=document.querySelector('[aria-label="我的真实想法"]'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'保留全部前端校验，允许离线模拟'); t.dispatchEvent(new Event('input',{bubbles:true})); })()`,
  );
  await wc.executeJavaScript(
    "document.querySelector('.clarification-card form').requestSubmit()",
  );
  await wait(
    async () =>
      (await invoke("sourceProject.state", id)).task.state === "succeeded",
    "answer resumes understanding",
  );
  result = await invoke("sourceProject.state", id);
  const clarificationHistory = await invoke("clarifications.list", id);
  assert.equal(clarificationHistory[0].history.length, 2);
  assert.equal(clarificationHistory[0].status, "complete");
  while (result.knowledge.modules.some((m) => m.status !== "approved")) {
    const module = result.knowledge.modules.find(
      (m) => m.status !== "approved",
    );
    if (module.status === "pending") {
      result = await invoke("sourceProject.understand", id);
      assert.equal(result.task.state, "succeeded", result.task.message);
      continue;
    }
    result = await invoke("sourceProject.approveModule", id, module.id, {
      summary: module.summary,
      pages: module.pageIds.map((pageId) => ({
        pageId,
        markdown: module.pages[pageId].markdown,
      })),
    });
  }
  result = await invoke("sourceProject.generate", id, pageId);
  assert.equal(result.task.state, "succeeded", result.task.message);
  let version = result.candidates[pageId];
  const { SourceProjectService } = await import(
    join(applicationRoot, "dist/source-project/service.js")
  );
  const { PrototypeRepository } = await import(
    join(applicationRoot, "dist/prototypes/repository.js")
  );
  const legacyRepo = new PrototypeRepository(db, projects);
  const savedRead = legacyRepo.read.bind(legacyRepo),
    originalHtml = savedRead(id, version);
  const legacyDetails = legacyRepo.details(id, version);
  legacyRepo.details = () => legacyDetails;
  legacyRepo.read = (scope, versionId) =>
    savedRead(scope, versionId)
      .replace('id="produck-offline-banner"', 'id="legacy-banner"')
      .replace(/data-produck-runtime="[^"]+"/, 'data-produck-runtime="legacy"');
  const beforeUpgradeRequests = requestCount;
  const legacyPreview = await new SourceProjectService(
    projects,
    legacyRepo,
    models,
  ).previewHtml(id, version);
  assert(
    legacyPreview.includes('id="produck-offline-banner"'),
    "legacy source preview gets offline layer",
  );
  assert.equal(
    requestCount,
    beforeUpgradeRequests,
    "upgrade makes no model requests",
  );
  assert.equal(
    savedRead(id, version),
    originalHtml,
    "upgrade preserves original artifact",
  );

  await wc.executeJavaScript(
    "Array.from(document.querySelectorAll('.source-steps button')).find(b=>b.textContent.includes('绘制原型')).click()",
  );
  await wait(
    () =>
      wc.executeJavaScript("!!document.querySelector('.source-version-tools')"),
    "candidate",
  );
  await wait(
    () =>
      webContents
        .getAllWebContents()
        .some((w) => w !== wc && w.getURL().startsWith("data:text/html")),
    "preview",
  );
  const preview = () =>
    webContents
      .getAllWebContents()
      .filter((w) => w !== wc && w.getURL().startsWith("data:text/html"))
      .at(-1);
  await wait(
    () =>
      preview()?.executeJavaScript(
        "document.body.innerText.includes('示例客户')",
      ),
    "mock list",
  );
  require("electron").ipcMain.removeHandler("preview:data");
  assert.equal(await invoke("workbench.runtimeIssue", id, version), null);
  // The following remake and save exercise a recreated guest with no global data handler.
  const beforeRemake = version,
    beforeRemakeRequests = requestCount;
  await wc.executeJavaScript(
    "Array.from(document.querySelectorAll('.source-page button')).find(b=>b.textContent.trim()==='按新方式重绘').click()",
  );
  await wait(async () => {
    const state = await invoke("sourceProject.state", id);
    return (
      state.task.state === "succeeded" &&
      state.candidates[pageId] !== beforeRemake
    );
  }, "remaking from the saved page");
  version = (await invoke("sourceProject.state", id)).candidates[pageId];
  assert.equal(
    (await invoke("workbench.versions", id)).find((v) => v.id === version)
      .baselineId,
    beforeRemake,
  );
  assert.equal(
    requestCount,
    beforeRemakeRequests,
    "remake uses the current saved mocks without a model call",
  );
  await wait(
    () =>
      preview()?.executeJavaScript(
        "document.body.innerText.includes('示例客户')",
      ),
    "mock list after remaking",
  );
  assert(
    await preview().executeJavaScript(
      "(()=>{const ids=[...document.querySelectorAll('[data-produck-id]')].map(e=>e.dataset.produckId);return new Set(ids).size===ids.length})()",
    ),
    "repeated source elements have unique picker IDs",
  );
  assert(
    await preview().executeJavaScript(
      "document.querySelector('img').src.startsWith('data:image/svg+xml')",
    ),
  );
  await preview().executeJavaScript("document.querySelector('#add').click()");
  await wait(
    () => preview().executeJavaScript("document.querySelector('dialog').open"),
    "dialog",
  );
  await preview().executeJavaScript(
    "(()=>{const e=document.querySelector('#name');e.value='本地新增客户';e.dispatchEvent(new Event('input',{bubbles:true}))})()",
  );
  await preview().executeJavaScript("document.querySelector('#save').click()");
  await wait(
    () =>
      preview().executeJavaScript(
        "document.body.innerText.includes('本地新增客户')",
      ),
    "mock save through guest-scoped IPC after preview recreation",
  );
  assert(
    await preview().executeJavaScript(
      "fetch('https://example.com/offline-submit-not-configured',{method:'POST',body:JSON.stringify({name:'demo'})}).then(r=>r.json()).then(r=>r.success===true)",
    ),
    "explicit external-check simulation stays local without backend",
  );
  assert(
    await preview().executeJavaScript(
      "(()=>{document.querySelector('#offline-form').requestSubmit();return !document.querySelector('#offline-form').checkValidity() && document.querySelector('#offline-step').textContent==='1'})()",
    ),
    "required validation prevents next step",
  );
  await preview().executeJavaScript(
    "(()=>{const input=document.querySelector('#offline-email');input.value='not-an-email';input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#offline-form').requestSubmit()})()",
  );
  assert.equal(
    await preview().executeJavaScript(
      "document.querySelector('#offline-step').textContent",
    ),
    "1",
    "email format still validated",
  );
  await preview().executeJavaScript(
    "(()=>{const input=document.querySelector('#offline-email');input.value='blocked@example.com';input.dispatchEvent(new Event('input',{bubbles:true}))})()",
  );
  await preview().executeJavaScript(
    "document.querySelector('#offline-form').requestSubmit()",
  );
  await wait(
    () =>
      preview().executeJavaScript(
        "document.querySelector('#offline-error').textContent.includes('不允许')",
      ),
    "custom frontend validation still runs",
  );
  assert.equal(
    await preview().executeJavaScript(
      "document.querySelector('#offline-step').textContent",
    ),
    "1",
  );
  await preview().executeJavaScript(
    "(()=>{const input=document.querySelector('#offline-email');input.value='valid@example.com';input.dispatchEvent(new Event('input',{bubbles:true}))})()",
  );
  await preview().executeJavaScript(
    "document.querySelector('#offline-form').requestSubmit()",
  );
  await wait(
    () =>
      preview().executeJavaScript(
        "document.querySelector('#offline-step').textContent==='2'",
      ),
    "valid input advances via unconfigured local API",
  );
  assert.equal(
    await preview().executeJavaScript(
      "typeof require + ':' + typeof window.produck",
    ),
    "undefined:undefined",
    "guest has no Node or host API",
  );
  const preferences = preview().getLastWebPreferences();
  assert(
    preferences.sandbox &&
      preferences.contextIsolation &&
      !preferences.nodeIntegration &&
      !preferences.webviewTag,
  );
  const blocked = await invoke("sourceProject.generate", id, otherId);
  assert.equal(blocked.task.state, "failed");
  assert.match(blocked.task.message, /上一页/);
  await invoke("workbench.selectionMode", id, true);
  const selectedId = await preview().executeJavaScript(
    "document.querySelector('#add').getAttribute('data-produck-id')",
  );
  const v = (await invoke("workbench.versions", id)).find(
    (v) => v.id === version,
  );
  const edited = await invoke(
    "workbench.generate",
    id,
    "",
    "把新建客户改成新增客户",
    version,
    undefined,
    {
      baselineId: version,
      contentHash: v.contentHash,
      items: [{ elementId: selectedId, prompt: "把新建客户改成新增客户" }],
    },
  );
  await wait(
    () =>
      preview()?.executeJavaScript(
        "document.querySelector('#add')?.textContent==='新增客户'",
      ),
    "source edit",
  );
  assert.equal(
    readFileSync(join(input, "src/views/Customers.vue"), "utf8"),
    page,
  );
  await wait(
    () =>
      wc.executeJavaScript(
        "!!document.querySelector('.page-review-card button:not(:disabled)')",
      ),
    "visible approval entry",
  );
  assert(
    await wc.executeJavaScript(
      "document.querySelector('.page-review-card').textContent.includes('客户管理') && document.querySelector('.page-review-card').textContent.includes('重点检查')",
    ),
  );
  assert(
    await wc.executeJavaScript(
      "Array.from(document.querySelectorAll('.source-page')).every(p=>p.querySelector('.page-description')?.textContent)",
    ),
    "each page explains its purpose",
  );
  await wc.executeJavaScript(
    "document.querySelector('.page-review-card button').click()",
  );
  await wait(
    async () =>
      (await invoke("workbench.versions", id)).find((v) => v.id === edited.id)
        ?.approved,
    "visible button approves selected version",
  );
  assert(
    !(await invoke("workbench.versions", id)).find((v) => v.id === version)
      ?.approved,
    "approval does not target a different page/version",
  );
  await invoke("documents.saveState", id, edited.id, "列表");
  await invoke("workbench.hide");
  await invoke("documents.saveState", id, edited.id, "隐藏画布截图");
  const screenshots = await invoke("documents.states", id);
  const doc = await invoke(
    "documents.generate",
    id,
    edited.id,
    [screenshots[0].id],
    "写客户管理 PRD",
  );
  assert(doc.markdown.includes("PRD"));
  const restored = await invoke("workbench.restore", id, version);
  assert(restored.id !== version);
  assert((await invoke("workbench.details", id, restored.id)).sourceProject);
  await invoke("workbench.approve", id, restored.id);
  fail = true;
  result = await invoke("sourceProject.generate", id, otherId);
  assert.equal(result.task.state, "failed");
  fail = false;
  await wait(
    () =>
      wc.executeJavaScript(
        "[...document.querySelectorAll('.source-task button')].some(b=>b.textContent==='重试此任务')",
      ),
    "retry button visible",
  );
  await wc.executeJavaScript(
    "[...document.querySelectorAll('.source-task button')].find(b=>b.textContent==='重试此任务').click()",
  );
  await wait(
    async () =>
      (await invoke("sourceProject.state", id)).task.state === "succeeded",
    "retry click resumes task",
  );
  result = await invoke("sourceProject.state", id);
  assert.equal(result.task.state, "succeeded", result.task.message);
  await wait(
    () =>
      wc.executeJavaScript(
        "Array.from(document.querySelectorAll('.source-page')).some(p=>p.textContent.includes('src/views/Reports.vue') && p.textContent.includes('查看'))",
      ),
    "reports candidate visible",
  );
  await wc.executeJavaScript(
    "Array.from(document.querySelectorAll('.source-page')).find(p=>p.textContent.includes('src/views/Customers.vue')).querySelector('button').click()",
  );
  await wait(
    () =>
      preview()?.executeJavaScript("!!document.querySelector('#to-report')"),
    "list ready for navigation",
  );
  assert.equal(
    await wc.executeJavaScript(
      "document.querySelectorAll('.source-module').length",
    ),
    2,
    "pages displayed in separate module groups",
  );
  await preview().executeJavaScript("document.querySelector('#add').click()");
  await preview().executeJavaScript(
    "(()=>{const e=document.querySelector('#name');e.value='跨页保留记录';e.dispatchEvent(new Event('input',{bubbles:true}))})()",
  );
  await preview().executeJavaScript("document.querySelector('#save').click()");
  await wait(
    () =>
      preview()?.executeJavaScript(
        "document.body.innerText.includes('跨页保留记录')",
      ),
    "local create before navigating",
  );
  const beforeRouteRequests = requestCount;
  await preview().executeJavaScript(
    "document.querySelector('#to-report').click()",
  );
  await wait(
    () =>
      preview()?.executeJavaScript(
        "document.querySelector('#route-from')?.textContent==='customers'",
      ),
    "existing candidate and route query reused",
  );
  assert(
    await preview().executeJavaScript(
      "window.__produckOfflineRequest('/items','get').then(rows=>rows.some(r=>r.name==='跨页保留记录'))",
    ),
    "workbench pages share the same session records",
  );
  assert.equal(
    requestCount,
    beforeRouteRequests,
    "navigation does not call model",
  );
  held = true;
  const pending = invoke(
    "workbench.generate",
    id,
    "",
    "调整当前页面标题（取消测试）",
    edited.id,
  ).catch(() => null);
  await wait(
    async () =>
      (await invoke("sourceProject.state", id)).task.state === "running",
  );
  await wait(
    () =>
      wc.executeJavaScript(
        "!!document.querySelector('.source-task.is-running button:not(:disabled)')",
      ),
    "running task has an available stop button across stages",
  );
  assert(
    await wc.executeJavaScript(
      "getComputedStyle(document.querySelector('.source-task.is-running')).position==='sticky' && document.querySelector('.source-task').textContent.includes('已用时')",
    ),
  );
  assert(
    await wc.executeJavaScript(
      "document.querySelector('.prototype-self-check button').disabled && document.querySelector('.prototype-self-check').textContent.includes('当前有任务正在执行')",
    ),
  );
  await wc.executeJavaScript(
    "document.querySelector('.source-task.is-running button').click()",
  );
  await pending;
  result = await invoke("sourceProject.state", id);
  assert.equal(result.task.state, "cancelled");
  held = false;
  await wc.executeJavaScript(
    "Array.from(document.querySelectorAll('.source-steps button')).find(b=>b.textContent.includes('理解产品')).click()",
  );
  await wait(
    () => wc.executeJavaScript("!document.querySelector('.source-task')"),
    "cancelled edit status is hidden in understanding stage",
  );
  assert.equal(
    await wc.executeJavaScript(
      "!!document.querySelector('.source-version-tools')",
    ),
    false,
  );
  assert.equal(
    await wc.executeJavaScript("!!document.querySelector('.element-editor')"),
    false,
  );
  assert.equal(
    await wc.executeJavaScript("document.querySelector('.work-records')?.open"),
    false,
  );
  await wc.executeJavaScript(
    "Array.from(document.querySelectorAll('.source-steps button')).find(b=>b.textContent.includes('绘制原型')).click()",
  );
  await new Promise((r) => setTimeout(r, 1300));
  await wc.executeJavaScript(
    "Array.from(document.querySelectorAll('.source-page')).find(p=>p.textContent.includes('src/views/Customers.vue')).querySelector('button').click()",
  );
  await wait(
    () =>
      wc.executeJavaScript("!document.querySelector('.prototype-artboard>p')"),
    "canvas ready",
  );
  await wait(
    () => preview()?.executeJavaScript("!!document.querySelector('#add')"),
    "selected page",
  );
  assert.deepEqual(
    await wc.executeJavaScript(
      "Array.from(document.querySelectorAll('.page-review-section')).map(s=>s.dataset.approved)",
    ),
    ["false", "true"],
    "approved section follows all pending pages",
  );
  assert(
    await wc.executeJavaScript(
      "document.querySelector('.page-review-section[data-approved=true]').textContent.includes('src/views/Customers.vue')",
    ),
  );
  const logicalWidth = await preview().executeJavaScript("innerWidth");
  assert(Math.abs(logicalWidth - 1440) <= 3, "fixed logical viewport");
  const canvasZoom = () =>
    wc.executeJavaScript(
      "Number(document.querySelector('.prototype-artboard').dataset.zoom)",
    );
  const zoomBefore = await canvasZoom();
  await wc.executeJavaScript(
    "document.querySelector('[aria-label=放大画布]').click()",
  );
  await wait(async () => (await canvasZoom()) > zoomBefore, "zoom");
  assert(
    Math.abs(
      (await preview().executeJavaScript("innerWidth")) - logicalWidth,
    ) <= 3,
    "zoom does not reflow",
  );
  const guestRect = () =>
    wc.executeJavaScript(
      "(()=>{const r=document.querySelector('webview').getBoundingClientRect();return {x:r.x,width:r.width,right:r.right}})()",
    );
  const beforeGuest = await guestRect();
  const canvasBefore = await wc.executeJavaScript(
    "document.querySelector('.prototype-canvas').getBoundingClientRect().width",
  );
  const artboardX = await wc.executeJavaScript(
    "document.querySelector('.prototype-artboard').getBoundingClientRect().x",
  );
  await wc.executeJavaScript(
    "document.querySelector('[aria-label=收起导航]').click()",
  );
  await wait(
    () =>
      wc.executeJavaScript(
        "document.querySelector('.sidebar').getBoundingClientRect().width === 0",
      ),
    "floating toolbar reveals canvas",
  );
  assert.equal(
    await wc.executeJavaScript(
      "document.querySelector('.prototype-canvas').getBoundingClientRect().width",
    ),
    canvasBefore,
  );
  assert.equal(
    await wc.executeJavaScript(
      "document.querySelector('.prototype-artboard').getBoundingClientRect().x",
    ),
    artboardX,
  );
  assert.deepEqual(
    await guestRect(),
    beforeGuest,
    "collapse leaves whole guest unchanged",
  );
  await wc.executeJavaScript(
    "document.querySelector('[aria-label=收起右侧工具栏]').click()",
  );
  await wait(
    () =>
      wc.executeJavaScript(
        "document.querySelector('.agent-panel').getBoundingClientRect().width === 0",
      ),
    "right toolbar collapses",
  );
  assert.deepEqual(await guestRect(), beforeGuest);
  await wc.executeJavaScript(
    `document.querySelector('[aria-label="展开 AI 工具栏"]').click()`,
  );
  // Full-size prototype crosses behind the toolbar, whose DOM layer wins hit testing.
  await wc.executeJavaScript(
    "Array.from(document.querySelectorAll('.canvas-controls button')).find(b=>b.textContent==='100%').click()",
  );
  await new Promise((r) => setTimeout(r, 100));
  assert(
    await wc.executeJavaScript(
      `(()=>{const panel=document.querySelector('.agent-panel').getBoundingClientRect(); const guest=document.querySelector('webview').getBoundingClientRect();return guest.right>panel.left && !!document.elementFromPoint(panel.left+20,panel.top+20)?.closest('.agent-panel')})()`,
    ),
    "toolbar overlays full canvas guest",
  );

  await wc.executeJavaScript(
    "document.querySelector('[aria-label=拖动画布]').click()",
  );
  await new Promise((r) => setTimeout(r, 100));
  const origin = await wc.executeJavaScript(
    "document.querySelector('.prototype-artboard').getBoundingClientRect().x",
  );
  preview().focus();
  preview().sendInputEvent({
    type: "mouseMove",
    x: 200,
    y: 100,
    globalX: 500,
    globalY: 300,
  });
  preview().sendInputEvent({
    type: "mouseDown",
    button: "left",
    x: 200,
    y: 100,
    globalX: 500,
    globalY: 300,
    clickCount: 1,
  });
  await new Promise((r) => setTimeout(r, 50));
  preview().sendInputEvent({
    type: "mouseMove",
    x: 260,
    y: 140,
    globalX: 560,
    globalY: 340,
  });
  await new Promise((r) => setTimeout(r, 50));
  preview().sendInputEvent({
    type: "mouseUp",
    button: "left",
    x: 260,
    y: 140,
    globalX: 560,
    globalY: 340,
    clickCount: 1,
  });
  await wait(
    async () =>
      Math.abs(
        (await wc.executeJavaScript(
          "document.querySelector('.prototype-artboard').getBoundingClientRect().x",
        )) - origin,
      ) > 30,
    "native pan gesture",
  );
  await wc.executeJavaScript(
    "document.querySelector('[aria-label=拖动画布]').click()",
  );
  await wc.executeJavaScript(
    "Array.from(document.querySelectorAll('.canvas-controls button')).find(b=>b.textContent==='适应画布').click()",
  );
  await new Promise((r) => setTimeout(r, 300));
  await preview().executeJavaScript("document.querySelector('#add').click()");
  await wait(
    () => preview().executeJavaScript("document.querySelector('dialog').open"),
    "interaction after zoom and pan",
  );
  assert.equal(
    await wc.executeJavaScript(
      "!!document.querySelector('.prototype-workspace .work-heading')",
    ),
    false,
  );
  await wc.executeJavaScript(
    "document.querySelector('[aria-label=展开导航]').click()",
  );
  await new Promise((r) => setTimeout(r, 100));
  await wc.executeJavaScript(
    "Array.from(document.querySelectorAll('.canvas-controls button')).find(b=>b.textContent==='适应画布').click()",
  );
  await new Promise((r) => setTimeout(r, 200));
  mkdirSync("docs/verification", { recursive: true });
  await wc.executeJavaScript(
    "Array.from(document.querySelectorAll('.canvas-controls button')).find(b=>b.textContent==='100%').click()",
  );
  await new Promise((r) => setTimeout(r, 150));
  writeFileSync(
    "docs/verification/canvas-toolbar-overlap.png",
    (await window.capturePage()).toPNG(),
  );
  assert.equal(
    await wc.executeJavaScript(
      `Array.from(document.querySelectorAll('.page-task-actions')).every(row=>{const buttons=Array.from(row.querySelectorAll('button'));return buttons.length>0&&buttons.every(b=>Math.abs(b.getBoundingClientRect().y-buttons[0].getBoundingClientRect().y)<2)})`,
    ),
    true,
    "task actions share one row",
  );
  assert.equal(
    await wc.executeJavaScript(
      "getComputedStyle(document.querySelector('.talk-trigger')).textDecorationLine",
    ),
    "underline",
  );
  const beforeTalk = await invoke("workbench.versions", id);
  await wc.executeJavaScript("document.querySelector('.talk-trigger').click()");
  await wait(
    () =>
      wc.executeJavaScript(
        "!!document.querySelector('.talk-dialog[open] textarea')",
      ),
    "Talk dialog opened",
  );
  await wc.executeJavaScript(`(() => {
    const input = document.querySelector('[aria-label="Talk 消息"]');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(input, "当前页面应该如何改进？");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await wait(
    () =>
      wc.executeJavaScript(
        "!document.querySelector('.talk-compose button').disabled",
      ),
    "Talk send enabled",
  );
  await wc.executeJavaScript(
    "document.querySelector('.talk-compose button').click()",
  );
  await wait(
    () =>
      wc.executeJavaScript(
        "document.querySelector('.talk-history').textContent.includes('建议保持列表')",
      ),
    "Talk reply visible",
  );
  assert.equal(
    await wc.executeJavaScript(
      "document.querySelector('.talk-dialog').matches(':modal')",
    ),
    true,
  );
  await new Promise((r) => setTimeout(r, 250));
  writeFileSync(
    "docs/verification/version-talk.png",
    (await window.capturePage()).toPNG(),
  );
  await wc.executeJavaScript(
    "document.querySelector('[aria-label=\"关闭 Talk\"]').click()",
  );
  await wc.executeJavaScript("document.querySelector('.talk-trigger').click()");
  await wait(
    () =>
      wc.executeJavaScript(
        "document.querySelector('.talk-history').textContent.includes('建议保持列表')",
      ),
    "Talk history restored",
  );
  assert.deepEqual(await invoke("workbench.versions", id), beforeTalk);
  assert.equal((await invoke("talk.history", id)).messages.length, 2);
  await wc.executeJavaScript(
    "document.querySelector('[aria-label=\"关闭 Talk\"]').click()",
  );
  const collapsePoint = await wc.executeJavaScript(
    `(()=>{const r=document.querySelector('[aria-label="收起右侧工具栏"]').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`,
  );
  wc.sendInputEvent({
    type: "mouseDown",
    button: "left",
    clickCount: 1,
    ...collapsePoint,
  });
  wc.sendInputEvent({
    type: "mouseUp",
    button: "left",
    clickCount: 1,
    ...collapsePoint,
  });
  await wait(
    () =>
      wc.executeJavaScript(
        "document.querySelector('.agent-panel').getBoundingClientRect().width === 0",
      ),
    "toolbar receives real click above prototype",
  );
  await wc.executeJavaScript(
    `document.querySelector('[aria-label="展开 AI 工具栏"]').click()`,
  );
  await wc.executeJavaScript(
    "Array.from(document.querySelectorAll('.canvas-controls button')).find(b=>b.textContent==='适应画布').click()",
  );
  await new Promise((r) => setTimeout(r, 150));
  writeFileSync(
    "docs/verification/floating-canvas-shell.png",
    (await window.capturePage()).toPNG(),
  );
  writeFileSync(
    "docs/verification/floating-canvas-preview.png",
    (await preview().capturePage()).toPNG(),
  );
  await preview().executeJavaScript(
    "setTimeout(()=>{throw new Error('fixture runtime failure')},0)",
  );
  await wait(
    () =>
      wc.executeJavaScript(
        "document.querySelector('.prototype-runtime-error')?.textContent.includes('fixture runtime failure')",
      ),
    "runtime failure reaches sidebar",
  );
  await preview().executeJavaScript(
    "window.dispatchEvent(new CustomEvent('produck-runtime-note',{detail:'fixture Vue runtime failure'}))",
  );
  await wait(
    () =>
      wc.executeJavaScript(
        "document.querySelector('.prototype-runtime-error')?.textContent.includes('fixture Vue runtime failure')",
      ),
    "Vue runtime error reaches sidebar",
  );
  await wc.executeJavaScript(
    "document.querySelector('.prototype-runtime-error button').click()",
  );
  await wait(
    () =>
      wc.executeJavaScript(
        "!document.querySelector('.prototype-artboard>p') && !document.querySelector('.prototype-runtime-error')",
      ),
    "reload clears runtime failure",
  );
  await wait(
    () => preview()?.executeJavaScript("!!document.querySelector('#add')"),
    "cookie dependent page reloads",
  );
  await wc.executeJavaScript(
    "Array.from(document.querySelectorAll('.source-steps button')).find(b=>b.textContent.includes('交接资料')).click()",
  );
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(
    await wc.executeJavaScript(
      "!!document.querySelector('.composer,.model-work,.source-version-tools,[aria-label=本地项目目录]')",
    ),
    false,
  );
  writeFileSync(
    "docs/verification/handoff-step.png",
    (await window.capturePage()).toPNG(),
  );
  const beforeRecheck = await invoke("sourceProject.state", id);
  for (const candidate of Object.values(beforeRecheck.candidates)) {
    const checked = await invoke("sourceProject.validate", id, candidate);
    assert.equal(checked.task.state, "succeeded", checked.task.message);
  }
  const finalSource = await invoke("sourceProject.state", id);
  for (const candidate of Object.values(finalSource.candidates)) {
    await invoke("workbench.approve", id, candidate);
  }
  await invoke("versionWorkflow.freeze", id);
  const frozen = await invoke("versionWorkflow.state", id);
  assert.equal(frozen.phase, "data");
  await invoke(
    "versionWorkflow.dataset",
    id,
    pageId,
    JSON.stringify({
      responses: [],
      demo: {
        ...mocks.demo,
        entities: [
          {
            id: "customers",
            key: "id",
            rows: [{ id: 8, name: "数据填充客户" }],
          },
        ],
      },
    }),
  );
  assert.deepEqual(
    (await invoke("versionWorkflow.state", id)).baseline,
    frozen.baseline,
  );
  await assert.rejects(
    invoke("versionWorkflow.beginIteration", id, true),
    /串联/,
  );
  await invoke(
    "versionWorkflow.openDataBrowser",
    id,
    `http://127.0.0.1:${server.address().port}/live/customers`,
  );
  await invoke("versionWorkflow.collectNavigation", id);
  const navigation = (await invoke("versionWorkflow.state", id)).navigation;
  assert(navigation.visitedUrls.length >= 2);
  assert(
    navigation.items.some(
      (i) => i.parents.includes("业务中心") && i.pageId === pageId,
    ),
  );
  assert(navigation.items.every((i) => i.pageId));
  await wait(
    () => wc.executeJavaScript("!!document.querySelector('.navigation-panel')"),
    "navigation controls visible",
  );
  await new Promise((r) => setTimeout(r, 250));
  writeFileSync(
    "docs/verification/page-navigation-panel.png",
    (await window.capturePage()).toPNG(),
  );
  await invoke("versionWorkflow.confirmNavigation", id);
  const dataBundle = await invoke("versionWorkflow.previewNavigation", id);
  assert(readFileSync(dataBundle.path, "utf8").includes("系统菜单"));
  await invoke("versionWorkflow.beginIteration", id, false);
  const iteration = await invoke("sourceProject.state", id);
  assert.notEqual(
    iteration.candidates[pageId],
    frozen.baseline.candidates[pageId],
  );
  await invoke("versionWorkflow.saveNote", id, {
    pageId,
    elementId: selectedId,
    text: "点击后打开新增弹窗",
  });
  dialog.showSaveDialog = async () => ({ canceled: true });
  const exported = await invoke("versionWorkflow.export", id);
  const standalone = new BrowserWindow({
    width: 1440,
    height: 960,
    show: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  await standalone.loadFile(exported.path);
  const exportedWc = standalone.webContents;
  const exportedFrame = () =>
    exportedWc.mainFrame.framesInSubtree.find((f) => f.name === pageId);
  await wait(
    () =>
      exportedFrame()?.executeJavaScript("!!document.querySelector('#add')"),
    "standalone Vue page",
  );
  assert.equal(
    await exportedWc.executeJavaScript(
      "document.body.classList.contains('notes-open')",
    ),
    false,
  );
  assert.equal(
    await exportedFrame().executeJavaScript(
      "document.body.innerText.includes('数据填充客户')",
    ),
    true,
  );
  await exportedWc.executeJavaScript(
    "document.querySelector('#toggle-menu').click()",
  );
  assert.equal(
    await exportedWc.executeJavaScript(
      "document.querySelector('#system-menu').textContent.includes('业务中心')",
    ),
    true,
  );
  await new Promise((r) => setTimeout(r, 250));
  writeFileSync(
    "docs/verification/page-navigation-export.png",
    (await standalone.capturePage()).toPNG(),
  );
  await exportedWc.executeJavaScript(
    `document.querySelector('[data-nav-page="${otherId}"]').click()`,
  );
  await wait(
    () =>
      exportedWc.executeJavaScript(
        `document.querySelector('#pages').value===${JSON.stringify(otherId)}`,
      ),
    "menu switches page",
  );
  await exportedWc.executeJavaScript(
    "document.querySelector('#nav-back').click()",
  );
  await wait(
    () =>
      exportedWc.executeJavaScript(
        `document.querySelector('#pages').value===${JSON.stringify(pageId)}`,
      ),
    "back restores page",
  );
  await wait(
    () =>
      exportedFrame()?.executeJavaScript(
        "!!window.__produckNavigationReady && !!window.__produckMounted",
      ),
    "back page fully loaded",
  );
  await exportedFrame().executeJavaScript(
    `(()=>{const a=document.createElement('a');a.href='/live/reports';a.textContent='报表';document.body.appendChild(a);a.click()})()`,
  );
  await wait(
    () =>
      exportedWc.executeJavaScript(
        `document.querySelector('#pages').value===${JSON.stringify(otherId)}`,
      ),
    "online link maps to bundled prototype",
  );
  await exportedWc.executeJavaScript(
    "document.querySelector('#nav-back').click()",
  );
  await wait(
    () =>
      exportedFrame()?.executeJavaScript(
        "!!window.__produckNavigationReady && !!window.__produckMounted",
      ),
    "back page ready for missing link",
  );
  await exportedFrame().executeJavaScript(
    `parent.postMessage({type:'produck-route',route:'/missing'},'*')`,
  );
  await wait(
    () =>
      exportedWc.executeJavaScript(
        "document.querySelector('#route-notice').textContent.includes('未纳入')",
      ),
    "missing route visible",
  );
  await wait(
    () =>
      exportedFrame().executeJavaScript(
        "!!document.querySelector('[aria-label=查看需求说明]:not([hidden])')",
      ),
    "annotation pin",
  );
  await exportedFrame().executeJavaScript(
    "document.querySelector('[aria-label=查看需求说明]').click()",
  );
  await wait(
    () =>
      exportedWc.executeJavaScript(
        "document.body.classList.contains('notes-open')",
      ),
    "annotation sidebar",
  );
  await wait(
    () =>
      exportedFrame()?.executeJavaScript("!!document.querySelector('#add')"),
    "annotation navigation finishes remounting the target page",
  );
  await exportedFrame().executeJavaScript(
    "document.querySelector('#add').click()",
  );
  assert.equal(
    await exportedFrame().executeJavaScript(
      "document.querySelector('dialog').open",
    ),
    true,
  );
  await exportedWc.executeJavaScript(
    `document.querySelector('#pages').value=${JSON.stringify(otherId)};document.querySelector('#pages').dispatchEvent(new Event('change'))`,
  );
  await wait(
    () =>
      exportedWc.mainFrame.framesInSubtree
        .find((f) => f.name === otherId)
        ?.executeJavaScript("document.body.innerText.includes('报表')"),
    "second bundled page",
  );
  await exportedWc.executeJavaScript("document.querySelector('.note').click()");
  await wait(
    () =>
      exportedWc.executeJavaScript(
        `document.querySelector('#pages').value===${JSON.stringify(pageId)}`,
      ),
    "note selects its page",
  );
  await new Promise((r) => setTimeout(r, 350));
  writeFileSync(
    "docs/verification/version-workflow-export.png",
    (await standalone.capturePage()).toPNG(),
  );
  standalone.destroy();
  await invoke("workbench.loadPrototype", id, exported.versionId);
  await wait(
    () =>
      preview()
        ?.mainFrame.framesInSubtree.find((f) => f.name === pageId)
        ?.executeJavaScript("!!document.querySelector('#add')"),
    "bundle in secured workbench",
  );
  await invoke("documents.saveState", id, exported.versionId, "版本客户列表");
  const bundleStates = await invoke("documents.states", id);
  const bundleState = bundleStates.find(
    (s) => s.versionId === exported.versionId,
  );
  assert(bundleState, "bundle screenshot saved");
  assert(
    bundleState.text.includes("数据填充客户"),
    "document context contains nested page data",
  );
  const bundleDoc = await invoke(
    "documents.generate",
    id,
    exported.versionId,
    [bundleState.id],
    "写版本 PRD",
  );
  assert(bundleDoc.markdown.includes("PRD"));
  await wait(
    () =>
      wc.executeJavaScript("!!document.querySelector('.iteration-delivery')"),
    "iteration controls visible",
  );
  await new Promise((r) => setTimeout(r, 350));
  writeFileSync(
    "docs/verification/version-workflow-preview.png",
    (await preview().capturePage()).toPNG(),
  );
  writeFileSync(
    "docs/verification/version-workflow-shell.png",
    (await window.capturePage()).toPNG(),
  );

  console.log(
    "PASS version workflow: frozen baseline, dataset isolation, independent copies, standalone multi-page Vue HTML, interactive notes",
  );
  console.log(
    `PASS source desktop: import, memory, actual Vue, mock list/save, blocked network, page gate, element edit, original intact, docs, restore, retry, cancellation, full canvas; ${requestCount} fixture requests`,
  );
  const deleteScope = await invoke(
    "releases.create",
    project.id,
    "任务删除验证",
  );
  const deleteId = deleteScope.activeReleaseId;
  await invoke("sourceProject.import", deleteId, input);
  const beforeDelete = await invoke("sourceProject.state", deleteId);
  const deletePage = beforeDelete.snapshot.pages[0].id;
  dialog.showMessageBox = async () => ({ response: 0 });
  assert.equal(
    await invoke("sourceProject.deletePage", deleteId, deletePage),
    false,
  );
  assert.equal(
    (await invoke("sourceProject.state", deleteId)).snapshot.pages.length,
    2,
  );
  dialog.showMessageBox = async () => ({ response: 1 });
  assert.equal(
    await invoke("sourceProject.deletePage", deleteId, deletePage),
    true,
  );
  assert.equal(
    (await invoke("sourceProject.state", deleteId)).snapshot.pages.length,
    1,
  );
  // Settings buttons must use native confirmation; cancellation cannot queue deletion.
  await new Promise((resolve) => {
    wc.once("did-finish-load", resolve);
    wc.reload();
  });
  await wait(
    () =>
      wc.executeJavaScript(
        "!!document.querySelector('[aria-label=\"版本设置\"]')",
      ),
    "release settings available",
  );
  await wc.executeJavaScript(
    "document.querySelector('[aria-label=\"版本设置\"]').click()",
  );
  await wait(
    () =>
      wc.executeJavaScript(
        "!!document.querySelector('.release-settings .delete-scope button')",
      ),
    "release delete button",
  );
  dialog.showMessageBox = async () => ({ response: 0 });
  await wc.executeJavaScript(
    "document.querySelector('.delete-scope button').click()",
  );
  await wait(
    () =>
      wc.executeJavaScript(
        "!document.querySelector('.delete-scope button').disabled",
      ),
    "cancel deletion",
  );
  assert.equal(deletionRequests.length, 0);
  dialog.showMessageBox = async (_win, options) => {
    assert.equal(options.defaultId, 0);
    assert(options.detail.includes("重启"));
    return { response: 1 };
  };
  await wc.executeJavaScript(
    "document.querySelector('.delete-scope button').click()",
  );
  await wait(
    () => deletionRequests.length === 1,
    "confirmed release deletion queued",
  );
  assert.deepEqual(deletionRequests[0], { kind: "release", id: deleteId });
  await wc.executeJavaScript(
    "document.querySelector('[aria-label=\"项目设置\"]').click()",
  );
  await wait(
    () =>
      wc.executeJavaScript(
        "document.querySelector('.delete-scope button')?.textContent === '删除项目'",
      ),
    "project delete button",
  );
  await wc.executeJavaScript(
    "document.querySelector('.delete-scope button').click()",
  );
  await wait(
    () => deletionRequests.length === 2,
    "confirmed project deletion queued",
  );
  assert.deepEqual(deletionRequests[1], { kind: "project", id: project.id });
  console.log(
    "PASS settings deletion: actual buttons, cancel leaves data intact, native default cancel, confirmed scope queues restart",
  );
  await wc.loadURL("about:blank");
  stopModels();
  await stop();
  const { ProjectDeletion } = await import(
    pathToFileURL(join(applicationRoot, "dist/projects/deletion.js")).href
  );
  const cleanup = new ProjectDeletion(
    db,
    projects,
    {
      get: async (k) => credentials.get(k),
      set: async (k, v) => credentials.set(k, v),
      delete: async (k) => credentials.delete(k),
    },
    root,
  );
  cleanup.request("release", deleteId);
  await cleanup.resume();
  assert(!projects.releases(project.id).some((r) => r.id === deleteId));
  assert(existsSync(input));
  assert(existsSync(project.workspace));
  cleanup.request("project", project.id);
  await cleanup.resume();
  assert(!projects.list().some((p) => p.id === project.id));
  assert(!existsSync(project.workspace));
  assert(existsSync(input));
  console.log(
    "PASS deletion startup service: isolated release/project records and files removed; source survives",
  );
  window.destroy();
  db.close();
  server.closeAllConnections();
  server.close();
  app.exit(0);
})().catch((error) => {
  console.error(error);
  server?.closeAllConnections();
  server?.close();
  app.exit(1);
});
