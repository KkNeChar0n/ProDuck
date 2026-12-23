import { validationErrorIssues } from "./validation-feedback.js";
/** Keep diagnostics available without asking a product manager to interpret them. */
export function taskFeedback(error: string) {
  if (/^自检发现问题，正在自动修复/.test(error)) return error.split("：")[0];
  if (/Unexpected token|not valid JSON|JSON.*parse|JSON.*position/i.test(error))
    return "模型没有返回可执行的修改内容，本次修改未完成；原型和你的要求已保留，可以重试。";
  const issues = validationErrorIssues(error);
  if (issues.length)
    return (
      issues
        .slice(0, 2)
        .map((issue) => `${issue.scene}：${issue.reason}`)
        .join("\n") +
      (issues.length > 2
        ? `\n另有 ${issues.length - 2} 项未确认，请查看下方「原型自检」中的场景清单。`
        : "")
    );
  if (/自检未通过|自检不通过|失败候选|修复未应用|精确补丁/.test(error))
    return "页面草稿已保留，部分操作还没通过自动检查。你可以先体验并提出修改意见，也可以让 agent 继续修复。";
  if (/执行预算|上下文/.test(error))
    return "程序整理的参考资料超出本轮处理上限，不是你的描述太长。本次修改未完成，原型、描述和图片已保留。";
  if (/503|502|504|429|连接中断|fetch failed/i.test(error))
    return "模型服务暂时没有响应，已保留当前进度。稍后点击继续即可。";
  if (/HTML 不完整|未返回页面 HTML/.test(error))
    return "这次模型没有返回完整页面，当前进度已保留，可以重试。";
  if (error.length > 180 || /\{"|patches|scenarios|Error:/.test(error))
    return "这次任务尚未完成，已有内容已保留。程序暂时无法判断具体原因，可以重试；排查记录已保存在本地。";
  return error || "回答已保存，可以继续完成原型。";
}
