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
}
export function saveVisualReference(
  workspace: string,
  pageId: string,
  sample: BrowserSample,
  layout: string,
  screenshot: string,
  foundation?: PageFoundation,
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
    layout: layout.slice(0, 20000),
    screenshot,
    foundation,
  };
  atomicWrite(
    projectPath(workspace, `source-project/references/${pageId}.json`),
    JSON.stringify(ref),
  );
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
