import { test } from "node:test";
import assert from "node:assert/strict";
import { parseScenarios } from "../src/contracts/prototype-scenarios.js";
import { reviewSections } from "../src/contracts/page-groups.js";
import type { SourcePage } from "../src/contracts/source-project.js";
test("approved pages sink across modules without changing creation queue", () => {
  const pages: SourcePage[] = [
    {
      id: "a",
      file: "a.vue",
      title: "A",
      route: "/a",
      moduleId: "m",
      role: "列表",
    },
    {
      id: "b",
      file: "b.vue",
      title: "B",
      route: "/b",
      moduleId: "m",
      role: "新增",
    },
    { id: "c", file: "c.vue", title: "C", route: "/c", moduleId: "n" },
  ];
  const sections = reviewSections(pages, new Set(["a"]));
  assert.deepEqual(
    sections.flatMap((s) => s.groups.flatMap((g) => g.pages.map((p) => p.id))),
    ["b", "c", "a"],
  );
  assert.deepEqual(
    pages.map((p) => p.id),
    ["a", "b", "c"],
  );
  assert.deepEqual(
    reviewSections(pages, new Set()).flatMap((s) =>
      s.groups.flatMap((g) => g.pages.map((p) => p.id)),
    ),
    ["a", "b", "c"],
  );
});
test("scenario protocol rejects scripts and unverified flows", () => {
  const data = {
    name: "data",
    purpose: "data",
    steps: [{ action: "expect-count", selector: ".record", min: 3 }],
  };
  assert.equal(parseScenarios([data]).length, 1);
  assert.throws(() => parseScenarios([]));
  assert.throws(
    () =>
      parseScenarios([
        data,
        {
          name: "fake",
          purpose: "flow",
          steps: [{ action: "click", selector: "button" }],
        },
      ]),
    /断言/,
  );
  assert.throws(
    () =>
      parseScenarios([
        data,
        {
          name: "code",
          purpose: "flow",
          steps: [{ action: "eval", value: "alert(1)" }],
        },
      ]),
    /脚本/,
  );
  assert.throws(
    () =>
      parseScenarios([
        data,
        {
          name: "remote",
          purpose: "flow",
          steps: [
            { action: "click", selector: "button" },
            { action: "expect-route", value: "https://example.com" },
          ],
        },
      ]),
    /本地/,
  );
});

test("flow accepts select and check with outcomes but rejects unverified actions", () => {
  const data = {
    name: "data",
    purpose: "data",
    steps: [{ action: "expect-count", selector: ".record", min: 3 }],
  };
  for (const action of [
    { action: "select", selector: "select", value: "20" },
    { action: "check", selector: "input", checked: true },
  ]) {
    const flow = {
      name: action.action,
      purpose: "flow",
      steps: [
        action,
        { action: "expect-text", selector: "#result", value: "已更新" },
      ],
    };
    assert.equal(parseScenarios([data, flow]).length, 2);
    assert.throws(
      () => parseScenarios([data, { ...flow, steps: [action] }]),
      /断言/,
    );
  }
  assert.throws(
    () =>
      parseScenarios([
        data,
        {
          name: "unchanged",
          purpose: "flow",
          steps: [{ action: "expect-text", selector: "h1", value: "标题" }],
        },
      ]),
    /实际点击、选择或勾选/,
  );
});

test("reset assertions preserve explicit empty values but reject missing expectations", () => {
  const scenario = (action: string, value: unknown) => [
    {
      name: "重置搜索框",
      purpose: "data",
      steps: [{ action, selector: "#search", value }],
    },
  ];
  for (const value of ["", "   ", "预发布网关"]) {
    assert.equal(
      parseScenarios(scenario("expect-value", value))[0].steps[0].value,
      value,
    );
  }
  for (const value of [undefined, null, 0, false, "x".repeat(2001)]) {
    assert.throws(
      () => parseScenarios(scenario("expect-value", value)),
      /示例值或预期结果/,
    );
  }
  for (const action of ["select", "expect-text", "expect-route"]) {
    assert.throws(
      () => parseScenarios(scenario(action, "")),
      /示例值或预期结果/,
    );
  }
});
