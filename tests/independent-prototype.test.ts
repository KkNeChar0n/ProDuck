import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  independentResult,
  independentMocks,
  renderIndependent,
  sourcePresentation,
} from "../src/source-project/independent.js";
import { createOfflineApi } from "../src/source-project/offline-api.js";
import { SourceProjectService } from "../src/source-project/service.js";
import { VersionWorkflow } from "../src/source-project/version-workflow.js";
import { openProjectDatabase } from "../src/projects/storage.js";
import { ProjectRepository } from "../src/projects/repository.js";
import { PrototypeRepository } from "../src/prototypes/repository.js";
const entities = [
  {
    id: "items",
    key: "id",
    rows: [
      { id: "a", name: "甲" },
      { id: "b", name: "乙" },
      { id: "c", name: "丙" },
    ],
  },
];
const scenarios = [
  {
    name: "data",
    purpose: "data",
    steps: [{ action: "expect-text", selector: "h1", value: "独立页面" }],
  },
];
const result = {
  html: "<!doctype html><html><head><style>body{color:#123}</style></head><body><h1>独立页面</h1></body></html>",
  entities,
  scenarios,
};
test("fixed frontend entity contract has real CRUD, no source endpoint configuration", () => {
  const mocks = independentMocks(entities),
    call = createOfflineApi(mocks.responses, mocks.demo);
  const row: any = call("/__demo/items", "post", { name: "新增" }).data;
  assert.equal((call("/__demo/items", "get").data as any[]).length, 4);
  call("/__demo/items/" + row.id, "put", { name: "更新" });
  assert.equal(
    (call("/__demo/items/" + row.id, "get").data as any).name,
    "更新",
  );
  call("/__demo/items/" + row.id, "delete");
  assert.equal((call("/__demo/items", "get").data as any[]).length, 3);
  assert.throws(() => independentMocks([{ ...entities[0], rows: [] }]), /三条/);
  assert.throws(
    () =>
      independentResult({
        ...result,
        html: result.html.replace(
          "</body>",
          "<script>fetch('/api')</script></body>",
        ),
      }),
    /网络请求/,
  );
  const parsed = independentResult(result),
    rendered = renderIndependent(parsed.independent, parsed.mocks, "/items");
  assert.match(rendered.html, /data-produck-independent/);
  assert(Object.keys(rendered.elements).length > 0);
  assert.throws(
    () =>
      independentResult(
        {
          ...result,
          scenarios: [
            {
              ...scenarios[0],
              steps: [{ action: "expect-text", selector: "h1", value: "x" }],
            },
          ],
        },
        parsed,
        true,
      ),
    /不能改变/,
  );
});
test("source evidence keeps presentation and input rules without importing backend implementation", () => {
  const evidence = sourcePresentation(
    `<template><h1>客户</h1><input required></template><script>import axios from 'axios';\nconst f=()=>axios.get('/real-secret-endpoint')\nconst message='姓名必填'</script><style>h1{color:red}</style>`,
  );
  assert.match(evidence, /客户/);
  assert.match(evidence, /color:red/);
  assert.doesNotMatch(evidence, /real-secret-endpoint/);
});
test("explicit independent compatibility preserves redraw, data freeze, clone and HTML diff history", async () => {
  const root = mkdtempSync(join(tmpdir(), "produck-independent-"));
  const input = join(root, "input");
  mkdirSync(join(input, "src/views"), { recursive: true });
  writeFileSync(
    join(input, "package.json"),
    '{"dependencies":{"vue":"^3.5.0"}}',
  );
  const raw =
    '<template><h1>客户</h1></template><script setup>import notInstalled from "missing-library";throw Error("should never run");</script>';
  writeFileSync(join(input, "src/views/Items.vue"), raw);
  const db = openProjectDatabase(join(root, "db.sqlite"));
  try {
    const projects = new ProjectRepository(db, join(root, "workspace.json")),
      p = projects.create("独立原型", root),
      id = projects.createRelease(p.id, "V1").id,
      versions = new PrototypeRepository(db, projects),
      source = new SourceProjectService(projects, versions, {} as any),
      workflow = new VersionWorkflow(projects, versions, source);
    let prepared = 0;
    source.setReferencePreparation(async () => {
      prepared++;
    });
    let prompts: string[] = [];
    (source as any).ask = async (_id: string, _state: any, prompt: string) => {
      prompts.push(prompt);
      return JSON.stringify(result);
    };
    source.import(id, input);
    source.approveMemory(id, "仅实现产品需求");
    const page = source.state(id).snapshot!.pages[0];
    let state = await source.generate(
      id,
      page.id,
      false,
      undefined,
      "independent",
    );
    assert.equal(state.task?.state, "succeeded", state.task?.message);
    const first = state.candidates[page.id];
    assert(source.revision(id, first).independent);
    assert.deepEqual(source.revision(id, first).overrides, {});
    assert.match(prompts[0], /PRODUCK_INDEPENDENT_PAGE/);
    assert.doesNotMatch(prompts[0], /missing-library/);
    state = await source.generate(id, page.id, true, undefined, "independent");
    const second = state.candidates[page.id];
    assert.equal(prepared, 2);
    assert.notEqual(first, second);
    assert(versions.read(id, first));
    assert.equal(readFileSync(join(input, "src/views/Items.vue"), "utf8"), raw);
    versions.approve(id, second);
    await workflow.freeze(id);
    const frozen = workflow.state(id);
    assert.equal(frozen.phase, "data");
    frozen.navigation = {
      items: [],
      visitedUrls: ["https://example.test"],
      confirmed: true,
    } as any;
    workflow.save(id, frozen);
    await workflow.beginIteration(id, true);
    const before = source.state(id).candidates[page.id];
    assert.notEqual(before, second);
    assert(source.revision(id, before).independent);
    (source as any).ask = async () =>
      JSON.stringify({
        ...result,
        html: result.html.replace("独立页面", "独立页面改版"),
      });
    const changed = await source.edit(id, before, "标题改版");
    assert.notEqual(changed.id, before);
    assert.match(workflow.compare(id, page.id).files[0].after, /改版/);
    assert.doesNotMatch(source.revision(id, second).independent!.html, /改版/);
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("browser-only reference can establish a version page without source checkout", () => {
  const root = mkdtempSync(join(tmpdir(), "produck-visual-")),
    db = openProjectDatabase(join(root, "db.sqlite"));
  try {
    const projects = new ProjectRepository(db, join(root, "workspace.json")),
      p = projects.create("浏览器", root),
      id = projects.createRelease(p.id, "V1").id,
      source = new SourceProjectService(
        projects,
        new PrototypeRepository(db, projects),
        {} as any,
      );
    const state = source.attachReference(id, {
      sample: {
        url: "https://example.test/#/items",
        title: "列表",
        text: "记录列表",
        tables: [],
        links: [],
      },
      layout: "[]",
      screenshot: "aGVsbG8=",
    });
    assert.equal(state.snapshot!.pages[0].route, "/items");
    assert.equal(state.snapshot!.files.length, 0);
    assert(state.references?.[state.snapshot!.pages[0].id]);
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("independent direct detail preview resolves demo ids while explicit foreign routes are rejected", () => {
  const parsed = independentResult(result);
  const detail = renderIndependent(
    parsed.independent,
    parsed.mocks,
    "/items/:id",
    "详情",
  );
  assert.match(detail.html, /__produckDefaultRoute="\/items\/a\?id=a"/);
  assert.throws(
    () =>
      renderIndependent(
        { ...parsed.independent, previewRoute: "/other" },
        parsed.mocks,
        "/items",
      ),
    /不属于当前页面/,
  );
});
test("independent failed repairs are bounded, preserved and do not erase the candidate", async () => {
  const root = mkdtempSync(join(tmpdir(), "produck-independent-fail-")),
    db = openProjectDatabase(join(root, "db.sqlite"));
  try {
    const projects = new ProjectRepository(db, join(root, "workspace.json")),
      p = projects.create("失败保留", root),
      id = projects.createRelease(p.id, "V1").id,
      versions = new PrototypeRepository(db, projects);
    const source = new SourceProjectService(
      projects,
      versions,
      {} as any,
      async () => ({
        status: "failed",
        runtimeVersion: "fixture",
        checkedAt: new Date().toISOString(),
        steps: [],
        errors: ["新增结果未出现"],
        repairs: 0,
        coverage: "fixture",
      }),
    );
    source.attachReference(id, {
      sample: {
        url: "https://example.test/items",
        title: "列表",
        text: "列表",
        tables: [],
        links: [],
      },
      layout: "[]",
      screenshot: "aGVsbG8=",
    });
    source.approveMemory(id, "已审核");
    let repairs = 0;
    (source as any).ask = async (_id: string, _state: any, prompt: string) => {
      if (prompt.startsWith("PRODUCK_INDEPENDENT_REPAIR")) {
        repairs++;
        throw Error("fixture model unavailable");
      }
      return JSON.stringify(result);
    };
    const page = source.state(id).snapshot!.pages[0],
      state = await source.generate(id, page.id);
    assert.equal(repairs, 2);
    const retried = await source.retry(id);
    assert.equal(
      retried.task?.action,
      "validate",
      "retry resumes the saved independent candidate rather than generating again",
    );
    assert.equal(repairs, 4);
    assert.equal(state.task?.state, "failed");
    assert.match(state.task!.message, /fixture model unavailable/);
    assert(source.revision(id, state.candidates[page.id]).independent);
    assert.equal(
      source.revision(id, state.candidates[page.id]).selfValidation?.history
        ?.length,
      3,
    );
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("source reference retains dynamic table labels and options without executing their handlers", () => {
  const evidence = sourcePresentation(
    `<template><DataTable :columns="columns"/></template><script setup>const columns=[{key:'name',label:'客户名称',render:()=>fetch('/forbidden')}];const statusOptions=ref([{label:'处理中',value:'pending'}]);const rules={name:{required:true,message:'请填写姓名'}};</script>`,
  );
  assert.match(evidence, /客户名称/);
  assert.match(evidence, /处理中/);
  assert.match(evidence, /请填写姓名/);
  assert.doesNotMatch(evidence, /forbidden/);
});
