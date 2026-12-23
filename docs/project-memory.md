# Produck 开发交接记忆

## 已确认的产品约束

- 通用产品经理 Agent；业务项目仅为验收样本，不把证书、组织等专用规则写入通用 Harness。
- 目标是忠实且可交互的原型。源码、浏览器观察、交接资料、已确认业务规则和审批基线均是依据。
- 线上保护真实写入；离线原型提供完整前端 CRUD，整体刷新恢复种子，业务内跳页保留同一记录。
- 产品经理只回答确实影响业务结果的选择，不索要接口、源码片段、状态字段等技术解释。
- 人工确认可通过原型，自动检查结果仍保留；批准基线只读，修改生成候选。
- 固定流程先稳定，再考虑整站自主发现。Talk 默认只沟通，明确选择内容并提交修改才执行。

## 0.6.20 接手入口

单页主循环：`src/source-project/service.ts`，不是通用 `AgentRunner`。
浏览参考：`src/desktop/reference-controller.ts` → `src/source-project/reference-agent.ts` → `src/desktop/data-browser.ts`。
观察记录：工作空间 `source-project/evidence/<pageId>/`（逐次观察、trace、catalog、latest）；当前生成参考仍在 `source-project/references/`。
生成阶段检查点：`source-project/stages/<checkpointId>/<输入摘要>.json`。只复用同任务、相同源码/规则/证据的有效结果；不能把新要求误当续跑。
模型请求档案：`agent/requests/<requestId>.json`；UI 的 `agent/model-work.json` 最近 12 条不是完整归档。

按钮调整：待处理页组底部只有一处“重新绘制全部页面”；当前源码失败任务重试归 Workbench，澄清区相同失败记录归历史。不要删除历史错误来达到去重效果。

验收及未完成项见 `docs/verification/harness-remediation-0.6.20.md` 和 `docs/plans/harness-remediation-checklist.md`。后续优先真实目标流程复验、按状态的统一检索、完整分块检查点和忠实度用例固定；不要把已通过夹具当作真实模型业务验收。
