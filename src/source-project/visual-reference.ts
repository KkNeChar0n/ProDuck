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
}
export function saveVisualReference(
  workspace: string,
  pageId: string,
  sample: BrowserSample,
  layout: string,
  screenshot: string,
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
