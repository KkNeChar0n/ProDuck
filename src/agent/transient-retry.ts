import { abortable } from "./abortable.js";
/** Retry reads/planning only. Never wrap side-effecting tool execution. */
export async function retryTransient<T>(
  operation: () => Promise<T>,
  signal: AbortSignal,
  onRetry: (message: string) => void = () => {},
) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await operation();
    } catch (error) {
      signal.throwIfAborted();
      const message = error instanceof Error ? error.message : String(error);
      if (
        attempt >= 3 ||
        !/503|502|504|429|网络|连接中断|响应流异常|fetch failed|ECONN|暂时不可用/i.test(
          message,
        )
      )
        throw error;
      onRetry(`模型暂时不可用，正在重试 ${attempt + 1}/3`);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await abortable(
          new Promise<void>((r) => {
            timer = setTimeout(r, 500 * (attempt + 1));
          }),
          signal,
        );
      } finally {
        clearTimeout(timer);
      }
    }
  }
}
