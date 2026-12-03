import { test } from "node:test";
import assert from "node:assert/strict";
import { expandGlobs } from "../src/source-project/glob-imports.js";
import {
  bypassGateBranches,
  discoverGates,
  addGatePages,
} from "../src/source-project/gate-scenarios.js";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  importSource,
  snapshotDirectory,
} from "../src/source-project/snapshot.js";
import { compilePage } from "../src/source-project/compiler.js";
test("glob preserves keys, exclusions, eager named/raw and lazy imports", () => {
  const files = [
    "src/views/A.vue",
    "src/views/nested/B.vue",
    "src/views/Skip.vue",
  ];
  const output = expandGlobs(
    `const modules=import.meta.glob(['../views/**/*.vue','!../views/Skip.vue'],{eager:true,import:'default'});`,
    "src/router/routes.ts",
    files,
  );
  assert(output.includes('"../views/A.vue"'));
  assert(output.includes('"../views/nested/B.vue"'));
  assert(!output.includes("Skip.vue"));
  assert(!output.includes("import.meta.glob"));
  assert(
    expandGlobs(
      `const x=import.meta.glob('/src/views/*.vue')`,
      "src/a.ts",
      files,
    ).includes('()=>import("/src/views/A.vue")'),
  );
  assert(
    expandGlobs(
      `const x=import.meta.glob('@/views/*.vue',{query:'?raw',eager:true})`,
      "src/a.ts",
      files,
    ).includes("produck-asset:raw:src/views/A.vue"),
  );
  for (const code of [
    "import.meta.glob(pattern)",
    'import.meta.glob("../../*.vue")',
    'import.meta.glob("./*.vue", {query:"?unknown"})',
  ])
    assert.throws(() => expandGlobs(code, "src/a.ts", files));
});
test("gate removal preserves ordinary validation and independent scene", async () => {
  const root = mkdtempSync(join(tmpdir(), "produck-gates-"));
  const input = join(root, "input");
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ dependencies: { vue: "^3.5.0" } }),
    "src/layouts/MainLayout.vue": `<template><RealNameModal v-model:visible="appStore.realNameVisible"/><router-view/></template><script setup>import RealNameModal from '@/components/RealNameModal.vue';import {useAppStore} from '@/stores/app';import {onMounted} from 'vue';const appStore=useAppStore();onMounted(()=>appStore.openRealName())</script>`,
    "src/stores/app.js": `import {defineStore} from 'pinia';import {ref} from 'vue';export const useAppStore=defineStore('app',()=>{const realNameVisible=ref(false);function openRealName(){realNameVisible.value=true}return {realNameVisible,openRealName}})`,
    "src/components/RealNameModal.vue": `<template><dialog :open="visible"><h3>实名认证</h3><input required><button>提交</button></dialog></template><script setup>defineProps({visible:Boolean})</script>`,
    "src/views/Items.vue": `<template><h1>项目</h1><button @click="add">新增</button><p>{{open}}</p></template><script setup>import {ref} from 'vue';import {useAppStore} from '@/stores/app';const appStore=useAppStore(),open=ref(false);function add(){if(true){appStore.openRealName();return}open.value=true}</script>`,
  };
  try {
    for (const [path, code] of Object.entries(files)) {
      mkdirSync(join(input, path, ".."), { recursive: true });
      writeFileSync(join(input, path), code);
    }
    const snapshot = importSource(input, root),
      dir = snapshotDirectory(root, snapshot);
    assert.equal(snapshot.gates?.length, 1);
    assert.equal(snapshot.pages.filter((p) => p.kind === "gate").length, 1);
    const transformed = bypassGateBranches(
      `function add(){if(!valid){error('必填');return}if(!user.phone){appStore.openRealName();return}open.value=true}`,
      snapshot.gates!,
    );
    assert(transformed.includes("error('必填')"));
    assert(!transformed.includes("appStore.openRealName"));
    assert(transformed.includes("open.value=true"));
    const normal = await compilePage(
      dir,
      snapshot,
      snapshot.pages.find((p) => !p.kind)!,
      { responses: [] },
    );
    assert(
      !normal.html
        .replace(/\\u([0-9a-f]{4})/gi, (_, h) =>
          String.fromCharCode(parseInt(h, 16)),
        )
        .includes("实名认证"),
    );
    const gate = await compilePage(
      dir,
      snapshot,
      snapshot.pages.find((p) => p.kind === "gate")!,
      { responses: [] },
    );
    assert(
      gate.html
        .replace(/\\u([0-9a-f]{4})/gi, (_, h) =>
          String.fromCharCode(parseInt(h, 16)),
        )
        .includes("实名认证"),
    );
    assert(
      gate.html
        .replace(/\\u([0-9a-f]{4})/gi, (_, h) =>
          String.fromCharCode(parseInt(h, 16)),
        )
        .includes("重新打开独立拦截场景"),
    );
    assert.equal(
      readFileSync(join(input, "src/views/Items.vue"), "utf8"),
      files["src/views/Items.vue"],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
