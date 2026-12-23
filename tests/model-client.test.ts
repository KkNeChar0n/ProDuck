import { inflateSync } from "node:zlib";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  streamModel,
  testModel,
  validateEndpoint,
  type ModelRequest,
} from "../src/agent/model-client.js";
const input: ModelRequest = {
  provider: "openai-compatible",
  endpoint: "https://example.com/v1",
  model: "fixture",
  token: "synthetic-secret",
  prompt: "Hello",
};
const transport = (response: Response) => async () => response;
function sse(chunks: string[]) {
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks)
          controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      },
    }),
  );
}
test("SSE text survives arbitrary chunk boundaries and stops at DONE", async () => {
  const values = [];
  for await (const text of streamModel(
    input,
    transport(
      sse([
        'data: {"choices":[{"delta":{"con',
        'tent":"你好"}}]}\n\n',
        "data: [DONE]\n\n",
      ]),
    ) as typeof fetch,
  ))
    values.push(text);
  assert.equal(values.join(""), "你好");
});
test("Anthropic uses messages headers and parses text deltas", async () => {
  const values = [];
  const fetcher: typeof fetch = async (url, init) => {
    assert.equal(url, "https://example.com/v1/messages");
    assert.equal((init?.headers as any)["x-api-key"], "synthetic-secret");
    assert.equal(init?.redirect, "error");
    return sse([
      'data: {"type":"content_block_delta","delta":{"text":"OK"}}\n\ndata: {"type":"message_stop"}\n\n',
    ]);
  };
  for await (const text of streamModel(
    { ...input, provider: "anthropic" },
    fetcher,
  ))
    values.push(text);
  assert.equal(values.join(""), "OK");
});
test("connection errors classify auth, model and quota without exposing server response", async () => {
  for (const [status, pattern] of [
    [401, /鉴权/],
    [404, /不存在/],
    [429, /受限/],
  ] as const)
    await assert.rejects(
      testModel(
        input,
        transport(new Response("synthetic-secret", { status })) as typeof fetch,
      ),
      pattern,
    );
});
test("truncated streams do not report success", async () => {
  await assert.rejects(async () => {
    for await (const _ of streamModel(
      input,
      transport(sse(['data: {"choices":[]}\n\n'])) as typeof fetch,
    )) {
    }
  }, /提前中断/);
});
test("connection test validates response schema and endpoints reject credentials", async () => {
  await testModel(
    input,
    transport(
      Response.json({ choices: [{ message: { content: "OK" } }] }),
    ) as typeof fetch,
  );
  await assert.rejects(
    testModel(input, transport(Response.json({ ok: true })) as typeof fetch),
    /不兼容/,
  );
  assert.throws(() => validateEndpoint("https://user:secret@example.com"));
  assert.throws(() => validateEndpoint("https://example.com/?key=secret"));
});

test("SSE accepts CRLF split between network chunks", async () => {
  const output = [];
  for await (const text of streamModel(
    input,
    transport(
      sse([
        'data: {"choices":[{"delta":{"content":"OK"}}]}\r',
        "\n\r",
        "\ndata: [DONE]\r\n\r\n",
      ]),
    ) as typeof fetch,
  ))
    output.push(text);
  assert.equal(output.join(""), "OK");
});
test("cancelled fetch is reported as cancellation", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    testModel({ ...input, signal: controller.signal }, async () => {
      throw new DOMException("aborted", "AbortError");
    }),
    /已取消/,
  );
});

test("capability probes distinguish accepted images and native tool responses for both providers", async () => {
  const { probeCapabilities } = await import("../src/agent/model-client.js");
  for (const provider of ["openai-compatible", "anthropic"] as const) {
    const calls: any[] = [];
    const transport = (async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      calls.push(body);
      if (body.tools)
        return new Response(
          JSON.stringify(
            provider === "anthropic"
              ? {
                  content: [
                    {
                      type: "tool_use",
                      name: "produck_probe",
                      input: { result: "OK" },
                    },
                  ],
                }
              : {
                  choices: [
                    {
                      message: {
                        tool_calls: [
                          {
                            function: {
                              name: "produck_probe",
                              arguments: '{"result":"OK"}',
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
          ),
        );
      const content = body.messages[0].content;
      let answer = body.response_format ? '{"result":"OK"}' : "OK";
      if (Array.isArray(content)) {
        const png = Buffer.from(
          provider === "anthropic"
            ? content[0].source.data
            : content[0].image_url.url.split(",")[1],
          "base64",
        );
        let offset = 8;
        const chunks: Buffer[] = [];
        while (offset < png.length) {
          const size = png.readUInt32BE(offset);
          if (png.toString("ascii", offset + 4, offset + 8) === "IDAT")
            chunks.push(png.subarray(offset + 8, offset + 8 + size));
          offset += size + 12;
        }
        const pixels = inflateSync(Buffer.concat(chunks));
        const names: Record<string, string> = {
          "255,0,0": "red",
          "0,180,0": "green",
          "0,0,255": "blue",
          "255,255,0": "yellow",
          "0,0,0": "black",
          "255,255,255": "white",
        };
        answer = Array.from(
          { length: 6 },
          (_, i) =>
            names[[...pixels.subarray(1 + i * 180, 4 + i * 180)].join(",")],
        ).join(",");
        assert(
          !JSON.stringify(content.at(-1)).includes(answer),
          "answer must only be in image pixels",
        );
      }
      return new Response(
        JSON.stringify(
          provider === "anthropic"
            ? { content: [{ type: "text", text: answer }] }
            : { choices: [{ message: { content: answer } }] },
        ),
      );
    }) as typeof fetch;
    const report = await probeCapabilities(
      {
        provider,
        endpoint: "https://example.com/v1",
        model: "fixture",
        token: "synthetic",
        prompt: "test",
      },
      transport,
    );
    assert.equal(report.text, "supported");
    assert.equal(report.image, "supported");
    assert.equal(report.tools, "supported");
    assert.equal(calls.length, provider === "anthropic" ? 3 : 4);
    assert.equal(
      report.structuredOutput,
      provider === "anthropic" ? "unknown" : "supported",
    );
    assert(Array.isArray(calls[1].messages[0].content));
  }
});
test("unsupported image payload and missing tool call do not report supported capability", async () => {
  const { probeCapabilities } = await import("../src/agent/model-client.js");
  let n = 0;
  const report = await probeCapabilities(
    {
      provider: "openai-compatible",
      endpoint: "https://example.com/v1",
      model: "text-only",
      token: "synthetic",
      prompt: "test",
    },
    (async () => {
      n++;
      return n === 2
        ? new Response("{}", { status: 400 })
        : new Response(
            JSON.stringify({ choices: [{ message: { content: "OK" } }] }),
          );
    }) as typeof fetch,
  );
  assert.equal(report.image, "unsupported");
  assert.equal(report.tools, "unsupported");
});

test("reasoning effort is sent only when explicitly selected on compatible requests", async () => {
  for (const effort of [
    undefined,
    "default",
    "low",
    "medium",
    "high",
    "xhigh",
  ] as const) {
    await testModel({ ...input, reasoningEffort: effort }, (async (
      _url,
      init,
    ) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(
        body.reasoning_effort,
        effort === "default" ? undefined : effort,
      );
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "OK" } }] }),
      );
    }) as typeof fetch);
  }
});

test("manual reference screenshots are serialized for both model providers in order", async () => {
  for (const provider of ["openai-compatible", "anthropic"] as const) {
    const fetcher: typeof fetch = async (_url, init) => {
      const content = JSON.parse(String(init?.body)).messages[0].content;
      assert.equal(content.length, 3);
      assert.equal(
        provider === "anthropic"
          ? content[0].source.data
          : content[0].image_url.url,
        "openai-compatible" === provider
          ? "data:image/png;base64,first"
          : "first",
      );
      assert.equal(
        provider === "anthropic"
          ? content[1].source.data
          : content[1].image_url.url,
        "openai-compatible" === provider
          ? "data:image/png;base64,second"
          : "second",
      );
      return provider === "anthropic"
        ? sse(['data: {"type":"message_stop"}\n\n'])
        : sse(["data: [DONE]\n\n"]);
    };
    for await (const _ of streamModel(
      {
        ...input,
        provider,
        images: [
          { mediaType: "image/png", base64: "first" },
          { mediaType: "image/png", base64: "second" },
        ],
      },
      fetcher,
    )) {
    }
  }
});

test("stalled SSE can be cancelled even when transport does not observe signal", async () => {
  const controller = new AbortController();
  const response = new Response(
    new ReadableStream({
      cancel() {
        return new Promise(() => {});
      },
    }),
  );
  const iterator = streamModel(
    { ...input, signal: controller.signal },
    transport(response),
  );
  const pending = iterator.next();
  await new Promise((r) => setTimeout(r, 10));
  controller.abort();
  await assert.rejects(pending, /已取消/);
});

test("stream generation has no application deadline after 120 seconds and emits actual work events", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const controller = new AbortController();
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const events: import("../src/contracts/models.js").ModelWorkEvent[] = [];
  const iterator = streamModel(
    { ...input, signal: controller.signal, onWork: (e) => events.push(e) },
    async (_url, init) => {
      assert(
        init?.signal && !init.signal.aborted,
        "request has cancellable idle protection",
      );
      return new Response(
        new ReadableStream({
          start(c) {
            stream = c;
          },
        }),
      );
    },
  );
  const pending = iterator.next();
  await Promise.resolve();
  await Promise.resolve();
  t.mock.timers.tick(121000);
  assert.equal(controller.signal.aborted, false);
  stream.enqueue(
    new TextEncoder().encode(
      'data: {"choices":[{"delta":{"content":"正文"}}]}\n\ndata: [DONE]\n\n',
    ),
  );
  assert.equal((await pending).value, "正文");
  assert.equal((await iterator.next()).done, true);
  assert.deepEqual(
    events.map((e) => e.type),
    ["start", "delta", "completed"],
  );
  assert.equal(events[0].text, input.prompt);
});
test("stream transport error is not labelled as model service offline", async () => {
  const response = new Response(
    new ReadableStream({
      start(c) {
        c.error(new Error("socket closed", { cause: { code: "ECONNRESET" } }));
      },
    }),
  );
  const events: import("../src/contracts/models.js").ModelWorkEvent[] = [];
  await assert.rejects(async () => {
    for await (const _ of streamModel(
      { ...input, onWork: (e) => events.push(e) },
      transport(response),
    )) {
    }
  }, /响应流异常终止.*ECONNRESET/);
  assert.equal(events.at(-1)?.type, "failed");
});

test("output budgets and provider truncation are logged as failure, never completion", async () => {
  for (const model of ["gpt-5", "fixture"]) {
    const events: any[] = [];
    await assert.rejects(async () => {
      for await (const _ of streamModel(
        { ...input, model, maxTokens: 321, onWork: (e) => events.push(e) },
        async (_url, init) => {
          const body = JSON.parse(String(init?.body));
          assert.equal(
            body[model === "gpt-5" ? "max_completion_tokens" : "max_tokens"],
            321,
          );
          return sse([
            'data: {"choices":[{"delta":{"content":"partial"},"finish_reason":"length"}]}\n\n',
            "data: [DONE]\n\n",
          ]);
        },
      )) {
      }
    }, /截断/);
    assert.equal(events.at(-1).type, "failed");
    assert.equal(events.at(-1).stopReason, "length");
    assert(!events.some((e) => e.type === "completed"));
  }
});
test("an idle stream terminates and records a recoverable failure", async () => {
  const events: any[] = [];
  await assert.rejects(async () => {
    for await (const _ of streamModel(
      { ...input, idleTimeoutMs: 20, onWork: (e) => events.push(e) },
      async () => new Response(new ReadableStream({ start() {} })),
    )) {
    }
  }, /长时间无更新/);
  assert.equal(events.at(-1).type, "failed");
});
test("accepting an image without recognizing its contents remains unknown", async () => {
  const { probeCapabilities } = await import("../src/agent/model-client.js");
  const report = await probeCapabilities(
    input,
    async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: "OK" } }] }),
      ),
  );
  assert.equal(report.image, "unknown");
  assert.equal(report.imageProbeVersion, 2);
});
