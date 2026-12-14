import type { SourcePage } from "../contracts/source-project.js";
import type {
  ProductKnowledge,
  ModuleApproval,
  ModuleKnowledge,
} from "../contracts/product-knowledge.js";
export function knowledgeFramework(snapshot: {
  id: string;
  pages: SourcePage[];
}): ProductKnowledge {
  const modules: ModuleKnowledge[] = [];
  for (const page of snapshot.pages) {
    const id = page.moduleId || page.id;
    let module = modules.find((m) => m.id === id);
    if (!module) {
      module = {
        id,
        title: page.moduleTitle || page.title,
        pageIds: [],
        status: "pending",
        summary: "",
        pages: {},
      };
      modules.push(module);
    }
    module.pageIds.push(page.id);
  }
  return { snapshotId: snapshot.id, modules };
}
export function pendingModule(index: ProductKnowledge) {
  return index.modules.find((m) => m.status !== "approved");
}
export function approveKnowledge(
  index: ProductKnowledge,
  moduleId: string,
  input: ModuleApproval,
) {
  const module = pendingModule(index);
  if (!module || module.id !== moduleId || module.status !== "review")
    throw Error("请先完成并审核当前模块，不能跳过前面的模块");
  if (
    !input ||
    typeof input.summary !== "string" ||
    !input.summary.trim() ||
    input.summary.length > 1500 ||
    !Array.isArray(input.pages)
  )
    throw Error("请填写模块说明（最多1500字）和完整页面条目");
  if (
    input.pages.length !== module.pageIds.length ||
    new Set(input.pages.map((p) => p.pageId)).size !== module.pageIds.length
  )
    throw Error("页面条目不完整或重复");
  for (const pageId of module.pageIds) {
    const page = input.pages.find((p) => p.pageId === pageId);
    if (
      !module.pages[pageId] ||
      !page ||
      typeof page.markdown !== "string" ||
      !page.markdown.trim() ||
      page.markdown.length > 6000
    )
      throw Error("每页理解需填写1–6000字，不能省略页面");
  }
  module.summary = input.summary.trim();
  for (const p of input.pages)
    module.pages[p.pageId].markdown = p.markdown.trim();
  module.status = "approved";
  module.approvedAt = new Date().toISOString();
}
export function knowledgeMarkdown(
  index: ProductKnowledge,
  pages: SourcePage[],
) {
  return index.modules
    .filter((m) => m.status === "approved")
    .map(
      (m) =>
        `# ${m.title}\n${m.summary}\n${m.pageIds.map((id) => `## ${pages.find((p) => p.id === id)?.title || id}\n${m.pages[id]?.markdown || ""}`).join("\n\n")}`,
    )
    .join("\n\n");
}
/** Deterministic lookup: exact page, its module and at most two explicitly related pages. */
export function retrieveKnowledge(
  index: ProductKnowledge | undefined,
  snapshotId: string,
  page: SourcePage,
) {
  if (!index || index.snapshotId !== snapshotId) return null;
  const module = index.modules.find((m) => m.pageIds.includes(page.id));
  if (module?.status !== "approved" || !module.pages[page.id]) return null;
  const entry = module.pages[page.id];
  const related = (page.relatedPageIds ?? [])
    .filter((id) => id !== page.id)
    .slice(0, 2)
    .flatMap((id) => {
      const owner = index.modules.find(
        (m) => m.status === "approved" && m.pages[id],
      );
      return owner
        ? [
            `关联页 ${id} 摘要（最多800字）：${owner.pages[id].markdown.slice(0, 800)}`,
          ]
        : [];
    });
  return {
    entry,
    text: `已审核模块：${module.title}\n${module.summary}\n当前页知识条目（完整）：\n${entry.markdown}\n${related.join("\n")}`,
  };
}

export function reconcileKnowledge(
  index: ProductKnowledge,
  snapshot: { id: string; pages: SourcePage[] },
): ProductKnowledge {
  const next = knowledgeFramework(snapshot);
  if (index.snapshotId !== snapshot.id) return next;
  for (const module of next.modules) {
    const previous = index.modules.find((m) => m.id === module.id);
    if (!previous) continue;
    module.pages = Object.fromEntries(
      module.pageIds
        .filter((id) => previous.pages[id])
        .map((id) => [id, previous.pages[id]]),
    );
    module.summary = previous.summary;
    if (module.pageIds.every((id) => previous.pageIds.includes(id))) {
      module.status = previous.status;
      module.approvedAt = previous.approvedAt;
    }
  }
  return next;
}

/** Keep complete index records inside a character budget, prioritizing the target page. */
export function boundedRelations(
  rows: { id: string; [key: string]: unknown }[],
  targetId?: string,
  limit = 6000,
) {
  const ordered = [...rows].sort(
    (a, b) => Number(b.id === targetId) - Number(a.id === targetId),
  );
  const selected: Record<string, unknown>[] = [];
  for (const row of ordered) {
    const item = {
      id: row.id,
      title: row.title,
      file: row.id === targetId ? row.file : undefined,
      route: row.route,
      role: row.role,
      candidate: row.candidate,
      approved: row.approved,
      related:
        row.id === targetId && Array.isArray(row.related)
          ? row.related.slice(0, 8)
          : undefined,
      unresolved:
        row.id === targetId && Array.isArray(row.unresolved)
          ? row.unresolved.slice(0, 4)
          : undefined,
    };
    if (
      JSON.stringify({ pages: [...selected, item], omitted: rows.length })
        .length <= limit
    )
      selected.push(item);
  }
  return JSON.stringify({
    pages: selected,
    omitted: rows.length - selected.length,
  });
}
