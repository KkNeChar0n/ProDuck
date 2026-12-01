import type { ModelWorkEvent } from "../contracts/models.js";
import { utilityProcess } from "electron";
import { fileURLToPath } from "node:url";
import type { ModelService } from "../agent/model-service.js";
import type { Planner } from "../agent/runner.js";
/** Model/network work runs in a disposable utility process; host retains all tool permissions. */
export function createPlanner(models: ModelService): Planner {
  return async (id, prompt, signal) => {
    const {
      signal: _signal,
      onWork,
      ...request
    } = await models.request(id, prompt, signal);
    const recordWork = (event: ModelWorkEvent) => {
      try {
        onWork?.(event);
      } catch {
        /* Observability must not block task cleanup. */
      }
    };
    if (signal.aborted) throw new Error("任务已取消");
    return new Promise<string>((resolve, reject) => {
      const child = utilityProcess.fork(
        fileURLToPath(new URL("../agent/planner-worker.js", import.meta.url)),
        [],
        { serviceName: "Produck Agent Planner", stdio: "pipe" },
      );
      let settled = false;
      let workId: string | undefined;
      const done = (error?: Error, text?: string) => {
        if (settled) return;
        settled = true;
        if (error && workId)
          recordWork({
            id: workId,
            type: signal.aborted ? "cancelled" : "failed",
            text: error.message,
          });
        signal.removeEventListener("abort", abort);
        child.kill();
        error ? reject(error) : resolve(text!);
      };
      const abort = () => done(new Error("任务已取消"));
      signal.addEventListener("abort", abort, { once: true });
      child.once("spawn", () => {
        if (signal.aborted) abort();
        else child.postMessage(request);
      });
      child.once("exit", () => done(new Error("模型执行进程提前退出")));
      child.on("message", (value: unknown) => {
        if (settled) return;
        if (!value || typeof value !== "object")
          return done(new Error("模型执行进程返回无效消息"));
        if ("work" in value && value.work && typeof value.work === "object") {
          const event = value.work as ModelWorkEvent;
          if (
            typeof event.id !== "string" ||
            !["start", "delta", "completed", "failed", "cancelled"].includes(
              event.type,
            )
          )
            return done(new Error("模型工作记录无效"));
          workId = event.id;
          recordWork(event);
          return;
        }
        if ("error" in value && typeof value.error === "string")
          return done(new Error(value.error));
        if (
          "text" in value &&
          typeof value.text === "string" &&
          value.text.length <= 20000
        )
          return done(undefined, value.text);
        done(new Error("模型规划响应无效"));
      });
    });
  };
}
