import { test } from "node:test";
import assert from "node:assert/strict";
import { organizePages } from "../src/source-project/page-relationships.js";
import { interactionContext } from "../src/source-project/interaction-context.js";
import { productCoreMemory } from "../src/agent/core-rules.js";
import type { SourcePage } from "../src/contracts/source-project.js";
test("nested named routes and module roles order list/create/edit without mixing partner pages", () => {
  const sources: Record<string, string> = {
    "src/router/index.ts": `import OrderMgmt from '../views/OrderMgmt.vue'; const OrderCreate=()=>import('../views/OrderCreate.vue'); const OrderEdit=()=>import('../views/OrderEdit.vue'); export default [{path:'/workspace',children:[{path:'orders',name:'orders',component:OrderMgmt},{path:'create',name:'order-create',component:OrderCreate},{path:'edit/:id',name:'order-edit',component:OrderEdit}]}]`,
    "src/views/OrderMgmt.vue": `<template><button @click="goCreate">新增</button></template><script setup>function goCreate(){router.push({name:'order-create'})} function edit(){router.push({name:'order-edit',params:{id:1}})}</script>`,
    "src/views/OrderCreate.vue": "<template>新增</template>",
    "src/views/OrderEdit.vue": "<template>编辑</template>",
    "src/views/partner/OrderMgmt.vue": "<template>合作方</template>",
  };
  const pages: SourcePage[] = [
    "OrderCreate",
    "OrderEdit",
    "OrderMgmt",
    "partner/OrderMgmt",
  ].map((name, i) => ({
    id: String(i),
    title: ["新增订单", "编辑订单", "订单管理", "合作方订单"][i],
    file: `src/views/${name}.vue`,
    route: "/" + name,
  }));
  const ordered = organizePages(
    pages,
    Object.keys(sources).map((path) => ({ path })),
    (file) => sources[file],
  );
  assert.deepEqual(
    ordered.map((p) => p.id),
    ["2", "0", "1", "3"],
  );
  assert.equal(ordered[0].route, "/workspace/orders");
  assert.equal(ordered[1].routeName, "order-create");
  assert.equal(ordered[2].route, "/workspace/edit/:id");
  assert.deepEqual(ordered[0].relatedPageIds, ["0", "1"]);
  assert.equal(ordered[1].parentPageId, "2");
  assert.equal(ordered[1].moduleTitle, "订单");
  assert.notEqual(ordered[3].moduleId, ordered[0].moduleId);
});
test("unknown targets are explicit and full handlers survive large templates", () => {
  const code = `<template>${"<div>text</div>".repeat(4000)}<button @click="goCreate">新增</button></template><script setup>function goCreate(){router.push({name:'missing'})}</script>`;
  const pages = organizePages(
    [
      {
        id: "x",
        file: "src/views/Unknown.vue",
        title: "未知",
        route: "/unknown",
      },
    ],
    [],
    () => code,
  );
  assert.deepEqual(pages[0].unresolvedRoutes, ["missing"]);
  assert.deepEqual(pages[0].relatedPageIds, []);
  assert.equal(
    interactionContext(code),
    "function goCreate(){router.push({name:'missing'})}",
  );
  assert.match(productCoreMemory, /禁止猜测需求/);
  assert.match(productCoreMemory, /不调用真实后端/);
});
