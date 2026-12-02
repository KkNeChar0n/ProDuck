import { pendingPageReview } from "../prototypes/page-gate.js";
import { modelUnavailable } from "../discovery/retry.js";
import { reviewPage } from "./page-visual-review.js";
import { PagePainter } from "../prototypes/page-painter.js";
import { streamModel } from "../agent/model-client.js";
import { latestDescendant } from "../prototypes/lineage.js";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ChromeDiscoveryBrowser } from "../discovery/chrome.js";
import { DiscoveryService, discoveryModel } from "../discovery/service.js";
import { deliveryTools } from "../agent/delivery-tools.js";
import { productTools } from "../agent/product-tools.js";
import { YunxiaoSyncWorkflow } from "../workflows/yunxiao-sync.js";
import { DocumentReviews } from "../workflows/document-review.js";
import { PublicationWorkflow } from "../workflows/publication.js";
import { FeishuClient } from "../integrations/feishu.js";
import { PublicationReviews } from "../workflows/publication-review.js";
import type { PlatformService } from "../integrations/platform-service.js";
import { SkillRepository } from "../skills/repository.js";
import { registerSkillsIpc } from "./skills-ipc.js";
import type { PrototypeCheckKey } from "../contracts/workbench.js";
import { ToolRegistry } from "../agent/tools.js";
import { AgentRunner } from "../agent/runner.js";
import { createPlanner } from "./agent-planner.js";
import { registerAgentIpc } from "./agent-ipc.js";
import { DocumentWorkflow } from "../workflows/documents.js";
import { atomicWrite } from "../projects/storage.js";
import {
  app,
  dialog,
  nativeImage,
  ipcMain,
  shell,
  type BrowserWindow,
  type IpcMainInvokeEvent,
} from "electron";
import type { DatabaseSync } from "node:sqlite";
import type { ProjectRepository } from "../projects/repository.js";
import { projectPath } from "../projects/storage.js";
import { captures, saveCapture, getCapture } from "../projects/captures.js";
import { BrowserSurface, PrototypeSurface } from "./browser-surface.js";
import { PrototypeRepository } from "../prototypes/repository.js";
import { PrototypeGenerator } from "../agent/prototype-generator.js";
import type { ModelService } from "../agent/model-service.js";
import type {
  SurfaceBounds,
  GenerationProgress,
} from "../contracts/workbench.js";
export function registerWorkbenchIpc(
  db: DatabaseSync,
  projects: ProjectRepository,
  models: ModelService,
  getWindow: () => BrowserWindow | null,
  platforms?: PlatformService,
) {
  const browser = new BrowserSurface(getWindow),
    preview = new PrototypeSurface(getWindow),
    versions = new PrototypeRepository(db, projects),
    generator = new PrototypeGenerator(db, projects, models, versions);
  const painter = new PagePainter(
    projects,
    versions,
    async (prompt, signal, capture, scope, onProgress) => {
      const imageSupported = models.capabilities(scope)?.image === "supported";
      const input = await models.request(
        scope,
        prompt +
          (imageSupported
            ? "\n视觉依据：本次附带采集原图。"
            : "\n视觉依据：本次仅有页面结构和计算样式，未提供图像；不要声称已看过截图。"),
        signal,
      );
      input.maxTokens = 8192;
      if (capture.manualScreenshot && !imageSupported)
        throw new Error("请先在项目模型设置测试图像能力，再补充截图");
      if (imageSupported) {
        input.images = [
          {
            mediaType: "image/png",
            base64: readFileSync(
              projectPath(
                projects.shared(scope).workspace,
                capture.screenshotPath,
              ),
            ).toString("base64"),
          },
        ];
      }
      let html = "";
      for await (const chunk of streamModel(input)) {
        html += chunk;
        onProgress?.(html.length);
        if (html.length > 1000000) throw new Error("区域输出超过大小限制");
      }
      return html;
    },
    1000,
    async (scope, capture, html, taskId, signal, baseline) => ({
      ...(await reviewPage(
        projects.context(scope).workspace,
        projects.shared(scope).workspace,
        capture,
        html,
        taskId,
        signal,
        baseline,
      )),
      imageMode:
        models.capabilities(scope)?.image === "supported"
          ? "自动截图 + 页面结构"
          : "仅页面结构：模型图像能力未验证或不支持",
    }),
  );
  const discovery = new DiscoveryService(
    projects,
    new ChromeDiscoveryBrowser(
      join(app.getPath("userData"), "chrome-profiles"),
      async (detail, signal) => {
        const win = getWindow();
        if (!win || win.isDestroyed() || signal.aborted) return false;
        const result = await dialog.showMessageBox(win, {
          type: "question",
          buttons: ["跳过，继续探索", "确认，由 Agent 执行一次"],
          defaultId: 0,
          cancelId: 0,
          signal,
          message: "是否允许这次业务操作？",
          detail: `项目：${projects.get(detail.projectId).name}\n页面：${detail.page}\n${detail.message}\n确认后由 Agent 操作浏览器；跳过后继续探索其他入口。`,
        });
        return !signal.aborted && result.response === 1;
      },
    ),
    discoveryModel(models),
    async (scope, run, signal, retryFailed = true) => {
      if (run.manualPages) {
        for (const captureId of run.captureIds) {
          signal.throwIfAborted();
          await painter.paint(
            scope,
            run,
            captureId,
            signal,
            () => discovery.memory.saveRun(scope, run),
            true,
          );
        }
        return (
          run.prototypeVersionId ??
          run.pageTasks?.filter((p) => p.versionId).at(-1)?.versionId ??
          ""
        );
      }
      const failures: string[] = [];
      for (const captureId of run.captureIds) {
        signal.throwIfAborted();
        const previous = run.pageTasks
          ?.filter((p) => p.captureId === captureId)
          .at(-1);
        if (!retryFailed && previous?.state === "failed") {
          failures.push(previous.error || "页面绘制失败");
          continue;
        }
        try {
          await painter.paint(scope, run, captureId, signal, () =>
            discovery.memory.saveRun(scope, run),
          );
        } catch (e) {
          signal.throwIfAborted();
          if (modelUnavailable(e)) throw e;
          failures.push(e instanceof Error ? e.message : "页面绘制失败");
        }
      }
      if (failures.length)
        throw new Error(
          `${failures.length} 个页面未完成：${failures[0]}。重试将复用已完成区域。`,
        );
      const paintedVersionId = run.prototypeVersionId;
      if (run.reportId) {
        const report = discovery.memory.get(scope, run.reportId);
        for (const task of run.pageTasks ?? []) {
          if (!task.versionId) continue;
          const latest = latestDescendant(versions.list(scope), task.versionId);
          const details = versions.details(scope, latest);
          if (details?.understanding?.id === report.id) {
            task.versionId = latest;
            continue;
          }
          const v = versions.list(scope).find((v) => v.id === latest)!;
          const next = versions.create(
            scope,
            versions.read(scope, latest),
            v.sourceRefs,
            latest,
            {
              ...details!,
              understanding: {
                id: report.id,
                digest: report.digest,
                draft: true,
              },
            },
          );
          task.versionId = next.id;
        }
        if (paintedVersionId)
          run.prototypeVersionId = latestDescendant(
            versions.list(scope),
            paintedVersionId,
          );
        discovery.memory.saveRun(scope, run);
      }
      if (!run.prototypeVersionId) throw new Error("尚无可绘制页面");
      return run.prototypeVersionId;
    },
    async (scope, run, captureId, signal, explicit = false) => {
      if (explicit) {
        const pending = pendingPageReview(run, versions.list(scope), captureId);
        if (pending)
          throw new Error(
            `请先体验并通过「${pending.title}」的最新原型，再制作其他页面`,
          );
      }
      await painter.paint(
        scope,
        run,
        captureId,
        signal,
        () => discovery.memory.saveRun(scope, run),
        run.manualPages && !explicit,
      );
    },
  );
  ipcMain.handle(
    "discovery:open-page-review",
    async (e, id: string, runId: string, taskId: string) => {
      trusted(e, id);
      const run = discovery.memory.run(id, runId);
      const task = run.pageTasks?.find((p) => p.id === taskId);
      if (!task?.visualReview?.path)
        throw new Error("此页尚无视觉对照，请重新绘制此页");
      const error = await shell.openPath(
        projectPath(projects.context(id).workspace, task.visualReview.path),
      );
      if (error) throw new Error(error);
    },
  );
  ipcMain.handle(
    "discovery:generate-candidate",
    (e, id: string, runId: string, pageId?: string, redraw?: boolean) => {
      trusted(e, id);
      const run = discovery.memory.run(id, runId);
      if (pageId) {
        const page = run.pageTasks?.find((p) => p.id === pageId);
        if (!page) throw new Error("页面任务不属于当前轮次");
        const pending = pendingPageReview(
          run,
          versions.list(id),
          page.captureId,
        );
        if (pending)
          throw new Error(
            `请先体验并通过「${pending.title}」的最新原型，再制作其他页面`,
          );
        run.manualPages = true;
        discovery.memory.saveRun(id, run);
      }
      return discovery.generateCandidate(id, runId, pageId, redraw);
    },
  );
  ipcMain.handle(
    "discovery:submit-supplements",
    async (
      e,
      id: string,
      runId: string,
      items: {
        needId: string;
        description: string;
        image?: string;
        captureId?: string;
      }[],
    ) => {
      trusted(e, id);
      if (!Array.isArray(items) || !items.length || items.length > 6)
        throw new Error("每批提交1–6项补充");
      const prepared = items.map((item) => {
        if (
          !item ||
          typeof item.needId !== "string" ||
          typeof item.description !== "string"
        )
          throw new Error("补充格式无效");
        if (item.captureId) {
          if (item.image) throw new Error("每项只能选择截图或浏览器采集");
          return {
            needId: item.needId,
            description: item.description,
            captureId: item.captureId,
          };
        }
        if (
          typeof item.image !== "string" ||
          item.image.length > 28 * 1024 * 1024 ||
          !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(item.image)
        )
          throw new Error("请粘贴不超过20MB的PNG/JPEG图片");
        let img = nativeImage.createFromDataURL(item.image);
        if (img.isEmpty()) throw new Error("无法读取截图");
        const size = img.getSize();
        if (Math.max(size.width, size.height) > 2400)
          img = img.resize(
            size.width >= size.height ? { width: 2400 } : { height: 2400 },
          );
        return {
          needId: item.needId,
          description: item.description,
          png: img.toPNG(),
        };
      });
      const run = discovery.addSupplements(id, runId, prepared);
      if (run.manualPages) {
        for (const captureId of run.captureIds)
          await painter.paint(
            id,
            run,
            captureId,
            new AbortController().signal,
            () => discovery.memory.saveRun(id, run),
            true,
          );
        return run;
      }
      return discovery.generateCandidate(id, run.id);
    },
  );
  ipcMain.handle("discovery:open", (e, id: string, url: string) => {
    trusted(e, id);
    return discovery.open(id, url);
  });
  ipcMain.handle("discovery:state", (e, id: string) => {
    trusted(e, id);
    return discovery.state(id);
  });
  ipcMain.handle(
    "discovery:start",
    (e, id: string, goal: string, budget: number) => {
      trusted(e, id);
      return discovery.start(id, goal, budget, "overview", true);
    },
  );
  ipcMain.handle(
    "discovery:continue",
    (e, id: string, runId: string, budget: number) => {
      trusted(e, id);
      return discovery.continueExploration(id, runId, budget, "overview");
    },
  );
  ipcMain.handle("discovery:resume", (e, id: string, runId: string) => {
    trusted(e, id);
    return discovery.resume(id, runId, false, 16, "overview");
  });
  ipcMain.handle("discovery:summarize", (e, id: string, runId: string) => {
    trusted(e, id);
    return discovery.resume(id, runId, true, 16, "overview");
  });
  ipcMain.handle(
    "discovery:supplement",
    async (
      e,
      id: string,
      runId: string,
      module: string,
      description: string,
    ) => {
      trusted(e, id);
      const selection = await dialog.showOpenDialog({
        properties: ["openFile"],
        filters: [{ name: "页面截图", extensions: ["png", "jpg", "jpeg"] }],
      });
      if (selection.canceled || !selection.filePaths[0]) return null;
      const path = selection.filePaths[0];
      if (statSync(path).size > 20 * 1024 * 1024)
        throw new Error("截图不能超过20MB");
      let img = nativeImage.createFromBuffer(readFileSync(path));
      if (img.isEmpty()) throw new Error("请选择有效的PNG或JPEG截图");
      const size = img.getSize();
      if (Math.max(size.width, size.height) > 2400)
        img = img.resize(
          size.width >= size.height ? { width: 2400 } : { height: 2400 },
        );
      return discovery.supplement(id, runId, module, description, img.toPNG());
    },
  );
  ipcMain.handle(
    "discovery:export-page",
    async (e, id: string, captureId: string) => {
      trusted(e, id);
      const capture = getCapture(projects.shared(id).workspace, captureId);
      const html = !!capture.html;
      const choice = await dialog.showSaveDialog({
        defaultPath: html ? "页面快照.html" : "页面截图.png",
        filters: [
          {
            name: html ? "静态HTML" : "截图",
            extensions: [html ? "html" : "png"],
          },
        ],
      });
      if (!choice.canceled && choice.filePath)
        atomicWrite(
          choice.filePath,
          html
            ? capture.html!
            : readFileSync(
                projectPath(
                  projects.shared(id).workspace,
                  capture.screenshotPath,
                ),
              ),
        );
    },
  );
  ipcMain.handle("discovery:cancel", (e, id: string) => {
    trusted(e, id);
    return discovery.cancel(id);
  });
  ipcMain.handle(
    "discovery:revise",
    (e, id: string, reportId: string, digest: string, markdown: string) => {
      trusted(e, id);
      return discovery.memory.revise(id, reportId, digest, markdown);
    },
  );
  ipcMain.handle(
    "discovery:approve",
    (e, id: string, reportId: string, digest: string) => {
      trusted(e, id);
      return discovery.memory.approve(id, reportId, digest);
    },
  );
  ipcMain.handle(
    "discovery:generate",
    (e, id: string, reportId: string, digest: string) => {
      trusted(e, id);
      const report = discovery.memory.get(id, reportId, digest, true);
      const run = discovery.memory.run(id, report.runId);
      if (run.manualPages)
        throw new Error("理解已保存，请从页面清单选择一页开始制作");
      if (run.pageTasks?.length) {
        const task = run.pageTasks.find(
          (p) => p.state === "done" && p.versionId,
        );
        if (!task?.versionId) throw new Error("请先重试页面绘制");
        const latest = latestDescendant(versions.list(id), task.versionId);
        const v = versions.list(id).find((v) => v.id === latest)!;
        return versions.create(
          id,
          versions.read(id, latest),
          v.sourceRefs,
          latest,
          {
            ...versions.details(id, latest)!,
            understanding: { id: report.id, digest: report.digest },
          },
        );
      }

      return generator.generate(
        id,
        report.captureIds[0],
        notify(e),
        "依据已审核理解，生成包含各模块入口和模拟流程的统一可操作原型",
        undefined,
        { understanding: { id: report.id, digest: report.digest } },
      );
    },
  );
  const documents = new DocumentWorkflow(projects, versions, models);
  const tools = new ToolRegistry(
    projects,
    versions,
    {
      context: (id) => browser.context(projects.shared(id).id),
      open: (id, url) => browser.open(projects.shared(id).id, url),
      action: (id, action, selector, value) =>
        browser.action(projects.shared(id).id, action, selector, value),
      capture: async (id) => {
        const { png, ...value } = await browser.capture(projects.shared(id).id);
        return saveCapture(projects.shared(id).workspace, value, png);
      },
    },
    productTools(versions, generator, documents),
  );
  const skills = new SkillRepository(projects);
  registerSkillsIpc(skills, getWindow, projects);
  const agent = new AgentRunner(
    db,
    projects,
    tools,
    createPlanner(models),
    (run) => {
      const win = getWindow();
      if (win && !win.isDestroyed()) win.webContents.send("agent:event", run);
    },
    skills,
  );
  registerAgentIpc(agent, getWindow);
  if (platforms) {
    const reviews = new PublicationReviews(
      projects,
      versions,
      documents,
      platforms,
    );
    const publisher = new PublicationWorkflow(
      projects,
      reviews,
      async (id) => new FeishuClient((await platforms.feishuSession(id)).token),
    );
    const sync = new YunxiaoSyncWorkflow(projects, publisher, platforms, (id) =>
      platforms.yunxiaoClient(id),
    );
    ipcMain.handle("yunxiao-sync:list", (e, id: string) => {
      trusted(e, id);
      return sync.list(id);
    });
    ipcMain.handle(
      "yunxiao-sync:prepare",
      (e, id: string, publicationId: string, itemId: string) => {
        trusted(e, id);
        return sync.prepare(id, publicationId, itemId);
      },
    );
    ipcMain.handle(
      "yunxiao-sync:execute",
      async (e, id: string, syncId: string, digest: string) => {
        trusted(e, id);
        const row = sync.review(id, syncId, digest);
        if (!row.writeAttempted && row.state !== "synced") {
          const choice = await dialog.showMessageBox(getWindow()!, {
            type: "question",
            buttons: ["取消", "确认同步云效"],
            defaultId: 0,
            cancelId: 0,
            message: "更新这个云效工作项的状态？",
            detail: `项目：${row.projectId}\n工作项：${row.item.title}（${row.item.id}）\n${row.item.status.name} → ${row.target.name}\n仅更新状态，飞书发布成果独立保留。`,
          });
          if (choice.response !== 1) return null;
        }
        return sync.execute(id, syncId, digest);
      },
    );
    const changes = new DocumentReviews(
      projects,
      publisher,
      platforms,
      async (id) => new FeishuClient((await platforms.feishuSession(id)).token),
    );
    tools.register(deliveryTools(reviews, publisher, changes, sync));
    ipcMain.handle("document-reviews:saved", (e, id: string, runId: string) => {
      trusted(e, id);
      const snapshots = changes.snapshots(id).filter((s) => s.runId === runId);
      const review = changes
        .reviews(id)
        .find((r) => snapshots.some((s) => s.id === r.snapshotId));
      return {
        snapshot:
          snapshots.find((s) => s.id === review?.snapshotId) ??
          snapshots[0] ??
          null,
        review: review ?? null,
      };
    });
    ipcMain.handle(
      "document-reviews:preflight",
      (e, id: string, reviewId: string, digest: string) => {
        trusted(e, id);
        return changes.preflight(id, reviewId, digest);
      },
    );
    ipcMain.handle("document-reviews:fetch", (e, id: string, runId: string) => {
      trusted(e, id);
      return changes.fetch(id, runId);
    });
    ipcMain.handle(
      "document-reviews:prepare",
      (e, id: string, snapshotId: string, sectionId: string, after: string) => {
        trusted(e, id);
        return changes.prepare(id, snapshotId, sectionId, after);
      },
    );
    ipcMain.handle(
      "document-reviews:approve",
      (e, id: string, reviewId: string, digest: string) => {
        trusted(e, id);
        return changes.approve(id, reviewId, digest);
      },
    );
    ipcMain.handle("publication:runs", (e, id: string) => {
      trusted(e, id);
      return publisher.list(id);
    });
    ipcMain.handle(
      "publication:publish",
      async (
        e,
        id: string,
        reviewId: string,
        digest: string,
        title: string,
      ) => {
        trusted(e, id);
        const review = reviews.verify(id, reviewId);
        if (review.status !== "approved" || review.digest !== digest)
          throw new Error("请先确认发布材料");
        const choice = await dialog.showMessageBox(getWindow()!, {
          type: "question",
          buttons: ["取消", "确认发布到飞书"],
          defaultId: 0,
          cancelId: 0,
          message: "发布这份已审阅的需求文档？",
          detail: `标题：${title}\n目标：${review.parent.title}\n${review.parent.url}\n将创建需求文档、上传截图并维护共用原型附件。恢复时只继续未完成步骤；不会同步云效。`,
        });
        if (choice.response !== 1) return null;
        return publisher.publish(id, reviewId, digest, title);
      },
    );
    ipcMain.handle("publication:list", (e, id: string) => {
      trusted(e, id);
      return reviews.list(id);
    });
    ipcMain.handle("publication:prepare", (e, id: string, draftId: string) => {
      trusted(e, id);
      return reviews.prepare(id, draftId);
    });
    ipcMain.handle(
      "publication:approve",
      (e, id: string, reviewId: string, digest: string) => {
        trusted(e, id);
        return reviews.approve(id, reviewId, digest);
      },
    );
    ipcMain.handle("publication:reveal", (e, id: string, reviewId: string) => {
      trusted(e, id);
      shell.showItemInFolder(reviews.directory(id, reviewId));
    });
  }
  let previewVersion: string | null = null;
  let previewProject: string | null = null;
  function trusted(e: IpcMainInvokeEvent, id?: string) {
    const win = getWindow();
    if (
      !win ||
      e.sender !== win.webContents ||
      e.senderFrame !== win.webContents.mainFrame
    )
      throw new Error("Untrusted caller");
    if (id) projects.context(id);
  }
  const notify = (e: IpcMainInvokeEvent) => (event: GenerationProgress) => {
    if (!e.sender.isDestroyed()) e.sender.send("prototypes:progress", event);
  };
  ipcMain.handle("browser:open", (e, id: string, url: string) => {
    trusted(e, id);
    return browser.open(projects.shared(id).id, url);
  });
  ipcMain.handle("browser:show", (e, id: string, bounds: SurfaceBounds) => {
    trusted(e, id);
    preview.hide();
    browser.show(projects.shared(id).id, bounds);
  });
  ipcMain.handle("surface:hide", (e) => {
    trusted(e);
    browser.hide();
    preview.hide();
  });
  ipcMain.handle("browser:capture", async (e, id: string) => {
    trusted(e, id);
    const { png, ...value } = await browser.capture(projects.shared(id).id);
    return saveCapture(projects.shared(id).workspace, value, png);
  });
  ipcMain.handle("browser:captures", (e, id: string) => {
    trusted(e, id);
    return captures(projects.shared(id).workspace);
  });
  ipcMain.handle("browser:reveal", (e, id: string, captureId: string) => {
    trusted(e, id);
    const project = projects.shared(id),
      capture = getCapture(project.workspace, captureId);
    shell.showItemInFolder(
      projectPath(project.workspace, capture.relativePath),
    );
  });
  ipcMain.handle(
    "browser:action",
    (
      e,
      id: string,
      action: "click" | "fill",
      selector: string,
      value?: string,
    ) => {
      trusted(e, id);
      if (!["click", "fill"].includes(action)) throw new Error("不支持的操作");
      return browser.action(projects.shared(id).id, action, selector, value);
    },
  );
  ipcMain.handle(
    "releases:copy-prototype",
    (e, target: string, source: string, artifactId: string) => {
      trusted(e, target);
      if (projects.shared(target).id !== projects.shared(source).id)
        throw new Error("只能从同项目复制原型");
      const original = versions.list(source).find((v) => v.id === artifactId);
      if (!original) throw new Error("原型不存在");
      return versions.create(
        target,
        versions.read(source, artifactId),
        original.sourceRefs,
        null,
        versions.details(source, artifactId) ?? undefined,
      );
    },
  );
  ipcMain.handle("prototypes:list", (e, id: string) => {
    trusted(e, id);
    return versions.list(id);
  });
  ipcMain.handle("prototypes:tasks", (e, id: string) => {
    trusted(e, id);
    return generator.tasks(id);
  });
  ipcMain.handle("prototypes:retry", async (e, id: string, runId: string) => {
    trusted(e, id);
    const version = await generator.retry(id, runId, notify(e));
    const reference = versions.details(id, version.id)?.understanding;
    if (reference?.draft) {
      const run = discovery.memory
        .runs(id)
        .find((r) => r.reportId === reference.id && r.releaseId === id);
      if (run) {
        run.prototypeVersionId = version.id;
        run.prototypeError = undefined;
        run.phase = "ready";
        run.message = "原型重试成功，可继续补充资料";
        discovery.memory.saveRun(id, run);
      }
    }
    return version;
  });
  ipcMain.handle(
    "prototypes:compare",
    (e, id: string, before: string, after: string) => {
      trusted(e, id);
      return versions.compare(id, before, after);
    },
  );
  ipcMain.handle(
    "prototypes:selection-mode",
    (e, id: string, enabled: boolean) => {
      trusted(e, id);
      if (previewProject !== id || typeof enabled !== "boolean")
        throw new Error("请先加载当前项目原型");
      return preview.selectionMode(enabled);
    },
  );
  ipcMain.handle(
    "prototypes:take-selections",
    async (e, id: string, versionId: string) => {
      trusted(e, id);
      if (previewProject !== id || previewVersion !== versionId) return [];
      const result = await preview.takeSelections();
      return previewProject === id && previewVersion === versionId
        ? result
        : [];
    },
  );
  ipcMain.handle("prototypes:selection", (e, id: string) => {
    trusted(e, id);
    return previewProject === id ? preview.selection() : null;
  });
  ipcMain.handle(
    "prototypes:generate",
    async (
      e,
      id: string,
      captureId: string,
      change?: string,
      baselineId?: string,
      elementId?: string,
      batch?: import("../contracts/workbench.js").ElementPromptBatch,
    ) => {
      trusted(e, id);
      let edit;
      if (
        baselineId &&
        previewProject === id &&
        previewVersion === baselineId
      ) {
        const state = await preview.captureState();
        const selection = await preview.selection();
        if (elementId && selection?.id !== elementId)
          throw new Error("选中元素已变化，请重新选择");
        if (previewProject !== id || previewVersion !== baselineId)
          throw new Error("原型已切换，请重新提交");
        edit = { state, elementId, batch };
      } else if (elementId || batch)
        throw new Error("请先打开要修改的原型版本");
      return generator.generate(
        id,
        captureId,
        notify(e),
        change,
        baselineId,
        edit,
      );
    },
  );
  ipcMain.handle("prototypes:cancel", (e, id: string) => {
    trusted(e, id);
    generator.cancel(id);
  });
  ipcMain.handle("prototypes:details", (e, id: string, versionId: string) => {
    trusted(e, id);
    return versions.details(id, versionId);
  });
  ipcMain.handle(
    "prototypes:load",
    async (e, id: string, versionId: string) => {
      trusted(e, id);
      browser.hide();
      previewProject = id;
      previewVersion = versionId;
      await preview.load(
        versions.read(id, versionId),
        versions.details(id, versionId)?.page?.viewport,
      );
      const saved = versions.details(id, versionId)?.state;
      return saved ? preview.restoreState(saved) : null;
    },
  );
  ipcMain.handle("prototypes:show", (e, id: string, bounds: SurfaceBounds) => {
    trusted(e, id);
    if (previewProject !== id) throw new Error("请先加载当前项目的原型");
    browser.hide();
    preview.show(bounds);
  });
  ipcMain.handle("prototypes:checks", (e, id: string, versionId: string) => {
    trusted(e, id);
    return versions.checks(id, versionId);
  });
  ipcMain.handle(
    "prototypes:record-check",
    (
      e,
      id: string,
      versionId: string,
      key: PrototypeCheckKey,
      result: "passed" | "failed",
      note: string,
    ) => {
      trusted(e, id);
      return versions.recordCheck(id, versionId, key, result, note);
    },
  );
  ipcMain.handle("prototypes:approve", (e, id: string, versionId: string) => {
    trusted(e, id);
    return versions.approve(id, versionId);
  });
  ipcMain.handle("prototypes:restore", (e, id: string, versionId: string) => {
    trusted(e, id);
    return versions.restore(id, versionId);
  });
  ipcMain.handle("documents:images", (e, id: string, draftId: string) => {
    trusted(e, id);
    return documents.images(id, draftId);
  });
  ipcMain.handle("documents:states", (e, id: string) => {
    trusted(e, id);
    return documents.states(id);
  });
  ipcMain.handle("documents:list", (e, id: string) => {
    trusted(e, id);
    return documents.list(id);
  });
  ipcMain.handle(
    "documents:save-state",
    async (e, id: string, versionId: string, label: string) => {
      trusted(e, id);
      documents.approved(id, versionId);
      if (previewProject !== id || previewVersion !== versionId)
        throw new Error("请在原型页打开该批准版本");
      const { text, png } = await preview.snapshot();
      if (previewProject !== id || previewVersion !== versionId)
        throw new Error("截图期间切换了版本，请重试");
      return documents.saveState(id, versionId, label, text, png);
    },
  );
  ipcMain.handle(
    "documents:generate",
    (e, id: string, versionId: string, stateIds: string[], goal: string) => {
      trusted(e, id);
      return documents.generate(id, versionId, stateIds, goal);
    },
  );
  ipcMain.handle("documents:cancel", (e, id: string) => {
    trusted(e, id);
    documents.cancel(id);
  });
  ipcMain.handle("documents:export", async (e, id: string, draftId: string) => {
    trusted(e, id);
    const html = documents.exportHtml(id, draftId),
      win = getWindow();
    if (!win) return false;
    const result = await dialog.showSaveDialog(win, {
      defaultPath: "Produck-PRD.html",
      filters: [{ name: "HTML 文档（含截图）", extensions: ["html"] }],
    });
    if (result.canceled || !result.filePath) return false;
    atomicWrite(result.filePath, html);
    return true;
  });
  return async () => {
    agent.close();
    documents.close();
    generator.close();
    browser.close();
    preview.close();
    await discovery.close();
  };
}
