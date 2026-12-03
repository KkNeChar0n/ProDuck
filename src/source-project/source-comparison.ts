import type { SourceSnapshot, SourcePage } from "./snapshot.js";
import type { PageImpact } from "../contracts/version-workflow.js";
export function changedSourceFiles(
  before: SourceSnapshot,
  after: SourceSnapshot,
): string[] {
  const old = new Map(before.files.map((f) => [f.path, f.hash])),
    next = new Map(after.files.map((f) => [f.path, f.hash]));
  return [...new Set([...old.keys(), ...next.keys()])]
    .filter((path) => old.get(path) !== next.get(path))
    .sort();
}
export function pageImpact(
  page: SourcePage,
  changed: string[],
  dependencies: string[],
  before?: SourcePage,
  approved = false,
): PageImpact {
  if (!before)
    return {
      ...page,
      pageId: page.id,
      status: "added",
      reason: "参考版本中不存在此页面",
    };
  const affected = changed.filter(
    (path) =>
      dependencies.includes(path) ||
      /^src\/(?:main|App)\./.test(path) ||
      /^public\//.test(path) ||
      /\.(?:css|scss|sass|less)$/.test(path) ||
      /routers?\/|routers?\.(?:ts|js|json)$/.test(path),
  );
  if (affected.length)
    return {
      ...page,
      pageId: page.id,
      status: "changed",
      reason: "受影响文件：" + affected.slice(0, 8).join("、"),
    };
  if (before.route !== page.route)
    return {
      ...page,
      pageId: page.id,
      status: "changed",
      reason: "页面路由发生变化",
    };
  if (!dependencies.length)
    return {
      ...page,
      pageId: page.id,
      status: "review",
      reason: "没有可靠的依赖记录，需要重新检查",
    };
  return {
    ...page,
    pageId: page.id,
    status: approved ? "reused" : "review",
    reason: approved
      ? "页面及已记录依赖未变化，继承已审核复刻"
      : "源码未变化，但参考页面尚未审核",
  };
}
