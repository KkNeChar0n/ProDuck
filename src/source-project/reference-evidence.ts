import { createHash, randomUUID } from "node:crypto";
import type { ReferenceObservation } from "./reference-agent.js";
export interface ReferenceTarget {
  key: string;
  goal: string;
  force?: boolean;
}
export interface ReferenceTransition {
  from: string;
  to: string;
  action: unknown;
  result: "changed" | "unchanged" | "not-ready";
  reason?: string;
  at: string;
}
export interface ReferenceTrace {
  id: string;
  target: ReferenceTarget;
  observations: ReferenceObservation[];
  transitions: ReferenceTransition[];
  completed: boolean;
}
export function observationIdentity(o: ReferenceObservation) {
  return createHash("sha256")
    .update(JSON.stringify([o.sample.url, o.sample.text, o.layout]))
    .digest("hex")
    .slice(0, 24);
}
export function identifyObservation(
  o: ReferenceObservation,
): ReferenceObservation {
  return {
    ...o,
    observationId: o.observationId ?? randomUUID(),
    observedAt: o.observedAt ?? new Date().toISOString(),
    signature: observationIdentity(o),
  };
}
/** Keep valid JSON and whole elements, explicitly report every dropped item. */
export function boundedLayout(raw: string, budget = 5000): string {
  let value: any;
  try {
    value = JSON.parse(raw);
  } catch {
    return JSON.stringify({
      elements: [],
      omitted: null,
      issue: "旧布局记录不完整，需要重新采集",
    });
  }
  if (!value || !Array.isArray(value.elements))
    return JSON.stringify({ elements: [], omitted: 0 });
  const result = {
    viewport: value.viewport,
    elements: [] as unknown[],
    omitted: Number(value.omitted || 0) + value.elements.length,
  };
  for (const el of value.elements) {
    if (
      JSON.stringify({ ...result, elements: [...result.elements, el] }).length >
      budget
    )
      continue;
    result.elements.push(el);
    result.omitted--;
  }
  return JSON.stringify(result);
}
export function referenceTarget(
  pageId: string,
  goal: string,
  force = false,
): ReferenceTarget {
  return {
    key: createHash("sha256")
      .update(pageId + ":" + goal)
      .digest("hex")
      .slice(0, 24),
    goal,
    force,
  };
}
