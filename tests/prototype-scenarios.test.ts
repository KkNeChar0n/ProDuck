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
