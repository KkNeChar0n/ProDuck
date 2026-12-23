import {
  parseScenarios,
  type PrototypeScenario,
} from "../contracts/prototype-scenarios.js";
export function normalizePatch(input: any) {
  if (!input || typeof input !== "object")
    throw new Error("原型补丁必须是对象");
  for (const [key, alias] of [
    ["path", "file"],
    ["before", "find"],
    ["after", "replace"],
  ])
    if (
      input[key] !== undefined &&
      input[alias] !== undefined &&
      input[key] !== input[alias]
    )
      throw new Error(`补丁字段冲突：${key}/${alias}`);
  return {
    path: input.path ?? input.file,
    before: input.before ?? input.find,
    after: input.after ?? input.replace,
  };
}
export function mergeScenarioRepairs(
  original: PrototypeScenario[],
  input: unknown,
): PrototypeScenario[] {
  if (!Array.isArray(input)) throw new Error("补充测试用例必须是数组");
  const comparison = (s: PrototypeScenario) =>
    JSON.stringify({
      purpose: s.purpose,
      initialData: s.initialData,
      steps: s.steps.map(({ selector, ...step }) => step),
    });
  const merged = original.map((old) => {
    const next = input.find((s) => s?.name === old.name);
    if (!next) return old;
    // Canonicalize field order and preserve every action, value and result threshold.
    const checked = parseScenarios([
      ...original.filter((s) => s.name !== old.name),
      next,
    ]).find((s) => s.name === old.name)!;
    if (comparison(old) !== comparison(checked))
      throw new Error(
        "修复测试只能纠正选择器，不能改变操作、预期值或数量要求：" + old.name,
      );
    return checked;
  });
  return parseScenarios([
    ...merged,
    ...input.filter((s) => !original.some((old) => old.name === s?.name)),
  ]);
}
export function technicalPrompt(prompt: string): string {
  return prompt.length <= 49000
    ? prompt
    : prompt.slice(0, 48000) +
        "\n[剩余参考资料超出本轮预算，未提供的源码不得假定或修改；保留当前任务的验收要求。]";
}
