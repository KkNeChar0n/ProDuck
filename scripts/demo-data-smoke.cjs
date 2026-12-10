const { app, BrowserWindow } = require("electron");
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");
const root = mkdtempSync(join(tmpdir(), "produck-data-smoke-"));
app.setPath("userData", join(root, "profile"));
app.on("window-all-closed", () => {});
(async () => {
  await app.whenReady();
  const base = process.env.PRODUCK_TEST_APP_ROOT || resolve(".");
  const load = (p) => import(pathToFileURL(join(base, "dist", p)).href);
  const { compilePage } = await load("source-project/compiler.js");
  const { exportVersionHtml } = await load("prototypes/version-export.js");
  const { validatePrototype } = await load("desktop/prototype-validator.js");
  const { importSource, snapshotDirectory } = await load(
    "source-project/snapshot.js",
  );
  const input = join(root, "input");
  const files = {
    "package.json": '{"dependencies":{"vue":"^3.5.0"}}',
    "src/router/index.js": `import {createRouter} from 'vue-router';import List from '../views/List.vue';import Create from '../views/Create.vue';import Detail from '../views/Detail.vue';export default createRouter({routes:[{path:'/items',component:List},{path:'/items/new',component:Create},{path:'/items/:id',component:Detail}]});`,
    "src/views/List.vue": `<template><h1>记录列表</h1><input id="search" v-model="q"><button id="query" @click="read">查询</button><button id="add" @click="router.push('/items/new')">新增</button><ul id="rows"><li v-for="r in rows" :key="r.id"><button class="record" @click="router.push('/items/'+r.id)">{{r.name}}</button></li></ul></template><script setup>import {ref,onMounted} from 'vue';import axios from 'axios';import router from '@/router';const rows=ref([]),q=ref('');async function read(){rows.value=(await axios.get('/items',{params:{q:q.value}})).data.data}onMounted(read)</script>`,
    "src/views/Create.vue": `<template><h1>新增记录</h1><form @submit.prevent="save"><input id="name" required v-model="name"><button id="save">保存</button></form></template><script setup>import {ref} from 'vue';import router from '@/router';const name=ref('');async function save(){await fetch('/items',{method:'POST',body:JSON.stringify({name:name.value})});router.push('/items')} </script>`,
    "src/views/Detail.vue": `<template><h1>记录详情</h1><p id="record-name">{{row.name}}</p><form @submit.prevent="save"><input id="edit" required v-model="name"><button id="update">保存</button></form><button id="delete" @click="remove">删除</button><button id="cancel" @click="router.push('/items')">取消</button></template><script setup>import {ref,onMounted} from 'vue';import router from '@/router';import axios from 'axios';const row=ref({}),name=ref('');const url=()=>'/items/'+router.currentRoute.value.params.id;onMounted(async()=>{row.value=(await axios.get(url())).data.data;name.value=row.value.name});async function save(){await axios.put(url(),{name:name.value});router.push('/items')}async function remove(){await axios.delete(url());router.push('/items')}</script>`,
  };
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(join(input, p, ".."), { recursive: true });
    writeFileSync(join(input, p), c);
  }
  const snap = importSource(input, root),
    dir = snapshotDirectory(root, snap);
  const demo = {
    version: 1,
    entities: [
      {
        id: "items",
        key: "id",
        rows: [
          { id: "a", name: "示例甲" },
          { id: "b", name: "示例乙" },
          { id: "c", name: "示例丙" },
        ],
      },
    ],
    handlers: [
      {
        url: "/items",
        method: "get",
        entity: "items",
        action: "list",
        filters: [{ parameter: "q", field: "name", mode: "contains" }],
        response: { data: "$rows" },
      },
      {
        url: "/items",
        method: "post",
        entity: "items",
        action: "create",
        response: { data: "$record" },
      },
      ...["get", "update", "delete"].map((action, i) => ({
        url: "/items/:id",
        method: ["get", "put", "delete"][i],
        entity: "items",
        action,
        response: { data: "$record" },
      })),
    ],
  };
  const pages = [];
  for (const page of snap.pages)
    pages.push({
      id: page.id,
      title: page.title,
      route: page.route,
      html: (await compilePage(dir, snap, page, { responses: [], demo })).html,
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
    "PASS real exported pages: create, required validation, list/search, dynamic detail, edit, cancel, delete, refresh reset, no network, bundled scenario assertions",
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
