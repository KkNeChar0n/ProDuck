import type { SourcePage } from "./source-project.js";
const roles = ["列表", "新增", "编辑", "详情", "其他", "拦截场景"] as const;
export function pageGroups(pages: SourcePage[]) {
  const groups = new Map<
    string,
    { id: string; title: string; pages: SourcePage[] }
  >();
  for (const p of pages) {
    const id = p.moduleId ?? p.id;
    if (!groups.has(id))
      groups.set(id, { id, title: p.moduleTitle ?? p.title, pages: [] });
    groups.get(id)!.pages.push(p);
  }
  return [...groups.values()].map((g) => ({
    ...g,
    pages: g.pages.sort(
      (a, b) =>
        roles.indexOf(a.role ?? "其他") - roles.indexOf(b.role ?? "其他") ||
        a.file.localeCompare(b.file),
    ),
  }));
}

/** Presentation only: keep the source creation queue intact. */
export function reviewSections(pages: SourcePage[], approved: Set<string>) {
  return [false, true]
    .map((done) => ({
      approved: done,
      title: done ? "已通过" : "待处理",
      groups: pageGroups(pages.filter((p) => approved.has(p.id) === done)),
    }))
    .filter((section) => !section.approved || section.groups.length);
}
