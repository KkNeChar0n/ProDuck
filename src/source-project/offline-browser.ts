import type { createOfflineApi } from "./offline-api.js";
/** Serialized browser client; standalone previews use the same implementation as exports. */
export function installOfflineClient(
  local: ReturnType<typeof createOfflineApi>,
) {
  const w = window as any;
  let sequence = 0;
  const pending = new Map<
    number,
    {
      resolve: (v: unknown) => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  const issue = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    let marker = document.getElementById("produck-runtime-issue");
    if (!marker) {
      marker = document.createElement("meta");
      marker.id = "produck-runtime-issue";
      document.head.appendChild(marker);
    }
    marker.setAttribute("content", message);
    window.dispatchEvent(
      new CustomEvent("produck-runtime-note", { detail: message }),
    );
    return new Error(message);
  };
  window.addEventListener("message", (e) => {
    if (e.source !== parent || e.data?.type !== "produck-data-result") return;
    const item = pending.get(e.data.id);
    if (!item) return;
    clearTimeout(item.timer);
    pending.delete(e.data.id);
    if (e.data.error) item.reject(new Error(e.data.error));
    else item.resolve(e.data.value);
  });
  w.__produckOfflineRequest = async (
    url: string,
    method: string,
    body?: unknown,
  ) => {
    try {
      if (!w.__produckSharedData) return local(url, method, body).data;
      const id = ++sequence;
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error("本地数据通信未完成"));
        }, 10000);
        pending.set(id, { resolve, reject, timer });
        parent.postMessage(
          { type: "produck-data-request", id, url, method, body },
          "*",
        );
      });
    } catch (error) {
      throw issue(error);
    }
  };
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input, options = {}) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (/^(data:|blob:)/.test(url)) return nativeFetch(input, options);
    const body =
      options.body ??
      (input instanceof Request ? await input.clone().text() : undefined);
    const result = await w.__produckOfflineRequest(
      url,
      options.method ?? (input instanceof Request ? input.method : "get"),
      body,
    );
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
}
