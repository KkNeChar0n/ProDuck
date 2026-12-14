export interface PageKnowledge {
  pageId: string;
  markdown: string;
  presentation: string;
  sourceHashes: Record<string, string>;
  referenceAt?: string;
}
export interface ModuleKnowledge {
  id: string;
  title: string;
  pageIds: string[];
  status: "pending" | "review" | "approved";
  summary: string;
  pages: Record<string, PageKnowledge>;
  approvedAt?: string;
}
export interface ProductKnowledge {
  snapshotId: string;
  modules: ModuleKnowledge[];
}
export interface ModuleApproval {
  summary: string;
  pages: { pageId: string; markdown: string }[];
}
