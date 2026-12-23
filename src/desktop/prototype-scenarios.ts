import type {
  PrototypeScenario,
  ScenarioStep,
} from "../contracts/prototype-scenarios.js";
import type { ValidationStep } from "../contracts/prototype-validation.js";
/** Serialized into the isolated offline page. No model-supplied JavaScript is evaluated. */
function executeStep(step: ScenarioStep) {
  const visible = (e: Element) => {
    const r = e.getBoundingClientRect();
    return (
      !!(r.width && r.height) && getComputedStyle(e).visibility !== "hidden"
    );
  };
  if (step.action === "expect-route")
    return {
      ok: (window as any).__produckBundledCheck
        ? (window as any).__produckCurrentRoute === step.value
        : ((window as any).__produckCheckRoutes ?? []).includes(step.value),
      detail: (window as any).__produckBundledCheck
        ? "核对当前显示页面的实际路由"
        : "关联跳转请求；目标页面的业务流程须单独自检",
    };
  let nodes: Element[];
  try {
    nodes = [...document.querySelectorAll(step.selector!)];
  } catch {
    return { ok: false, detail: "无效选择器：" + step.selector };
  }
  // Native options have no layout box when the select is closed. Count their
  // availability under a visible select, including explicitly disabled options.
  const countable = (e: Element) =>
    e.tagName === "OPTION"
      ? !e.hasAttribute("hidden") &&
        !e.closest("optgroup[hidden]") &&
        !!e.closest("select") &&
        visible(e.closest("select")!)
      : visible(e);
  if (step.action === "expect-count")
    return {
      ok: nodes.filter(countable).length >= step.min!,
      detail: `可见数量 ${nodes.filter(countable).length}，需要至少 ${step.min}`,
    };
  if (step.action === "expect-hidden")
    return { ok: !nodes.some(visible), detail: "元素应隐藏或不存在" };
  const matches = nodes.filter(visible);
  if (step.action === "expect-visible")
    return {
      ok: matches.length > 0,
      detail: `匹配 ${matches.length} 个可见元素`,
    };
  if (matches.length !== 1)
    return {
      ok: false,
      detail: `选择器应唯一定位可见元素，实际 ${matches.length} 个：${step.selector}（匹配 ${nodes.length}，窗口 ${innerWidth}×${innerHeight}，首项 ${JSON.stringify(nodes[0]?.getBoundingClientRect())}）`,
    };
  const el = matches[0] as HTMLInputElement;
  if (step.action === "expect-text")
    return {
      ok: (el.textContent ?? "").includes(step.value!),
      detail: `期望文本 ${step.value}，实际 ${(el.textContent ?? "").slice(0, 200)}`,
    };
  if (step.action === "expect-value")
    return {
      ok: el.value === step.value,
      detail: `期望值 ${step.value}，实际 ${el.value}`,
    };
  if (step.action === "expect-invalid")
    return {
      ok: !!el.validity && !el.validity.valid,
      detail: "验证输入被前端校验阻止",
    };
  if (el.disabled || el.readOnly) return { ok: false, detail: "目标不可操作" };
  el.scrollIntoView({ block: "center" });
  const r = el.getBoundingClientRect(),
    top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  if (!top || !(el === top || el.contains(top)))
    return { ok: false, detail: "目标被弹窗或其他元素遮挡" };
  if (step.action === "click") {
    const write = /保存|提交|确认新增|确认添加|确认创建/.test(
      el.textContent ?? "",
    );
    el.click();
    return { ok: true, detail: "已点击", write };
  }
  if (step.action === "check") {
    if (!["checkbox", "radio"].includes(el.type))
      return { ok: false, detail: "目标不是勾选控件" };
    if (el.checked !== step.checked) el.click();
    return { ok: el.checked === step.checked, detail: "已设置勾选状态" };
  }
  if (
    step.action === "select" &&
    (el.tagName !== "SELECT" ||
      ![...(el as unknown as HTMLSelectElement).options].some(
        (o) => o.value === step.value && !o.disabled,
      ))
  )
    return { ok: false, detail: "未找到所需演示选项" };
  if (!["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))
    return {
      ok: false,
      detail: "目标不是原生输入控件；自定义控件请使用点击步骤",
    };
  const setter = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(el),
    "value",
  )?.set;
  if (setter) setter.call(el, step.value);
  else el.value = step.value!;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return { ok: true, detail: "已填写示例数据" };
}
export async function runScenarios(
  scenarios: PrototypeScenario[],
  evaluate: (code: string) => Promise<any>,
  reload: () => Promise<void>,
  signal: AbortSignal,
  report: ValidationStep[],
) {
  const labels: Record<string, string> = {
    click: "点击",
    fill: "填写",
    select: "选择",
    check: "勾选",
    "expect-visible": "检查显示",
    "expect-hidden": "检查关闭",
    "expect-text": "检查结果文本",
    "expect-value": "检查字段值",
    "expect-count": "检查数据数量",
    "expect-invalid": "检查前端校验",
    "expect-route": "检查页面关联",
  };
  const errors: string[] = [];
  for (const scenario of scenarios) {
    signal.throwIfAborted();
    await reload();
    const apply = (step: ScenarioStep) =>
      evaluate(`(${executeStep.toString()})(${JSON.stringify(step)})`);
    const assertions = scenario.steps.filter(
      (s) => s.action.startsWith("expect-") && s.action !== "expect-invalid",
    );
    const initial =
      scenario.purpose === "flow"
        ? await Promise.all(assertions.map(apply))
        : [];
    let failed = false;
    let wrote = false;
    for (const [stepIndex, step] of scenario.steps.entries()) {
      signal.throwIfAborted();
      let result = await apply(step);
      if (result.write) wrote = true;
      if (step.action.startsWith("expect-")) {
        const until = Date.now() + 2200;
        while (!result.ok && Date.now() < until) {
          await new Promise((r) => setTimeout(r, 100));
          signal.throwIfAborted();
          result = await apply(step);
        }
      } else await new Promise((r) => setTimeout(r, 120));
      const runtimeIssue = await evaluate(
        "document.querySelector('#produck-runtime-issue')?.getAttribute('content')",
      );
      if (runtimeIssue)
        result = { ok: false, detail: "运行异常：" + runtimeIssue };
      report.push({
        label: `${scenario.name} · ${labels[step.action]}`,
        status: result.ok ? "passed" : "failed",
        detail: result.detail,
      });
      if (!result.ok) {
        const context = await evaluate(
          "({route:window.__produckCurrentRoute,text:document.querySelector('#app')?.innerText?.slice(0,500)})",
        );
        report.at(-1)!.context = {
          scenario: scenario.name,
          step: stepIndex + 1,
          expected: step,
          actual: result.detail,
          route: context?.route,
          category: runtimeIssue
            ? "runtime"
            : /选择器|匹配/.test(result.detail)
              ? "selector"
              : step.action.startsWith("expect-")
                ? "assertion"
                : "interaction",
        };
        errors.push(
          `${scenario.name}：${result.detail}；当前页面：${JSON.stringify(context)}`,
        );
        failed = true;
        break;
      }
    }
    if (!failed && scenario.purpose === "flow" && wrote) {
      const values = scenario.steps
        .filter((s) => s.action === "fill" && s.value)
        .map((s) => s.value!);
      const outputs = assertions.filter(
        (s, index) =>
          !initial[index]?.ok &&
          (values.length
            ? ["expect-text", "expect-value"].includes(s.action) &&
              values.some((value) => s.value?.includes(value))
            : [
                "expect-text",
                "expect-value",
                "expect-count",
                "expect-visible",
              ].includes(s.action)),
      );
      // Recheck final outcomes; an assertion that only held earlier is not evidence.
      const finalResults = await Promise.all(outputs.map(apply));
      const verified = outputs.filter((_, i) => finalResults[i].ok);
      const durable = await evaluate(
        `(()=>{const steps=${JSON.stringify(verified)};return steps.some(s=>{try{return [...document.querySelectorAll(s.selector)].some(e=>{const r=e.getBoundingClientRect();return r.width&&r.height&&!e.closest('[role="alert"],[role="status"],[aria-live],.toast,.el-message,.ant-message,.notification')&&!/成功|仅预览|模拟成功/.test(e.textContent||'')&&!(e.matches('input,textarea')&&document.activeElement===e)})}catch{return false}})})()`,
      );
      if (!durable) {
        const message = `${scenario.name}：保存后未验证记录、选项或状态的实际变化；成功提示不能作为数据写入证明`;
        errors.push(message);
        report.push({
          label: scenario.name,
          status: "failed",
          detail: message,
        });
      }
    }
    if (!failed && scenario.purpose === "flow" && initial.every((r) => r.ok)) {
      const message = `${scenario.name}：预期结果在操作前已经满足，未证明交互产生了效果`;
      errors.push(message);
      report.push({ label: scenario.name, status: "failed", detail: message });
    }
  }
  return errors;
}
