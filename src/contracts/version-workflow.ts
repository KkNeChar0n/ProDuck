import type { SourceMocks } from "../source-project/compiler.js";
export type WorkflowPhase = "understand" | "data" | "iterate";
export interface PageImpact {
  pageId: string;
  title: string;
  file: string;
  status: "added" | "changed" | "removed" | "reused" | "review";
  reason: string;
}
export interface RequirementNote {
  id: string;
  pageId: string;
  elementId?: string;
  stateLabel?: string;
  text: string;
}
export interface VersionWorkflowState {
  phase: WorkflowPhase;
  navigation?: import("./navigation.js").VersionNavigation;
  baseline?: {
    snapshotId: string;
    candidates: Record<string, string>;
    codeHashes: Record<string, string>;
    createdAt: string;
  };
  comparison?: {
    referenceId: string;
    changedFiles: string[];
    pages: PageImpact[];
  };
  datasets: Record<string, SourceMocks>;
  notes: RequirementNote[];
  dataSkipped?: boolean;
  capture?: {
    status: "login" | "running" | "done" | "failed";
    url: string;
    message: string;
    pages?: number;
  };
  export?: {
    versionId: string;
    fingerprint: string;
    path: string;
    createdAt: string;
  };
}
export interface VersionWorkflowBridge {
  state(id: string): Promise<VersionWorkflowState>;
  collectNavigation(id: string): Promise<void>;
  mapNavigation(
    id: string,
    itemId: string,
    pageId: string | null,
  ): Promise<void>;
  confirmNavigation(id: string): Promise<void>;
  previewNavigation(id: string): Promise<{ versionId: string; path: string }>;
  references(
    id: string,
  ): Promise<{ id: string; name: string; pages: number }[]>;
  import(id: string, path?: string, referenceId?: string): Promise<void>;
  freeze(id: string): Promise<void>;
  beginIteration(id: string, skip: boolean): Promise<void>;
  dataset(id: string, pageId: string, json: string): Promise<void>;
  openDataBrowser(id: string, url: string): Promise<void>;
  collect(id: string, pageId: string): Promise<void>;
  cancelCollection(id: string): Promise<void>;
  saveNote(
    id: string,
    note: Omit<RequirementNote, "id"> & { id?: string },
  ): Promise<void>;
  removeNote(id: string, noteId: string): Promise<void>;
  compare(
    id: string,
    pageId: string,
  ): Promise<{
    beforeId: string;
    afterId: string;
    request: string;
    files: { path: string; before: string; after: string }[];
  }>;
  suggestNotes(id: string, draftId: string): Promise<number>;
  export(id: string): Promise<{ versionId: string; path: string }>;
}
