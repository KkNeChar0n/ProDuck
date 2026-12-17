import type {
  PrototypeValidation,
  ValidationStep,
} from "./prototype-validation.js";

/** Display existing and new check reports without exposing selectors or page dumps. */
export function validationFeedback(check: ValidationStep) {
  const scene = check.label.split(" · ")[0];
  const action = check.label.split(" · ")[1] ?? "";
  const detail = check.detail;
  let reason = "自动检查没有完成，尚不能确认这项操作是否正常。";
  let next = "请按这个场景操作一次，确认结果符合预期。";
  if (/关联跳转请求|检查页面关联|expect-route/.test(detail + action)) {
    reason = "尚未确认目标页面是否正常打开。";
    next = "请点击对应入口，确认能打开正确的页面。";
  } else if (/预期结果在操作前已经满足|未证明交互产生了效果/.test(detail)) {
    reason = "操作前后看起来一样，无法确认点击是否生效。";
    next = "请操作一次，确认记录或状态是否按预期变化。";
  } else if (/保存后未验证/.test(detail)) {
    reason = "尚未确认保存后，记录或状态是否真的更新。";
    next = "请保存后回到列表，检查填写的内容或新状态是否出现。";
  } else if (/选择器应唯一定位|无效选择器/.test(detail)) {
    reason = /实际 0 个/.test(detail)
      ? `检查器没找到${action === "点击" ? "需要点击的按钮或入口" : "需要操作或查看的内容"}，这一步没有测完。`
      : "检查器无法确定要操作哪个位置，这一步没有测完。";
  } else if (/遮挡/.test(detail)) {
    reason = "操作位置被弹窗或其他内容挡住，自动检查无法继续。";
  } else if (/目标不可操作|该操作在当前状态不可用/.test(detail)) {
    reason = "当前按钮或输入框不可操作，这一步没有测完。";
  } else if (/运行异常/.test(detail)) {
    reason = "执行这一步时页面出现运行错误，检查中断。";
  } else if (/未找到所需演示选项/.test(detail)) {
    reason = "没有找到测试需要的选项，这一步没有测完。";
  } else if (/认证或登录条件/.test(detail)) {
    reason = "页面仍被登录或认证流程拦住，后续操作没有测完。";
  } else if (
    /期望文本|期望值|可见数量|匹配 .*可见元素|元素应隐藏/.test(detail)
  ) {
    reason = "没有看到这一步预期出现的内容或变化。";
  } else if (/前端校验/.test(detail)) {
    reason = "尚未确认必填或格式校验是否生效。";
    next = "请尝试留空或填写错误格式，确认页面会提示并阻止提交。";
  }
  return { scene, reason, next };
}

export function validationIssues(report: PrototypeValidation) {
  const failed = report.steps.filter((step) => step.status !== "passed");
  // Old reports may only have a top-level error. Keep a readable fallback,
  // without pretending to infer a business action from a URL or stack trace.
  if (!failed.length && report.status === "failed")
    return [
      {
        scene: "页面自动检查",
        reason: "自动检查未完成，暂时无法确认具体操作场景。",
        next: "可以重新检查，或直接手动体验原型。",
      },
    ];
  const seen = new Set<string>();
  return failed.map(validationFeedback).filter((issue) => {
    const key = issue.scene + issue.reason;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Read historical task errors too; the raw diagnostic stays in the saved log. */
export function validationErrorIssues(error: string) {
  const body = error.replace(/^.*?已保留失败候选[：:]\s*/s, "");
  const issues: ReturnType<typeof validationFeedback>[] = [];
  const pattern =
    /(?:^|[；\n])([^：；\n{}"<>]{1,160})：(选择器应唯一定位[^；\n]*|无效选择器[^；\n]*|关联跳转请求[^；\n]*|预期结果在操作前已经满足[^；\n]*|保存后未验证[^；\n]*|目标被弹窗[^；\n]*|目标不可操作[^；\n]*|运行异常[^；\n]*|未找到所需演示选项[^；\n]*|期望文本[^；\n]*|期望值[^；\n]*|可见数量[^；\n]*|匹配 \d+ 个可见元素[^；\n]*|元素应隐藏[^；\n]*)/g;
  for (const match of body.matchAll(pattern)) {
    const scene = match[1].trim();
    const issue = validationFeedback({
      label: scene + (/点击/.test(scene) ? " · 点击" : ""),
      status: "failed",
      detail: match[2],
    });
    if (
      !issues.some(
        (old) => old.scene === issue.scene && old.reason === issue.reason,
      )
    )
      issues.push(issue);
  }
  return issues;
}
