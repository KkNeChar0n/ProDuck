export type ScenarioAction =
  | "click"
  | "fill"
  | "select"
  | "check"
  | "expect-visible"
  | "expect-hidden"
  | "expect-text"
  | "expect-value"
  | "expect-count"
  | "expect-invalid"
  | "expect-route";
export interface ScenarioStep {
  action: ScenarioAction;
  selector?: string;
  value?: string;
  min?: number;
  checked?: boolean;
}
export interface PrototypeScenario {
  name: string;
  purpose: "data" | "validation" | "flow";
  steps: ScenarioStep[];
  initialData?: "populated" | "empty";
}
const actions = new Set<ScenarioAction>([
  "click",
  "fill",
  "select",
  "check",
  "expect-visible",
  "expect-hidden",
  "expect-text",
  "expect-value",
  "expect-count",
  "expect-invalid",
  "expect-route",
]);
export function parseScenarios(value: unknown): PrototypeScenario[] {
  if (!Array.isArray(value) || !value.length || value.length > 30)
    throw new Error("请提供 1–30 个完整交互测试场景");
  const names = new Set<string>();
  for (const [index, scenario] of value.entries()) {
    const prefix = `第 ${index + 1} 个测试场景：`;
    if (!scenario || typeof scenario !== "object")
      throw new Error(prefix + "必须为对象");
    if (
      typeof scenario.name !== "string" ||
      !scenario.name.trim() ||
      scenario.name.length > 120
    )
      throw new Error(prefix + "name 必须为 1–120 字的场景名称");
    if (names.has(scenario.name))
      throw new Error(prefix + "name 重复，请使用唯一名称");
    if (!["data", "validation", "flow"].includes(scenario.purpose))
      throw new Error(
        prefix + "purpose 只能是 data、validation 或 flow 中的一个",
      );
    if (
      !Array.isArray(scenario.steps) ||
      !scenario.steps.length ||
      scenario.steps.length > 24
    )
      throw new Error(prefix + "steps 必须包含 1–24 个步骤");
    if (
      scenario.initialData !== undefined &&
      !["populated", "empty"].includes(scenario.initialData)
    )
      throw Error(prefix + "initialData 只能为 populated 或 empty");
    if (
      scenario.initialData === "empty" &&
      (scenario.purpose !== "data" ||
        !scenario.steps.some((s: ScenarioStep) => s.action === "expect-hidden"))
    )
      throw Error(prefix + "空态需使用 data 场景并显式断言记录不存在");
    names.add(scenario.name);
    for (const s of scenario.steps) {
      if (!s || !actions.has(s.action))
        throw new Error("测试只能使用声明式操作，不能执行模型脚本");
      if (
        s.action !== "expect-route" &&
        (typeof s.selector !== "string" ||
          !s.selector.trim() ||
          s.selector.length > 500)
      )
        throw new Error("测试需要有效的元素选择器");
      if (
        [
          "fill",
          "select",
          "expect-text",
          "expect-value",
          "expect-route",
        ].includes(s.action) &&
        (typeof s.value !== "string" ||
          s.value.length > 2000 ||
          (!["fill", "expect-value"].includes(s.action) && !s.value.trim()))
      )
        throw new Error("测试操作缺少具体示例值或预期结果");
      if (
        s.action === "expect-route" &&
        (!s.value.startsWith("/") || s.value.startsWith("//"))
      )
        throw new Error("只允许验证本地页面路由");
      if (s.action === "check" && typeof s.checked !== "boolean")
        throw new Error("勾选测试缺少目标状态");
      if (
        s.action === "expect-count" &&
        (!Number.isInteger(s.min) || s.min < 1 || s.min > 1000)
      )
        throw new Error("数据数量断言必须至少为 1");
    }
    const assertion = scenario.steps.findIndex((s: ScenarioStep) =>
      s.action.startsWith("expect-"),
    );
    if (assertion < 0 || !scenario.steps.at(-1).action.startsWith("expect-"))
      throw new Error("测试场景必须以实际结果断言结束");
    if (
      scenario.purpose === "flow" &&
      !scenario.steps.some((s: ScenarioStep) =>
        ["click", "select", "check"].includes(s.action),
      )
    )
      throw new Error("主流程场景必须实际点击、选择或勾选并验证结果");
    if (
      scenario.purpose === "data" &&
      !scenario.steps.some((s: ScenarioStep) =>
        ["expect-count", "expect-text", "expect-value"].includes(s.action),
      )
    )
      throw new Error("示例数据场景需要验证实际数据内容或数量");
  }
  if (!value.some((s) => s.purpose === "data"))
    throw new Error("缺少示例数据验证场景");
  return value.map((s) => ({
    name: s.name,
    purpose: s.purpose,
    ...(s.initialData ? { initialData: s.initialData } : {}),
    steps: s.steps.map((step: ScenarioStep) => ({
      action: step.action,
      selector: step.selector,
      value: step.value,
      min: step.min,
      checked: step.checked,
    })),
  }));
}
export const scenarioInstructions = `必须提供 scenarios 数组，每项 {"name":"具体业务场景","purpose":"data|validation|flow","steps":[{"action":"动作","selector":"实际 DOM CSS 选择器","value":"示例值或预期文本","min":数量,"checked":布尔值}]}。
默认准备至少3条种子记录。专门验证初始空态时，在data场景声明 initialData:"empty"，并使用expect-hidden明确断言记录不存在；不可用空态声明跳过本应存在的数据。
scenarios 包含 1–30 个场景；name 为 1–120 字且不重复，purpose 必须是 data、validation、flow 三者之一（不是带竖线的字符串）；steps 包含 1–24 步，最后一步必须是 expect 断言。selector 最长 500 字；value 为字符串、最长 2000 字，fill 和 expect-value 允许空字符串（清空输入或验证重置后为空时使用 value: ""，不得省略或使用 null）；其余需要 value 的动作不得为空；min 为 1–3000 的整数，checked 为布尔值。
动作只允许 click/fill/select/check/expect-visible/expect-hidden/expect-text/expect-value/expect-count/expect-invalid/expect-route。expect-text 为包含文本，expect-count 为至少 min 个元素，expect-invalid 为原生表单校验失败，expect-route 的 value 为实际本地路由。禁止脚本、伪选择器、body 存在等敷衍断言。
每个场景独立从初始页开始；至少一个 data 场景检查真实可见的示例行/选项/字段内容。每个主要操作（新增、编辑、查询、下一步、保存/提交、详情等实际存在的入口）都要有 flow 场景，填写合理数据、执行操作，并断言新记录、值改变、成功提示或正确下一步。flow 必须实际执行 click、select 或 check 操作，并验证一个初始页尚未满足的结果，不能只检查原本就显示的标题。必填/格式规则用 validation 场景测试错误输入被阻止并显示反馈。跨页使用 expect-route，目标页另行自检。不要为不存在的功能造用例。
原型默认提供有代表性的虚构示例数据：有列表时至少 3 条可区分记录、覆盖现有主要状态；下拉框有可选项、关联详情一致；新增/编辑成功后本地状态更新，搜索和筛选可观察。新增场景必须填写一个可识别的新值，并验证该记录在列表中出现及后续详情/编辑内容一致；不能只验证“模拟成功”提示。记录在同次演示的页面切换中保留，整体刷新恢复初始演示数据，不向真实后台写入。不能使用真实隐私数据或把空数据当成演示完成。`;
