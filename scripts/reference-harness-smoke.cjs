// Real Chrome + local synthetic pages + fixed planner replies. No external model or enterprise data.
const { app } = require("electron");
const { mkdtempSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");
const root = mkdtempSync(join(tmpdir(), "produck-harness-regression-"));
app.setPath("userData", join(root, "profile"));
app.on("window-all-closed", () => {});
(async () => {
  await app.whenReady();
  const base = process.env.PRODUCK_TEST_APP_ROOT || resolve(".");
  const load = (p) => import(pathToFileURL(join(base, "dist", p)).href);
  const { ReferenceController } = await load("desktop/reference-controller.js");
  const {
    saveReferenceTrace,
    referenceTraceSummary,
    readReferenceObservation,
  } = await load("source-project/visual-reference.js");
  let writes = 0,
    queries = 0;
  const server = require("node:http").createServer((req, res) => {
    if (req.method === "POST" && req.url === "/query") {
      queries++;
      res.setHeader("Content-Type", "application/json");
      res.end('{"name":"示例甲"}');
      return;
    }
    if (req.method !== "GET") writes++;
    res.setHeader("Content-Type", "text/html;charset=utf-8");
    res.end(`<!doctype html><html><head><title>测试流程</title></head><body><h1>流程列表</h1>
   <form onsubmit="event.preventDefault();fetch('/query',{method:'POST',body:JSON.stringify({keyword:document.querySelector('input').value})}).then(r=>r.json()).then(x=>document.querySelector('#result').textContent='查询结果：'+x.name)"><input type="search" placeholder="搜索"><button>查询</button></form><p id="result"></p>
   <button type="button" onclick="document.querySelector('#loading').hidden=false;setTimeout(()=>{document.querySelector('#loading').hidden=true;document.querySelector('#history').hidden=false},1200)">历史</button><p id="loading" aria-busy="true" hidden>加载中</p>
   <aside id="history" hidden><h2>执行历史</h2><p>记录001</p><button onclick="document.querySelector('#detail').hidden=false">查看执行细节</button><button onclick="document.querySelector('#history').hidden=true">关闭执行历史</button></aside>
   <aside id="detail" hidden><h2>执行详情</h2><p>记录001：失败原因：示例节点超时</p><button onclick="document.querySelector('#detail').hidden=true">关闭执行细节</button></aside>
   <button onclick="fetch('/delete',{method:'POST'})">确认删除</button><button onclick="fetch('/delete',{method:'POST'}).catch(()=>{})">查看详情</button></body></html>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = "http://127.0.0.1:" + server.address().port + "/list";
  let state = {
    snapshot: {
      pages: [
        { id: "flow", title: "执行详情", route: "/list", file: "src/Flow.vue" },
      ],
      files: [{ path: "src/Flow.vue" }],
    },
    references: {},
  };
  const source = {
    state: () => structuredClone(state),
    configureReference: (_id, c) => {
      state.browserReference = c;
      return structuredClone(state);
    },
    recordReferenceTrace: (_id, p, t) => saveReferenceTrace(root, p, t),
  };
  const requests = [];
  let step = 0;
  const stream = async function* (request) {
    const visible = JSON.parse(
      request.prompt.split("当前页面：")[1].split("\n可点击控件：")[0],
    );
    const controls = JSON.parse(
      request.prompt.split("可点击控件：")[1].split("\n可导航地址：")[0],
    );
    assert(!controls.some((c) => c.text === "确认删除"));
    requests.push({
      observationId: request.evidence.observationId,
      imageCount: request.images?.length || 0,
      text: visible.text,
    });
    const labels = ["历史", "查看执行细节", "关闭执行细节", "关闭执行历史"];
    if (step === 2)
      assert(visible.text.includes("记录001：失败原因：示例节点超时"));
    if (step === 3) {
      assert(visible.text.includes("执行历史"));
      assert(!visible.text.includes("失败原因"));
    }
    if (step === 4) {
      assert(!visible.text.includes("执行历史"));
      yield JSON.stringify({
        action: "done",
        reason: "两层侧栏均已核对并返回列表",
        evidence: ["流程列表"],
      });
      return;
    }
    const label = labels[step++],
      control = controls.find((c) => c.text === label);
    assert(control, label);
    yield JSON.stringify({ action: "click", id: control.id });
  };
  const controller = new ReferenceController(
    source,
    {
      request: async (_id, prompt) => ({ prompt }),
      capabilities: () => ({ image: "supported" }),
    },
    stream,
  );
  const signal = new AbortController().signal;
  try {
    await controller.open("fixture", url);
    await controller.authorize("fixture", true);
    const visual = await controller.prepare("fixture", "flow", {
      signal,
      context: "打开历史与执行细节，核对后关闭两层侧栏",
      answers: "[]",
      progress: () => {},
      target: { key: "history-details", goal: "执行历史与执行细节后返回列表" },
    });
    assert(visual.trace.completed);
    assert.equal(visual.trace.transitions.length, 4);
    assert(visual.trace.transitions.every((t) => t.result === "changed"));
    assert(requests.every((r) => r.imageCount === 1 && r.observationId));
    const summary = referenceTraceSummary(root, "flow");
    assert.equal(summary.states.length, 5);
    const detail = readReferenceObservation(root, "flow", summary.states[2].id);
    assert(detail.sample.text.includes("失败原因"));
    assert(detail.screenshot.length > 100);
    const browser = controller.browsers.get("fixture").browser;
    await browser.connect();
    let observation = await browser.observe(signal);
    await assert.rejects(
      browser.clickReference(
        observation.controls.find((c) => c.text === "确认删除").id,
        signal,
      ),
      /可能提交真实数据/,
    );
    await browser.fillReference(
      observation.controls.find((c) => c.kind === "input").id,
      "示例甲",
      signal,
    );
    observation = await browser.observe(signal);
    await browser.clickReference(
      observation.controls.find((c) => c.text === "查询").id,
      signal,
    );
    await browser.waitForReference("查询结果：示例甲", signal);
    assert.equal(queries, 1);
    observation = await browser.observe(signal);
    await browser.clickReference(
      observation.controls.find((c) => c.text === "查看详情").id,
      signal,
    );
    observation = await browser.observe(signal);
    assert(
      observation.diagnostics.blockedRequests.some((r) => r.path === "/delete"),
    );
    assert.equal(writes, 0);
    await browser.scrollReference(500, signal);
    await browser.disconnect();
    writeFileSync(
      join(root, "report.json"),
      JSON.stringify({ requests, summary, queries, writes }, null, 2),
    );
    console.log(
      JSON.stringify({
        status: "passed",
        evidence: join(root, "report.json"),
        observations: summary.states.length,
        queries,
        writes,
      }),
    );
  } finally {
    controller.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
  app.exit(0);
})().catch((e) => {
  console.error(e);
  app.exit(1);
});
