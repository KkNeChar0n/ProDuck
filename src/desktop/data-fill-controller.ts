import {
  navigationEvidence,
  matchNavigation,
} from "../source-project/navigation.js";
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
    if (
      state.navigation?.progress?.status === "running" &&
      !this.active.has(id)
    ) {
      state.navigation.progress.status = "failed";
      state.navigation.progress.message =
        "上次页面串联已中断，可重新识别；已有关系保留。";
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
  async collectNavigation(id: string) {
    requirePhase(this.workflow.workspace(id), ["data"]);
    if (this.active.has(id)) throw new Error("请等待或停止当前采集");
    const browser = this.browsers.get(id);
    const pages = this.source.state(id).snapshot?.pages;
    if (!browser || !pages?.length) throw new Error("请先打开浏览器并登录");
    const controller = new AbortController();
    this.active.set(id, controller);
    const update = (
      status: "running" | "done" | "failed",
      message: string,
      completed: number,
      total: number,
    ) => {
      const state = this.workflow.state(id);
      state.navigation ??= {
        items: [],
        visitedUrls: [],
        confirmed: false,
        updatedAt: new Date().toISOString(),
      };
      state.navigation.progress = { status, message, completed, total };
      state.navigation.confirmed = false;
      delete state.export;
      this.workflow.save(id, state);
    };
    let completed = 0,
      total = 1;
    try {
      update("running", "读取线上菜单与页面链接…", 0, 1);
      await browser.connect();
      const queue: string[] = [],
        seen = new Set<string>();
      for (let index = 0; index < 12; index++) {
        if (index) {
          const next = queue.shift();
          if (!next) break;
          await browser.navigate(next, controller.signal);
        }
        controller.signal.throwIfAborted();
        const sample = await browser.sample(controller.signal);
        seen.add(sample.url);
        update(
          "running",
          `识别页面关系 ${index + 1}/${total}：${sample.title}`,
          completed,
          total,
        );
        const state = this.workflow.state(id);
        const nav = state.navigation!;
        const evidence = navigationEvidence(sample);
        // Existing decisions are retained; only new observations need a model call.
        const fresh = evidence.filter(
          (i) => !nav.items.some((old) => old.id === i.id),
        );
        const matches = await matchNavigation(
          this.models,
          id,
          pages,
          fresh,
          controller.signal,
          this.source.state(id).deletedPages ?? [],
        );
        controller.signal.throwIfAborted();
        const latest = this.workflow.state(id);
        latest.navigation = nav;
        nav.items.push(...matches);
        nav.visitedUrls = [...new Set([...nav.visitedUrls, sample.url])];
        nav.updatedAt = new Date().toISOString();
        if (nav.items.length > 1200)
          throw new Error("已收集较多关系，请先核对现有清单");
        this.workflow.save(id, latest);
        for (const item of nav.items) {
          if (
            item.url &&
            new URL(item.url).origin === new URL(sample.url).origin &&
            !seen.has(item.url) &&
            !nav.visitedUrls.includes(item.url) &&
            !queue.includes(item.url)
          )
            queue.push(item.url);
        }
        completed = index + 1;
        total = Math.min(12, completed + queue.length);
        update(
          "running",
          `已读取 ${completed}/${total} 个页面`,
          completed,
          total,
        );
      }
      update(
        "done",
        `本次已读取 ${completed} 个页面${queue.length ? `，还有 ${queue.length} 个已发现链接可继续识别` : ""}。请核对菜单和待匹配项；隐藏菜单可在浏览器展开后再次识别。`,
        completed,
        total,
      );
    } catch (error) {
      update(
        "failed",
        controller.signal.aborted
          ? "已停止；已识别关系保留，可继续识别。"
          : error instanceof Error
            ? error.message
            : String(error),
        completed,
        total,
      );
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
