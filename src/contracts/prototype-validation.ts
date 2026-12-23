import type { PrototypeScenario } from "./prototype-scenarios.js";
export interface ValidationStep {
  label: string;
  status: "passed" | "failed" | "skipped";
  detail: string;
  context?: {
    scenario: string;
    step: number;
    expected: import("./prototype-scenarios.js").ScenarioStep;
    actual: string;
    route?: string;
    category: "runtime" | "selector" | "interaction" | "assertion";
  };
}
export interface PrototypeValidation {
  status: "passed" | "failed";
  runtimeVersion: string;
  checkedAt: string;
  steps: ValidationStep[];
  errors: string[];
  repairs: number;
  history?: { attempt: number; errors: string[] }[];
  coverage: string;
  scenarioCount?: number;
  interactionOutline?: string;
}
export type PrototypeValidator = (
  html: string,
  signal: AbortSignal,
  scenarios?: PrototypeScenario[],
) => Promise<PrototypeValidation>;
