import { parse } from "parse5";
import type { Revision } from "./service.js";
import type { PrototypeValidation } from "../contracts/prototype-validation.js";
import { scenarioInstructions } from "../contracts/prototype-scenarios.js";
import { mergeScenarioRepairs } from "./repair-contract.js";
import { independentResult } from "./independent.js";
export function repairChunks(html: string) {
  const boundaries = new Set([0, html.length]);
  const spans: { start: number; end: number; kind: string }[] = [];
  for (const match of html.matchAll(
    /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
  )) {
    spans.push({
      start: match.index!,
      end: match.index! + match[0].length,
      kind: match[1].toLowerCase(),
    });
    boundaries.add(match.index!);
    boundaries.add(match.index! + match[0].length);
  }
  const points = [...boundaries].sort((a, b) => a - b);
  const chunks: {
    id: number;
    start: number;
    end: number;
    text: string;
    kind: string;
  }[] = [];
  for (let i = 0; i < points.length - 1; i++)
    for (let start = points[i]; start < points[i + 1]; start += 9000) {
      const end = Math.min(start + 9000, points[i + 1]);
      chunks.push({
        id: chunks.length,
        start,
        end,
        text: html.slice(start, end),
        kind:
          spans.find((s) => start >= s.start && end <= s.end)?.kind || "markup",
      });
    }
  return chunks;
}
export function pageOutline(html: string) {
  const rows: string[] = [];
  function walk(node: any) {
    if (["script", "style"].includes(node.tagName)) return;
    if (node.tagName) {
      const attrs = (node.attrs || [])
        .filter((a: any) =>
          [
            "id",
            "class",
            "name",
            "type",
            "role",
            "required",
            "value",
            "placeholder",
            "data-produck-id",
            "data-pf",
          ].includes(a.name),
        )
        .map((a: any) => `${a.name}=${JSON.stringify(a.value)}`)
        .join(" ");
      const text = (node.childNodes || [])
        .filter((n: any) => n.nodeName === "#text")
        .map((n: any) => n.value.trim())
        .join(" ")
        .slice(0, 100);
      if (attrs || text) rows.push(`<${node.tagName} ${attrs}> ${text}`);
    }
    for (const child of node.childNodes || []) walk(child);
  }
  walk(parse(html));
  return rows.join("\n").slice(0, 10000);
}
export function patchChunk(text: string, patches: unknown) {
  if (!Array.isArray(patches) || patches.length > 40)
    throw Error("局部修复需返回最多40个精确补丁");
  for (const p of patches) {
    if (
      !p ||
      typeof p.before !== "string" ||
      !p.before ||
      typeof p.after !== "string" ||
      p.after.length > 18000
    )
      throw Error("局部补丁缺少精确原文或替换内容过长");
    const at = text.indexOf(p.before);
    if (at < 0 || text.indexOf(p.before, at + 1) >= 0)
      throw Error("局部补丁原文不唯一或不在已提供片段内，未应用");
    text = text.slice(0, at) + p.after + text.slice(at + p.before.length);
  }
  return text;
}
export async function repairIndependent(
  revision: Revision,
  report: PrototypeValidation,
  ask: (prompt: string) => Promise<unknown>,
): Promise<Revision> {
  const html = revision.independent!.html;
  const errors = report.errors.map((e) => e.slice(0, 1200)).slice(0, 8);
  const outline = report.interactionOutline || pageOutline(html);
  const names = (revision.scenarios || []).map((s) => ({
    name: s.name,
    purpose: s.purpose,
    actions: s.steps.map((t) => t.action),
  }));
  const coverageOnly =
    errors.length > 0 &&
    errors.every((e) =>
      /自检用例未覆盖主要入口|未提供主流程结果测试|未提供错误输入测试/.test(e),
    );
  if (coverageOnly) {
    const value: any = await ask(
      `PRODUCK_INDEPENDENT_REPAIR_TESTS\n仅补充缺失的测试，不改HTML、实体或已存在用例。只返回 {"scenarios":[新增用例]}，使用不同于已有的名称。\n${scenarioInstructions}\n失败：${JSON.stringify(errors)}\n已有场景索引：${JSON.stringify(names)}\n实际页面控件依据（节选）：\n${outline}`,
    );
    return {
      ...revision,
      scenarios: mergeScenarioRepairs(
        revision.scenarios || [],
        value.scenarios,
      ),
    };
  }
  const chunks = repairChunks(html).filter(
    (c) => !revision.independent?.foundation || c.kind !== "style",
  );
  const inventory = [...chunks]
    .sort((a, b) => Number(b.kind === "script") - Number(a.kind === "script"))
    .map((c) => ({
      id: c.id,
      characters: c.text.length,
      preview: c.text.slice(0, 180),
      identifiers: [
        ...new Set(
          c.text.match(
            /(?:function\s+\w+|(?:id|name)=["'][^"']+["']|\b\w+\s*\([^)]{0,50}\)\s*=>)/g,
          ) || [],
        ),
      ].slice(0, 35),
    }));
  while (inventory.length > 1 && JSON.stringify(inventory).length > 12000)
    inventory.pop();
  const plan: any = await ask(
    `PRODUCK_INDEPENDENT_REPAIR_PLAN\n定位当前原型错误需要修改的局部片段；只返回 {"chunks":[最多3个片段id]}。当前页已绘制，禁止整页重画，不索要接口或源码。\n失败：${JSON.stringify(errors)}\n页面控件依据：${outline}\n代码片段索引：${JSON.stringify(inventory)}`,
  );
  if (
    !Array.isArray(plan.chunks) ||
    !plan.chunks.length ||
    plan.chunks.length > 3 ||
    new Set(plan.chunks).size !== plan.chunks.length ||
    plan.chunks.some(
      (id: unknown) =>
        !Number.isInteger(id) || !chunks.some((c) => c.id === id),
    )
  )
    throw Error("局部修复未选择有效片段，原型已保留");
  const changes: { start: number; end: number; text: string }[] = [];
  let scenarios = revision.scenarios || [];
  for (const id of plan.chunks) {
    const chunk = chunks.find((c) => c.id === id)!;
    const failing = scenarios
      .filter((s) => errors.some((e) => e.includes(s.name)))
      .slice(0, 2);
    const prompt = `PRODUCK_INDEPENDENT_REPAIR_PATCH\n仅修复已提供片段，返回 {"patches":[{"before":"片段内唯一精确原文","after":"替换内容"}],"scenarios":[可选新增或仅纠正选择器的用例]}。不返回完整HTML，不改变其他片段，不降低已有测试要求；缺少业务数据时使用既有Produck前端数据方法，不接入网络或身份认证。patches必须是数组，最多40项；无须修改该片段则返回空patches。\n失败：${JSON.stringify(errors)}\n相关失败用例：${JSON.stringify(failing)}\n控件依据：${outline.slice(0, 7000)}\n当前片段 ${chunk.id}（其他片段不可修改）：\n${chunk.text}`;
    let lastError = "";
    for (let correction = 0; correction < 3; correction++) {
      const value: any = await ask(
        prompt +
          (lastError
            ? `\n上一回复未应用：${lastError}。请纠正格式或匹配原文，仍返回上述JSON，不询问用户。`
            : ""),
      );
      try {
        const patched = patchChunk(chunk.text, value?.patches);
        const nextScenarios = value.scenarios
          ? mergeScenarioRepairs(scenarios, value.scenarios)
          : scenarios;
        changes.push({ ...chunk, text: patched });
        scenarios = nextScenarios;
        break;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        if (correction === 2) throw error;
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
    true,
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
