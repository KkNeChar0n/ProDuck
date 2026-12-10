import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createOfflineApi,
  type DemoData,
  type DemoStore,
} from "../src/source-project/offline-api.js";
const demo: DemoData = {
  version: 1,
  entities: [
    { id: "items", key: "id", rows: [{ id: "seed", name: "初始记录" }] },
  ],
  handlers: [
    {
      url: "/items",
      method: "get",
      entity: "items",
      action: "list",
      filters: [{ parameter: "q", field: "name", mode: "contains" }],
      response: { data: "$rows", total: "$total" },
    },
    {
      url: "/items",
      method: "post",
      entity: "items",
      action: "create",
      response: { data: "$record" },
    },
    ...(["get", "update", "delete"] as const).map((action, i) => ({
      url: "/items/:id",
      method: ["get", "put", "delete"][i],
      entity: "items",
      action,
      response: { data: "$record" },
    })),
  ],
};
test("static reference responses are isolated and missing requests fail instead of claiming success", () => {
  const request = createOfflineApi([
    { url: "/options", method: "get", data: { data: [{ id: 1 }] } },
  ]);
  const result = request("https://example.com/options?page=1");
  result.data.data[0].id = 99;
  assert.equal(request("/options").data.data[0].id, 1);
  assert.throws(
    () => request("/items", "post", { name: "demo" }),
    /本地处理器缺失：POST/,
  );
  assert.throws(() => request("/missing"), /本地处理器缺失：GET/);
});
test("create list detail update search delete share records across pages and reset on whole-session reload", () => {
  const store: DemoStore = new Map();
  const list = createOfflineApi([], demo, store);
  const create = createOfflineApi([], demo, store);
  const row = create("/items", "post", JSON.stringify({ name: "唯一验收值" }))
    .data.data;
  assert(row.id);
  assert.equal(list("/items").data.total, 2);
  assert.equal(list("/items?q=唯一").data.data[0].id, row.id);
  const detail = createOfflineApi([], demo, store);
  assert.equal(detail("/items/" + row.id).data.data.name, "唯一验收值");
  detail("/items/" + row.id, "put", {
    name: "已修改",
    id: "cannot-change-key",
  });
  assert.equal(list("/items").data.data[0].name, "已修改");
  assert.equal(list("/items").data.data[0].id, row.id);
  detail("/items/" + row.id, "delete");
  assert.equal(list("/items").data.total, 1);
  assert.throws(() => detail("/items/" + row.id), /记录不存在/);
  createOfflineApi([], demo, store); // Deleted records stay deleted on navigation.
  assert.equal(list("/items").data.total, 1);
  assert.equal(createOfflineApi([], demo)("/items").data.total, 1);
  assert.equal(demo.entities[0].rows.length, 1);
});
test("explicit nested bodies, pagination and conflicting entity keys", () => {
  const config: DemoData = JSON.parse(JSON.stringify(demo));
  config.handlers[1].inputPath = "form";
  config.handlers[0].pageField = "page";
  config.handlers[0].sizeField = "size";
  const request = createOfflineApi([], config);
  request("/items", "post", { form: { name: "second" } });
  assert.equal(request("/items?page=2&size=1").data.data[0].name, "初始记录");
  assert.equal(request("/items?page=2&size=1").data.total, 2);
  const store: DemoStore = new Map();
  createOfflineApi([], demo, store);
  assert.throws(
    () =>
      createOfflineApi(
        [],
        { ...demo, entities: [{ id: "items", key: "other", rows: [] }] },
        store,
      ),
    /主键冲突/,
  );
});
