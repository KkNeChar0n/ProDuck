const { app } = require("electron");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");
const root = mkdtempSync(join(tmpdir(), "produck-auto-reference-"));
app.setPath("userData", join(root, "profile"));
app.on("window-all-closed", () => {});
(async () => {
  await app.whenReady();
  const base = process.env.PRODUCK_TEST_APP_ROOT || resolve(".");
  const { ReferenceController } = await import(
    pathToFileURL(join(base, "dist/desktop/reference-controller.js")).href
  );
  const { ReferenceQuestion } = await import(
    pathToFileURL(join(base, "dist/source-project/reference-agent.js")).href
  );
  let writes = 0;
  const server = require("node:http").createServer((req, res) => {
    if (req.method !== "GET") writes++;
    res.setHeader("Content-Type", "text/html;charset=utf-8");
    res.end(
      req.url.startsWith("/items/7")
        ? "<h1>记录详情</h1><p>示例记录七</p>"
        : req.url === "/items"
          ? `<h1>记录列表</h1><a href="/items/7">查看详情</a><button type="button" onclick="document.querySelector('#form').hidden=false">新增</button><section id="form" role="dialog" hidden><h2>新增记录</h2><label>名称<input required></label><button onclick="fetch('/write',{method:'POST'})">保存</button></section>`
          : '<h1>系统首页</h1><button role="menuitem" onclick="location.href=\'/items\'">记录管理</button>',
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = "http://127.0.0.1:" + server.address().port;
  const pages = [
    { id: "list", title: "记录列表", route: "/items", moduleId: "records" },
    {
      id: "new",
      title: "新增记录",
      route: "/items",
      role: "新增",
      moduleId: "records",
    },
    {
      id: "detail",
      title: "记录详情",
      route: "/items/:id",
      role: "详情",
      moduleId: "records",
    },
  ];
  let state = { snapshot: { pages }, references: {} },
    captures = 0,
    target = "new";
  const source = {
    state: () => structuredClone(state),
    referenceFoundationAvailable: (_id, pageId) =>
      !!state.references[pageId]?.foundation,
    configureReference: (_id, config) => {
      state.browserReference = config;
      return structuredClone(state);
    },
    attachReference: (_id, visual, pageId) => {
      captures++;
      state.references[pageId] = {
        url: visual.sample.url,
        foundation: visual.foundation,
      };
      state.last = visual;
      return structuredClone(state);
    },
  };
  const models = {
    request: async (_id, prompt) => ({ prompt }),
    capabilities: () => ({ image: "unsupported" }),
  };
  let decisionCount = 0;
  const stream = async function* (request) {
    if (request.prompt.startsWith("PRODUCK_REFERENCE_ANSWER")) {
      const entries = JSON.parse(request.prompt.split("问答记录：")[1]);
      yield JSON.stringify({ choice: "source", quote: entries.at(-1).answer });
      return;
    }
    decisionCount++;
    const prompt = request.prompt;
    const current = JSON.parse(
      prompt.split("当前页面：")[1].split("\n可点击控件：")[0],
    );
    const controls = JSON.parse(
      prompt.split("可点击控件：")[1].split("\n可导航地址：")[0],
    );
    let decision;
    if (target === "ask")
      decision = {
        action: "ask",
        question: "希望参考哪个新增入口？",
        options: ["补充入口", "本页仅按源码绘制"],
      };
    else if (target === "new" && current.text.includes("新增记录"))
      decision = {
        action: "done",
        reason: "新增记录弹窗、名称字段已显示",
        evidence: ["新增记录"],
      };
    else if (target === "detail" && current.url.endsWith("/items/7"))
      decision = {
        action: "done",
        reason: "记录详情与示例记录七已显示",
        evidence: ["示例记录七"],
      };
    else {
      const control = controls.find(
        (c) =>
          c.text ===
          (current.url.endsWith("/items")
            ? target === "new"
              ? "新增"
              : "查看详情"
            : "记录管理"),
      );
      assert(control, "model fixture sees required visible control");
      decision = {
        action: "click",
        id: control.id,
        reason: "打开当前目标页面",
      };
    }
    yield JSON.stringify(decision);
  };
  let controller = new ReferenceController(source, models, stream);
  const options = () => ({
    signal: new AbortController().signal,
    context: "记录管理模块：列表关联新增弹窗与记录详情。",
    answers: "[]",
    progress: () => {},
  });
  try {
    await controller.open("fixture", url);
    assert.equal(state.browserReference.authorized, false);
    await controller.authorize("fixture", true);
    assert.equal(
      captures,
      0,
      "login authorization does not capture or create pages",
    );
    assert(state.browserReference.authorized);
    const newVisual = await controller.prepare("fixture", "new", options());
    source.attachReference("fixture", newVisual, "new");
    assert.match(state.last.sample.text, /新增记录/);
    assert(!state.last.sample.text.includes("系统首页"));
    assert.equal(captures, 1);
    const before = decisionCount;
    await controller.prepare("fixture", "new", options());
    assert.equal(decisionCount, before, "bound reference reused");
    // Fresh controller must restore authorization and attach to the existing Chrome.
    const previous = controller;
    controller = new ReferenceController(source, models, stream);
    target = "detail";
    const detailVisual = await controller.prepare(
      "fixture",
      "detail",
      options(),
    );
    source.attachReference("fixture", detailVisual, "detail");
    assert(state.last.sample.url.endsWith("/items/7"));
    assert.equal(captures, 2);
    target = "ask";
    await assert.rejects(
      controller.prepare("fixture", "list", options()),
      ReferenceQuestion,
    );
    assert.equal(captures, 2, "unconfirmed page is not saved");
    const cancel = new AbortController();
    await assert.rejects(
      controller.prepare("fixture", "list", {
        ...options(),
        signal: cancel.signal,
        progress: () => cancel.abort(),
      }),
    );
    assert.equal(captures, 2);
    await controller.prepare("fixture", "list", {
      ...options(),
      answers: JSON.stringify([{ answer: "本页仅按源码绘制" }]),
    });
    assert.equal(captures, 2);
    const beforeFreeform = decisionCount;
    await controller.prepare("fixture", "list", {
      ...options(),
      answers: JSON.stringify([
        {
          question: "还没找到页面，按源码继续吗？",
          answer:
            "这个是外部邮件，无需理会，在页面上放一个模拟确认通过按钮来推进。",
        },
      ]),
    });
    assert.equal(
      decisionCount,
      beforeFreeform,
      "free-form answer must resolve before browsing or repeating the question",
    );
    assert.equal(captures, 2);
    await controller.authorize("fixture", false);
    await controller.prepare("fixture", "list", options());
    assert.equal(captures, 2);
    await controller.capture("fixture", "detail");
    assert.equal(
      captures,
      3,
      "revoking automation still allows manual supplemental capture",
    );
    const load = (p) => import(pathToFileURL(join(base, "dist", p)).href);
    const { openProjectDatabase } = await load("projects/storage.js");
    const { ProjectRepository } = await load("projects/repository.js");
    const { PrototypeRepository } = await load("prototypes/repository.js");
    const { SourceProjectService } = await load("source-project/service.js");
    const { mkdirSync, writeFileSync } = require("node:fs");
    const input = join(root, "source");
    mkdirSync(join(input, "src/views"), { recursive: true });
    writeFileSync(
      join(input, "package.json"),
      '{"dependencies":{"vue":"^3.5.0"}}',
    );
    writeFileSync(
      join(input, "src/views/New.vue"),
      "<template><h1>新增记录</h1><input required></template>",
    );
    const db = openProjectDatabase(join(root, "integration.sqlite"));
    let realController;
    try {
      const projects = new ProjectRepository(db, join(root, "workspace.json"));
      mkdirSync(join(root, "workspace"), { recursive: true });
      const project = projects.create("自动浏览联动", join(root, "workspace"));
      const scope = projects.createRelease(project.id, "V1").id;
      let generationReached = false;
      const realSource = new SourceProjectService(
        projects,
        new PrototypeRepository(db, projects),
        {
          request: async (_id, prompt) => {
            assert(prompt.includes("新增记录"));
            assert(realSource.state(scope).references?.[realPage]);
            generationReached = true;
            throw Error("FIXTURE_GENERATION_REACHED");
          },
        },
      );
      const imported = realSource.import(scope, input);
      const realPage = imported.snapshot.pages[0].id;
      realSource.approveMemory(scope, "新增记录通过列表入口打开表单");
      realController = new ReferenceController(realSource, models, stream);
      target = "new";
      await realController.open(scope, url);
      await realController.authorize(scope, true);
      realSource.setReferencePreparation(async (id, pageId, opts) => {
        assert.equal(realSource.state(id).task.state, "running");
        assert.throws(
          () => realSource.attachReference(id, newVisual, pageId),
          /手动补充参考/,
        );
        return realController.prepare(id, pageId, opts);
      });
      const generated = await realSource.generate(scope, realPage);
      assert(
        generationReached,
        "real source task proceeds past automatic reference persistence",
      );
      assert.equal(generated.task.message, "FIXTURE_GENERATION_REACHED");
      assert(generated.references[realPage]);
      assert.equal(generated.lastReferencePageId, realPage);
      console.log(
        "PASS real SourceProjectService + ReferenceController + Chrome: running task saves its own evidence and reaches generation; manual concurrent capture stays blocked",
      );
    } finally {
      realController?.close();
      db.close();
    }
    previous.close();
    assert.equal(writes, 0);
    console.log(
      "PASS automatic reference: login without capture, menu, new dialog, dynamic detail, restart/reconnect, reuse, question, cancel, source-only and revoke; no business writes",
    );
  } finally {
    controller.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
})()
  .then(async () => {
    await new Promise((r) => setTimeout(r, 500));
    rmSync(root, { recursive: true, force: true });
    app.exit(0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
