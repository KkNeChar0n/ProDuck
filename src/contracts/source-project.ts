export interface SourcePage {
  id: string;
  file: string;
  title: string;
  description?: string;
  reviewHint?: string;
  route: string;
  routeName?: string;
  routeEvidence?: string;
  routeParent?: string;
  moduleId?: string;
  moduleTitle?: string;
  role?: "列表" | "新增" | "编辑" | "详情" | "其他" | "拦截场景";
  parentPageId?: string;
  relatedPageIds?: string[];
  unresolvedRoutes?: string[];
  relationshipEvidence?: string;
  kind?: "gate";
  gateProp?: string;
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
  browserReference?: { url: string; authorized: boolean };
  lastReferencePageId?: string;
  references?: Record<
    string,
    {
      url: string;
      title: string;
      capturedAt: string;
      observationId?: string;
      targetKey?: string;
    }
  >;
  knowledge?: import("./product-knowledge.js").ProductKnowledge;
  legacyMemory?: string;
  memory: string;
  approvedMemoryHash?: string;
  task?: {
    state: "running" | "waiting-input" | "failed" | "cancelled" | "succeeded";
    action: "understand" | "generate" | "edit" | "validate";
    pageId?: string;
    baselineId?: string;
    checkpointId?: string;
    rendering?: "source" | "independent";
    prompt?: string;
    images?: import("./prompt-images.js").PromptImage[];
    batch?: import("./workbench.js").ElementPromptBatch;
    previewState?: import("./workbench.js").PreviewState;
    retryBlocked?: string;
    reviewedVersionId?: string;
    message: string;
    characters: number;
    startedAt: string;
  };
  candidates: Record<string, string>;
  archivedPrototypeIds?: string[];
  deletedPageIds?: string[];
  deletedPages?: SourcePage[];
}
export interface ReferenceStates {
  target: { key: string; goal: string };
  completed: boolean;
  states: { id: string; label: string; url: string; at: string }[];
  transitions: { from: string; to: string; action: unknown; result: string }[];
}
export interface SourceProjectBridge {
  referenceStates(id: string, pageId: string): Promise<ReferenceStates | null>;
  referenceObservation(
    id: string,
    pageId: string,
    observationId: string,
  ): Promise<{
    id: string;
    text: string;
    url: string;
    screenshot: string;
    at: string;
  }>;
  state(id: string): Promise<SourceProjectState>;
  openReference(id: string, url: string): Promise<void>;
  authorizeReference(
    id: string,
    authorized: boolean,
  ): Promise<SourceProjectState>;
  captureReference(
    id: string,
    pageId?: string,
    navigate?: boolean,
  ): Promise<SourceProjectState>;
  deletePage(id: string, pageId: string): Promise<boolean>;
  restartDrawing(id: string): Promise<boolean>;
  import(id: string, path?: string): Promise<SourceProjectState | null>;
  understand(id: string): Promise<SourceProjectState>;
  prepareKnowledge(id: string): Promise<SourceProjectState>;
  approveModule(
    id: string,
    moduleId: string,
    input: import("./product-knowledge.js").ModuleApproval,
  ): Promise<SourceProjectState>;
  approveMemory(id: string, markdown: string): Promise<SourceProjectState>;
  generate(
    id: string,
    pageId: string,
    redraw?: boolean,
  ): Promise<SourceProjectState>;
  validate(id: string, versionId: string): Promise<SourceProjectState>;
  cancel(id: string): Promise<void>;
  retry(id: string): Promise<SourceProjectState>;
}
