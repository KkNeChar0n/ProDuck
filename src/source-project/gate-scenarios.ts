import { parse } from "@vue/compiler-sfc";
import { createHash } from "node:crypto";
import { posix } from "node:path";
import { syntax, walk, edits } from "./source-syntax.js";
import type { SourceSnapshot, SourcePage } from "./snapshot.js";
export interface GateScenario {
  file: string;
  tag: string;
  title: string;
  prop: string;
  binding: string;
  triggers: string[];
}
const gateMeaning =
  /(?:实名|身份认证|登录验证|登录认证|权限验证|强制.{0,8}认证|先.{0,8}(?:认证|登录|授权)|real.?name|identity.?verif|auth.?gate|login.?modal|consent.?gate)/i;
const nameOf = (n: any): string =>
  n?.type === "Identifier"
    ? n.name
    : n?.type === "MemberExpression"
      ? nameOf(n.property)
      : "";
export function discoverGates(
  snapshot: SourceSnapshot,
  read: (file: string) => string,
): GateScenario[] {
  if (!snapshot.layout) return [];
  const layout = read(snapshot.layout),
    descriptor = parse(layout).descriptor;
  const script = [descriptor.script?.content, descriptor.scriptSetup?.content]
    .filter(Boolean)
    .join("\n");
  const gates: GateScenario[] = [];
  walk(syntax(script), (node) => {
    if (
      node.type !== "ImportDeclaration" ||
      !String(node.source.value).endsWith(".vue")
    )
      return;
    const value = node.source.value as string;
    const file = value.startsWith("@/")
      ? "src/" + value.slice(2)
      : posix.normalize(posix.join(posix.dirname(snapshot.layout!), value));
    if (!snapshot.files.some((f) => f.path === file)) return;
    const tag = node.specifiers.find(
      (s: any) => s.type === "ImportDefaultSpecifier",
    )?.local.name;
    if (!tag) return;
    const source = read(file),
      template = parse(source).descriptor.template?.content ?? "";
    if (!gateMeaning.test(tag + " " + template.slice(0, 4000))) return;
    const usage = descriptor.template?.content.match(
      new RegExp("<" + tag + "\\b([^>]*)(?:/?>)"),
    );
    const model = usage?.[1].match(
      /v-model(?::([\w-]+))?\s*=\s*['"]([^'"]+)['"]/,
    );
    if (!model) return;
    const title =
      template
        .match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i)?.[1]
        .replace(/<[^>]+>/g, "")
        .trim() || tag;
    gates.push({
      file,
      tag,
      title: title.slice(0, 70),
      prop: model[1] ?? "modelValue",
      binding: model[2],
      triggers: [],
    });
  });
  for (const f of snapshot.files.filter(
    (f) => /\.[jt]s$/.test(f.path) && /stores?\//.test(f.path),
  )) {
    let ast;
    try {
      ast = syntax(read(f.path));
    } catch {
      continue;
    }
    walk(ast, (node) => {
      if (
        !["FunctionDeclaration", "VariableDeclarator", "ObjectMethod"].includes(
          node.type,
        )
      )
        return;
      const body = node.body ?? node.init?.body;
      const name = node.id?.name ?? node.key?.name;
      if (!name || !body) return;
      for (const gate of gates) {
        const field = gate.binding.split(".").at(-1);
        let opens = false;
        walk(body, (n) => {
          if (
            n.type === "AssignmentExpression" &&
            n.right?.value === true &&
            (nameOf(n.left) === field ||
              (nameOf(n.left) === "value" && nameOf(n.left.object) === field))
          )
            opens = true;
        });
        if (opens) gate.triggers.push(name);
      }
    });
  }
  return gates;
}
export function addGatePages(snapshot: SourceSnapshot, gates: GateScenario[]) {
  snapshot.gates = gates;
  for (const gate of gates) {
    const id =
      "gate-" +
      createHash("sha256").update(gate.file).digest("hex").slice(0, 16);
    if (snapshot.pages.some((p) => p.id === id)) continue;
    snapshot.pages.push({
      id,
      file: gate.file,
      title: gate.title + " · 独立拦截测试",
      route: "/__produck_gate/" + id,
      kind: "gate",
      gateProp: gate.prop,
      description: `单独测试${gate.title}的输入、校验与提交；普通业务页面使用已完成前置验证的演示状态。`,
      reviewHint: "检查空值、格式校验与有效输入提交，确认成功后可重新打开。",
    });
  }
}
export function removeGateMarkup(template: string, gates: GateScenario[]) {
  for (const gate of gates) {
    const tag = gate.tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    template = template.replace(
      new RegExp(
        "<" + tag + "\\b[^>]*(?:/>|>[\\s\\S]*?</" + tag + "\\s*>)",
        "g",
      ),
      "",
    );
  }
  return template;
}
export function removeGateImports(code: string, gates: GateScenario[]): string {
  const replacements: { start: number; end: number; text: string }[] = [];
  walk(syntax(code), (node) => {
    if (
      node.type === "ImportDeclaration" &&
      node.specifiers.length === 1 &&
      gates.some((g) => node.specifiers[0].local.name === g.tag)
    )
      replacements.push({ start: node.start, end: node.end, text: "" });
  });
  return edits(code, replacements);
}

export interface GateStateSeed {
  gate: string;
  store: string;
  path: string[];
  value: string | boolean;
}
/** Infer only direct negative state guards that open a discovered prerequisite dialog. */
export function gateStateSeeds(
  snapshot: SourceSnapshot,
  read: (file: string) => string,
  gates: GateScenario[],
): GateStateSeed[] {
  const result: GateStateSeed[] = [];
  if (!gates.length) return result;
  const member = (n: any): string[] | undefined => {
    if (n?.type === "Identifier") return [n.name];
    if (n?.type === "MemberExpression" && !n.computed) {
      const prefix = member(n.object);
      return prefix ? [...prefix, n.property.name] : undefined;
    }
  };
  for (const file of snapshot.files.filter((f) =>
    /\.(vue|js|ts)$/.test(f.path),
  )) {
    let ast: any;
    try {
      const text = read(file.path);
      const d = file.path.endsWith(".vue") ? parse(text).descriptor : undefined;
      ast = syntax(
        d
          ? [d.script?.content, d.scriptSetup?.content]
              .filter(Boolean)
              .join("\n")
          : text,
      );
    } catch {
      continue;
    }
    const imports = new Map<string, string>();
    walk(ast, (n) => {
      if (n.type !== "ImportDeclaration") return;
      const value = String(n.source.value);
      const base = value.startsWith("@/")
        ? "src/" + value.slice(2)
        : posix.normalize(posix.join(posix.dirname(file.path), value));
      const target = [
        base,
        base + ".js",
        base + ".ts",
        base + "/index.js",
        base + "/index.ts",
      ].find((p) => snapshot.files.some((f) => f.path === p));
      if (target)
        for (const item of n.specifiers) imports.set(item.local.name, target);
    });
    const stores = new Map<string, string>();
    walk(ast, (n) => {
      if (
        n.type !== "VariableDeclarator" ||
        n.id?.type !== "Identifier" ||
        n.init?.type !== "CallExpression"
      )
        return;
      const target = imports.get(n.init.callee?.name);
      if (!target) return;
      try {
        walk(syntax(read(target)), (d) => {
          if (
            d.type === "CallExpression" &&
            d.callee?.name === "defineStore" &&
            typeof d.arguments[0]?.value === "string"
          )
            stores.set(n.id.name, d.arguments[0].value);
        });
      } catch {}
    });
    walk(ast, (n) => {
      if (
        n.type !== "IfStatement" ||
        n.test?.type !== "UnaryExpression" ||
        n.test.operator !== "!"
      )
        return;
      const path = member(n.test.argument);
      if (!path || path.length < 2) return;
      const store = stores.get(path[0]);
      if (!store) return;
      const opened = new Set<string>();
      walk(n.consequent, (c) => {
        if (c.type === "CallExpression")
          for (const gate of gates)
            if (gate.triggers.includes(nameOf(c.callee))) opened.add(gate.file);
      });
      if (!opened.size) return;
      const key = path.at(-1)!;
      // A missing phone is a common explicit real-name predicate; never real identity data.
      if (
        !/phone|mobile|tel|verified|authenticated|^is[A-Z]|^has[A-Z]/.test(key)
      )
        return;
      const value = /phone|mobile|tel/i.test(key) ? "13800000000" : true;
      for (const gate of opened) {
        const seed = { gate, store, path: path.slice(1), value };
        if (
          !result.some(
            (s) =>
              s.gate === gate &&
              s.store === store &&
              s.path.join(".") === seed.path.join("."),
          )
        )
          result.push(seed);
      }
    });
  }
  return result;
}
