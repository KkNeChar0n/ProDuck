import type { ElementPromptBatch, PreviewState } from "./workbench.js";
export type ClarificationOperation =
  | {
      kind: "source";
      action: "understand" | "generate" | "edit" | "validate";
      snapshotId: string;
      fingerprint: string;
      pageId?: string;
      baselineId?: string;
      prompt?: string;
      images?: import("./prompt-images.js").PromptImage[];
      batch?: ElementPromptBatch;
      previewState?: PreviewState;
    }
  | { kind: "document"; versionId: string; stateIds: string[]; goal: string }
  | { kind: "agent"; runId: string };
export interface ClarificationQuestion {
  id: string;
  question: string;
  reason: string;
  options: { id: string; label: string }[];
  consolidate?: boolean;
}
export interface ClarificationRecord {
  id: string;
  releaseId: string;
  key: string;
  operation: ClarificationOperation;
  status:
    | "checking"
    | "pending"
    | "answered"
    | "ready"
    | "complete"
    | "failed"
    | "cancelled";
  question?: ClarificationQuestion;
  history: {
    question: string;
    answer: string;
    images?: import("./prompt-images.js").PromptImage[];
    at: string;
  }[];
  historyStart?: number;
  understanding?: string;
  error?: string;
  updatedAt: string;
}
export interface ClarificationBridge {
  list(id: string): Promise<ClarificationRecord[]>;
  answer(
    id: string,
    recordId: string,
    questionId: string,
    answer: {
      optionId?: string;
      text?: string;
      images?: import("./prompt-images.js").PromptImage[];
    },
  ): Promise<void>;
  retry(id: string, recordId: string): Promise<void>;
  cancel(id: string, recordId: string): Promise<void>;
}
