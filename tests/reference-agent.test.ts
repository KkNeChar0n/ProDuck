import { test } from "node:test";
import assert from "node:assert/strict";
import {
  browseForReference,
  canOpenReference,
  ReferenceQuestion,
  referenceTargetUrl,
  sourceOnlyChosen,
  resolveReferenceAnswer,
  type ReferenceObservation,
} from "../src/source-project/reference-agent.js";

const observation = (
  text: string,
  url = "https://example.test/items",
): ReferenceObservation => ({
  sample: {
    url,
    title: "示例系统",
    text,
    links: [{ url: "https://example.test/items/7", text: "查看记录" }],
    tables: [],
  },
  screenshot: "aGVsbG8=",
  layout: "{}",
  loginRequired: false,
  controls: [
    { id: 0, kind: "button", text: "新增" },
    { id: 1, kind: "button", text: "保存" },
  ],
});
const page = {
  id: "new",
  title: "新增记录",
  file: "src/New.vue",
  route: "/items",
  role: "新增" as const,
};
const base = () => ({
  page,
  pages: [page],
  context: "源码中点击新增打开表单弹窗",
  answers: "[]",
  signal: new AbortController().signal,
  progress: (_message: string) => {},
  observe: async () => observation("记录列表"),
  click: async (_id: number) => {},
  navigate: async (_url: string) => {},
});
test("free-form simulation requirements are interpreted from full answers, without exact option text", async () => {
  const answer =
    "我都说了没有这个页面，你在原型上随便找个地方放一个按钮「模拟确认通过」，点击后推进状态。";
  const history = JSON.stringify([
    {
      question: "是否按源码继续？",
      answer: "仅依据源码和模拟数据绘制确认页及反馈状态",
    },
    { question: "要先按源码继续吗？", answer },
  ]);
  assert.equal(
    await resolveReferenceAnswer(history, async (prompt) => {
      assert(prompt.includes(answer));
      assert(prompt.includes("仅依据源码和模拟数据"));
      return JSON.stringify({ choice: "source", quote: answer });
    }),
    "source",
  );
  assert.equal(
    await resolveReferenceAnswer(
      JSON.stringify([{ answer: "我已登录，继续自动浏览" }]),
      async () =>
        JSON.stringify({ choice: "browser", quote: "我已登录，继续自动浏览" }),
    ),
    "browser",
  );
  await assert.rejects(
    resolveReferenceAnswer(history, async () =>
      JSON.stringify({ choice: "source", quote: "虚构回答" }),
    ),
    /未能处理/,
  );
});
test("agent opens a form before saving evidence, using source relationships and visible controls", async () => {
  let opened = false,
    calls = 0;
  const result = await browseForReference({
    ...base(),
    observe: async () =>
      observation(opened ? "新增记录 名称 必填" : "记录列表"),
    click: async (id) => {
      assert.equal(id, 0);
      opened = true;
    },
    decide: async (prompt) => {
      assert.match(prompt, /源码中点击新增打开表单弹窗/);
      assert(!prompt.includes('"id":1,"kind":"button","text":"保存"'));
      return JSON.stringify(
        calls++
          ? { action: "done", reason: "新增记录弹窗及名称字段已显示" }
          : { action: "click", id: 0, reason: "打开新增表单" },
      );
    },
  });
  assert.equal(result?.sample.text, "新增记录 名称 必填");
  assert.equal(calls, 2);
});
test("agent can follow an observed concrete detail URL, not an invented URL", async () => {
  let current = "https://example.test/items",
    calls = 0;
  const result = await browseForReference({
    ...base(),
    observe: async () => observation("记录详情", current),
    navigate: async (url) => {
      current = url;
    },
    decide: async () =>
      JSON.stringify(
        calls++
          ? { action: "done", reason: "记录详情" }
          : { action: "navigate", url: "https://example.test/items/7" },
      ),
  });
  assert.equal(result?.sample.url, "https://example.test/items/7");
  for (const decision of [
    { action: "navigate", url: "https://other.test/items" },
    { action: "click", id: 1 },
    { action: "source" },
  ])
    await assert.rejects(
      browseForReference({
        ...base(),
        decide: async () => JSON.stringify(decision),
      }),
    );
});
test("missing targets pause and cancellation cannot return an observation", async () => {
  await assert.rejects(
    browseForReference({
      ...base(),
      decide: async () => JSON.stringify({ action: "source" }),
    }),
    (error: unknown) =>
      error instanceof ReferenceQuestion &&
      error.question.options.includes("本页仅按源码绘制"),
  );
  await assert.rejects(
    browseForReference({
      ...base(),
      decide: async () =>
        JSON.stringify({
          action: "ask",
          question: "新增入口在哪里？",
          options: ["补充入口", "本页仅按源码绘制"],
        }),
    }),
    ReferenceQuestion,
  );
  const controller = new AbortController();
  await assert.rejects(
    browseForReference({
      ...base(),
      signal: controller.signal,
      decide: async () => {
        controller.abort();
        return '{"action":"done","reason":"目标已显示"}';
      },
    }),
    /abort/i,
  );
  let calls = 0;
  await assert.rejects(
    browseForReference({
      ...base(),
      decide: async () => {
        calls++;
        return '{"action":"click","id":0}';
      },
    }),
    /连续3次操作未观察到页面变化/,
  );
  assert.equal(calls, 3);
});
test("read-only controls and route reconstruction support menus and hash routes", () => {
  assert(canOpenReference({ kind: "menu", text: "业务管理" }));
  assert(canOpenReference({ kind: "button", text: "编辑" }));
  for (const text of ["保存", "删除记录", "新增并提交", "确认新增", "下载"])
    assert(!canOpenReference({ kind: "button", text }));
  assert.equal(
    referenceTargetUrl("/items/7", "https://example.test/#/items"),
    "https://example.test/#/items/7",
  );
});

test("source-only bypass requires an explicit answer, not a question containing that option", () => {
  assert(sourceOnlyChosen(JSON.stringify([{ answer: "本页仅按源码绘制" }])));
  assert(sourceOnlyChosen(JSON.stringify([{ answer: "确认仅依据源码绘制" }])));
  assert(
    !sourceOnlyChosen(
      JSON.stringify([{ question: "是否仅按源码绘制", answer: "继续浏览" }]),
    ),
  );
  assert(!sourceOnlyChosen(JSON.stringify([{ answer: "不要仅按源码绘制" }])));
  assert(
    sourceOnlyChosen(
      JSON.stringify([
        {
          answer:
            "仅依据源码绘制分步表单，包含流程模板回填、加载失败重试及产品与未关联订单互斥切换",
        },
      ]),
    ),
  );
  assert(
    sourceOnlyChosen(
      JSON.stringify([{ answer: "仅依据源码节选绘制带流程模板区块的分步版" }]),
    ),
  );
  assert(
    !sourceOnlyChosen(
      JSON.stringify([{ answer: "仅依据源码绘制还是继续浏览？" }]),
    ),
  );
  assert(
    !sourceOnlyChosen(
      JSON.stringify([
        { answer: "仅依据源码绘制" },
        { answer: "以当前网页为准" },
      ]),
    ),
  );
});

test("hard budget stops before executing an action whose result cannot be observed", async () => {
  let observations = 0,
    clicks = 0,
    calls = 0;
  await assert.rejects(
    browseForReference({
      ...base(),
      observe: async () => observation(`state-${observations++}`),
      click: async () => {
        clicks++;
      },
      decide: async () => {
        calls++;
        return '{"action":"click","id":0}';
      },
    }),
    /单页浏览已达到本轮上限/,
  );
  assert.equal(observations, 10);
  assert.equal(calls, 10);
  assert.equal(clicks, 9);
});
