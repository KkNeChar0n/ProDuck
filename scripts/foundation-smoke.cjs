const { app, BrowserWindow } = require("electron");
const {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
} = require("node:fs");
const { join, resolve } = require("node:path");
const { tmpdir } = require("node:os");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");
const root = mkdtempSync(join(tmpdir(), "produck-foundation-"));
app.setPath("userData", join(root, "profile"));
app.on("window-all-closed", () => {});
(async () => {
  await app.whenReady();
  const base = process.env.PRODUCK_TEST_APP_ROOT || resolve(".");
  const load = (p) => import(pathToFileURL(join(base, "dist", p + ".js")).href);
  const { capturePageFoundation } = await load(
    "source-project/page-foundation",
  );
  const { generateFromFoundation } = await load(
    "source-project/foundation-generator",
  );
  const { renderIndependent } = await load("source-project/independent");
  const { captureSourceFoundation } = await load("desktop/source-foundation");
  const { validatePrototype } = await load("desktop/prototype-validator");
  const source = `<!doctype html><html><head><style>body{margin:0;font:14px Arial;background:#ece9e2}.shell{display:grid;grid-template-columns:220px 1fr;min-height:900px}aside{background:#233344;color:white;padding:24px}main{padding:32px}h1{color:#164d84}button{background:#e8f0fa;border:1px solid #bccbda;border-radius:5px;padding:8px 15px}table{width:100%;border-collapse:collapse;margin-top:20px}td,th{border-bottom:1px solid #ccc;padding:12px;text-align:left}dialog{border:1px solid #ccc;border-radius:8px}label::before{content:'*';color:red}</style></head><body><div class="shell"><aside>业务工作台</aside><main><h1>客户管理</h1><button id="add" onclick="fetch('/real-write',{method:'POST'})">新增</button><input id="search" placeholder="搜索"><table><thead><tr><th>名称</th><th>操作</th></tr></thead><tbody id="rows"><tr><td class="name">甲</td><td><button class="edit">编辑</button><button class="remove">删除</button></td></tr><tr><td class="name">乙</td><td><button class="edit">编辑</button><button class="remove">删除</button></td></tr><tr><td class="name">丙</td><td><button class="edit">编辑</button><button class="remove">删除</button></td></tr></tbody></table><dialog id="entry"><form id="form" action="https://example.invalid/write"><label>名称<input id="name" required></label><input type="password" value="NEVER_COPY_SECRET"><input type="hidden" name="token" value="NEVER_COPY_TOKEN"><button id="save">保存</button><button id="cancel" type="button">取消</button></form></dialog></main></div><script>window.originalBusinessScript=true;window.__produckMounted=true</script></body></html>`;
  const win = new BrowserWindow({
    show: false,
    width: 1440,
    height: 900,
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
    },
  });
  let external = 0;
  win.webContents.session.webRequest.onBeforeRequest(
    { urls: ["http://*/*", "https://*/*"] },
    (_, cb) => {
      external++;
      cb({ cancel: true });
    },
  );
  const js = (s) => win.webContents.executeJavaScript(s);
  await win.loadURL(
    "data:text/html;charset=utf-8," + encodeURIComponent(source),
  );
  const measurements = () =>
    js(
      `JSON.stringify(['aside','main','h1','table','#add'].map(s=>{const e=document.querySelector(s),r=e.getBoundingClientRect(),c=getComputedStyle(e);return {s,x:r.x,y:r.y,w:r.width,h:r.height,color:c.color,background:c.backgroundColor}}))`,
    );
  const before = await measurements();
  const foundation = await js(`(${capturePageFoundation.toString()})()`);
  assert(!foundation.html.includes("originalBusinessScript"));
  assert(!foundation.html.includes("NEVER_COPY"));
  assert(!foundation.html.includes("onclick="));
  assert(!foundation.html.includes("example.invalid/write"));
  await win.loadURL(
    "data:text/html;charset=utf-8," + encodeURIComponent(foundation.html),
  );
  assert.equal(
    await measurements(),
    before,
    "shell geometry and colors must survive without any model redraw",
  );
  const entities = [
    {
      id: "customers",
      key: "id",
      rows: [
        { id: "a", name: "甲" },
        { id: "b", name: "乙" },
        { id: "c", name: "丙" },
      ],
    },
  ];
  const script = `const rows=document.querySelector('#rows'),template=rows.firstElementChild.cloneNode(true),dialog=document.querySelector('#entry'),form=document.querySelector('#form'),field=document.querySelector('#name');let editing;
 async function render(){const records=await Produck.list('customers');rows.replaceChildren();for(const record of records.filter(r=>r.name.includes(document.querySelector('#search').value))){const row=template.cloneNode(true);row.dataset.record=record.id;row.querySelector('.name').textContent=record.name;row.querySelector('.edit').onclick=()=>{editing=record.id;field.value=record.name;dialog.style.display='block';dialog.showModal()};row.querySelector('.remove').onclick=async()=>{await Produck.remove('customers',record.id);await render()};rows.appendChild(row)}}
 document.querySelector('#add').onclick=()=>{editing=undefined;field.value='';dialog.style.display='block';dialog.showModal()};document.querySelector('#cancel').onclick=()=>{dialog.close();dialog.style.display='none'};document.querySelector('#search').oninput=render;form.onsubmit=async e=>{e.preventDefault();if(!form.reportValidity())return;if(editing)await Produck.update('customers',editing,{name:field.value});else await Produck.create('customers',{name:field.value});dialog.close();dialog.style.display='none';await render()};render();`;
  const scenarios = [
    {
      name: "示例记录",
      purpose: "data",
      steps: [{ action: "expect-count", selector: "#rows tr", min: 3 }],
    },
    {
      name: "必填",
      purpose: "validation",
      steps: [
        { action: "click", selector: "#add" },
        { action: "click", selector: "#save" },
        { action: "expect-invalid", selector: "#name" },
      ],
    },
    {
      name: "新增记录",
      purpose: "flow",
      steps: [
        { action: "click", selector: "#add" },
        { action: "fill", selector: "#name", value: "新增客户" },
        { action: "click", selector: "#save" },
        { action: "expect-text", selector: "#rows", value: "新增客户" },
      ],
    },
  ];
  // Deterministic provider fixture; shell and CSS never pass through the model.
  const ask = async (p) => {
    assert(!p.includes(foundation.html));
    if (p.startsWith("PRODUCK_INDEPENDENT_REUSE_PLAN")) {
      const index = JSON.parse(p.split("结构索引：")[1].split("\n")[0]);
      return { regions: index.map((r) => r.id) };
    }
    if (p.startsWith("PRODUCK_INDEPENDENT_REUSE_PATCH"))
      return {
        patches: [],
        bindings:
          "#add打开#entry；#name必填；保存更新#rows；编辑回显；删除及搜索均作用于共享customers",
      };
    if (p.startsWith("PRODUCK_INDEPENDENT_REUSE_BIND"))
      return { script, entities, scenarios };
    throw Error("unexpected full redraw request");
  };
  const made = await generateFromFoundation(
    foundation,
    { kind: "browser", nodes: foundation.nodes, notes: foundation.notes },
    "客户列表：新增编辑删除，刷新还原",
    ask,
    () => {},
  );
  const output = renderIndependent(made.independent, made.mocks, "/customers");
  await win.loadURL(
    "data:text/html;charset=utf-8," + encodeURIComponent(output.html),
  );
  const wait = async (code) => {
    for (let i = 0; i < 60; i++) {
      if (await js(code)) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw Error("wait failed: " + code);
  };
  await wait("document.querySelectorAll('#rows tr').length===3");
  assert.equal(
    await measurements(),
    before,
    "interactive page retains original layout",
  );
  await js(
    "document.querySelector('#add').click();document.querySelector('#save').click()",
  );
  assert.equal(await js("document.querySelectorAll('#rows tr').length"), 3);
  await js(
    "document.querySelector('#name').value='真实填写';document.querySelector('#save').click()",
  );
  await wait(
    "document.querySelector('#rows').textContent.includes('真实填写')",
  );
  await js(
    "[...document.querySelectorAll('#rows tr')].find(r=>r.textContent.includes('真实填写')).querySelector('.edit').click()",
  );
  assert.equal(await js("document.querySelector('#name').value"), "真实填写");
  await js(
    "document.querySelector('#name').value='编辑结果';document.querySelector('#save').click()",
  );
  await wait(
    "document.querySelector('#rows').textContent.includes('编辑结果')",
  );
  await js(
    "[...document.querySelectorAll('#rows tr')].find(r=>r.textContent.includes('编辑结果')).querySelector('.remove').click()",
  );
  await wait("document.querySelectorAll('#rows tr').length===3");
  await js(
    "document.querySelector('#search').value='乙';document.querySelector('#search').dispatchEvent(new Event('input'))",
  );
  await wait("document.querySelectorAll('#rows tr').length===1");
  assert.equal(external, 0);
  await assert.rejects(
    captureSourceFoundation(
      '<html><head></head><body><div id="app"></div><div id="produck-offline-banner">提示而非产品页面</div><script>window.__produckMounted=true</script></body></html>',
      new AbortController().signal,
    ),
    /有效页面/,
  );
  const sourceShell = await captureSourceFoundation(
    source,
    new AbortController().signal,
  );
  assert(
    sourceShell.nodes > 10 &&
      !sourceShell.html.includes("originalBusinessScript"),
  );
  // Main service: source compilation -> static foundation -> incremental bindings -> candidate.
  const { openProjectDatabase } = await load("projects/storage"),
    { ProjectRepository } = await load("projects/repository"),
    { PrototypeRepository } = await load("prototypes/repository"),
    { SourceProjectService } = await load("source-project/service");
  const db = openProjectDatabase(join(root, "db"));
  const projects = new ProjectRepository(db, join(root, "state")),
    project = projects.create("fixture", root),
    id = projects.createRelease(project.id, "V1").id,
    versions = new PrototypeRepository(db, projects),
    service = new SourceProjectService(projects, versions, {});
  const input = join(root, "input");
  mkdirSync(join(input, "src/views"), { recursive: true });
  writeFileSync(
    join(input, "package.json"),
    JSON.stringify({ dependencies: { vue: "^3.5.0" } }),
  );
  const body = source
    .match(/<body>([\s\S]*?)<script>/)[1]
    .replace(/ onclick="[^"]*"/, "");
  writeFileSync(
    join(input, "src/views/Customers.vue"),
    "<template>" +
      body +
      "</template>" +
      source.match(/<style>[\s\S]*?<\/style>/)[0],
  );
  const imported = service.import(id, input),
    page = imported.snapshot.pages[0];
  service.approveMemory(id, "客户列表新增编辑删除");
  service.setFoundationRenderer(captureSourceFoundation);
  service.ask = async (_id, _state, p) => JSON.stringify(await ask(p));
  const generated = await service.generate(
    id,
    page.id,
    false,
    undefined,
    "independent",
  );
  assert.equal(generated.task.state, "succeeded", generated.task.message);
  const vid = generated.candidates[page.id];
  assert.equal(versions.details(id, vid).foundation.kind, "source");
  const original = versions.read(id, vid);
  service.ask = async () => {
    throw Error("provider unavailable");
  };
  const failed = await service.generate(
    id,
    page.id,
    true,
    undefined,
    "independent",
  );
  assert.equal(failed.task.state, "failed");
  assert.equal(failed.candidates[page.id], vid);
  assert.equal(versions.read(id, vid), original);
  db.close();
  console.log(
    "PASS foundation: exact layout/colors, stripped site scripts/secrets/actions, source offline extraction, incremental service generation, real local create/edit/delete/filter/required validation, zero network, failed generation preserves candidate",
  );
  win.destroy();
  app.exit(0);
})().catch((e) => {
  console.error(e);
  app.exit(1);
});
