import { posix } from "node:path";
import { syntax, walk, edits } from "./source-syntax.js";
function literal(node: any): any {
  if (
    ["StringLiteral", "BooleanLiteral", "NumericLiteral"].includes(node?.type)
  )
    return node.value;
  if (node?.type === "ArrayExpression") return node.elements.map(literal);
  if (node?.type === "ObjectExpression")
    return Object.fromEntries(
      node.properties.map((p: any) => {
        if (p.type !== "ObjectProperty" || p.computed)
          throw new Error("glob 选项必须是静态对象");
        return [p.key.name ?? p.key.value, literal(p.value)];
      }),
    );
  throw new Error("import.meta.glob 参数必须是静态字符串或字面量");
}
function matcher(pattern: string) {
  if (/[{}[\]]/.test(pattern))
    throw new Error("glob 暂不支持花括号或字符组，请用多个模式字符串");
  let regex = "^";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "*" && pattern[i + 1] === "*") {
      i++;
      if (pattern[i + 1] === "/") {
        i++;
        regex += "(?:.*/)?";
      } else regex += ".*";
    } else if (c === "*") regex += "[^/]*";
    else if (c === "?") regex += "[^/]";
    else regex += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(regex + "$");
}
export function expandGlobs(
  code: string,
  importer: string,
  files: string[],
): string {
  if (!code.includes("import.meta.glob")) return code;
  const replacements: { start: number; end: number; text: string }[] = [],
    imports: string[] = [];
  let serial = 0;
  walk(syntax(code), (node) => {
    if (
      node.type !== "CallExpression" ||
      node.callee?.type !== "MemberExpression" ||
      node.callee.object?.type !== "MetaProperty" ||
      node.callee.object.meta.name !== "import" ||
      node.callee.object.property.name !== "meta"
    )
      return;
    const method = node.callee.property.name;
    if (!["glob", "globEager"].includes(method)) return;
    const patterns = literal(node.arguments[0]),
      options = node.arguments[1] ? literal(node.arguments[1]) : {};
    if (
      node.arguments.length > 2 ||
      !options ||
      Array.isArray(options) ||
      typeof options !== "object"
    )
      throw new Error("不支持的 glob 参数");
    for (const key of Object.keys(options))
      if (!["eager", "import", "query", "as"].includes(key))
        throw new Error("不支持的 glob 选项：" + key);
    const query = options.query ?? (options.as ? "?" + options.as : "");
    if (!["", "?raw", "?url"].includes(query))
      throw new Error("glob query 目前支持 ?raw / ?url");
    if (options.eager !== undefined && typeof options.eager !== "boolean")
      throw new Error("glob eager 必须为布尔值");
    const selected = options.import ?? (query ? "default" : undefined);
    if (selected !== undefined && typeof selected !== "string")
      throw new Error("glob import 必须为字符串");
    const list = Array.isArray(patterns) ? patterns : [patterns];
    if (!list.length || list.some((p) => typeof p !== "string"))
      throw new Error("glob 模式必须为字符串");
    const rules = list.map((value: string) => {
      const negative = value.startsWith("!"),
        p = negative ? value.slice(1) : value;
      if (
        !p.startsWith("./") &&
        !p.startsWith("../") &&
        !p.startsWith("/") &&
        !p.startsWith("@/")
      )
        throw new Error("glob 路径必须是相对路径、/src 或 @/");
      const path = p.startsWith("@/")
        ? "src/" + p.slice(2)
        : p.startsWith("/")
          ? p.slice(1)
          : posix.normalize(posix.join(posix.dirname(importer), p));
      if (path.startsWith("../")) throw new Error("glob 不允许越出源码快照");
      return { negative, pattern: p, match: matcher(path) };
    });
    const entries: string[] = [];
    for (const file of files.sort()) {
      const positive = rules.find((r) => !r.negative && r.match.test(file));
      if (!positive || rules.some((r) => r.negative && r.match.test(file)))
        continue;
      let key = positive.pattern.startsWith("@/")
        ? "@/" + file.slice(4)
        : positive.pattern.startsWith("/")
          ? "/" + file
          : posix.relative(posix.dirname(importer), file);
      if (!key.startsWith(".") && !key.startsWith("/") && !key.startsWith("@/"))
        key = "./" + key;
      const target = query
        ? `produck-asset:${query.slice(1)}:${file}`
        : "/" + file;
      let expression: string;
      if (options.eager || method === "globEager") {
        const symbol = "__produckGlob" + serial++;
        imports.push(`import * as ${symbol} from ${JSON.stringify(target)};`);
        expression =
          symbol +
          (selected === undefined ? "" : `[${JSON.stringify(selected)}]`);
      } else
        expression = `()=>import(${JSON.stringify(target)})${selected === undefined ? "" : `.then(m=>m[${JSON.stringify(selected)}])`}`;
      entries.push(`${JSON.stringify(key)}:${expression}`);
    }
    replacements.push({
      start: node.start,
      end: node.end,
      text: "({" + entries.join(",") + "})",
    });
    return false;
  });
  return imports.join("\n") + "\n" + edits(code, replacements);
}
