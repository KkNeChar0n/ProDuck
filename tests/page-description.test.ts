import { test } from "node:test";
import assert from "node:assert/strict";
import { describePage } from "../src/source-project/page-description.js";
test("page explanation uses nested static headings and real controls", () => {
  const page = describePage(
    '<template><h1><span>用户管理</span></h1><el-button>新建用户</el-button><template v-if="active"><button>编辑</button></template><button>{{ dynamicLabel }}</button></template>',
    "AccountMgmt",
  );
  assert.equal(page.title, "用户管理");
  assert.match(page.description, /新建用户/);
  assert.match(page.reviewHint, /编辑/);
  assert(!page.description.includes("dynamicLabel"));
});
test("explicit subtitle is retained; unknown pages are not inferred from filenames", () => {
  const page = describePage(
    "<template><h2>告警</h2><p>查看异常事件与处理状态</p></template>",
    "Alerts",
  );
  assert.equal(page.description, "告警：查看异常事件与处理状态。");
  const unknown = describePage(
    '<template><component :is="view" /></template><script setup>const text="管理账户"</script>',
    "AccountMgmt",
  );
  assert.match(unknown.description, /未提取到明确/);
  assert(!unknown.description.includes("管理账户"));
});
