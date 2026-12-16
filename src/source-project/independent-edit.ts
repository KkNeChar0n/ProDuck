import type { Revision } from "./service.js";
import type { ElementPromptBatch } from "../contracts/workbench.js";
import { repairChunks, patchChunk, pageOutline } from "./independent-repair.js";
import { independentResult } from "./independent.js";
import { parseScenarios } from "../contracts/prototype-scenarios.js";

/** Edit a large artifact without resending it as a single model context. */
export async function editIndependentChunks(
  revision: Revision,
  goal: string,
  batch: ElementPromptBatch | undefined,
  ask: (prompt: string, execution: boolean) => Promise<any>,
): Promise<Revision> {
  const html = revision.independent!.html;
  const chunks = repairChunks(html);
  const requirements = `用户修改要求：${goal}\n元素绑定：${JSON.stringify(batch?.items ?? [])}`;
  const outline = pageOutline(html).slice(0, 3000);
  const index = chunks.map((c) => ({
    id: c.id,
    length: c.text.length,
    preview: c.text.slice(0, 70),
    ids: [...c.text.matchAll(/\bid=["']([^"']+)["']/g)]
      .map((m) => m[1])
      .slice(0, 8),
  }));
  const plan = await ask(
    `PRODUCK_INDEPENDENT_EDIT_PLAN\n仅定位本次用户要求涉及的代码片段，不重画整页。附图是用户要求的参考，按已有页面和前端模拟能力自主完成小问题。返回 {"chunks":[需要修改的片段id]}，选出所有相关片段，后续逐片段修改。禁止索要接口或源码。\n${requirements}\n页面控件摘要（节选）：${outline}\n片段索引：${JSON.stringify(index)}`,
    false,
  );
  if (
    !Array.isArray(plan?.chunks) ||
    !plan.chunks.length ||
    new Set(plan.chunks).size !== plan.chunks.length ||
    plan.chunks.some(
      (id: unknown) =>
        !Number.isInteger(id) || !chunks.some((c) => c.id === id),
    )
  )
    throw Error("未能定位本次要修改的位置，原型和描述均已保留");
  const changes: { start: number; end: number; text: string }[] = [];
  let scenarios = revision.scenarios || [];
  const testIndex = scenarios.map((s) => ({
    name: s.name,
    purpose: s.purpose,
  }));
  for (const id of plan.chunks) {
    const chunk = chunks.find((c) => c.id === id)!;
    const prompt = `PRODUCK_INDEPENDENT_EDIT_PATCH\n按用户要求修改当前片段。仅返回 {"patches":[{"before":"片段内唯一精确原文","after":"替换内容"}],"testChanges":[可选 {"name":"已有或新增测试名","reason":"与本次需求的对应关系","scenario":完整测试场景或null}]}。patches最多40项，保留未涉及的代码；不返回完整HTML，不接入真实网络。可使用已有Produck前端数据方法。只有用户要求改变或删除的功能才调整相应用例，其他测试保持；null仅用于移除明确取消的功能用例。无需改变返回空patches。\n${requirements}\n控件摘要（节选）：${outline}\n测试索引：${JSON.stringify(testIndex)}\n当前片段 ${id}：\n${chunk.text}`;
    let failure = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      const result = await ask(
        prompt +
          (failure
            ? `\n上一回复未应用：${failure}。自行纠正，仍返回指定JSON。`
            : ""),
        true,
      );
      try {
        const text = patchChunk(chunk.text, result?.patches);
        let updated = [...scenarios];
        if (result.testChanges !== undefined) {
          if (
            !Array.isArray(result.testChanges) ||
            result.testChanges.length > 30
          )
            throw Error("测试变更必须是数组，最多30项");
          for (const change of result.testChanges) {
            if (
              !change ||
              typeof change.name !== "string" ||
              typeof change.reason !== "string" ||
              !change.reason.trim()
            )
              throw Error("测试变更必须说明与用户要求的对应关系");
            if (
              change.scenario === null &&
              !updated.some((s) => s.name === change.name)
            )
              throw Error("不能删除未知用例");
            if (change.scenario !== null) {
              parseScenarios([change.scenario]);
              if (change.scenario.name !== change.name)
                throw Error("测试名称不匹配");
            }
            updated = updated.filter((s) => s.name !== change.name);
            if (change.scenario !== null) updated.push(change.scenario);
          }
          parseScenarios(updated);
        }
        changes.push({ ...chunk, text });
        scenarios = updated;
        break;
      } catch (e) {
        failure = e instanceof Error ? e.message : String(e);
        if (attempt === 2) throw e;
      }
    }
  }
  let next = html;
  for (const c of changes.sort((a, b) => b.start - a.start))
    next = next.slice(0, c.start) + c.text + next.slice(c.end);
  const result = independentResult(
    {
      html: next,
      entities: revision.mocks.demo?.entities,
      scenarios,
      previewRoute: revision.independent?.previewRoute,
    },
    revision,
  );
  return {
    ...revision,
    ...result,
    independent: {
      ...result.independent,
      evidenceAt: revision.independent?.evidenceAt,
    },
  };
}
