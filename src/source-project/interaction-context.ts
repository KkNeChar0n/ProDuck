import { parse } from "@vue/compiler-sfc";
import { syntax, walk } from "./source-syntax.js";
/** Preserve complete interaction handlers even when a large template consumes the excerpt budget. */
export function interactionContext(code: string): string {
  try {
    const descriptor = parse(code).descriptor;
    const names = new Set(
      [
        ...code.matchAll(
          /(?:@(?:click|submit|change)|v-on:(?:click|submit|change))(?:\.[\w]+)*\s*=\s*["']\s*([\w$]+)/g,
        ),
      ].map((m) => m[1]),
    );
    const snippets: string[] = [];
    for (const block of [descriptor.script, descriptor.scriptSetup])
      if (block)
        walk(syntax(block.content), (node) => {
          if (
            (node.type === "FunctionDeclaration" && names.has(node.id?.name)) ||
            (node.type === "VariableDeclarator" &&
              names.has(node.id?.name) &&
              ["ArrowFunctionExpression", "FunctionExpression"].includes(
                node.init?.type,
              ))
          )
            snippets.push(block.content.slice(node.start, node.end));
        });
    return snippets.join("\n");
  } catch {
    return "";
  }
}
