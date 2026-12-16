import type { PythonRun } from "./skills.js";
import type { YunxiaoSync } from "./yunxiao.js";
import type {
  RemoteDocumentSnapshot,
  DocumentChangeReview,
  DocumentMergePlan,
} from "./document-review.js";
import type { PublicationReview, PublicationRun } from "./publication.js";
import type {
  Platform,
  PlatformInput,
  PlatformProfile,
  ConnectionTest,
} from "./platforms.js";
import type { ImportedSkill } from "./skills.js";
import type { AgentRun } from "./agent.js";
import type { DocumentDraft, PrototypeState } from "./documents.js";
import type { PageMemory } from "./workbench.js";
import type {
  PrototypeCheck,
  PrototypeCheckKey,
  PrototypeDetails,
  RestoreResult,
  PrototypeTask,
  ElementSelection,
  PrototypeComparison,
  Capture,
  PrototypeVersion,
  SurfaceBounds,
  GenerationProgress,
} from "./workbench.js";
import type { SourceDocument } from "./sources.js";
import type {
  ModelInput,
  ModelProfile,
  ModelDelta,
  CapabilityReport,
} from "./models.js";
import type { WorkspaceState, ProjectConnection } from "./projects.js";
export interface DesktopInfo {
  name: string;
  version: string;
  platform: string;
}
/** Execution APIs (workbench/documents/agent/publication/reviews/sync/Python)
 * take a fixed product release ID. Configuration APIs resolve its owning project;
 * projects.select/create and releases.create always take the real project ID.
 * Legacy DTO projectId fields carry this execution scope for migrated receipts.
 */
export interface DesktopBridge {
  clarifications: import("./clarification.js").ClarificationBridge;
  talk: import("./talk.js").TalkBridge;
  versionWorkflow: import("./version-workflow.js").VersionWorkflowBridge;
  sourceProject: import("./source-project.js").SourceProjectBridge;
  releases: {
    delete(id: string): Promise<boolean>;
    create(projectId: string, name: string): Promise<WorkspaceState>;
    select(projectId: string, releaseId: string): Promise<WorkspaceState>;
    update(
      id: string,
      name: string,
      url: string,
    ): Promise<import("./projects.js").ProductRelease>;
    copyPrototype(
      target: string,
      source: string,
      artifactId: string,
    ): Promise<PrototypeVersion>;
  };
  yunxiaoSync: {
    list(id: string): Promise<YunxiaoSync[]>;
    prepare(
      id: string,
      publicationId: string,
      itemId: string,
    ): Promise<YunxiaoSync>;
    execute(
      id: string,
      syncId: string,
      digest: string,
    ): Promise<YunxiaoSync | null>;
  };
  documentReviews: {
    saved(
      id: string,
      runId: string,
    ): Promise<{
      snapshot: RemoteDocumentSnapshot | null;
      review: DocumentChangeReview | null;
    }>;
    preflight(
      id: string,
      reviewId: string,
      digest: string,
    ): Promise<DocumentMergePlan>;
    fetch(id: string, runId: string): Promise<RemoteDocumentSnapshot>;
    prepare(
      id: string,
      snapshotId: string,
      sectionId: string,
      after: string,
    ): Promise<DocumentChangeReview>;
    approve(
      id: string,
      reviewId: string,
      digest: string,
    ): Promise<DocumentChangeReview>;
  };
  publication: {
    runs(id: string): Promise<PublicationRun[]>;
    publish(
      id: string,
      reviewId: string,
      digest: string,
      title: string,
    ): Promise<PublicationRun | null>;
    list(id: string): Promise<PublicationReview[]>;
    prepare(id: string, draftId: string): Promise<PublicationReview>;
    approve(
      id: string,
      reviewId: string,
      digest: string,
    ): Promise<PublicationReview>;
    reveal(id: string, reviewId: string): Promise<void>;
  };
  platforms: {
    profile(id: string, provider: Platform): Promise<PlatformProfile | null>;
    save(id: string, input: PlatformInput): Promise<PlatformProfile>;
    test(id: string, provider: Platform): Promise<ConnectionTest>;
  };
  skills: {
    cancelPython(id: string): Promise<void>;
    runPython(
      id: string,
      skillId: string,
      fingerprint: string,
      input: string,
    ): Promise<PythonRun | null>;
    revealPython(id: string, runId: string): Promise<void>;
    list(id: string): Promise<ImportedSkill[]>;
    import(id: string): Promise<ImportedSkill | null>;
  };
  agent: {
    start(
      id: string,
      goal: string,
      budget: number,
      skillId?: string,
    ): Promise<AgentRun>;
    list(id: string): Promise<AgentRun[]>;
    cancel(id: string): Promise<void>;
    approve(
      id: string,
      runId: string,
      stepId: string,
      value: boolean,
    ): Promise<void>;
    resume(id: string, runId: string): Promise<AgentRun>;
    resolve(
      id: string,
      runId: string,
      stepId: string,
      note: string,
    ): Promise<AgentRun>;
    onEvent(callback: (run: AgentRun) => void): () => void;
  };
  getInfo(): Promise<DesktopInfo>;
  workbench: {
    checks(id: string, versionId: string): Promise<PrototypeCheck[]>;
    recordCheck(
      id: string,
      versionId: string,
      key: PrototypeCheckKey,
      result: "passed" | "failed",
      note: string,
    ): Promise<PrototypeCheck[]>;
    hide(): Promise<void>;
    tasks(id: string): Promise<PrototypeTask[]>;
    retry(id: string, runId: string): Promise<PrototypeVersion>;
    compare(
      id: string,
      before: string,
      after: string,
    ): Promise<PrototypeComparison>;
    selectionMode(id: string, enabled: boolean): Promise<void>;
    selection(id: string): Promise<ElementSelection | null>;
    takeSelections(id: string, versionId: string): Promise<ElementSelection[]>;
    versions(id: string): Promise<PrototypeVersion[]>;
    generate(
      id: string,
      captureId: string,
      change?: string,
      baselineId?: string,
      elementId?: string,
      batch?: import("./workbench.js").ElementPromptBatch,
      images?: import("./prompt-images.js").PromptImage[],
    ): Promise<PrototypeVersion>;
    cancel(id: string): Promise<void>;
    runtimeIssue(id: string, versionId: string): Promise<string | null>;
    loadPrototype(
      id: string,
      versionId: string,
      route?: string,
    ): Promise<RestoreResult | null>;
    details(id: string, versionId: string): Promise<PrototypeDetails | null>;
    showPrototype(
      id: string,
      bounds: SurfaceBounds,
      camera?: import("./workbench.js").CanvasCamera,
    ): Promise<void>;
    onRoute(callback: (route: string) => void): () => void;
    onCanvasGesture(
      callback: (gesture: import("./workbench.js").CanvasGesture) => void,
    ): () => void;
    approve(
      id: string,
      versionId: string,
      options?: { manual?: boolean },
    ): Promise<PrototypeVersion>;
    restore(id: string, versionId: string): Promise<PrototypeVersion>;
    onProgress(callback: (event: GenerationProgress) => void): () => void;
  };
  documents: {
    images(
      id: string,
      draftId: string,
    ): Promise<{ label: string; dataUrl: string }[]>;
    states(id: string): Promise<PrototypeState[]>;
    saveState(
      id: string,
      versionId: string,
      label: string,
    ): Promise<PrototypeState>;
    list(id: string): Promise<DocumentDraft[]>;
    generate(
      id: string,
      versionId: string,
      stateIds: string[],
      goal: string,
    ): Promise<DocumentDraft>;
    export(id: string, draftId: string): Promise<boolean>;
    cancel(id: string): Promise<void>;
  };
  models: {
    workLog(id: string): Promise<import("./models.js").ModelWorkSummary[]>;
    workRecord(
      id: string,
      recordId: string,
    ): Promise<import("./models.js").ModelWorkRecord>;
    catalog(
      projectId: string,
      input: import("./models.js").ModelCatalogInput,
    ): Promise<string[]>;
    capabilities(id: string): Promise<CapabilityReport | null>;
    probe(id: string): Promise<CapabilityReport>;
    profile(projectId: string): Promise<ModelProfile | null>;
    save(projectId: string, input: ModelInput): Promise<ModelProfile>;
    test(projectId: string): Promise<void>;
    stream(
      projectId: string,
      requestId: string,
      prompt: string,
      images?: import("./prompt-images.js").PromptImage[],
    ): Promise<void>;
    cancel(projectId: string): Promise<void>;
    onDelta(callback: (delta: ModelDelta) => void): () => void;
  };
  projects: {
    delete(id: string): Promise<boolean>;
    sources(id: string): Promise<SourceDocument[]>;
    importSource(id: string): Promise<SourceDocument | null>;
    state(): Promise<WorkspaceState>;
    create(name: string): Promise<WorkspaceState | null>;
    select(id: string): Promise<WorkspaceState>;
    connections(id: string): Promise<ProjectConnection[]>;
    saveConnection(
      id: string,
      input: ProjectConnection,
    ): Promise<ProjectConnection[]>;
    memory(id: string): Promise<string>;
    pageMemory(id: string, query: string): Promise<PageMemory[]>;
    confirmMemory(id: string, captureId: string): Promise<PageMemory[]>;
    reveal(id: string): Promise<void>;
  };
}
