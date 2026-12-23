# 回归 01：执行历史 → 查看执行细节

## 结果

**当前功能回归未通过：原始按钮文案在第一步和第二步都被 Harness 拒绝。** 同一份测试页面，仅把按钮文案换成当前规则允许的文案，保持事件逻辑不变，即可连续打开历史与二次详情。这里的文案替换只是定位原因的对照实验，不是产品修复建议。

本次只新增回归脚本、证据和报告，没有修改现有生产代码、配置或企业项目数据；没有调用真实模型、没有操作企业线上系统。

- 审计关联：H05（入口过滤）、H04（状态证据链）、H03（图片发送门槛）、H07（参考缓存）。
- 源码基线：`dc1666476a2adf36d3fef6719006d836245f88d6`，0.6.19。
- 执行代码：现存 `dist/desktop/reference-controller.js`、`dist/desktop/data-browser.js`、`dist/source-project/reference-agent.js`；本次未重建程序。关键文件哈希附在证据 JSON。
- 浏览器：真实独立 Chrome，临时 profile；页面为本机 HTTP fixture。
- 模型：预设决策函数，读取 Controller 实际交给模型的 prompt 和 images，并从允许列表选择入口。此测试验证工具链和上下文传递，不验证模型推理能力。

## 1. 与真实源码的对应关系

只读检查了用户已导入快照内 `src/views/AutomationMgmt.vue`：

- 列表第一步实际按钮文案是“历史”，带 `aria-label="历史"`，调用 `openHistory(row)`。
- 执行历史抽屉内按钮为“查看执行细节”，调用 `openExecDetail(exec)`。
- 执行详情按历史记录 `uniqueId` 查询并显示。这次 fixture 使用固定虚构记录，避免把接口依赖混入入口过滤实验。

并非把“执行历史”四个字随意写成测试按钮：第一组使用真实源码中的“历史”。第二组预先打开历史抽屉，用于单独测量第二个入口；它不是第一组成功后的自然续跑。

## 2. 四组实验与实际结果

| 实验 | 初始状态 | 文案/能力 | 观察与结果 |
| --- | --- | --- | --- |
| original-list | 列表 | 历史 → 查看执行细节 | DOM有“历史”，允许列表为空，1次决策后暂停；额外直接调用执行守卫也拒绝 |
| original-history-preopened | 已显示历史抽屉 | 查看执行细节 | DOM有该入口，允许列表为空，1次决策后暂停；执行守卫也拒绝 |
| same-behavior-generic-labels | 列表 | 查看历史 → 查看详情；image=supported | 2次点击、3次决策，最终读到记录编号和失败原因；每次请求附1张图 |
| same-behavior-without-image-capability | 列表 | 同上；image=unknown | 同样到达详情，但每次请求附图数为0 |

所有组：服务端收到的非GET请求为0。

“支持图像/未知”来自测试配置，不是对用户真实模型能力的探测。第四组通过是因为预设决策能根据可见文字选择入口，不能据此认为图片对真实复杂页面无价值。

## 3. 第一处阻断：按钮进入 DOM，但模型看不到可点击入口

代码：`src/source-project/reference-agent.ts` / `canOpenReference()`、`browseForReference()`。

```ts
const controls = observed.controls.filter(canOpenReference);
```

实际观察摘要：

```json
{"case":"original-list","rawControls":["历史"],"allowedControls":[]}
{"case":"original-history-preopened","rawControls":["历史","查看执行细节"],"allowedControls":[]}
```

原因有两种，不能只修一处：

1. “历史”不匹配按钮允许列表中的新增/编辑/详情/查看/展开等词，因此被过滤。
2. “查看执行细节”包含禁止词“执行”；禁止规则优先，后面的“查看”允许规则不起作用。

此外，“关闭执行历史”也会命中相同禁止词；本次没有对关闭入口做浏览器回归，应作为后续用例，而不是声称已经验证。

## 4. 第二处阻断：即使拿到原始 ID，执行层仍拒绝

代码：`src/desktop/data-browser.ts` / `clickReference()`。

对两个失败组，脚本在暂停后重新 connect/observe，取真实 DOM 控件 ID，再直接调用原执行函数。没有更改或跳过守卫。

实际返回：

> 该入口可能提交真实数据，未执行；请提供页面入口说明或仅按源码绘制

这说明问题不仅是 prompt 丢了按钮，执行层也复用相同文案判断。该提示把只读查看动作描述成“可能提交真实数据”，不利于产品经理判断原因。当前回归证明文案规则误拒绝，不证明所有包含“执行”的按钮都应被放行。

## 5. 对照链路：页面变化确实能进入下一轮模型上下文

允许文案组记录如下：

```text
列表观察 → 请求1：click“查看历史”
历史抽屉观察 → 请求2：click“查看详情”
二次详情观察 → 请求3：done
```

第三次请求 `当前页面.text` 含“执行详情”“执行记录 001”“失败原因：演示节点连接超时”。因此，在这个简化fixture中，DOM事件执行、页面重采样和后续文本传递是通的。

但模型收到的历史是：

```json
[
  {"action":"{\"action\":\"click\",\"id\":0,\"reason\":\"打开查看历史\"}"},
  {"action":"{\"action\":\"click\",\"id\":1,\"reason\":\"打开查看详情\"}"}
]
```

没有 `result`、观察ID或前后状态差异。报告证据中这些字段由**本次测试脚本的外围记录**补充，不能当作产品已有能力。

## 6. 最终参考与重复检查

对照组调用现有 `saveVisualReference()`，持久对象字段为：

```text
pageId, url, title, capturedAt, text, layout, screenshot, foundation
```

没有浏览历史和控件列表。这里 Vue源码页的foundation值为空，JSON落盘会省略该undefined字段。

随后把参考绑定到同一个Vue页面，再调用 `ReferenceController.prepare()` 要求重新检查二次详情：

- 新增观察次数：0。
- 新增模型请求：0。
- 返回：undefined，即没有重新浏览。

这确认 H07 的缓存早退行为；不是用户本次真实页面已经检查过二次详情的证据。

## 7. 证据、复现方法与通过标准

文件：

- [回归脚本](repro-execution-detail.cjs)
- [本次结构化证据](execution-detail-regression-evidence.json)
- 终端完整输出：`/tmp/produck-execution-detail-regression.log`

在仓库根目录运行：

```sh
node scripts/run-electron.mjs docs/audits/repro-execution-detail.cjs
```

脚本exit 0表示**成功复现并核对当前阻断与对照行为**，不是原始业务回归通过。原始两组结果明确为 `BUSINESS_REGRESSION_BLOCKED`。将来修复守卫后，应把脚本原始组期望改为真实通过，并保留写入类动作的拒绝测试；不能只保留允许文案对照组当验收。

修复后的业务通过标准建议：

1. 不改真实按钮文案，Agent可从列表打开历史，再打开指定记录的执行详情。
2. 两个动作的原始控件、允许/拒绝依据、执行结果均可追踪。
3. 详情中记录编号和失败原因进入下一轮观察及后续生成依据；不能仅用列表截图代替。
4. “执行流程”“保存”“删除”等真正写入操作仍受适当保护，不能为修只读入口而整体移除保护。
5. 需要重新核对状态时能刷新参考；能区分复用缓存与本轮实际浏览。
6. 明确区分有图/无图请求；不把截图已保存称为模型已看图。

## 8. 尚未覆盖

- 企业线上真实入口与接口响应、权限、遮挡、加载时序。
- POST只读查询被拦的问题（H06）；本fixture不使用接口读取。
- 真实模型是否选择正确记录、是否过早done。
- 弹窗DOM/布局信息是否完整进入最终原型生成，以及生成后的视觉/交互一致性。
- 用户现有原型二次弹窗的修复；本次不修改或重新生成用户原型。

**本条回归的确定结论：当前入口策略在模型真正探索前就截断了这条业务路径。应先解决入口可达性，再评估模型理解与原型还原质量。**
