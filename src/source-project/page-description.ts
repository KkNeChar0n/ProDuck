import { parse } from "@vue/compiler-sfc";
import { parseFragment, type DefaultTreeAdapterMap } from "parse5";

/** Static, source-backed labels only: do not guess product semantics from filenames. */
export function describePage(source: string, fallbackTitle: string) {
  const template = parse(source).descriptor.template?.content ?? "";
  const root = parseFragment(template);
  type Node = DefaultTreeAdapterMap["node"];
  const headings: string[] = [],
    actions: string[] = [],
    hints: string[] = [];
  const text = (node: Node): string => {
    if ("value" in node) return node.value;
    if ("tagName" in node && ["script", "style", "svg"].includes(node.tagName))
      return "";
    return "childNodes" in node ? node.childNodes.map(text).join(" ") : "";
  };
  const visit = (node: Node) => {
    if ("tagName" in node) {
      const label = text(node).replace(/\s+/g, " ").trim();
      const staticLabel = label && !/[{}]/.test(label);
      const cls = node.attrs.find((a) => a.name === "class")?.value ?? "";
      if (
        staticLabel &&
        label.length <= 48 &&
        (/^h[12]$/.test(node.tagName) ||
          /(?:page-title|page-heading)/.test(cls))
      )
        headings.push(label);
      if (
        staticLabel &&
        label.length <= 24 &&
        (node.tagName === "button" || node.tagName.endsWith("-button"))
      )
        actions.push(label);
      if (
        staticLabel &&
        label.length <= 100 &&
        (node.tagName === "p" || /(?:page-description|page-subtitle)/.test(cls))
      )
        hints.push(label);
      if (node.tagName === "template" && "content" in node) visit(node.content);
    }
    if ("childNodes" in node) node.childNodes.forEach(visit);
  };
  visit(root);
  const title = headings[0] ?? fallbackTitle;
  const controls = [...new Set(actions)].slice(0, 4);
  const hint = hints.find((value) => value !== title);
  const description = hint
    ? `${title}：${hint}${/[。！？]$/.test(hint) ? "" : "。"}`
    : controls.length
      ? `${title}，提供${controls.map((value) => `「${value}」`).join("、")}等操作。`
      : headings.length
        ? `展示「${title}」页面，具体功能请结合页面内容确认。`
        : `源码页面「${title}」：未提取到明确的静态功能文案，请先查看页面确认用途。`;
  const reviewHint = controls.length
    ? `重点检查：${controls.slice(0, 3).join("、")}操作及对应反馈。`
    : "重点检查：主要内容是否完整、页面布局是否符合预期。";
  return { title, description, reviewHint };
}
