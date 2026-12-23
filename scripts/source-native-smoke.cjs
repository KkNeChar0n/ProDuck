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
const root = mkdtempSync(join(tmpdir(), "produck-source-native-"));
app.setPath("userData", join(root, "profile"));
app.on("window-all-closed", () => {});
(async () => {
  await app.whenReady();
  const base = process.env.PRODUCK_TEST_APP_ROOT || resolve("."),
    load = (p) => import(pathToFileURL(join(base, "dist", p + ".js")).href);
  const { SourceProjectService } = await load("source-project/service"),
    { PrototypeRepository } = await load("prototypes/repository"),
    { ProjectRepository } = await load("projects/repository"),
    { openProjectDatabase } = await load("projects/storage"),
    { compilePage } = await load("source-project/compiler"),
    { snapshotDirectory } = await load("source-project/snapshot");
  const input = join(root, "input");
  mkdirSync(join(input, "src/views"), { recursive: true });
  writeFileSync(
    join(input, "package.json"),
    '{"dependencies":{"vue":"^3.5.0"}}',
  );
  const original = `<template><main class="original-shell"><h1>记录管理</h1><div class="fields"><label>搜索<input id="query" v-model="query"></label><label>备注<input id="memo"></label><label>选项<select><option>全部</option></select></label></div><button id="add" @click="open=true;editing=null;name=''">新增</button><table><tbody id="rows"><tr v-for="row in visible" :key="row.id"><td>{{row.name}}</td><td><button class="edit" @click="editing=row.id;name=row.name;open=true">编辑</button><button class="remove" @click="remove(row.id)">删除</button></td></tr></tbody></table><dialog :open="open"><form @submit.prevent="save"><input id="name" required v-model="name"><button id="save">保存</button><button id="cancel" type="button" @click="open=false">取消</button></form></dialog></main></template><script setup>import {ref,computed,onMounted} from 'vue';import axios from 'axios';const rows=ref([]),query=ref(''),name=ref(''),open=ref(false),editing=ref(null);const visible=computed(()=>rows.value.filter(r=>r.name.includes(query.value)));async function refresh(){rows.value=(await axios.get('/records')).data}async function save(){if(editing.value)await axios.put('/records/'+editing.value,{name:name.value});else await axios.post('/records',{name:name.value});open.value=false;await refresh()}async function remove(id){await axios.delete('/records/'+id);await refresh()}onMounted(refresh)</script><style>.original-shell{padding:32px;background:#f3f4ee;color:#253344;font:15px Arial}.fields{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:24px}.fields input,.fields select{box-sizing:border-box;width:100%;padding:8px}button{padding:8px 16px;background:#e0e8ff;border:1px solid #9ab;border-radius:7px}td{padding:10px}dialog{position:fixed;top:25%;left:35%;border:1px solid #abc;border-radius:12px;padding:24px}@media(max-width:1250px){.fields{grid-template-columns:repeat(2,minmax(0,1fr))}}</style>`;
  writeFileSync(join(input, "src/views/Records.vue"), original);
  const mocks = {
    responses: [],
    demo: {
      version: 1,
      entities: [
        {
          id: "records",
          key: "id",
          rows: [
            { id: "a", name: "甲" },
            { id: "b", name: "乙" },
            { id: "c", name: "丙" },
          ],
        },
      ],
      handlers: [
        {
          url: "/records",
          method: "get",
          entity: "records",
          action: "list",
          response: "$rows",
        },
        {
          url: "/records",
          method: "post",
          entity: "records",
          action: "create",
          response: "$record",
        },
        {
          url: "/records/:id",
          method: "put",
          entity: "records",
          action: "update",
          idField: "id",
          response: "$record",
        },
        {
          url: "/records/:id",
          method: "delete",
          entity: "records",
          action: "delete",
          idField: "id",
          response: "$record",
        },
      ],
    },
  };
  const db = openProjectDatabase(join(root, "db")),
    projects = new ProjectRepository(db, join(root, "state")),
    p = projects.create("原组件测试", root),
    id = projects.createRelease(p.id, "V1").id,
    versions = new PrototypeRepository(db, projects),
    service = new SourceProjectService(projects, versions, {});
  const state = service.import(id, input),
    page = state.snapshot.pages[0];
  service.approveMemory(id, "记录管理，前端临时新增编辑删除与搜索");
  service.setFoundationRenderer(async () => {
    throw Error("must not snapshot source");
  });
  service.ask = async (_id, _state, prompt) => {
    assert(prompt.startsWith("PRODUCK_SOURCE_NATIVE_ADAPT"));
    return JSON.stringify({
      mocks,
      patches: [],
      scenarios: [
        {
          name: "数据",
          purpose: "data",
          steps: [{ action: "expect-count", selector: "#rows tr", min: 3 }],
        },
      ],
    });
  };
  const generated = await service.generate(id, page.id);
  assert.equal(generated.task.state, "succeeded", generated.task.message);
  const vid = generated.candidates[page.id];
  assert(versions.details(id, vid).sourceProject.sourceNative);
  assert(!service.revision(id, vid).independent);
  assert.deepEqual(service.revision(id, vid).overrides, {});
  assert.equal(readFileSync(join(input, page.file), "utf8"), original);
  const baseline = await compilePage(
      snapshotDirectory(projects.context(id).workspace, state.snapshot),
      state.snapshot,
      page,
      mocks,
    ),
    html = versions.read(id, vid);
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
    }),
    wc = win.webContents,
    js = (s) => wc.executeJavaScript(s);
  let network = 0;
  wc.session.webRequest.onBeforeRequest(
    { urls: ["http://*/*", "https://*/*"] },
    (_, cb) => {
      network++;
      cb({ cancel: true });
    },
  );
  const wait = async (code) => {
    for (let i = 0; i < 100; i++) {
      if (await js(code)) return;
      await new Promise((r) => setTimeout(r, 40));
    }
    throw Error("wait failed:" + code);
  };
  const loadHtml = async (text) => {
    await win.loadURL(
      "data:text/html;charset=utf-8," + encodeURIComponent(text),
    );
    await wait("document.querySelectorAll('#rows tr').length===3");
  };
  const metrics = () =>
    js(
      `JSON.stringify([...document.querySelectorAll('.fields label,#add,table')].map(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return [r.x,r.y,r.width,r.height,s.color,s.backgroundColor]}))`,
    );
  let measurements = [];
  for (const width of [1200, 1440]) {
    win.setContentSize(width, 900);
    await loadHtml(baseline.html);
    const expected = await metrics();
    await loadHtml(html);
    assert.equal(await metrics(), expected);
    measurements.push(expected);
  }
  assert.notEqual(measurements[0], measurements[1]);
  await js(
    "document.querySelector('#add').click();document.querySelector('#save').click()",
  );
  assert.equal(await js("document.querySelectorAll('#rows tr').length"), 3);
  await js(
    "(()=>{const e=document.querySelector('#name');e.value='新增记录';e.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#save').click()})()",
  );
  await wait(
    "document.querySelector('#rows').textContent.includes('新增记录')",
  );
  await js(
    "[...document.querySelectorAll('#rows tr')].find(r=>r.textContent.includes('新增记录')).querySelector('.edit').click()",
  );
  assert.equal(await js("document.querySelector('#name').value"), "新增记录");
  await js(
    "(()=>{const e=document.querySelector('#name');e.value='修改记录';e.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#save').click()})()",
  );
  await wait(
    "document.querySelector('#rows').textContent.includes('修改记录')",
  );
  await js(
    "[...document.querySelectorAll('#rows tr')].find(r=>r.textContent.includes('修改记录')).querySelector('.remove').click()",
  );
  await wait("document.querySelectorAll('#rows tr').length===3");
  await js(
    "(()=>{const e=document.querySelector('#query');e.value='乙';e.dispatchEvent(new Event('input',{bubbles:true}))})()",
  );
  await wait("document.querySelectorAll('#rows tr').length===1");
  assert.equal(network, 0);
  await loadHtml(html);
  assert.equal(await js("document.querySelectorAll('#rows tr').length"), 3);
  console.log(
    "PASS source-native: production generation preserves original Vue/template/CSS, two viewport layouts match source, native events, required validation, create/edit/delete/search/readback/reset, zero network",
  );
  const editPrompts = [];
  service.ask = async (_id, _state, prompt) => {
    editPrompts.push(prompt);
    assert(prompt.length < 24000);
    if (prompt.startsWith("PRODUCK_SOURCE_EDIT_PLAN")) {
      const index = JSON.parse(prompt.split("片段索引：")[1]);
      return JSON.stringify({
        chunks: index
          .filter((entry) => entry.file === page.file)
          .map((entry) => entry.id),
      });
    }
    assert(prompt.startsWith("PRODUCK_SOURCE_EDIT_PATCH"));
    assert(prompt.includes("记录管理，前端临时新增编辑删除与搜索"));
    if (editPrompts.length === 2)
      return '我没有看到你提到的本地原型链接。{"patches":[]}';
    return JSON.stringify({
      patches: [{ before: "<h1>记录管理</h1>", after: "<h1>记录维护</h1>" }],
    });
  };
  const edited = await service.edit(
    id,
    vid,
    "标题改为记录维护，保留新增编辑功能",
  );
  await loadHtml(versions.read(id, edited.id));
  assert.equal(
    await js("document.querySelector('h1').textContent"),
    "记录维护",
  );
  await js("document.querySelector('.edit').click()");
  assert.equal(await js("document.querySelector('#name').value"), "甲");
  assert.equal(readFileSync(join(input, page.file), "utf8"), original);
  assert.equal(versions.read(id, vid), html);
  assert.equal(editPrompts.length, 3);
  console.log(
    "PASS source-native correction: bounded retrieval, exact local patch, compiled candidate edits correctly, prior candidate/source preserved",
  );
  win.destroy();
  db.close();
  app.exit(0);
})().catch((e) => {
  console.error(e);
  app.exit(1);
});
