export interface ValidationStep {
  label: string;
  status: "passed" | "failed" | "skipped";
  detail: string;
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
}
export type PrototypeValidator = (
  html: string,
  signal: AbortSignal,
) => Promise<PrototypeValidation>;
