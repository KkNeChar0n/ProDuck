export interface AgentCall {
  tool: string;
  args: Record<string, unknown>;
}
export type AgentDecision =
  | { done: string }
  | { call: AgentCall }
  | { clarification: { question: string; reason: string; options: string[] } };
export interface AgentStep {
  id: string;
  call: AgentCall;
  state: "waiting-user" | "running" | "succeeded" | "failed" | "interrupted";
  output?: string;
  approvalContext?: { label: string; fingerprint: string };
}
export interface AgentRun {
  skill?: { id: string; fingerprint: string; text: string };
  id: string;
  projectId: string;
  goal: string;
  budget: number;
  state:
    | "running"
    | "waiting-user"
    | "waiting-input"
    | "succeeded"
    | "failed"
    | "cancelled"
    | "interrupted";
  steps: AgentStep[];
  message: string;
  createdAt: string;
}
export interface ToolDescription {
  name: string;
  description: string;
  args: Record<string, "string">;
  required: string[];
  approval: boolean;
}
