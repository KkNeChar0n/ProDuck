export interface SourcePage {
  id: string;
  file: string;
  title: string;
  description?: string;
  reviewHint?: string;
  route: string;
}
export interface SourceProjectState {
  snapshot: {
    id: string;
    name: string;
    root: string;
    pages: SourcePage[];
    warnings: string[];
    files: { path: string; hash: string; bytes: number }[];
  } | null;
  legacyMemory?: string;
  memory: string;
  approvedMemoryHash?: string;
  task?: {
    state: "running" | "failed" | "cancelled" | "succeeded";
    action: "understand" | "generate" | "edit";
    pageId?: string;
    baselineId?: string;
    prompt?: string;
    batch?: import("./workbench.js").ElementPromptBatch;
    message: string;
    characters: number;
    startedAt: string;
  };
  candidates: Record<string, string>;
}
export interface SourceProjectBridge {
  state(id: string): Promise<SourceProjectState>;
  import(id: string, path?: string): Promise<SourceProjectState | null>;
  understand(id: string): Promise<SourceProjectState>;
  approveMemory(id: string, markdown: string): Promise<SourceProjectState>;
  generate(id: string, pageId: string): Promise<SourceProjectState>;
  cancel(id: string): Promise<void>;
  retry(id: string): Promise<SourceProjectState>;
}
