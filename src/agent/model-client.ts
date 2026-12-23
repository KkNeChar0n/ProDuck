import { visionProbe } from "./vision-probe.js";
import { randomUUID } from "node:crypto";
import type { ModelWorkEvent } from "../contracts/models.js";
import { abortable } from "./abortable.js";
import type { ModelProvider, ReasoningEffort } from "../contracts/models.js";
export interface ModelRequest {
  provider: ModelProvider;
  endpoint: string;
  model: string;
  reasoningEffort?: ReasoningEffort;
  token: string;
  prompt: string;
  signal?: AbortSignal;
  maxTokens?: number;
  image?: { mediaType: "image/png"; base64: string };
  images?: { mediaType: "image/png"; base64: string }[];
  probeTool?: boolean;
  jsonMode?: boolean;
  idleTimeoutMs?: number;
  evidence?: import("../contracts/models.js").RequestEvidence;
  onWork?: (event: ModelWorkEvent) => void;
}
export function validateEndpoint(input: string): string {
  const url = new URL(input);
  if (url.username || url.password || url.search || url.hash)
    throw new Error("模型地址不能包含凭证、查询参数或锚点");
  if (
    url.protocol !== "https:" &&
    !(
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    )
  )
    throw new Error("模型地址需要 HTTPS；本地服务可使用 HTTP");
  return url.href.replace(/\/$/, "");
}
function requestBody(input: ModelRequest, stream: boolean) {
  const images = input.images ?? (input.image ? [input.image] : []);
  return input.provider === "anthropic"
    ? {
        model: input.model,
        max_tokens: input.maxTokens ?? 1024,
        stream,
        messages: [
          {
            role: "user",
            content: images.length
              ? [
                  ...images.map((image) => ({
                    type: "image",
                    source: {
                      type: "base64",
                      media_type: image.mediaType,
                      data: image.base64,
                    },
                  })),
                  { type: "text", text: input.prompt },
                ]
              : input.prompt,
          },
        ],
        ...(input.probeTool
          ? {
              tools: [
                {
                  name: "produck_probe",
                  description: "Return OK without any side effects",
                  input_schema: {
                    type: "object",
                    properties: { result: { type: "string" } },
                    required: ["result"],
                  },
                },
              ],
              tool_choice: { type: "tool", name: "produck_probe" },
            }
          : {}),
      }
    : {
        ...(input.reasoningEffort && input.reasoningEffort !== "default"
          ? { reasoning_effort: input.reasoningEffort }
          : {}),
        model: input.model,
        ...(input.jsonMode ? { response_format: { type: "json_object" } } : {}),
        ...(input.maxTokens
          ? /^(?:gpt-[5-9]|o[1-9])/i.test(input.model)
            ? { max_completion_tokens: input.maxTokens }
            : { max_tokens: input.maxTokens }
          : {}),
        stream,
        messages: [
          {
            role: "user",
            content: images.length
              ? [
                  ...images.map((image) => ({
                    type: "image_url",
                    image_url: {
                      url: `data:${image.mediaType};base64,${image.base64}`,
                    },
                  })),
                  { type: "text", text: input.prompt },
                ]
              : input.prompt,
          },
        ],
        ...(input.probeTool
          ? {
              tools: [
                {
                  type: "function",
                  function: {
                    name: "produck_probe",
                    description: "Return OK without any side effects",
                    parameters: {
                      type: "object",
                      properties: { result: { type: "string" } },
                      required: ["result"],
                    },
                  },
                },
              ],
              tool_choice: {
                type: "function",
                function: { name: "produck_probe" },
              },
            }
          : {}),
      };
}
async function send(
  input: ModelRequest,
  stream: boolean,
  transport: typeof fetch,
): Promise<Response> {
  const endpoint = validateEndpoint(input.endpoint);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (input.provider === "anthropic") {
    headers["x-api-key"] = input.token;
    headers["anthropic-version"] = "2023-06-01";
  } else headers.Authorization = `Bearer ${input.token}`;
  let response: Response;
  try {
    response = await transport(
      `${endpoint}/${input.provider === "anthropic" ? "messages" : "chat/completions"}`,
      {
        method: "POST",
        headers,
        body: JSON.stringify(requestBody(input, stream)),
        redirect: "error",
        signal: stream
          ? input.signal
          : input.signal
            ? AbortSignal.any([input.signal, AbortSignal.timeout(120000)])
            : AbortSignal.timeout(120000),
      },
    );
  } catch (error) {
    if (input.signal?.aborted) throw new Error("已取消");
    const cause = error instanceof Error ? error.cause : undefined;
    const code =
      cause && typeof cause === "object" && "code" in cause
        ? String(cause.code)
        : "";
    const safeCode =
      /^(?:E[A-Z_]+|UND_ERR_[A-Z_]+|CERT_[A-Z_]+|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN)$/.test(
        code,
      )
        ? `（${code}）`
        : "";
    if (cause instanceof Error && cause.message === "unexpected redirect")
      throw new Error("模型接口发生重定向，请将 Base URL 设置为最终 API 地址");
    throw new Error(
      error instanceof Error && error.name === "TimeoutError"
        ? "模型请求超时，请重试"
        : `无法连接模型服务${safeCode}，请检查地址和网络`,
    );
  }
  if (response.status === 401 || response.status === 403)
    throw new Error("模型鉴权失败，请检查 API token 和访问权限");
  if (response.status === 404)
    throw new Error("模型或接口不存在，请检查 Base URL 和模型名称");
  if (response.status === 429)
    throw new Error("模型请求受限，请检查额度或稍后重试");
  if (
    response.status === 400 &&
    input.reasoningEffort &&
    input.reasoningEffort !== "default"
  )
    throw new Error(
      "模型请求参数被拒绝，请尝试将推理强度改为供应商默认，并检查模型名称。",
    );
  if (!response.ok)
    throw new Error(`模型服务请求失败（HTTP ${response.status}）`);
  return response;
}
export async function testModel(
  input: ModelRequest,
  transport: typeof fetch = fetch,
): Promise<void> {
  const response = await send(
    { ...input, prompt: "Reply with OK." },
    false,
    transport,
  );
  let result: any;
  try {
    result = await response.json();
  } catch {
    throw new Error("模型服务未返回有效 JSON");
  }
  const valid =
    input.provider === "anthropic"
      ? Array.isArray(result.content) &&
        result.content.some(
          (b: any) => b.type === "text" && typeof b.text === "string",
        )
      : typeof result.choices?.[0]?.message?.content === "string";
  if (!valid) throw new Error("模型响应格式不兼容，请检查供应商类型");
}
/** Incrementally parse SSE across arbitrary network chunk boundaries. */
export async function* streamModel(
  input: ModelRequest,
  transport: typeof fetch = fetch,
): AsyncGenerator<string> {
  const workId = randomUUID();
  let terminal = false;
  let stopReason: string | undefined;
  const emit = (event: Omit<ModelWorkEvent, "id">) => {
    if (["completed", "failed", "cancelled"].includes(event.type))
      terminal = true;
    try {
      input.onWork?.({ ...event, id: workId });
    } catch {
      /* Logging failure must not cancel generation. */
    }
  };
  emit({
    type: "start",
    text: input.prompt,
    model: input.model,
    imageCount: (input.images ?? (input.image ? [input.image] : [])).length,
    evidence: input.evidence,
  });
  try {
    const headerTimeout = new AbortController();
    const headerTimer = setTimeout(
      () =>
        headerTimeout.abort(
          new Error("模型服务长时间没有开始响应，可重试本阶段"),
        ),
      input.idleTimeoutMs ?? 300000,
    );
    let response: Response;
    try {
      const signal = input.signal
        ? AbortSignal.any([input.signal, headerTimeout.signal])
        : headerTimeout.signal;
      response = await abortable(
        send({ ...input, signal }, true, transport),
        signal,
      );
    } finally {
      clearTimeout(headerTimer);
    }
    if (!response.body) throw new Error("模型服务没有返回内容");
    const reader = response.body.getReader(),
      decoder = new TextDecoder();
    let buffer = "",
      finished = false;
    try {
      while (!finished) {
        let packet: ReadableStreamReadResult<Uint8Array>;
        const idle = new AbortController();
        const idleTimer = setTimeout(
          () =>
            idle.abort(
              new Error("模型响应长时间无更新，已停止等待，可重试本阶段"),
            ),
          input.idleTimeoutMs ?? 300000,
        );
        try {
          packet = await abortable(
            reader.read(),
            input.signal
              ? AbortSignal.any([input.signal, idle.signal])
              : idle.signal,
          );
        } catch (error) {
          if (idle.signal.aborted && !input.signal?.aborted)
            throw idle.signal.reason;
          const code =
            error instanceof Error &&
            error.cause &&
            typeof error.cause === "object" &&
            "code" in error.cause
              ? String(error.cause.code)
              : "";
          throw new Error(
            input.signal?.aborted
              ? "已取消"
              : error instanceof Error && error.name === "TimeoutError"
                ? "模型响应读取超时，请检查代理或上游服务"
                : `模型响应流异常终止${/^E[A-Z_]+$|^UND_ERR_[A-Z_]+$/.test(code) ? `（${code}）` : ""}，服务可能仍在线，请重试此请求`,
          );
        } finally {
          clearTimeout(idleTimer);
        }
        buffer = (
          buffer +
          decoder.decode(packet.value ?? new Uint8Array(), {
            stream: !packet.done,
          })
        ).replace(/\r\n/g, "\n");
        if (buffer.length > 1024 * 1024)
          throw new Error("模型事件超过大小限制");
        let boundary: number;
        while ((boundary = buffer.indexOf("\n\n")) !== -1) {
          const event = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const data = event
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trimStart())
            .join("\n");
          if (!data) continue;
          if (data === "[DONE]") {
            finished = true;
            break;
          }
          let value: any;
          try {
            value = JSON.parse(data);
          } catch {
            throw new Error("模型流式响应格式无效");
          }
          if (value.error || value.type === "error")
            throw new Error("模型在生成过程中返回错误");
          stopReason =
            value.choices?.[0]?.finish_reason ||
            value.delta?.stop_reason ||
            stopReason;
          if (["length", "max_tokens"].includes(stopReason ?? ""))
            throw Error(
              "模型输出被供应商截断，本阶段尚未完成；请重试或缩小当前代码片段。",
            );
          if (value.type === "message_stop") {
            finished = true;
            break;
          }
          const text =
            input.provider === "anthropic"
              ? value.type === "content_block_delta"
                ? value.delta?.text
                : undefined
              : value.choices?.[0]?.delta?.content;
          if (typeof text === "string" && text) {
            emit({ type: "delta", text });
            yield text;
          }
        }
        if (packet.done) {
          if (!finished) throw new Error("模型流提前中断，未收到完成标记");
          break;
        }
      }
    } finally {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    emit({ type: "completed", stopReason });
  } catch (error) {
    emit({
      type: input.signal?.aborted ? "cancelled" : "failed",
      text: error instanceof Error ? error.message : "模型请求失败",
      stopReason,
    });
    throw error;
  } finally {
    // A consumer can stop early without exhausting this generator.
    if (!terminal) emit({ type: "cancelled", text: "调用方已结束此请求" });
  }
}

export async function probeCapabilities(
  input: ModelRequest,
  transport: typeof fetch = fetch,
): Promise<import("../contracts/models.js").CapabilityReport> {
  await testModel(input, transport);
  const report: import("../contracts/models.js").CapabilityReport = {
    checkedAt: new Date().toISOString(),
    imageProbeVersion: 2,
    text: "supported",
    image: "unknown",
    tools: "unknown",
    notes: [],
  };
  const probe = visionProbe();
  for (const capability of ["image", "tools"] as const) {
    try {
      const response = await send(
        {
          ...input,
          prompt:
            capability === "tools"
              ? "Call produck_probe with result OK."
              : probe.prompt,
          ...(capability === "image"
            ? { image: probe.image }
            : { probeTool: true }),
        },
        false,
        transport,
      );
      const result = (await response.json()) as any;
      if (capability === "image") {
        const text =
          input.provider === "anthropic"
            ? result.content
                ?.filter((b: any) => b.type === "text")
                .map((b: any) => b.text)
                .join("")
            : result.choices?.[0]?.message?.content;
        const correct =
          typeof text === "string" &&
          text.toLowerCase().replace(/[\s.]/g, "") === probe.expected;
        report.image = correct ? "supported" : "unknown";
        report.notes.push(
          correct
            ? "图像输入已正确识别随机色块顺序；复杂页面理解质量仍需实际验收。"
            : "接口接受了图像，但未正确识别测试内容；暂使用文本参考，可重新检测。",
        );
      } else {
        const native =
          input.provider === "anthropic"
            ? result.content?.some(
                (b: any) =>
                  b.type === "tool_use" &&
                  b.name === "produck_probe" &&
                  typeof b.input?.result === "string",
              )
            : result.choices?.[0]?.message?.tool_calls?.some((c: any) => {
                if (c.function?.name !== "produck_probe") return false;
                try {
                  return (
                    typeof JSON.parse(c.function.arguments).result === "string"
                  );
                } catch {
                  return false;
                }
              });
        report.tools = native ? "supported" : "unsupported";
        report.notes.push(
          native
            ? "收到有效原生工具调用；检测工具未执行任何操作。"
            : "未收到请求的原生工具调用；Agent 仍可使用文本决策模式。",
        );
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : "检测失败";
      if (input.signal?.aborted) throw e;
      report[capability] = /HTTP (400|422)/.test(message)
        ? "unsupported"
        : "unknown";
      report.notes.push(
        `${capability === "image" ? "图像" : "原生工具"}检测：${message}`,
      );
    }
  }
  report.structuredOutput = "unknown";
  if (input.provider === "openai-compatible") {
    try {
      const response = await send(
        {
          ...input,
          jsonMode: true,
          prompt: 'Return only the JSON object {"result":"OK"}.',
        },
        false,
        transport,
      );
      const body = (await response.json()) as any;
      report.structuredOutput =
        JSON.parse(body.choices?.[0]?.message?.content).result === "OK"
          ? "supported"
          : "unknown";
      report.notes.push(
        "JSON模式检测：" +
          (report.structuredOutput === "supported"
            ? "可用，执行结果仍进行本地结构校验。"
            : "未确认，使用文本格式恢复。"),
      );
    } catch (error) {
      if (input.signal?.aborted) throw error;
      report.structuredOutput = /HTTP (400|422)/.test(String(error))
        ? "unsupported"
        : "unknown";
      report.notes.push("JSON模式尚未确认，使用文本格式恢复。");
    }
  }
  return report;
}
