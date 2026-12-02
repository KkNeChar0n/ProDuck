import { test } from "node:test";
import assert from "node:assert/strict";
import { createOfflineApi } from "../src/source-project/offline-api.js";
test("existing mocks retain their response contracts and match query/absolute URLs", () => {
  const request = createOfflineApi([
    { url: "/items", method: "get", data: { code: 0, data: [{ id: 1 }] } },
  ]);
  const response = request("https://example.com/items?page=1");
  assert.deepEqual(response, {
    data: { code: 0, data: [{ id: 1 }] },
    fallback: false,
  });
  (response.data as any).data[0].id = 99;
  assert.equal((request("/items").data as any).data[0].id, 1);
  const submitted = request("/items", "POST", JSON.stringify({ name: "demo" }));
  assert.equal(submitted.fallback, true);
  assert.equal((submitted.data as any).code, 0);
  assert.equal((submitted.data as any).data.name, "demo");
});
test("missing APIs resolve locally with explicit success and no network", () => {
  const request = createOfflineApi([]);
  const result = request("/submit", "post", "name=demo&value=hello%20world")
    .data as any;
  assert.equal(result.success, true);
  assert.equal(result.code, 200);
  assert.equal(result.data.value, "hello world");
  assert.match(result.data.id, /^preview-/);
  assert.deepEqual((request("/missing").data as any).data, []);
});
