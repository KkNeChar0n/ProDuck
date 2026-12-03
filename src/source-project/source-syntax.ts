import { babelParse } from "@vue/compiler-sfc";
export function syntax(code: string) {
  return babelParse(code, {
    sourceType: "module",
    plugins: ["typescript", "jsx"],
    allowAwaitOutsideFunction: true,
  });
}
export function walk(
  node: any,
  visit: (node: any, parent?: any) => boolean | void,
  parent?: any,
) {
  if (!node || typeof node !== "object") return;
  if (typeof node.type === "string" && visit(node, parent) === false) return;
  for (const [key, value] of Object.entries(node)) {
    if (
      [
        "loc",
        "comments",
        "tokens",
        "leadingComments",
        "trailingComments",
        "innerComments",
      ].includes(key)
    )
      continue;
    if (Array.isArray(value)) for (const item of value) walk(item, visit, node);
    else if (value && typeof value === "object") walk(value, visit, node);
  }
}
export function edits(
  code: string,
  replacements: { start: number; end: number; text: string }[],
) {
  let boundary = code.length + 1;
  for (const item of replacements.sort((a, b) => b.start - a.start)) {
    if (item.end > boundary) continue;
    code = code.slice(0, item.start) + item.text + code.slice(item.end);
    boundary = item.start;
  }
  return code;
}
