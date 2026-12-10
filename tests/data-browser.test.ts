import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DataBrowser, safeDataUrl } from "../src/desktop/data-browser.js";
test("data links reject cross-origin, credentials and destructive routes", () => {
  for (const url of [
    "https://other.test/list",
    "https://user:pass@app.test/list",
    "https://app.test/delete/2",
    "https://app.test/list?token=secret",
  ])
    assert.throws(() => safeDataUrl(url, "https://app.test"));
  assert.equal(
    safeDataUrl("https://app.test/list", "https://app.test"),
    "https://app.test/list",
  );
});
test(
  "independent Chrome reads tables and blocks writes while collecting",
  { skip: process.env.PRODUCK_TEST_CHROME !== "1" },
  async () => {
    let writes = 0;
    const server = createServer((req, res) => {
      if (req.method === "POST") writes++;
      res.setHeader("content-type", "text/html;charset=utf-8");
      res.end(
        `<table><tr><th>名称</th></tr><tr><td>示例客户</td></tr></table><a href="/detail">详情</a><a href="/delete/1">删除</a>${req.url === "/detail" ? `<script>fetch('/write',{method:'POST'}).catch(()=>{})</script>` : ""}`,
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as any).port}`;
    const root = mkdtempSync(join(tmpdir(), "produck-data-browser-"));
    const browser = new DataBrowser(root);
    try {
      await browser.open(url);
      await browser.connect();
      const signal = new AbortController().signal;
      await browser.navigate(url, signal);
      const sample = await browser.sample(signal);
      assert.equal(sample.tables[0][1][0], "示例客户");
      assert.equal(sample.links.length, 1);
      await browser.navigate(sample.links[0].url, signal);
      assert.equal((await browser.sample(signal)).tables.length, 1);
      assert.equal(writes, 0);
      await assert.rejects(browser.navigate(url + "/delete/1", signal));
    } finally {
      await browser.disconnect();
      browser.close();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
      await new Promise((r) => setTimeout(r, 700));
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test("filled datasets preserve endpoint and field structure", async () => {
  const { validateDataset } =
    await import("../src/source-project/data-fill.js");
  const seed = {
    responses: [
      { url: "/items", method: "get", data: [{ id: 1, name: "样例" }] },
    ],
  };
  assert.doesNotThrow(() =>
    validateDataset(seed, {
      responses: [{ url: "/items", data: [{ id: 2, name: "客户" }] }],
    }),
  );
  for (const response of [
    { url: "/other", data: [] },
    { url: "/items", method: "post", data: [] },
    { url: "/items", data: [{ id: "2", name: "客户" }] },
    { url: "/items", data: [{ id: 2, name: "客户", secret: "unexpected" }] },
  ])
    assert.throws(
      () => validateDataset(seed, { responses: [response] }),
      /结构不一致/,
    );
});

test("entity data filling changes records but cannot change frozen action mappings", async () => {
  const { validateDataset } =
    await import("../src/source-project/data-fill.js");
  const seed = {
    responses: [],
    demo: {
      version: 1 as const,
      entities: [{ id: "items", key: "id", rows: [{ id: 1, name: "demo" }] }],
      handlers: [
        {
          url: "/items",
          method: "get",
          entity: "items",
          action: "list" as const,
          response: "$rows",
        },
      ],
    },
  };
  const filled = structuredClone(seed);
  filled.demo.entities[0].rows = [{ id: 2, name: "observed" }];
  assert.doesNotThrow(() => validateDataset(seed, filled));
  const altered = structuredClone(filled);
  altered.demo.handlers[0].url = "/other";
  assert.throws(() => validateDataset(seed, altered), /不能修改/);
  const invalid = structuredClone(filled);
  (invalid.demo.entities[0].rows[0] as any).token = "not-a-field";
  assert.throws(() => validateDataset(seed, invalid), /字段结构/);
});
