import { join } from "node:path";
import { app } from "electron";
import { DataBrowser, safeDataUrl } from "./data-browser.js";
import type { SourceProjectService } from "../source-project/service.js";
export class ReferenceController {
  private browsers = new Map<
    string,
    { browser: DataBrowser; url: string; ready?: boolean }
  >();
  private active = new Set<string>();
  constructor(private source: SourceProjectService) {}
  async open(id: string, url: string) {
    if (this.active.has(id)) throw Error("正在采集参考，请稍候");
    const valid = safeDataUrl(url);
    let entry = this.browsers.get(id);
    if (!entry) {
      entry = {
        browser: new DataBrowser(
          join(app.getPath("userData"), "reference-browser", id),
        ),
        url: valid,
      };
      this.browsers.set(id, entry);
    }
    await entry.browser.disconnect();
    await entry.browser.open(valid);
    entry.url = valid;
    entry.ready = false;
  }
  async capture(id: string, pageId?: string, navigate = false) {
    if (this.active.has(id)) throw Error("正在采集参考，请稍候");
    const entry = this.browsers.get(id);
    if (!entry) throw Error("请先打开参考浏览器并登录");
    const page = this.source
      .state(id)
      .snapshot?.pages.find((p) => p.id === pageId);
    if (pageId && !page) throw Error("页面不属于当前版本");
    this.active.add(id);
    try {
      const signal = new AbortController().signal;
      await entry.browser.connect();
      if (navigate && page) {
        if (page.route.includes(":"))
          throw Error(
            "该页面需要具体记录，请在浏览器打开目标页面后选择采集当前状态",
          );
        const current = await entry.browser.sample(signal),
          url = new URL(current.url);
        if (url.hash.startsWith("#/")) url.hash = "#" + page.route;
        else {
          const target = new URL(page.route, url.origin);
          url.pathname = target.pathname;
          url.search = target.search;
          url.hash = "";
        }
        await entry.browser.navigate(url.href, signal);
      }
      const visual = await entry.browser.visual(signal);
      const state = this.source.attachReference(id, visual, pageId);
      entry.ready = true;
      return state;
    } finally {
      await entry.browser.disconnect();
      this.active.delete(id);
    }
  }
  async prepare(id: string, pageId: string) {
    const entry = this.browsers.get(id);
    const state = this.source.state(id),
      page = state.snapshot?.pages.find((p) => p.id === pageId);
    // A confirmed login enables per-page reads; preserve deliberately captured dialog states.
    if (
      !entry?.ready ||
      !entry.browser.available ||
      !page ||
      state.references?.[pageId] ||
      page.kind === "gate" ||
      page.route.includes(":")
    )
      return;
    await this.capture(id, pageId, true);
  }
  close() {
    for (const e of this.browsers.values()) e.browser.close();
    this.browsers.clear();
  }
}
