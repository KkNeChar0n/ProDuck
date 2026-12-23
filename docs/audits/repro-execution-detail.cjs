// Read-only production-code regression. Creates only temporary browser/profile/evidence files.
// Run from repository root: node scripts/run-electron.mjs docs/audits/repro-execution-detail.cjs
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const http = require('node:http');
const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'produck-detail-regression-'));
app.setPath('userData', path.join(root, 'profile'));
app.on('window-all-closed', () => {});
const report = { baseline: 'dc1666476a2adf36d3fef6719006d836245f88d6', implementation: 'existing dist; production source unchanged', model: 'deterministic fixture, no real model API', cases: [] };
(async () => {
  await app.whenReady();
  const load = p => import(pathToFileURL(path.resolve('dist', p)).href);
  const { DataBrowser } = await load('desktop/data-browser.js');
  const { ReferenceController } = await load('desktop/reference-controller.js');
  const { canOpenReference, ReferenceQuestion } = await load('source-project/reference-agent.js');
  const { saveVisualReference } = await load('source-project/visual-reference.js');
  let current;
  const originalObserve = DataBrowser.prototype.observe;
  DataBrowser.prototype.observe = async function (...args) {
    const value = await originalObserve.apply(this, args);
    current.observations.push({
      id: `observation-${current.observations.length + 1}`,
      url: value.sample.url, text: value.sample.text,
      controls: value.controls,
      allowed: value.controls.filter(canOpenReference),
      screenshotBytes: Buffer.from(value.screenshot, 'base64').length,
      screenshotSha256: createHash('sha256').update(Buffer.from(value.screenshot, 'base64')).digest('hex'),
    });
    return value;
  };
  const originalClick = DataBrowser.prototype.clickReference;
  DataBrowser.prototype.clickReference = async function (id, signal) {
    const step = { id, before: current.observations.at(-1)?.id };
    current.actions.push(step);
    try { await originalClick.call(this, id, signal); step.result = 'executed'; }
    catch (error) { step.result = 'rejected'; step.error = error.message; throw error; }
  };
  let writes = 0;
  const server = http.createServer((req, res) => {
    if (req.method !== 'GET') writes++;
    const url = new URL(req.url, 'http://fixture');
    const generic = url.searchParams.get('generic') === '1';
    const preopened = url.pathname === '/history';
    res.setHeader('Content-Type', 'text/html;charset=utf-8');
    res.end(`<!doctype html><html><head><title>流程管理回归</title><style>body{font:16px sans-serif}section{padding:20px;border:1px solid #aaa;margin:20px}button{padding:10px}</style></head><body>
      <h1>流程列表</h1><p>示例流程甲</p><button id="history-open" type="button">${generic ? '查看历史' : '历史'}</button>
      <section id="history" role="dialog" ${preopened ? '' : 'hidden'}><h2>执行历史</h2><p>执行记录 001：失败</p><button id="detail-open" type="button">${generic ? '查看详情' : '查看执行细节'}</button></section>
      <section id="detail" role="dialog" hidden><h2>执行详情</h2><p>执行记录 001</p><p>失败原因：演示节点连接超时</p></section>
      <script>document.querySelector('#history-open').onclick=()=>document.querySelector('#history').hidden=false;document.querySelector('#detail-open').onclick=()=>document.querySelector('#detail').hidden=false;</script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const spec of [
      { name: 'original-list', route: '/list', image: 'unsupported', blocked: '历史' },
      { name: 'original-history-preopened', route: '/history', image: 'unsupported', blocked: '查看执行细节' },
      { name: 'same-behavior-generic-labels', route: '/list?generic=1', image: 'supported' },
      { name: 'same-behavior-without-image-capability', route: '/list?generic=1', image: 'unknown' },
    ]) {
      current = { ...spec, observations: [], actions: [], requests: [], status: 'running' };
      report.cases.push(current);
      const page = { id: 'flow', file: 'src/views/Flow.vue', title: '执行详情', route: spec.route, moduleId: 'flow' };
      let state = { snapshot: { pages: [page], files: [{ path: page.file }] }, references: {} };
      const source = {
        state: () => structuredClone(state),
        configureReference: (_id, config) => { state.browserReference = config; return structuredClone(state); },
        referenceFoundationAvailable: () => false,
      };
      const models = {
        request: async (_id, prompt) => ({ prompt }),
        capabilities: () => ({ image: spec.image }),
      };
      const stream = async function* (request) {
        const prompt = request.prompt;
        const visible = JSON.parse(prompt.split('当前页面：')[1].split('\n可点击控件：')[0]);
        const controls = JSON.parse(prompt.split('可点击控件：')[1].split('\n可导航地址：')[0]);
        const previous = JSON.parse(prompt.split('操作历史：')[1].split('\n当前页面：')[0]);
        const requestedLabel = visible.text.includes('执行历史')
          ? (spec.blocked ? '查看执行细节' : '查看详情')
          : (spec.blocked ? '历史' : '查看历史');
        const target = controls.find(c => c.text === requestedLabel);
        const decision = visible.text.includes('失败原因：演示节点连接超时')
          ? { action: 'done', reason: '已看到执行记录001和失败原因，二次详情可见' }
          : target ? { action: 'click', id: target.id, reason: `打开${requestedLabel}` }
          : { action: 'ask', question: `当前允许操作中缺少${requestedLabel}`, reason: 'DOM存在入口但未传入可点击控件', options: ['检查入口过滤'] };
        current.requests.push({ observationId: current.observations.at(-1)?.id, imageCount: request.images?.length || 0, current: visible, allowed: controls, history: previous, decision });
        yield JSON.stringify(decision);
      };
      const controller = new ReferenceController(source, models, stream);
      try {
        await controller.open(spec.name, base + spec.route);
        await controller.authorize(spec.name, true);
        let visual;
        try {
          visual = await controller.prepare(spec.name, page.id, {
            signal: new AbortController().signal,
            context: '查看历史抽屉中的执行记录，再打开查看执行细节。目标是二次详情的记录编号与失败原因；没有提交、执行流程或修改业务操作。',
            answers: '[]', progress: () => {},
          });
        } catch (error) {
          if (!(error instanceof ReferenceQuestion)) throw error;
          current.question = error.question;
        }
        if (spec.blocked) {
          assert(!visual);
          assert(current.question);
          const observed = current.observations.at(-1);
          const target = observed.controls.find(c => c.text === spec.blocked);
          assert(target, 'required control must exist in real browser DOM');
          assert(!observed.allowed.some(c => c.id === target.id));
          assert(!current.requests.at(-1).allowed.some(c => c.id === target.id));
          // Verify the execution guard also rejects the raw control ID; no bypass.
          const browser = controller.browsers.get(spec.name).browser;
          await browser.connect();
          const fresh = await browser.observe(new AbortController().signal);
          const raw = fresh.controls.find(c => c.text === spec.blocked);
          await assert.rejects(browser.clickReference(raw.id, new AbortController().signal), /可能提交真实数据/);
          const after = await browser.sample(new AbortController().signal);
          assert(!after.text.includes('失败原因：演示节点连接超时'));
          await browser.disconnect();
          current.status = 'BUSINESS_REGRESSION_BLOCKED';
          current.blockReason = spec.blocked === '历史' ? 'not in positive action vocabulary' : 'contains denied keyword 执行';
        } else {
          assert(visual.sample.text.includes('失败原因：演示节点连接超时'));
          assert.equal(current.actions.filter(a => a.result === 'executed').length, 2);
          assert(current.requests.every(r => r.imageCount === (spec.image === 'supported' ? 1 : 0)));
          assert(current.requests.at(-1).history.every(h => !Object.hasOwn(h, 'result')));
          const saved = saveVisualReference(root, spec.name, visual.sample, visual.layout, visual.screenshot, visual.foundation);
          current.persistedKeys = Object.keys(saved);
          assert(!Object.hasOwn(saved, 'history'));
          assert(!Object.hasOwn(saved, 'controls'));
          state.references[page.id] = { url: saved.url, capturedAt: saved.capturedAt, title: saved.title };
          const before = [current.observations.length, current.requests.length];
          const reused = await controller.prepare(spec.name, page.id, { signal: new AbortController().signal, context: '重新核对二次详情', answers: '[]', progress: () => {} });
          assert.equal(reused, undefined);
          assert.deepEqual([current.observations.length, current.requests.length], before);
          current.cacheReuse = 'no new observations or model calls';
          current.status = 'CONTROL_FLOW_REACHED_DETAILS';
        }
      } finally {
        controller.close();
      }
    }
    assert.equal(writes, 0);
    report.businessWriteRequests = writes;
    report.conclusion = 'Original labels blocked at both steps; same event behavior with permitted labels reaches details. No production repair performed.';
    fs.writeFileSync(path.join(root, 'evidence.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ evidence: path.join(root, 'evidence.json'), cases: report.cases.map(c => ({ name: c.name, status: c.status, observations: c.observations.length, modelCalls: c.requests.length, imageCounts: c.requests.map(r => r.imageCount), actions: c.actions, cacheReuse: c.cacheReuse })), writes }, null, 2));
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  app.exit(0);
})().catch(error => { console.error(error); app.exit(1); });
