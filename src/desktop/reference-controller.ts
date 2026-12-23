import { retryTransient } from "../agent/transient-retry.js";
import { observationIdentity } from "../source-project/reference-evidence.js";
import type {
  ReferenceTarget,
  ReferenceTrace,
} from "../source-project/reference-evidence.js";
import {
  browseForReference,
  sourceOnlyChosen,
  resolveReferenceAnswer,
} from "../source-project/reference-agent.js";
import { streamModel } from "../agent/model-client.js";
import type { ModelService } from "../agent/model-service.js";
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
  constructor(
    private source: SourceProjectService,
    private models: ModelService,
    private stream = streamModel,
  ) {}
  async authorize(id: string, authorized: boolean) {
    const config = this.source.state(id).browserReference;
    if (!config?.url) throw Error("请先打开参考 Chrome");
    if (this.active.has(id)) throw Error("请先停止当前自动浏览");
    if (authorized) {
      const entry = await this.entry(id);
      try {
        await entry.browser.connect();
        await entry.browser.sample(new AbortController().signal);
      } finally {
        await entry.browser.disconnect();
      }
      entry.ready = true;
    } else {
      const entry = this.browsers.get(id);
      if (entry) {
        await entry.browser.disconnect();
        entry.ready = false;
      }
    }
    return this.source.configureReference(id, { ...config, authorized });
  }
  private async entry(id: string, signal?: AbortSignal) {
    let entry = this.browsers.get(id);
    if (!entry) {
      const config = this.source.state(id).browserReference;
      if (!config?.url) throw Error("请先打开参考 Chrome 并登录授权");
      entry = {
        browser: new DataBrowser(
          join(app.getPath("userData"), "reference-browser", id),
        ),
        url: config.url,
        ready: config.authorized,
      };
      this.browsers.set(id, entry);
    }
    await entry.browser.open(entry.url, signal);
    return entry;
  }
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
    this.source.configureReference(id, { url: valid, authorized: false });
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
  async prepare(
    id: string,
    pageId: string,
    options: {
      signal: AbortSignal;
      context: string;
      answers: string;
      progress(message: string): void;
      target?: ReferenceTarget;
    },
  ) {
    const state = this.source.state(id),
      page = state.snapshot?.pages.find((p) => p.id === pageId);
    const nativeSource =
      !!page &&
      !!state.snapshot?.files?.some(
        (f) => f.path === page.file && f.path.endsWith(".vue"),
      );
    if (
      !state.browserReference?.authorized ||
      !page ||
      (!options.target?.force &&
        (options.target
          ? state.references?.[pageId]?.targetKey === options.target.key
          : nativeSource
            ? !!state.references?.[pageId]
            : this.source.referenceFoundationAvailable(id, pageId)))
    )
      return;
    if (this.active.has(id)) throw Error("当前版本正在浏览，请稍候");
    this.active.add(id);
    let browser: DataBrowser | undefined;
    const stop = () => {
      void browser?.disconnect();
    };
    options.signal.addEventListener("abort", stop, { once: true });
    try {
      options.signal.throwIfAborted();
      // An explicit answer is scoped to this page's clarification history.
      if (sourceOnlyChosen(options.answers)) {
        options.progress("本页按你的选择仅依据源码绘制");
        return;
      }
      let currentObservation: string | undefined;
      const decide = async (prompt: string, image?: string) =>
        retryTransient(
          async () => {
            const request = await this.models.request(
              id,
              prompt,
              options.signal,
            );
            request.maxTokens = 1800;
            request.jsonMode =
              this.models.capabilities(id)?.structuredOutput === "supported";
            request.evidence = {
              pageId,
              target: options.target?.goal,
              observationId: currentObservation,
              screenshotStored: !!image,
              imageCapability: this.models.capabilities(id)?.image ?? "unknown",
              imageReason:
                image && this.models.capabilities(id)?.image !== "supported"
                  ? "截图已保存，但当前模型图像能力未确认；本次使用文本参考"
                  : image
                    ? "已附当前观察截图"
                    : "本次为文字意图分析",
            };
            if (image && this.models.capabilities(id)?.image === "supported")
              request.images = [{ mediaType: "image/png", base64: image }];
            else if (image)
              request.prompt +=
                "\n本轮未发送截图，只能根据可见文字与布局判断。";
            let text = "";
            for await (const chunk of this.stream(request)) {
              options.signal.throwIfAborted();
              text += chunk;
              if (text.length > 16000) throw Error("自动浏览决策过长，请重试");
            }
            return text;
          },
          options.signal,
          options.progress,
        );
      options.progress("正在理解你对当前页面的回答");
      if (
        (await resolveReferenceAnswer(options.answers, decide)) === "source"
      ) {
        options.signal.throwIfAborted();
        options.progress("按你的说明使用源码和模拟交互继续，不再查找这个网页");
        return;
      }
      options.progress("正在连接已授权的参考 Chrome");
      browser = (await this.entry(id, options.signal)).browser;
      options.signal.throwIfAborted();
      await browser.connect();
      const related = state.snapshot!.pages.filter(
        (p) =>
          p.id === page.id ||
          (page.moduleId && p.moduleId === page.moduleId) ||
          page.relatedPageIds?.includes(p.id) ||
          p.id === page.parentPageId,
      );
      const visual = await browseForReference({
        page,
        pages: related,
        ...options,
        observe: () => browser!.observe(options.signal),
        fill: (id, value) => browser!.fillReference(id, value, options.signal),
        scroll: (delta) => browser!.scrollReference(delta, options.signal),
        wait: (text) => browser!.waitForReference(text, options.signal),
        checkpoint: (trace: ReferenceTrace) => {
          currentObservation = trace.observations.at(-1)?.observationId;
          this.source.recordReferenceTrace?.(id, pageId, trace);
        },
        navigate: (url) => browser!.navigate(url, options.signal),
        click: (target) => browser!.clickReference(target, options.signal),
        decide,
      });
      options.signal.throwIfAborted();
      if (!visual) return;
      if (nativeSource) return visual;
      const captured = await browser.visual(options.signal, true);
      if (observationIdentity({ ...visual, ...captured }) !== visual.signature)
        throw Error("采集时页面状态发生变化，已保留观察记录，请重试当前状态。");
      return { ...captured, trace: visual.trace };
    } finally {
      options.signal.removeEventListener("abort", stop);
      await browser?.disconnect();
      this.active.delete(id);
    }
  }
  close() {
    for (const e of this.browsers.values()) e.browser.close();
    this.browsers.clear();
  }
}
