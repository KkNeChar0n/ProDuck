const { app, BrowserWindow } = require("electron");
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");
const root = mkdtempSync(join(tmpdir(), "produck-self-check-"));
app.setPath("userData", join(root, "profile"));
app.on("window-all-closed", () => {});
(async () => {
  await app.whenReady();
  const base = process.env.PRODUCK_TEST_APP_ROOT || resolve(".");
  const load = (p) => import(pathToFileURL(join(base, "dist", p)).href);
  const { validatePrototype } = await load("desktop/prototype-validator.js");
  const { compilePage } = await load("source-project/compiler.js");
  const { importSource, snapshotDirectory } = await load(
    "source-project/snapshot.js",
  );
  const { previewCookieBootstrap, previewRuntimeBootstrap } = await load(
    "prototypes/preview-environment.js",
  );
  const input = join(root, "input");
  const files = {
    "package.json": JSON.stringify({ dependencies: { vue: "^3.5.0" } }),
    "src/main.js": "",
    "src/data/a.json": '{"name":"Glob 数据"}',
    "src/layouts/MainLayout.vue": `<template><RealNameModal v-model:visible="appStore.realNameVisible"/><router-view/></template><script setup>import RealNameModal from '@/components/RealNameModal.vue';import {useAppStore} from '@/stores/app';import {onMounted} from 'vue';const appStore=useAppStore();onMounted(()=>appStore.openRealName())</script>`,
    "src/stores/app.js": `import {defineStore} from 'pinia';import {ref} from 'vue';export const useAppStore=defineStore('app',()=>{const realNameVisible=ref(false),verified=ref(false);function openRealName(){realNameVisible.value=true}return {realNameVisible,verified,openRealName}})`,
    "src/components/RealNameModal.vue": `<template><dialog id="gate" :open="visible"><h3>实名认证</h3><form @submit.prevent="done"><input id="gate-name" required v-model="name"><button>提交验证</button></form></dialog></template><script setup>import {ref} from 'vue';import {useAppStore} from '@/stores/app';const appStore=useAppStore();defineProps({visible:Boolean});const emit=defineEmits(['update:visible']);const name=ref('');function done(){if(!name.value)return;appStore.verified=true;emit('update:visible',false)}</script>`,
    "src/views/Next.vue": `<template><h1>下一页已加载</h1></template>`,
    "src/views/Items.vue": `<template><h1>项目</h1><p>{{data}}</p><button id="add" @click="add">新增</button><dialog id="form" :open="open"><form @submit.prevent="save"><input id="name" required v-model="name"><button>保存</button></form></dialog><p id="saved">{{saved}}</p><button id="next" @click="next">下一步</button></template><script setup>import {ref} from 'vue';import {useAppStore} from '@/stores/app';import router from '@/router';function next(){router.addRoute({path:'/next',component:import.meta.glob('./Next.vue')['./Next.vue']});router.push('/next')}const data=Object.values(import.meta.glob('../data/*.json',{eager:true,import:'default'}))[0].name;const lazy=import.meta.glob('../data/*.json');lazy['../data/a.json']().then(m=>{if(!m.default.name)throw Error('lazy glob broken')});const appStore=useAppStore(),open=ref(false),name=ref(''),saved=ref('');function add(){if(!appStore.verified){appStore.openRealName();return}open.value=true}function save(){if(!name.value)return;saved.value=name.value;open.value=false}</script>`,
  };
  for (const [file, code] of Object.entries(files)) {
    mkdirSync(join(input, file, ".."), { recursive: true });
    writeFileSync(join(input, file), code);
  }
  const snapshot = importSource(input, root),
    dir = snapshotDirectory(root, snapshot),
    normal = snapshot.pages.find((p) => !p.kind),
    gate = snapshot.pages.find((p) => p.kind === "gate");
  const output = await compilePage(dir, snapshot, normal, { responses: [] });
  const report = await validatePrototype(
    output.html,
    new AbortController().signal,
  );
  assert.equal(report.status, "passed", JSON.stringify(report));
  assert(report.steps.some((s) => s.label.includes("新增")));
  assert(report.steps.some((s) => s.label.includes("填写")));
  const broken = output.html.replace(
    "</body>",
    `<script>setTimeout(()=>{throw new Error('fixture runtime bug')},30)</script></body>`,
  );
  assert.equal(
    (await validatePrototype(broken, new AbortController().signal)).status,
    "failed",
  );
  const failed = await validatePrototype(
    output.html.replace(
      "</body>",
      `<script>document.addEventListener('click',()=>{throw new Error('fixture click bug')})</script></body>`,
    ),
    new AbortController().signal,
  );
  assert.equal(failed.status, "failed");
  assert(failed.errors.some((e) => e.includes("fixture click bug")));
  const cancellation = new AbortController();
  const cancelled = validatePrototype(output.html, cancellation.signal);
  setTimeout(() => cancellation.abort(new Error("fixture cancel")), 50);
  await assert.rejects(cancelled, /fixture cancel/);
  const blocked = await validatePrototype(
    '<html><body><div id="app"><h1>新增项目</h1><p>需要先完成实名认证才能打开编辑器</p><button>前往实名认证</button></div><script>window.__produckMounted=true</script></body></html>',
    new AbortController().signal,
  );
  assert.equal(blocked.status, "failed");
  assert(blocked.errors.some((e) => e.includes("前置验证")));
  const gateOutput = await compilePage(dir, snapshot, gate, { responses: [] });
  assert.equal(
    (await validatePrototype(gateOutput.html, new AbortController().signal))
      .status,
    "passed",
  );
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  const open = async (html) => {
    await win.loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(
          `<html><head><script>${previewCookieBootstrap}${previewRuntimeBootstrap}</script></head><body>${html}</body></html>`,
        ),
    );
    await new Promise((r) => setTimeout(r, 300));
  };
  await open(output.html);
  assert.equal(
    await win.webContents.executeJavaScript(
      "document.querySelector('#gate')===null",
    ),
    true,
    "ordinary page has no real-name overlay",
  );
  await win.webContents.executeJavaScript(
    "document.querySelector('#add').click()",
  );
  assert.equal(
    await win.webContents.executeJavaScript(
      "document.querySelector('#form').open",
    ),
    true,
  );
  assert.equal(
    await win.webContents.executeJavaScript(
      "document.querySelector('#name').checkValidity()",
    ),
    false,
  );
  await win.webContents.executeJavaScript(
    "document.querySelector('#next').click()",
  );
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(
    await win.webContents.executeJavaScript(
      "document.body.innerText.includes('下一页已加载')",
    ),
    true,
  );
  await open(gateOutput.html);
  assert.equal(
    await win.webContents.executeJavaScript(
      "document.querySelector('dialog').open",
    ),
    true,
  );
  assert.equal(
    await win.webContents.executeJavaScript(
      "document.querySelector('#gate-name').checkValidity()",
    ),
    false,
  );
  const scenarioHtml = `<html><body><div id="app"><h1>演示列表</h1><table><tbody id="rows"><tr><td>示例甲</td></tr><tr><td>示例乙</td></tr><tr><td>示例丙</td></tr></tbody></table><p id="count">3</p><button id="add">新增</button><div id="editor" hidden><form id="entry"><input id="entry-name" required><button id="submit">保存</button></form></div></div><script>window.__produckMounted=true;const rows=document.getElementById('rows'),editor=document.getElementById('editor');document.getElementById('add').onclick=()=>editor.hidden=false;document.getElementById('entry').onsubmit=e=>{e.preventDefault();const row=document.createElement('tr'),cell=document.createElement('td');cell.textContent=document.getElementById('entry-name').value;row.appendChild(cell);rows.appendChild(row);document.getElementById('count').textContent=rows.children.length;editor.hidden=true;};</script></body></html>`;
  const scenarioPlan = [
    {
      name: "演示记录",
      purpose: "data",
      steps: [{ action: "expect-count", selector: "#rows tr", min: 3 }],
    },
    {
      name: "必填阻止保存",
      purpose: "validation",
      steps: [
        { action: "click", selector: "#add" },
        { action: "click", selector: "#submit" },
        { action: "expect-invalid", selector: "#entry-name" },
        { action: "expect-text", selector: "#count", value: "3" },
      ],
    },
    {
      name: "新增并验证结果",
      purpose: "flow",
      steps: [
        { action: "click", selector: "#add" },
        { action: "fill", selector: "#entry-name", value: "新增测试记录" },
        { action: "click", selector: "#submit" },
        { action: "expect-text", selector: "#rows", value: "新增测试记录" },
        { action: "expect-text", selector: "#count", value: "4" },
      ],
    },
  ];
  const { independentResult } = await load("source-project/independent.js");
  const largePage = independentResult({
    html: scenarioHtml.replace(
      "<body>",
      "<head><style>/*" + "x".repeat(95000) + "*/</style></head><body>",
    ),
    entities: [],
    scenarios: scenarioPlan,
  });
  assert(largePage.independent.html.length > 95000);
  const scenariosPassed = await validatePrototype(
    largePage.independent.html,
    new AbortController().signal,
    [...scenarioPlan, { ...scenarioPlan[2], name: "独立状态再次新增" }],
  );
  assert.equal(
    scenariosPassed.status,
    "passed",
    JSON.stringify(scenariosPassed),
  );
  assert.equal(scenariosPassed.scenarioCount, 4);
  const { parseScenarios } = await load("contracts/prototype-scenarios.js");
  const resetHtml = `<html><body><div id="app"><input id="search" value="预发布网关"><button id="reset">重置</button></div><script>window.__produckMounted=true;document.getElementById('reset').onclick=()=>document.getElementById('search').value='';</script></body></html>`;
  const resetPlan = parseScenarios([
    {
      name: "初始查询条件",
      purpose: "data",
      steps: [
        { action: "expect-value", selector: "#search", value: "预发布网关" },
      ],
    },
    {
      name: "重置清空搜索框",
      purpose: "flow",
      steps: [
        { action: "click", selector: "#reset" },
        { action: "expect-value", selector: "#search", value: "" },
      ],
    },
  ]);
  const resetPassed = await validatePrototype(
    resetHtml,
    new AbortController().signal,
    resetPlan,
  );
  assert.equal(resetPassed.status, "passed", JSON.stringify(resetPassed));
  const resetBroken = await validatePrototype(
    resetHtml.replace(".value='';", ".value='未清空';"),
    new AbortController().signal,
    resetPlan,
  );
  assert.equal(resetBroken.status, "failed", JSON.stringify(resetBroken));
  console.log(
    "PASS empty-value reset assertion accepts cleared input and rejects broken reset",
  );
  const controlsHtml = `<html><body><div id="app"><h1>成员演示</h1><p id="seed">示例成员</p><select id="size"><option value="10" disabled>10</option><option value="20">20</option></select><p id="size-result">每页10条</p><input id="enabled" type="checkbox"><p id="enabled-result">已停用</p><button id="save">保存</button><p id="saved-state">未保存</p></div><script>window.__produckMounted=true;document.getElementById('save').onclick=()=>document.getElementById('saved-state').textContent=document.getElementById('size-result').textContent+'/'+document.getElementById('enabled-result').textContent;document.getElementById('size').onchange=e=>document.getElementById('size-result').textContent='每页'+e.target.value+'条';document.getElementById('enabled').onchange=e=>document.getElementById('enabled-result').textContent=e.target.checked?'已启用':'已停用';</script></body></html>`;
  const controlsPlan = parseScenarios([
    {
      name: "示例成员",
      purpose: "data",
      steps: [
        { action: "expect-text", selector: "#seed", value: "示例成员" },
        { action: "expect-count", selector: "#size option[disabled]", min: 1 },
      ],
    },
    {
      name: "切换每页条数",
      purpose: "flow",
      steps: [
        { action: "select", selector: "#size", value: "20" },
        { action: "click", selector: "#save" },
        {
          action: "expect-text",
          selector: "#saved-state",
          value: "每页20条/已停用",
        },
        { action: "expect-text", selector: "#size-result", value: "每页20条" },
      ],
    },
    {
      name: "启用成员",
      purpose: "flow",
      steps: [
        { action: "check", selector: "#enabled", checked: true },
        { action: "click", selector: "#save" },
        {
          action: "expect-text",
          selector: "#saved-state",
          value: "每页10条/已启用",
        },
        { action: "expect-text", selector: "#enabled-result", value: "已启用" },
      ],
    },
  ]);
  const controls = await validatePrototype(
    controlsHtml,
    new AbortController().signal,
    controlsPlan,
  );
  assert.equal(controls.status, "passed", JSON.stringify(controls));
  const brokenControls = await validatePrototype(
    controlsHtml.replace("e.target.checked?'已启用':'已停用'", "'已停用'"),
    new AbortController().signal,
    controlsPlan,
  );
  assert.equal(brokenControls.status, "failed", "勾选未改变业务结果必须失败");
  console.log(
    "PASS select/check flows: actual outcomes accepted; unchanged outcome rejected",
  );
  const rowHtml = `<html><body><div id="app"><h1>列表</h1><table><tbody>${["甲", "乙", "丙"].map((name, i) => `<tr><td>${name}</td><td><button id="edit-${i}" class="edit">编辑</button></td></tr>`).join("")}</tbody></table><p id="result">未编辑</p></div><script>window.__produckMounted=true;document.querySelectorAll('.edit').forEach(b=>b.onclick=()=>document.getElementById('result').textContent='已编辑'+b.closest('tr').firstChild.textContent);</script></body></html>`;
  const rowPlan = [
    {
      name: "三条记录",
      purpose: "data",
      steps: [{ action: "expect-count", selector: "tbody tr", min: 3 }],
    },
    {
      name: "编辑代表记录",
      purpose: "flow",
      steps: [
        { action: "click", selector: "#edit-0" },
        { action: "expect-text", selector: "#result", value: "已编辑甲" },
      ],
    },
  ];
  const rowReport = await validatePrototype(
    rowHtml,
    new AbortController().signal,
    rowPlan,
  );
  assert.equal(rowReport.status, "passed", JSON.stringify(rowReport));
  assert(rowReport.interactionOutline.includes("edit-0"));
  const toolbarReport = await validatePrototype(
    rowHtml.replace(
      "<h1>列表</h1>",
      '<h1>列表</h1><button class="edit">编辑</button>',
    ),
    new AbortController().signal,
    rowPlan,
  );
  assert(
    toolbarReport.errors.some((e) => e.includes("未覆盖主要入口：编辑")),
    "separate edit entry must remain uncovered",
  );
  console.log(
    "PASS repeated-row coverage: representative edit accepted; separate toolbar edit still required",
  );
  const dead = await validatePrototype(
    scenarioHtml.replace("rows.appendChild(row);", ""),
    new AbortController().signal,
    scenarioPlan,
  );
  assert.equal(
    dead.status,
    "failed",
    "no-op save cannot pass just because no error occurred",
  );
  assert(dead.errors.some((e) => e.includes("新增并验证结果")));
  const shallow = await validatePrototype(
    scenarioHtml,
    new AbortController().signal,
    [
      scenarioPlan[0],
      scenarioPlan[1],
      {
        name: "敷衍结果",
        purpose: "flow",
        steps: [
          { action: "click", selector: "#add" },
          { action: "expect-text", selector: "h1", value: "演示列表" },
        ],
      },
    ],
  );
  assert.equal(shallow.status, "failed");
  assert(shallow.errors.some((e) => e.includes("操作前已经满足")));
  const incomplete = await validatePrototype(
    scenarioHtml,
    new AbortController().signal,
    [scenarioPlan[0]],
  );
  assert.equal(
    incomplete.status,
    "failed",
    "data-only checks cannot certify an interactive form",
  );
  assert(incomplete.errors.some((e) => e.includes("主要入口")));
  const empty = await validatePrototype(
    scenarioHtml.replace(
      /<tbody id="rows">[\s\S]*?<\/tbody>/,
      '<tbody id="rows"></tbody>',
    ),
    new AbortController().signal,
    scenarioPlan,
  );
  assert.equal(
    empty.status,
    "failed",
    "empty initial list is not usable demonstration data",
  );
  assert(empty.errors.some((e) => e.includes("演示记录")));
  const intentionalEmpty = await validatePrototype(
    '<!doctype html><html><body><div id="app"><h1>待处理记录</h1><p id="empty">暂无记录</p><table><tbody></tbody></table></div><script>window.__produckMounted=true;</script></body></html>',
    new AbortController().signal,
    [
      {
        name: "明确空态",
        purpose: "data",
        initialData: "empty",
        steps: [
          { action: "expect-hidden", selector: "tbody tr" },
          { action: "expect-text", selector: "#empty", value: "暂无记录" },
        ],
      },
    ],
  );
  assert.equal(
    intentionalEmpty.status,
    "passed",
    JSON.stringify(intentionalEmpty),
  );
  const toastOnly = await validatePrototype(
    scenarioHtml.replace(
      "rows.appendChild(row);",
      "const toast=document.createElement('p');toast.id='toast';toast.setAttribute('role','status');toast.textContent='新增测试记录保存成功';document.body.appendChild(toast);",
    ),
    new AbortController().signal,
    [
      scenarioPlan[0],
      scenarioPlan[1],
      {
        name: "仅成功提示",
        purpose: "flow",
        steps: [
          { action: "click", selector: "#add" },
          { action: "fill", selector: "#entry-name", value: "新增测试记录" },
          { action: "click", selector: "#submit" },
          {
            action: "expect-text",
            selector: "#toast",
            value: "新增测试记录保存成功",
          },
        ],
      },
    ],
  );
  assert.equal(toastOnly.status, "failed");
  assert(
    toastOnly.errors.some((e) => e.includes("成功提示不能作为")),
    JSON.stringify(toastOnly),
  );
  console.log(
    "PASS scenario outcomes: seeded data, required validation, saved record, isolated retries, no-op rejection and stale assertion rejection",
  );
  win.destroy();
  // Exercise optional real source read-only with empty demos; this probes compilation, not semantic acceptance.
  if (process.env.PRODUCK_CHECK_SOURCE) {
    mkdirSync(join(root, "real"));
    const real = importSource(
      process.env.PRODUCK_CHECK_SOURCE,
      join(root, "real"),
    );
    const realDir = snapshotDirectory(join(root, "real"), real);
    const p = real.pages.find((p) => !p.kind);
    if (p) {
      await compilePage(realDir, real, p, { responses: [] });
      console.log(
        "PASS real source compiler + gate detection",
        real.gates.map((g) => g.title),
      );
    }
  }
  console.log(
    "PASS self validation: eager/lazy glob, clean load, field/click checks, runtime/click errors, isolated gate and retained required validation",
  );
  app.exit(0);
})().catch((e) => {
  console.error(e);
  app.exit(1);
});
