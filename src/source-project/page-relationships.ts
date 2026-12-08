import { parse as parseVue } from "@vue/compiler-sfc";
import { posix } from "node:path";
import { syntax, walk } from "./source-syntax.js";
import type { SourcePage } from "../contracts/source-project.js";
export const relationshipVersion = 1;
import { pageGroups } from "../contracts/page-groups.js";
const prop = (n: any, key: string) =>
  n?.properties?.find((p: any) => (p.key?.name ?? p.key?.value) === key)?.value;
const str = (n: any): string | undefined =>
  n?.type === "StringLiteral" ? n.value : undefined;
export function organizePages(
  pages: SourcePage[],
  files: { path: string }[],
  read: (file: string) => string,
) {
  const symbols = new Map<string, string>();
  const resolve = (from: string, value: string) =>
    value.startsWith("@/")
      ? "src/" + value.slice(2)
      : posix.normalize(posix.join(posix.dirname(from), value));
  for (const f of files.filter(
    (f) => /(?:router|routes)/i.test(f.path) && /\.[jt]s$/.test(f.path),
  )) {
    try {
      const ast = syntax(read(f.path));
      walk(ast, (n) => {
        if (n.type === "ImportDeclaration" && str(n.source)?.endsWith(".vue")) {
          for (const s of n.specifiers)
            symbols.set(s.local.name, resolve(f.path, n.source.value));
        }
        if (n.type === "VariableDeclarator" && n.id?.type === "Identifier")
          walk(n.init, (child) => {
            if (
              child.type === "CallExpression" &&
              child.callee?.type === "Import" &&
              str(child.arguments[0])?.endsWith(".vue")
            )
              symbols.set(n.id.name, resolve(f.path, child.arguments[0].value));
          });
      });
      const route = (n: any, parent = "") => {
        const path = str(prop(n, "path"));
        if (path === undefined) return;
        const full = path.startsWith("/")
          ? path
          : posix.join(parent || "/", path);
        const component = prop(n, "component");
        let file = symbols.get(component?.name);
        if (!file && component)
          walk(component, (child) => {
            if (
              child.type === "CallExpression" &&
              child.callee?.type === "Import" &&
              str(child.arguments[0])
            )
              file = resolve(f.path, child.arguments[0].value);
          });
        const p = pages.find((p) => p.file === file && p.kind !== "gate");
        if (p) {
          p.route = full;
          p.routeName = str(prop(n, "name"));
          p.routeEvidence = f.path;
          p.routeParent = parent || undefined;
        }
        for (const child of prop(n, "children")?.elements ?? [])
          route(child, full);
      };
      walk(ast, (n) => {
        if (
          n.type === "ObjectExpression" &&
          str(prop(n, "path")) !== undefined
        ) {
          route(n);
          return false;
        }
        // Dynamic menu registries explicitly map a route key to a page component.
        if (n.type === "ObjectProperty" && n.value?.type === "Identifier") {
          const p = pages.find(
            (p) =>
              p.file === symbols.get(n.value.name) &&
              !p.routeEvidence &&
              p.kind !== "gate",
          );
          const key = str(n.key);
          if (p && key) {
            p.route = "/" + key.replace(/^\//, "");
            p.routeName = key;
            p.routeEvidence = f.path;
          }
        }
      });
    } catch {
      /* Unsupported route syntax remains explicitly unresolved. */
    }
  }
  for (const p of pages) {
    const stem = posix.basename(p.file, ".vue");
    const match = stem.match(
      /^(.*?)(Mgmt|Management|List|Index|Create|Add|New|Edit|Update|Detail|Details)$/i,
    );
    const prefix = stem.match(/^(Create|Add|New|Edit|Update|Detail)([A-Z].*)$/);
    const token = (match?.[2] ?? prefix?.[1] ?? "").toLowerCase();
    const base = match?.[1] || prefix?.[2] || stem;
    p.role =
      p.kind === "gate"
        ? "拦截场景"
        : /mgmt|management|list|index/.test(token)
          ? "列表"
          : /create|add|new/.test(token)
            ? "新增"
            : /edit|update/.test(token)
              ? "编辑"
              : /detail/.test(token)
                ? "详情"
                : "其他";
    p.moduleId =
      p.kind === "gate"
        ? "gate:" + p.id
        : posix.dirname(p.file) + "/" + base.toLowerCase();
    p.relationshipEvidence =
      p.kind === "gate"
        ? "独立拦截场景"
        : match || prefix
          ? "相同目录与页面角色命名；请在理解审核时确认业务分组"
          : "独立页面，未推断跨模块归属";
    p.relatedPageIds = [];
    p.unresolvedRoutes = [];
    try {
      const vue = parseVue(read(p.file)).descriptor;
      for (const block of [vue.script, vue.scriptSetup])
        if (block)
          walk(syntax(block.content), (n) => {
            if (
              n.type !== "CallExpression" ||
              n.callee?.type !== "MemberExpression" ||
              !["push", "replace"].includes(n.callee.property?.name) ||
              !/router/i.test(n.callee.object?.name ?? "")
            )
              return;
            const arg = n.arguments[0],
              name = str(prop(arg, "name")),
              path = str(arg) ?? str(prop(arg, "path"));
            if (!name && !path) {
              p.unresolvedRoutes!.push("动态路由目标需确认");
              return;
            }
            const targets = pages.filter((other) =>
              name
                ? other.routeName === name
                : other.route === path?.split("?")[0],
            );
            if (targets.length === 1 && targets[0].id !== p.id)
              p.relatedPageIds!.push(targets[0].id);
            else if (targets.length !== 1)
              p.unresolvedRoutes!.push(name ?? path!);
          });
    } catch {
      p.unresolvedRoutes!.push("页面跳转无法静态解析");
    }
    p.relatedPageIds = [...new Set(p.relatedPageIds)];
  }
  const grouped = pageGroups(pages);
  for (const g of grouped) {
    const lead = g.pages.find((p) => p.role === "列表") ?? g.pages[0];
    const title =
      lead.title
        .replace(/^(新增|新建|创建|编辑|修改)/, "")
        .replace(/(列表|管理|详情)$/, "")
        .trim() || lead.title;
    for (const p of g.pages) {
      p.moduleTitle = title;
      p.parentPageId =
        p.id !== lead.id && lead.role === "列表" ? lead.id : undefined;
    }
  }
  return grouped.flatMap((g) => g.pages);
}
