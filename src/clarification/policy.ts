/** Distinguish product choices from requests for the implementation the agent owns. */
export function implementationQuestion(value: any): boolean {
  const fields = [
    value?.question,
    ...(Array.isArray(value?.options) ? value.options : []),
  ].filter((v): v is string => typeof v === "string");
  // Do not combine unrelated choices: "补充页面入口" and "仅按源码绘制"
  // are legitimate browser-reference options, not a request to supply source.
  return (
    fields
      .flatMap((text) => text.split(/[，,。；;？?\n]|或者|还是|或/))
      // A past/provided reference is not an instruction to supply it again.
      // Normalize only the verb phrase, so a separate request such as
      // "请补充已提供的源码缺少的接口定义" still triggers the request check.
      .map((text) =>
        text
          .replace(
            /(?:已(?:经)?(?:向你|给你)?|此前|之前)(?:提供|上传|给出|贴出|发送)(?:过)?(?:的)?/g,
            "已有的",
          )
          .replace(/(?:提供|上传|给出|贴出|发送)(?:过)?的/g, "现有的"),
      )
      .some(
        (text) =>
          /(?:提供|解释|给出|补充|上传|贴出|发送).{0,30}源码/.test(text) ||
          (/提供|解释|确认|给出|补充|上传|贴出|填写|告诉|发送|哪个|如何|对应/.test(
            text,
          ) &&
            /接口文档|接口定义|接口地址|请求参数|请求路径|响应结构|响应格式|响应字段|返回.{0,6}JSON|后端方法|函数定义|代码片段|实现片段|渲染片段|列键|字段和值|数据契约|状态映射|会话格式|\.vue\b|\b(?:rows|canPay|refresh)\b|API\s*token|App\s*Secret|AccessKey|HTTP.{0,8}(?:请求|响应)/i.test(
              text,
            )),
      )
  );
}
export function deferredImplementation(value: any, action?: string): boolean {
  if (!["generate", "edit", "validate"].includes(action || "")) return false;
  const text =
    value?.status === "ready"
      ? value.understanding
      : [value?.question, ...(value?.options || [])].join("\n");
  return (
    typeof text === "string" &&
    /待验收项|自检.{0,35}(?:只覆盖|仅覆盖)|仅.{0,8}(?:表单预览|记录.{0,8}规则)|(?:等|待).{0,30}(?:完整项目|完整源码|具备示例记录|支持本地新增)|(?:数据|联动|交互).{0,12}(?:留待|后续.{0,8}补齐)/.test(
      text,
    )
  );
}
export class ImplementationQuestionError extends Error {
  constructor() {
    super(
      "模型仍在索要实现资料或推迟已明确的交互，尚未完成任务。你不需要提供接口或代码资料，可以重试。",
    );
  }
}
