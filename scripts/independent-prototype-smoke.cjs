const { app, BrowserWindow } = require("electron");
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");
const root = mkdtempSync(join(tmpdir(), "produck-independent-smoke-"));
app.setPath("userData", join(root, "profile"));
app.on("window-all-closed", () => {});
(async () => {
  await app.whenReady();
  const base = process.env.PRODUCK_TEST_APP_ROOT || resolve(".");
  const load = (p) => import(pathToFileURL(join(base, "dist", p)).href);
  const { DataBrowser } = await load("desktop/data-browser.js");
  const server = require("node:http").createServer((_q, r) => {
    r.setHeader("Content-Type", "text/html;charset=utf-8");
    r.end(
      "<html><head><title>视觉参考夹具</title></head><body><h1>记录列表参考</h1><table><tr><td>示例记录</td></tr></table></body></html>",
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const browser = new DataBrowser(join(root, "chrome"));
  try {
    await browser.open("http://127.0.0.1:" + server.address().port + "/items");
    await browser.connect();
    const visual = await browser.visual(new AbortController().signal);
    assert.match(visual.sample.text, /记录列表参考/);
    assert.match(visual.layout, /viewport/);
    assert.equal(
      Buffer.from(visual.screenshot, "base64").subarray(1, 4).toString(),
      "PNG",
    );
    console.log("PASS Chrome visible text, layout and PNG reference capture");
    await browser.disconnect();
    const reattached = new DataBrowser(join(root, "chrome"));
    await reattached.open("http://127.0.0.1:" + server.address().port + "/");
    await reattached.connect();
    const restored = await reattached.visual(new AbortController().signal);
    assert(restored.sample.url.endsWith("/items"));
    await reattached.disconnect();
    reattached.close();
    await browser.connect();
    assert(
      (await browser.sample(new AbortController().signal)).url.endsWith(
        "/items",
      ),
    );
    console.log(
      "PASS existing Chrome reconnect preserves current page and survives borrowed connection close",
    );
    const { ReferenceController } = await load(
      "desktop/reference-controller.js",
    );
    const referenceState = {
      snapshot: { pages: [{ id: "next", route: "/items/new" }] },
      references: {},
    };
    let captured = 0;
    const controller = new ReferenceController({
      state: () => referenceState,
      attachReference: (_id, visual, pageId) => {
        captured++;
        assert(visual.sample.url.endsWith("/items/new"));
        referenceState.references[pageId] = { url: visual.sample.url };
        return referenceState;
      },
    });
    controller.browsers.set("fixture", {
      browser,
      url: "http://127.0.0.1:" + server.address().port,
      ready: true,
    });
    await controller.prepare("fixture", "next");
    await controller.prepare("fixture", "next");
    assert.equal(captured, 1);
    console.log(
      "PASS confirmed login automatically reads next page and preserves bound references",
    );
  } finally {
    await browser.disconnect();
    browser.close();
    server.close();
  }
  const { independentMocks, renderIndependent, independentResult } = await load(
    "source-project/independent.js",
  );
  const { exportVersionHtml } = await load("prototypes/version-export.js");
  const { validatePrototype } = await load("desktop/prototype-validator.js");
  const entities = [
    {
      id: "items",
      key: "id",
      rows: [
        { id: "a", name: "示例甲" },
        { id: "b", name: "示例乙" },
        { id: "c", name: "示例丙" },
      ],
    },
  ];
  const shell = (body, script) =>
    `<!doctype html><html><head><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;font:14px system-ui;color:#253247;background:#f5f6fa}aside{position:fixed;inset:0 auto 0 0;width:190px;background:#172b43;color:white;padding:28px}aside a{display:block;color:#c8d8e8;padding:14px 0;text-decoration:none}main{margin-left:190px;padding:36px}h1{font-size:26px}section{padding:24px;background:white;border:1px solid #e4e8ef;border-radius:8px}button{background:#2765bf;color:white;border:0;border-radius:5px;padding:9px 16px;cursor:pointer}input{padding:9px;border:1px solid #cdd5df;border-radius:5px;margin:0 12px 0 0}ul{padding:0;list-style:none}li{padding:14px 0;border-bottom:1px solid #e4e8ef}label{display:block;margin-bottom:12px}form{margin:18px 0}</style></head><body><aside><strong>示例工作台</strong><a href="#/items">记录管理</a></aside><main><section>${body}</section></main><script>${script}</script></body></html>`;
  const documents = [
    {
      id: "list",
      title: "记录列表",
      route: "/items",
      html: shell(
        '<h1>记录列表</h1><input id="search" aria-label="查询名称"><button id="query">查询</button> <button id="add">新增</button><ul id="rows"></ul>',
        `const $=s=>document.querySelector(s);async function read(){const rows=await Produck.list('items');$('#rows').replaceChildren();for(const r of rows.filter(r=>r.name.includes($('#search').value))){const li=document.createElement('li'),b=document.createElement('button');b.className='record';b.textContent=r.name;b.onclick=()=>Produck.go('/items/'+r.id);li.append(b);$('#rows').append(li)}}$('#query').onclick=read;$('#add').onclick=()=>Produck.go('/items/new');read();`,
      ),
    },
    {
      id: "create",
      title: "新增记录",
      route: "/items/new",
      html: shell(
        '<h1>新增记录</h1><form><label>名称<input id="name" required></label><button id="save">保存</button></form>',
        `document.querySelector('form').onsubmit=async e=>{e.preventDefault();await Produck.create('items',{name:document.querySelector('#name').value});Produck.go('/items')}`,
      ),
    },
    {
      id: "detail",
      title: "记录详情",
      route: "/items/:id",
      html: shell(
        '<h1>记录详情</h1><p id="record-name"></p><form><label>名称<input id="edit" required></label><button id="update">保存</button></form><button id="delete">删除</button> <button id="cancel">取消</button>',
        `const $=s=>document.querySelector(s),id=Produck.route().pathname.split('/').pop();(async()=>{const r=await Produck.get('items',id);$('#record-name').textContent=r.name;$('#edit').value=r.name})();$('form').onsubmit=async e=>{e.preventDefault();await Produck.update('items',id,{name:$('#edit').value});Produck.go('/items')};$('#delete').onclick=async()=>{await Produck.remove('items',id);Produck.go('/items')};$('#cancel').onclick=()=>Produck.go('/items');`,
      ),
    },
  ];
  const pages = documents.map((p) => {
    const result = independentResult({
      html: p.html,
      entities,
      scenarios: [
        {
          name: "data",
          purpose: "data",
          steps: [{ action: "expect-text", selector: "h1", value: p.title }],
        },
      ],
    });
    return {
      ...p,
      html: renderIndependent(result.independent, result.mocks, p.route).html,
    };
  });
  const list = pages.find((p) => p.route === "/items");
  assert(list, JSON.stringify(pages.map((p) => p.route)));
  pages.sort((a, b) => Number(b === list) - Number(a === list));
  const html = exportVersionHtml("跨页交互回归", pages, []);
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  const wc = win.webContents;
  let external = 0;
  wc.session.webRequest.onBeforeRequest(
    { urls: ["http://*/*", "https://*/*"] },
    (d, cb) => {
      external++;
      cb({ cancel: true });
    },
  );
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  async function evaluate(code) {
    const name = await wc.executeJavaScript(
      "document.querySelector('#stage iframe:not([hidden])')?.name",
    );
    const f = wc.mainFrame.framesInSubtree.find((f) => f.name === name);
    if (!f) return null;
    return f.executeJavaScript(code);
  }
  async function wait(code) {
    for (let i = 0; i < 100; i++) {
      try {
        if (await evaluate(code)) return;
      } catch {}
      await pause(50);
    }
    throw new Error(
      "Timed out: " +
        code +
        " state=" +
        JSON.stringify(
          await evaluate(
            "({text:document.body.innerText,route:window.__produckCurrentRoute,shared:window.__produckSharedData,issue:document.querySelector('#produck-runtime-issue')?.getAttribute('content')})",
          ),
        ),
    );
  }
  async function open() {
    await wc.loadURL(
      "data:text/html;charset=utf-8," + encodeURIComponent(html),
    );
    await wait("document.querySelectorAll('#rows li').length===3");
  }
  async function click(id) {
    await evaluate(`document.querySelector(${JSON.stringify(id)}).click()`);
  }
  async function fill(id, value) {
    await evaluate(
      `(()=>{const e=document.querySelector(${JSON.stringify(id)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}))})()`,
    );
  }
  await open();
  await click("#add");
  await wait("!!document.querySelector('#name')");
  await click("#save");
  assert.equal(
    await evaluate("document.querySelector('#name').checkValidity()"),
    false,
  );
  await fill("#name", "唯一验收探针");
  await click("#save");
  await wait("document.querySelectorAll('#rows li').length===4");
  await fill("#search", "唯一验收探针");
  await click("#query");
  await wait("document.querySelectorAll('#rows li').length===1");
  await click(".record");
  await wait(
    "document.querySelector('#record-name')?.textContent==='唯一验收探针'",
  );
  const recordRoute = await evaluate("window.__produckCurrentRoute");
  assert.match(recordRoute, /^\/items\/demo-/);
  await fill("#edit", "编辑后的唯一记录");
  await click("#update");
  await wait(
    "document.querySelector('#rows')?.textContent.includes('编辑后的唯一记录')",
  );
  await click(".record");
  await wait(
    "document.querySelector('#record-name')?.textContent==='编辑后的唯一记录'",
  );
  assert.equal(await evaluate("window.__produckCurrentRoute"), recordRoute);
  await click("#cancel");
  await wait("document.querySelectorAll('#rows li').length===4");
  await click(".record");
  await wait("!!document.querySelector('#delete')");
  await click("#delete");
  await wait("document.querySelectorAll('#rows li').length===3");
  await open();
  assert.equal(external, 0);
  mkdirSync("docs/verification", { recursive: true });
  writeFileSync(
    "docs/verification/independent-prototype.png",
    (await wc.capturePage()).toPNG(),
  );
  win.destroy();
  const scenarios = [
    {
      name: "数据",
      purpose: "data",
      steps: [{ action: "expect-count", selector: "#rows li", min: 3 }],
    },
    {
      name: "跨页新增",
      purpose: "flow",
      steps: [
        { action: "click", selector: "#add" },
        { action: "expect-route", value: "/items/new" },
        { action: "fill", selector: "#name", value: "联测唯一记录" },
        { action: "click", selector: "#save" },
        { action: "expect-route", value: "/items" },
        { action: "expect-text", selector: "#rows", value: "联测唯一记录" },
        { action: "expect-count", selector: "#rows li", min: 4 },
      ],
    },
  ];
  scenarios.push({
    name: "查询",
    purpose: "flow",
    steps: [
      { action: "fill", selector: "#search", value: "示例甲" },
      { action: "click", selector: "#query" },
      { action: "expect-text", selector: "#rows", value: "示例甲" },
      { action: "expect-hidden", selector: "#rows li:nth-child(2)" },
    ],
  });
  const report = await validatePrototype(
    html,
    new AbortController().signal,
    scenarios,
  );
  assert.equal(report.status, "passed", JSON.stringify(report));
  console.log(
    "PASS independent HTML exported pages: create, required validation, list/search, dynamic detail, edit, cancel, delete, refresh reset, no network, bundled scenario assertions",
  );
})()
  .then(() => {
    rmSync(root, { recursive: true, force: true });
    app.exit(0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
