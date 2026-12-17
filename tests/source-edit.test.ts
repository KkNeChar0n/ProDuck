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
