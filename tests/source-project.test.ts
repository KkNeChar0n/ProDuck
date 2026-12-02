import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  symlinkSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  importSource,
  snapshotDirectory,
} from "../src/source-project/snapshot.js";
import { compilePage } from "../src/source-project/compiler.js";
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "source-test-"));
  const input = join(root, "input"),
    workspace = join(root, "workspace");
  mkdirSync(join(input, "src/views"), { recursive: true });
  mkdirSync(workspace);
  writeFileSync(
    join(input, "package.json"),
    JSON.stringify({ name: "fixture", dependencies: { vue: "^3.5.0" } }),
  );
  writeFileSync(
    join(input, "src/views/Items.vue"),
    `<template><main><button @click="open=!open">新建</button><dialog :open="open"><input v-model="name"><button @click="save">保存</button></dialog><p>{{name}}</p></main></template><script setup>import {ref} from 'vue';import axios from 'axios';const open=ref(false),name=ref('');async function save(){const result=await axios.post('/items',{name:name.value});name.value=result.data.name;open.value=false}</script><style scoped>main{color:rgb(10,20,30)}</style>`,
  );
  return { root, input, workspace };
}
test("source import excludes credentials and symlinks and preserves source", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.input, "src/.env"), "SECRET");
    writeFileSync(join(f.input, "src/credentials.json"), "SECRET");
    symlinkSync("/etc/passwd", join(f.input, "src/leak.js"));
    const original = readFileSync(join(f.input, "src/views/Items.vue"), "utf8");
    const result = importSource(f.input, f.workspace);
    assert.deepEqual(
      result.files.map((x) => x.path),
      ["src/views/Items.vue"],
    );
    assert.equal(
      readFileSync(join(f.input, "src/views/Items.vue"), "utf8"),
      original,
    );
    assert.equal(result.pages.length, 1);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});
test("compiler reuses Vue interactions and binds source elements with isolated mocks", async () => {
  const f = fixture();
  try {
    const snapshot = importSource(f.input, f.workspace);
    const root = snapshotDirectory(f.workspace, snapshot);
    const result = await compilePage(root, snapshot, snapshot.pages[0], {
      responses: [{ url: "/items", method: "post", data: { name: "已保存" } }],
    });
    assert.ok(result.html.includes("已保存"));
    assert.ok(result.html.includes("data-produck-id"));
    assert.ok(
      Object.values(result.elements).some(
        (x) => x.tag === "button" && x.file === "src/views/Items.vue",
      ),
    );
    assert.ok(result.html.includes("rgb(10,20,30)"));
    assert.deepEqual(result.files, ["src/views/Items.vue"]);
    await assert.rejects(
      compilePage(
        root,
        snapshot,
        snapshot.pages[0],
        { responses: [] },
        { "../outside.js": "bad" },
      ),
      /不允许修改/,
    );
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("unsupported imports and altered snapshots fail explicitly", async () => {
  const f = fixture();
  try {
    const snapshot = importSource(f.input, f.workspace),
      root = snapshotDirectory(f.workspace, snapshot),
      path = "src/views/Items.vue";
    await assert.rejects(
      compilePage(
        root,
        snapshot,
        snapshot.pages[0],
        { responses: [] },
        {
          [path]:
            "<template><p>Page</p></template><script setup>import x from 'unsupported-widget';console.log(x)</script>",
        },
      ),
      /尚不支持依赖/,
    );
    writeFileSync(
      join(root, path),
      "<template><p>Externally changed</p></template>",
    );
    await assert.rejects(
      compilePage(root, snapshot, snapshot.pages[0], { responses: [] }),
      /快照已被外部修改/,
    );
    writeFileSync(
      join(f.input, "package.json"),
      JSON.stringify({ dependencies: { react: "19" } }),
    );
    assert.throws(() => importSource(f.input, f.workspace), /Vue 3/);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});
