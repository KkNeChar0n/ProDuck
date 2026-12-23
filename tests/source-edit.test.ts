import { test } from "node:test";
import assert from "node:assert/strict";
import { editSourceChunks } from "../src/source-project/source-edit.js";

test("source edits retrieve bounded chunks, preserve unrelated files and apply multiple patches without resending full sources", async () => {
  const files = Object.fromEntries(
    Array.from({ length: 50 }, (_, i) => [
      `src/File${i}.vue`,
      `const unrelated${i} = true;\n` + "// padding\n".repeat(2200),
    ]),
  );
  files["src/Target.vue"] =
    "const openDetail = false;\n" +
    "// padding\n".repeat(900) +
    "const openEdit = false;";
  files["mock-data.json"] = '{"responses":[]}';
  const prompts: string[] = [];
  const updated = await editSourceChunks(
    files,
    "修好详情和编辑入口",
    async (prompt, execution) => {
      prompts.push(prompt);
      assert(prompt.length < 22000);
      if (!execution) {
        const index = JSON.parse(prompt.split("片段索引：")[1]);
        return {
          chunks: index
            .filter((entry: any) => entry.file === "src/Target.vue")
            .map((entry: any) => entry.id),
        };
      }
      return {
        patches: ["openDetail", "openEdit"]
          .filter((name) => prompt.includes(`const ${name} = false;`))
          .map((name) => ({
            before: `const ${name} = false;`,
            after: `const ${name} = true;`,
          })),
      };
    },
  );
  assert(
    prompts.filter((prompt) => prompt.startsWith("PRODUCK_SOURCE_EDIT_PLAN"))
      .length > 1,
  );
  assert(updated["src/Target.vue"].includes("openDetail = true"));
  assert(updated["src/Target.vue"].includes("openEdit = true"));
  assert.equal(updated["src/File49.vue"], files["src/File49.vue"]);
  assert(files["src/Target.vue"].includes("openDetail = false"));
});

test("source edit rejects IDs outside retrieved index and leaves original unchanged on invalid patches", async () => {
  const files = { "Page.vue": "<template>Original</template>" };
  await assert.rejects(
    editSourceChunks(files, "修改", async () => ({ chunks: [999] })),
    /定位/,
  );
  await assert.rejects(
    editSourceChunks(files, "修改", async (_prompt, execution) =>
      execution
        ? { patches: [{ before: "missing", after: "replacement" }] }
        : { chunks: [0] },
    ),
    /不唯一|片段/,
  );
  assert.equal(files["Page.vue"], "<template>Original</template>");
});

test("source edit retries conversational replies instead of parsing them as patches", async () => {
  const files = { "Page.vue": "<button>详情</button>" };
  let replies = 0;
  const updated = await editSourceChunks(
    files,
    "修复详情",
    async (_prompt, execution) => {
      if (!execution) return JSON.stringify({ chunks: [0] });
      if (++replies === 1)
        return '我没有看到你提到的本地原型链接。{"patches":[]}';
      return JSON.stringify({
        patches: [{ before: "详情", after: "查看详情" }],
      });
    },
  );
  assert.equal(replies, 2);
  assert.equal(updated["Page.vue"], "<button>查看详情</button>");
  assert.equal(files["Page.vue"], "<button>详情</button>");
});

test("source edit retrieves related dialog code before patching a style chunk", async () => {
  const files = {
    "style.css": ".dialog{display:none}",
    "Dialog.vue": '<dialog class="dialog">执行细节</dialog>',
  };
  let requests = 0;
  const updated = await editSourceChunks(
    files,
    "显示执行细节",
    async (prompt, execution) => {
      if (!execution) return { chunks: [0, 1] };
      if (prompt.includes("当前文件：Dialog.vue")) return { patches: [] };
      if (++requests === 1) return { readChunks: [1] };
      assert(prompt.includes(files["Dialog.vue"]));
      return { patches: [{ before: "display:none", after: "display:block" }] };
    },
  );
  assert.equal(requests, 2);
  assert.equal(updated["style.css"], ".dialog{display:block}");
  assert.equal(updated["Dialog.vue"], files["Dialog.vue"]);
});

test("source edit bounds format retries and rejects no-op completion", async () => {
  const files = { "Page.vue": "original" };
  let count = 0;
  await assert.rejects(
    editSourceChunks(files, "修改", async () => {
      count++;
      return '我没有看到本地原型。{"patches":[]}';
    }),
    /模型连续未返回可执行/,
  );
  assert.equal(count, 3);
  await assert.rejects(
    editSourceChunks(files, "修改", async (_p, execution) =>
      execution ? { patches: [] } : { chunks: [0] },
    ),
    /没有完成实际修改/,
  );
  const failure = new Error("连接中断");
  await assert.rejects(
    editSourceChunks(files, "修改", async () => {
      throw failure;
    }),
    (e) => e === failure,
  );
  assert.equal(files["Page.vue"], "original");
});
