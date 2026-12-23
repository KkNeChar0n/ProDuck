/** Shared text protocol recovery. Transport/cancellation errors are not format errors. */
export async function structuredReply<T>(
  prompt: string,
  ask: (prompt: string) => Promise<string>,
  validate: (value: any) => T,
  attempts = 3,
): Promise<T> {
  let issue = "";
  for (let i = 0; i < attempts; i++) {
    const text = await ask(
      prompt +
        (issue
          ? `\n上一回复未应用：${issue.slice(0, 800)}。仅返回指定JSON对象，不附说明正文，不降低已确认要求。`
          : ""),
    );
    try {
      const value = JSON.parse(
        text
          .trim()
          .replace(/^```(?:json)?\s*/i, "")
          .replace(/\s*```$/, ""),
      );
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw Error("需要JSON对象");
      return validate(value);
    } catch (error) {
      issue =
        error instanceof SyntaxError
          ? "回复格式不完整或夹杂说明文字"
          : error instanceof Error
            ? error.message
            : "结果格式无效";
    }
  }
  throw Error(
    `本阶段自动纠正 ${attempts} 次后仍未完成：${issue}。已有成果已保留，可继续重试。`,
  );
}
