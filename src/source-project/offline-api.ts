/** Serialized into the preview. Keep this function self-contained and network-free. */
export function createOfflineApi(
  responses: { url: string; method?: string; data: unknown }[],
) {
  let sequence = 0;
  const path = (url: string) => {
    try {
      return (
        new URL(url, "https://produck-preview.invalid").pathname.replace(
          /\/$/,
          "",
        ) || "/"
      );
    } catch {
      return url.split("?")[0];
    }
  };
  const codes = responses
    .map((item) => (item.data as { code?: unknown })?.code)
    .filter(
      (code) =>
        code === 0 ||
        code === 200 ||
        code === "0" ||
        code === "200" ||
        code === "00000",
    );
  const code =
    codes.sort(
      (a, b) =>
        codes.filter((x) => x === b).length -
        codes.filter((x) => x === a).length,
    )[0] ?? 200;
  return (url: string, method = "get", input?: unknown) => {
    const verb = method.toLowerCase();
    const match = responses.find(
      (item) =>
        path(item.url) === path(url) &&
        (!item.method || item.method.toLowerCase() === verb),
    );
    if (match)
      return { data: JSON.parse(JSON.stringify(match.data)), fallback: false };
    let body = input;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        body = Object.fromEntries(new URLSearchParams(body as string));
      }
    }
    const payload =
      body && typeof body === "object" && !Array.isArray(body)
        ? { ...body }
        : {};
    const read = verb === "get" || verb === "head";
    const data = read ? [] : { id: `preview-${++sequence}`, ...payload };
    return {
      data: {
        ...(read ? { rows: [], list: [], records: [], total: 0 } : data),
        code,
        success: true,
        msg: "本地模拟成功",
        message: "本地模拟成功",
        data,
      },
      fallback: true,
    };
  };
}
