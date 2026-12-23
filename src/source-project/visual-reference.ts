import { boundedLayout, type ReferenceTrace } from "./reference-evidence.js";
import type { PageFoundation } from "./page-foundation.js";
import { existsSync, readFileSync } from "node:fs";
import { atomicWrite, projectPath } from "../projects/storage.js";
import type { BrowserSample } from "../desktop/data-browser.js";
export interface VisualReference {
  pageId: string;
  url: string;
  title: string;
  capturedAt: string;
  text: string;
  layout: string;
  screenshot: string;
  foundation?: PageFoundation;
  observationId?: string;
  targetKey?: string;
}
export function saveVisualReference(
  workspace: string,
  pageId: string,
  sample: BrowserSample,
  layout: string,
  screenshot: string,
  foundation?: PageFoundation,
  trace?: ReferenceTrace,
): VisualReference {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(pageId)) throw Error("页面标识无效");
  if (!/^[A-Za-z0-9+/=]+$/.test(screenshot) || screenshot.length > 16000000)
    throw Error("截图无效或过大");
  const ref = {
    pageId,
    url: sample.url,
    title: sample.title,
    capturedAt: new Date().toISOString(),
    text: sample.text.slice(0, 14000),
    layout: boundedLayout(layout, 20000),
    screenshot,
    foundation,
    observationId: trace?.observations.at(-1)?.observationId,
    targetKey: trace?.target.key,
  };
  atomicWrite(
    projectPath(workspace, `source-project/references/${pageId}.json`),
    JSON.stringify(ref),
  );
  if (trace) saveReferenceTrace(workspace, pageId, trace);
  return ref;
}
export function readVisualReference(
  workspace: string,
  pageId: string,
): VisualReference | undefined {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(pageId)) throw Error("页面标识无效");
  const path = projectPath(
    workspace,
    `source-project/references/${pageId}.json`,
  );
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined;
}

/** Resolve observed navigation against known pages; never guess between ambiguous matches. */
export function matchReferencePage(
  pages: import("../contracts/source-project.js").SourcePage[],
  observedUrl: string,
) {
  const route = (value: string) => {
    const u = new URL(value, "https://prototype.invalid");
    const local = u.hash.startsWith("#/")
      ? new URL(u.hash.slice(1), u.origin)
      : u;
    local.searchParams.sort();
    return {
      path: local.pathname.replace(/\/$/, "") || "/",
      query: local.search,
    };
  };
  const observed = route(observedUrl);
  const candidates = pages.filter((p) => p.kind !== "gate");
  const exact = candidates.filter((p) => {
    const r = route(p.route);
    return r.path === observed.path && r.query === observed.query;
  });
  const samePath = exact.length
    ? exact
    : candidates.filter((p) => route(p.route).path === observed.path);
  const matches = samePath.length
    ? samePath
    : candidates.filter((p) => {
        const parts = route(p.route).path.split("/"),
          actual = observed.path.split("/");
        return (
          parts.length === actual.length &&
          parts.every((part, i) =>
            /^:[A-Za-z_]\w*$/.test(part) ? !!actual[i] : part === actual[i],
          )
        );
      });
  if (matches.length > 1)
    throw new Error(
      "当前网址对应多个页面，请在「参考对应的页面」中选择：" +
        matches.map((p) => p.title).join("、"),
    );
  return matches[0];
}

export function saveReferenceTrace(
  workspace: string,
  pageId: string,
  trace: ReferenceTrace,
) {
  if (
    !/^[a-zA-Z0-9_-]{1,100}$/.test(pageId) ||
    !/^[a-f0-9-]{36}$/i.test(trace.id)
  )
    throw Error("观察标识无效");
  const states = trace.observations.map((o) => {
    if (!o.observationId || !/^[a-f0-9-]{36}$/i.test(o.observationId))
      throw Error("状态标识无效");
    const path = projectPath(
      workspace,
      `source-project/evidence/${pageId}/${o.observationId}.json`,
    );
    if (!existsSync(path)) atomicWrite(path, JSON.stringify(o));
    return {
      id: o.observationId,
      label: o.sample.text
        .split("\n")
        .filter(Boolean)
        .slice(-5)
        .join(" · ")
        .slice(0, 180),
      url: o.sample.url,
      at: o.observedAt,
      signature: o.signature,
    };
  });
  const catalogPath = projectPath(
    workspace,
    `source-project/evidence/${pageId}/catalog.json`,
  );
  const prior = existsSync(catalogPath)
    ? JSON.parse(readFileSync(catalogPath, "utf8"))
    : [];
  const catalog = new Map<string, unknown>(prior.map((s: any) => [s.id, s]));
  for (const state of states)
    catalog.set(state.id, {
      ...state,
      target: trace.target.goal,
      traceId: trace.id,
    });
  atomicWrite(catalogPath, JSON.stringify([...catalog.values()]));
  atomicWrite(
    projectPath(workspace, `source-project/evidence/${pageId}/latest.json`),
    JSON.stringify({
      id: trace.id,
      target: trace.target,
      states,
      transitions: trace.transitions,
      completed: trace.completed,
    }),
  );
  atomicWrite(
    projectPath(
      workspace,
      `source-project/evidence/${pageId}/trace-${trace.id}.json`,
    ),
    JSON.stringify({
      id: trace.id,
      target: trace.target,
      states,
      transitions: trace.transitions,
      completed: trace.completed,
    }),
  );
}
export function referenceTraceSummary(
  workspace: string,
  pageId: string,
  includeArchive = false,
) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(pageId)) throw Error("页面标识无效");
  const p = projectPath(
    workspace,
    `source-project/evidence/${pageId}/latest.json`,
  );
  const summary = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
  const catalog = projectPath(
    workspace,
    `source-project/evidence/${pageId}/catalog.json`,
  );
  if (summary && includeArchive && existsSync(catalog))
    summary.states = JSON.parse(readFileSync(catalog, "utf8"));
  return summary;
}
export function readReferenceObservation(
  workspace: string,
  pageId: string,
  observationId: string,
) {
  if (
    !/^[a-zA-Z0-9_-]{1,100}$/.test(pageId) ||
    !/^[a-f0-9-]{36}$/i.test(observationId)
  )
    throw Error("状态标识无效");
  return JSON.parse(
    readFileSync(
      projectPath(
        workspace,
        `source-project/evidence/${pageId}/${observationId}.json`,
      ),
      "utf8",
    ),
  );
}
