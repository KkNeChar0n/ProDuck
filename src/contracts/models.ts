export type ReasoningEffort =
  "default" | "none" | "minimal" | "low" | "medium" | "high" | "xhigh";
export type ModelCatalogInput = {
  provider: ModelProvider;
  endpoint: string;
  token?: string;
};
export type ModelProvider = "openai-compatible" | "anthropic";
export interface ModelProfile {
  provider: ModelProvider;
  endpoint: string;
  model: string;
  reasoningEffort?: ReasoningEffort;
  hasCredential: boolean;
}
export interface ModelInput {
  provider: ModelProvider;
  endpoint: string;
  model: string;
  reasoningEffort?: ReasoningEffort;
  token?: string;
}
export interface ModelDelta {
  projectId: string;
  requestId: string;
  text: string;
}

export type ModelCapability = "text" | "image" | "tools";
export interface CapabilityReport {
  imageProbeVersion?: number;
  structuredOutput?: "supported" | "unsupported" | "unknown";
  checkedAt: string;
  text: "supported" | "unsupported" | "unknown";
  image: "supported" | "unsupported" | "unknown";
  tools: "supported" | "unsupported" | "unknown";
  notes: string[];
}

export interface ModelWorkEvent {
  id: string;
  type: "start" | "delta" | "output" | "completed" | "failed" | "cancelled";
  text?: string;
  characters?: number;
  model?: string;
  imageCount?: number;
  evidence?: RequestEvidence;
  stopReason?: string;
}
export interface ModelWorkRecord {
  id: string;
  stage: string;
  model: string;
  imageCount: number;
  startedAt: string;
  updatedAt: string;
  status:
    | "waiting"
    | "streaming"
    | "completed"
    | "failed"
    | "cancelled"
    | "interrupted";
  input: string;
  output: string;
  inputTruncated: boolean;
  outputTruncated: boolean;
  characters: number;
  error?: string;
  evidence?: RequestEvidence;
  stopReason?: string;
}
export type ModelWorkSummary = Omit<ModelWorkRecord, "input" | "output">;

export interface RequestEvidence {
  pageId?: string;
  candidateId?: string;
  phase?: string;
  target?: string;
  observationId?: string;
  screenshotStored?: boolean;
  imageCapability?: "supported" | "unsupported" | "unknown";
  imageReason?: string;
}
