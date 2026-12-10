export interface DemoEntity {
  id: string;
  key: string;
  rows: Record<string, unknown>[];
}
export interface DemoHandler {
  url: string;
  method: string;
  entity: string;
  action: "list" | "get" | "create" | "update" | "delete";
  /** Record key in request body/query or a :parameter in url. */
  idField?: string;
  /** Optional nested object in body containing writable values. */
  inputPath?: string;
  filters?: { parameter: string; field: string; mode: "equals" | "contains" }[];
  pageField?: string;
  sizeField?: string;
  /** JSON response with exact $rows/$record/$total/$id leaves. */
  response: unknown;
}
export interface DemoData {
  version: 1;
  entities: DemoEntity[];
  handlers: DemoHandler[];
}
export type DemoStore = Map<
  string,
  { key: string; rows: Record<string, unknown>[] }
>;

/** Serialized into isolated pages and the export host. No external dependencies. */
export function createOfflineApi(
  responses: { url: string; method?: string; data: unknown }[],
  demo?: DemoData,
  store: DemoStore = new Map(),
) {
  const copy = <T>(v: T): T =>
    v === undefined ? v : JSON.parse(JSON.stringify(v));
  const safeKey = (key: string) =>
    !["__proto__", "prototype", "constructor"].includes(key);
  const path = (url: string) =>
    new URL(url, "https://produck-preview.invalid").pathname.replace(
      /\/$/,
      "",
    ) || "/";
  if (demo) {
    if (
      demo.version !== 1 ||
      !Array.isArray(demo.entities) ||
      !Array.isArray(demo.handlers) ||
      demo.entities.length > 100 ||
      demo.handlers.length > 300
    )
      throw new Error("无效本地数据配置");
    const names = new Set<string>();
    for (const entity of demo.entities) {
      if (
        !entity ||
        typeof entity.id !== "string" ||
        !entity.id ||
        names.has(entity.id) ||
        typeof entity.key !== "string" ||
        !entity.key ||
        !safeKey(entity.key) ||
        !Array.isArray(entity.rows) ||
        entity.rows.length > 2000
      )
        throw new Error("本地实体需要唯一名称、主键和种子数据");
      names.add(entity.id);
      const ids = new Set<string>();
      for (const row of entity.rows) {
        const id = row?.[entity.key];
        if (
          !row ||
          typeof row !== "object" ||
          Array.isArray(row) ||
          !["string", "number"].includes(typeof id) ||
          ids.has(String(id))
        )
          throw new Error("种子记录需要唯一主键");
        ids.add(String(id));
      }
      const existing = store.get(entity.id);
      if (existing && existing.key !== entity.key)
        throw new Error("关联页面实体主键冲突：" + entity.id);
      // Register once: switching pages must not reset or resurrect records.
      if (!existing)
        store.set(entity.id, { key: entity.key, rows: copy(entity.rows) });
    }
    const routes = new Set<string>();
    for (const h of demo.handlers) {
      if (
        !h ||
        typeof h.url !== "string" ||
        !h.url.startsWith("/") ||
        typeof h.method !== "string" ||
        !names.has(h.entity) ||
        !["list", "get", "create", "update", "delete"].includes(h.action) ||
        !("response" in h)
      )
        throw new Error("本地操作需要实体、方法、路径、动作和响应格式");
      const route = h.method.toLowerCase() + " " + h.url;
      if (routes.has(route)) throw new Error("重复本地操作：" + route);
      routes.add(route);
      if (
        h.filters &&
        (!Array.isArray(h.filters) ||
          h.filters.some(
            (f) =>
              !f ||
              typeof f.parameter !== "string" ||
              typeof f.field !== "string" ||
              !["equals", "contains"].includes(f.mode),
          ))
      )
        throw new Error("本地筛选配置无效");
      for (const field of [h.idField, h.inputPath, h.pageField, h.sizeField])
        if (
          field !== undefined &&
          (typeof field !== "string" ||
            field.split(".").some((k) => !safeKey(k)))
        )
          throw new Error("本地操作字段无效");
    }
  }
  const request = (url: string, method = "get", input?: unknown) => {
    const verb = method.toLowerCase();
    const pathname = path(url);
    let body = input;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        body = Object.fromEntries(new URLSearchParams(body as string));
      }
    }
    const params: Record<string, unknown> = Object.fromEntries(
      new URL(url, "https://produck-preview.invalid").searchParams,
    );
    if (body && typeof body === "object" && !Array.isArray(body))
      Object.assign(params, body);
    const matches = (demo?.handlers ?? [])
      .flatMap((h) => {
        if (h.method.toLowerCase() !== verb) return [];
        const parts = path(h.url).split("/"),
          actual = pathname.split("/");
        if (parts.length !== actual.length) return [];
        const routeParams: Record<string, string> = {};
        for (let i = 0; i < parts.length; i++) {
          if (parts[i].startsWith(":"))
            routeParams[parts[i].slice(1)] = decodeURIComponent(actual[i]);
          else if (parts[i] !== actual[i]) return [];
        }
        return [{ h, routeParams, exact: h.url === pathname }];
      })
      .sort((a, b) => Number(b.exact) - Number(a.exact));
    if (matches.length) {
      const { h, routeParams } = matches[0];
      Object.assign(params, routeParams);
      const entity = store.get(h.entity)!;
      const field = h.idField ?? entity.key;
      const id = params[field];
      let record: Record<string, unknown> | undefined;
      let rows = entity.rows;
      const index = rows.findIndex((r) => String(r[entity.key]) === String(id));
      const values = h.inputPath
        ? h.inputPath.split(".").reduce<any>((v, k) => v?.[k], body)
        : body;
      if (
        ["create", "update"].includes(h.action) &&
        (!values || typeof values !== "object" || Array.isArray(values))
      )
        throw new Error("本地保存缺少表单数据：" + pathname);
      if (h.action === "create") {
        // Stable within this session, never overwrites an existing record.
        const numeric =
          rows.length > 0 &&
          rows.every((r) => typeof r[entity.key] === "number");
        let key: unknown = (values as any)[entity.key];
        if (key === undefined || key === null || key === "")
          key = numeric
            ? Math.max(0, ...rows.map((r) => Number(r[entity.key]))) + 1
            : "demo-" + Math.random().toString(36).slice(2);
        if (rows.some((r) => String(r[entity.key]) === String(key)))
          throw new Error("记录主键重复");
        record = { ...copy(values as object), [entity.key]: key };
        rows.unshift(record);
      } else if (["get", "update", "delete"].includes(h.action)) {
        if (index < 0) throw new Error("本地记录不存在：" + String(id));
        record = rows[index];
        if (h.action === "update")
          record = rows[index] = {
            ...record,
            ...copy(values as object),
            [entity.key]: record[entity.key],
          };
        if (h.action === "delete") rows.splice(index, 1);
      }
      for (const f of h.filters ?? []) {
        const v = params[f.parameter];
        if (v !== undefined && v !== "")
          rows = rows.filter((r) =>
            f.mode === "contains"
              ? String(r[f.field] ?? "")
                  .toLowerCase()
                  .includes(String(v).toLowerCase())
              : String(r[f.field]) === String(v),
          );
      }
      const total = rows.length;
      if (h.sizeField) {
        const size = Math.max(
          1,
          Math.min(2000, Number(params[h.sizeField]) || 20),
        );
        const page = Math.max(1, Number(params[h.pageField ?? "page"]) || 1);
        rows = rows.slice((page - 1) * size, page * size);
      }
      const leaves: Record<string, unknown> = {
        $rows: rows,
        $record: record ?? null,
        $total: total,
        $id: record?.[entity.key] ?? null,
      };
      const render = (v: any): any =>
        typeof v === "string" && Object.hasOwn(leaves, v)
          ? copy(leaves[v])
          : Array.isArray(v)
            ? v.map(render)
            : v && typeof v === "object"
              ? Object.fromEntries(
                  Object.entries(v)
                    .filter(([k]) => safeKey(k))
                    .map(([k, value]) => [k, render(value)]),
                )
              : v;
      return { data: render(h.response), fallback: false };
    }
    const match = responses.find(
      (item) =>
        path(item.url) === pathname &&
        (!item.method || item.method.toLowerCase() === verb),
    );
    if (match) return { data: copy(match.data), fallback: false };
    throw new Error(
      `本地处理器缺失：${verb.toUpperCase()} ${pathname}。需要补充本地数据操作，不能返回模拟成功。`,
    );
  };
  return request;
}
