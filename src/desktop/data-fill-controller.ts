import { join } from "node:path";
import { app } from "electron";
import type { ModelService } from "../agent/model-service.js";
import type { VersionWorkflow } from "../source-project/version-workflow.js";
import type { SourceProjectService } from "../source-project/service.js";
import { requirePhase } from "../source-project/workflow-state.js";
import { DataBrowser } from "./data-browser.js";
import { chooseDataLinks, mapData } from "../source-project/data-fill.js";
export class DataFillController {
  private browsers = new Map<string, DataBrowser>();
  private active = new Map<string, AbortController>();
  constructor(
    private workflow: VersionWorkflow,
    private source: SourceProjectService,
    private models: ModelService,
  ) {}
  state(id: string) {
    const state = this.workflow.state(id);
    if (state.capture?.status === "running" && !this.active.has(id)) {
      state.capture.status = "failed";
      state.capture.message = "上次采集已中断，请重新打开浏览器并开始采集。";
      this.workflow.save(id, state);
    }
    return state;
  }
  async open(id: string, url: string) {
    requirePhase(this.workflow.workspace(id), ["data"]);
    if (this.active.has(id)) throw new Error("请先停止当前采集");
    let browser = this.browsers.get(id);
    if (!browser) {
      browser = new DataBrowser(
        join(app.getPath("userData"), "data-browser", id),
      );
      this.browsers.set(id, browser);
    }
    await browser.open(url);
    const w = this.workflow.state(id);
    w.capture = {
      status: "login",
      url,
      message: "请在独立 Chrome 中登录，然后点击已登录，开始采集。",
    };
    this.workflow.save(id, w);
  }
  async collect(id: string, pageId: string) {
    requirePhase(this.workflow.workspace(id), ["data"]);
    if (this.active.has(id)) throw new Error("正在采集，请稍候");
    const browser = this.browsers.get(id),
      w = this.workflow.state(id),
      page = this.source.state(id).snapshot?.pages.find((p) => p.id === pageId);
    if (!browser || !page || !w.baseline?.candidates[pageId])
      throw new Error("请先选择页面并打开浏览器登录");
    const controller = new AbortController();
    this.active.set(id, controller);
    const update = (
      status: "running" | "done" | "failed",
      message: string,
      pages?: number,
    ) => {
      const current = this.workflow.state(id);
      current.capture = { url: w.capture?.url ?? "", status, message, pages };
      this.workflow.save(id, current);
    };
    try {
      update("running", "正在读取已登录页面");
      await browser.connect();
      const first = await browser.sample(controller.signal),
        samples = [first];
      const urls = await chooseDataLinks(
        this.models,
        id,
        page,
        first,
        controller.signal,
      );
      for (const url of urls) {
        update(
          "running",
          `正在采集 ${samples.length + 1}/${urls.length + 1} 个页面`,
          samples.length,
        );
        await browser.navigate(url, controller.signal);
        samples.push(await browser.sample(controller.signal));
      }
      update("running", "正在映射演示数据；冻结源码保持不变", samples.length);
      const mocks = this.source.revision(
        id,
        w.baseline.candidates[pageId],
      ).mocks;
      const data = await mapData(
        this.models,
        id,
        page,
        mocks,
        samples,
        controller.signal,
      );
      if (controller.signal.aborted) throw new Error("采集已停止");
      this.workflow.dataset(id, pageId, JSON.stringify(data));
      update(
        "done",
        "数据已填入当前页面，可查看原型确认；未修改源码。",
        samples.length,
      );
    } catch (error) {
      update("failed", error instanceof Error ? error.message : String(error));
      throw error;
    } finally {
      await browser.disconnect();
      this.active.delete(id);
    }
  }
  cancel(id: string) {
    this.active.get(id)?.abort();
    void this.browsers.get(id)?.disconnect();
  }
  close() {
    for (const c of this.active.values()) c.abort();
    for (const b of this.browsers.values()) b.close();
    this.browsers.clear();
  }
}
