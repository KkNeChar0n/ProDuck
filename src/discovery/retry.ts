import { setTimeout } from "node:timers/promises";

/** Retry only observation/model work, never dispatched browser actions. */
export async function retryDiscovery<T>(
  operation: () => Promise<T>,
  signal: AbortSignal,
  notify: (attempt: number, error: string) => void,
  delayMs = 1000,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      const result = await operation();
      signal.throwIfAborted();
      return result;
    } catch (error) {
      signal.throwIfAborted();
      const message = error instanceof Error ? error.message : "未知错误";
      if (
        /鉴权|权限|401|403|token|未配置|上下文|超出预算|浏览器已关闭|Chrome.*关闭/i.test(
          message,
        )
      )
        throw error;
      if (attempt === 3) throw new Error(`自动重试 3 次后仍失败：${message}`);
      notify(attempt + 1, message);
      await setTimeout(delayMs * 2 ** attempt, undefined, { signal });
    }
  }
}

/** Only transport/service availability errors stop the page queue; page-specific output errors remain local. */
export function modelUnavailable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /ECONNREFUSED|ECONNRESET|无法连接模型|模型连接中断|模型响应流异常终止|模型响应读取超时|模型流提前中断|模型请求超时|模型.*超时|503|502|504|429|鉴权|401|403|服务不可用/i.test(
    message,
  );
}
