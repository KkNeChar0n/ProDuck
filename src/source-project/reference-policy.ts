/** Query requests are allowed only during an explicit query action and with a narrow read schema. */
export function readableRequest(
  method: string,
  url: string,
  body: string | undefined,
  queryActive = false,
) {
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return true;
  if (method !== "POST" || !queryActive || !body || body.length > 12000)
    return false;
  const path = new URL(url).pathname;
  if (!/\/(?:query|search|list|page|detail|history)\/?$/i.test(path))
    return false;
  try {
    const value = JSON.parse(body);
    if (!value || Array.isArray(value) || typeof value !== "object")
      return false;
    return Object.entries(value).every(
      ([key, v]) =>
        /^(?:keyword|query|search|name|id|page|pageNum|pageSize|size|limit|offset|status|sort|order|from|to|startTime|endTime)$/i.test(
          key,
        ) && ["string", "number", "boolean"].includes(typeof v),
    );
  } catch {
    return false;
  }
}
