import { test } from "node:test";
import assert from "node:assert/strict";
import { Script } from "node:vm";
import {
  navigationEvidence,
  navigationRoute,
  matchNavigation,
} from "../src/source-project/navigation.js";
import { exportVersionHtml } from "../src/prototypes/version-export.js";
test("navigation keeps observed hierarchy and filters off-origin, action and credential URLs", () => {
  const items = navigationEvidence({
    url: "https://example.com/app",
    title: "产品",
    text: "",
    tables: [],
    menu: [
      {
        text: "客户",
        parents: ["工作台", "业务"],
        url: "https://example.com/#/customers",
      },
      { text: "折叠菜单", parents: [] },
    ],
    links: [
      { url: "https://outside.test/a", text: "站外" },
      { url: "https://example.com/delete", text: "删除" },
      { url: "https://example.com/a?token=secret", text: "凭证" },
      { url: "https://example.com/#/a?token=secret", text: "片段凭证" },
    ],
  });
  assert.deepEqual(items[0].parents, ["工作台", "业务"]);
  assert.equal(items.length, 3);
  assert.equal(items[1].url, undefined);
  assert.equal(
    navigationRoute("https://example.com/#/customers?tab=1"),
    "/customers?tab=1",
  );
});
test("exact route matching needs no model and ambiguity is not silently invented", async () => {
  const items = navigationEvidence({
    url: "https://example.com/Customers",
    title: "客户",
    text: "",
    tables: [],
    links: [],
  });
  const matched = await matchNavigation(
    {
      request() {
        throw new Error("must not call model");
      },
    } as any,
    "r",
    [{ id: "p", title: "客户", file: "p.vue", route: "/Customers" }],
    items,
    new AbortController().signal,
  );
  assert.equal(matched[0].pageId, "p");
  assert.equal(matched[0].url, items[0].url);
});
test("single HTML navigation scripts escape hostile menu text and keep frozen page source", () => {
  const source = "<h1>Frozen</h1>";
  const html = exportVersionHtml(
    "产品",
    [{ id: "a", title: "A", route: "/a", html: source }],
    [],
    {
      items: [
        {
          id: "menu",
          label: "</script><img onerror=alert(1)>",
          parents: ["业务"],
          sourceUrl: "https://example.com",
          url: "https://example.com/#/a",
          kind: "menu",
          pageId: "a",
          reason: "观察",
        },
      ],
      visitedUrls: [],
      confirmed: true,
      updatedAt: "now",
    },
  );
  for (const script of html.matchAll(/<script>([\s\S]*?)<\/script>/g))
    assert.doesNotThrow(() => new Script(script[1]));
  assert(!html.includes("</script><img onerror"));
  assert(html.includes("Frozen"));
  assert(html.includes("system-menu"));
  assert(html.includes("nav-back"));
});

test("removed task routes are automatically excluded from later navigation", async () => {
  const evidence = navigationEvidence({
    url: "https://example.com/Removed",
    title: "移除页",
    text: "",
    tables: [],
    links: [],
  });
  const output = await matchNavigation(
    {
      request() {
        throw new Error("unexpected model");
      },
    } as any,
    "release",
    [],
    evidence,
    new AbortController().signal,
    [
      {
        id: "removed",
        title: "移除页",
        file: "Removed.vue",
        route: "/Removed",
      },
    ],
  );
  assert.equal(output[0].ignored, true);
  assert.equal(output[0].pageId, undefined);
});
