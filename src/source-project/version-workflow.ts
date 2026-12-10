import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { ProjectRepository } from "../projects/repository.js";
import type { PrototypeRepository } from "../prototypes/repository.js";
import type { SourceProjectService } from "./service.js";
import type {
  VersionWorkflowState,
  RequirementNote,
} from "../contracts/version-workflow.js";
import { readWorkflow, saveWorkflow, requirePhase } from "./workflow-state.js";
import { changedSourceFiles, pageImpact } from "./source-comparison.js";
import { atomicWrite, projectPath } from "../projects/storage.js";
import { validateDataset } from "./data-fill.js";
import { exportVersionHtml } from "../prototypes/version-export.js";
const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export class VersionWorkflow {
  private locks = new Set<string>();
  constructor(
    private projects: ProjectRepository,
    private versions: PrototypeRepository,
    private source: SourceProjectService,
  ) {}
  workspace(id: string) {
    return this.projects.context(id).workspace;
  }
  state(id: string): VersionWorkflowState {
    return readWorkflow(this.workspace(id));
  }
  save(id: string, state: VersionWorkflowState) {
    saveWorkflow(this.workspace(id), state);
  }
  private async locked<T>(id: string, run: () => Promise<T>) {
    if (this.locks.has(id) || this.source.state(id).task?.state === "running")
      throw new Error("请等待当前版本任务结束");
    this.locks.add(id);
    try {
      return await run();
    } finally {
      this.locks.delete(id);
    }
  }
  references(id: string) {
    return this.projects
      .releases(this.projects.shared(id).id)
      .filter((r) => r.id !== id)
      .flatMap((r) => {
        const s = this.source.state(r.id);
        return s.snapshot
          ? [{ id: r.id, name: r.name, pages: s.snapshot.pages.length }]
          : [];
      });
  }
  async import(id: string, path: string, referenceId?: string) {
    return this.locked(id, async () => {
      requirePhase(this.workspace(id), ["understand"]);
      if (referenceId && !this.references(id).some((r) => r.id === referenceId))
        throw new Error("请选择同项目的其他源码版本");
      const reference = referenceId ? this.source.state(referenceId) : null;
      const referenceWorkflow = referenceId ? this.state(referenceId) : null;
      const next = this.source.import(id, path);
      const workflow: VersionWorkflowState = {
        phase: "understand",
        datasets: {},
        notes: [],
      };
      this.save(id, workflow);
      if (!referenceId || !reference?.snapshot || !next.snapshot) return;
      const changed = changedSourceFiles(reference.snapshot, next.snapshot);
      const candidates =
        referenceWorkflow?.baseline?.candidates ?? reference.candidates;
      workflow.comparison = { referenceId, changedFiles: changed, pages: [] };
      for (const page of next.snapshot.pages) {
        const before = reference.snapshot.pages.find(
          (p) => p.file === page.file,
        );
        const versionId = before ? candidates[before.id] : undefined;
        const version = versionId
          ? this.versions.list(referenceId).find((v) => v.id === versionId)
          : undefined;
        let revision;
        try {
          revision = versionId
            ? this.source.revision(referenceId, versionId)
            : undefined;
        } catch {}
        const impact = pageImpact(
          page,
          changed,
          revision?.files ?? [],
          before,
          version?.approved,
        );
        if (impact.status === "reused" && revision) {
          await this.source.seed(
            id,
            { ...revision, snapshot: next.snapshot, pageId: page.id },
            undefined,
            true,
          );
          if (referenceWorkflow?.datasets[before!.id])
            workflow.datasets[page.id] = structuredClone(
              referenceWorkflow.datasets[before!.id],
            );
        }
        workflow.comparison.pages.push(impact);
        this.save(id, workflow);
      }
      for (const page of reference.snapshot.pages.filter(
        (p) => !next.snapshot!.pages.some((n) => n.file === p.file),
      ))
        workflow.comparison.pages.push({
          pageId: page.id,
          title: page.title,
          file: page.file,
          status: "removed",
          reason: "当前源码已删除此页面",
        });
      // Existing understanding is reference material; changed source still needs explicit review.
      const current = this.source.state(id);
      current.memory = reference.memory
        ? reference.memory +
          "\n\n## 本版本源码差异（待核对）\n" +
          workflow.comparison.pages
            .map((p) => `- ${p.title}：${p.reason}`)
            .join("\n")
        : "";
      atomicWrite(
        projectPath(this.workspace(id), "source-project/state.json"),
        JSON.stringify(current, null, 2),
      );
      this.save(id, workflow);
    });
  }
  private codeHash(id: string, versionId: string) {
    const r = this.source.revision(id, versionId);
    return hash({
      files: r.snapshot.files,
      overrides: r.overrides,
      ...(r.independent ? { independent: r.independent } : {}),
    });
  }
  async freeze(id: string) {
    return this.locked(id, async () => {
      requirePhase(this.workspace(id), ["understand"]);
      const s = this.source.state(id),
        w = this.state(id);
      if (!s.snapshot || !s.approvedMemoryHash)
        throw new Error("请先审核产品理解");
      if (!s.snapshot.pages.length)
        throw new Error("请至少保留一个页面再固定现状");
      const candidates: Record<string, string> = {},
        codeHashes: Record<string, string> = {};
      for (const page of s.snapshot.pages) {
        const vid = s.candidates[page.id];
        if (!vid || !this.versions.list(id).find((v) => v.id === vid)?.approved)
          throw new Error(`请先通过「${page.title}」`);
        this.source.assertValidated(id, vid);
        candidates[page.id] = vid;
        codeHashes[page.id] = this.codeHash(id, vid);
      }
      w.baseline = {
        snapshotId: s.snapshot.id,
        candidates,
        codeHashes,
        createdAt: new Date().toISOString(),
      };
      w.phase = "data";
      this.save(id, w);
    });
  }
  async beginIteration(id: string, skip: boolean) {
    return this.locked(id, async () => {
      requirePhase(this.workspace(id), ["data"]);
      const w = this.state(id);
      if (!w.baseline) throw new Error("请先固定现状基线");
      if (!w.navigation?.confirmed) throw new Error("请先识别并确认页面串联");
      for (const [pageId, vid] of Object.entries(w.baseline.candidates))
        if (this.codeHash(id, vid) !== w.baseline.codeHashes[pageId])
          throw new Error("现状基线已变化，请核对源码");
      for (const vid of Object.values(w.baseline.candidates))
        await this.source.seed(id, this.source.revision(id, vid), vid, true);
      w.phase = "iterate";
      w.dataSkipped = skip;
      this.save(id, w);
    });
  }
  mapNavigation(id: string, itemId: string, pageId: string | null) {
    requirePhase(this.workspace(id), ["data"]);
    const w = this.state(id);
    if (w.navigation?.progress?.status === "running")
      throw new Error("请先停止识别");
    const item = w.navigation?.items.find((i) => i.id === itemId);
    if (
      !item ||
      (pageId !== null &&
        !this.source.state(id).snapshot?.pages.some((p) => p.id === pageId))
    )
      throw new Error("菜单或页面不存在");
    item.pageId = pageId ?? undefined;
    item.ignored = pageId === null;
    item.reason =
      pageId === null ? "用户确认不纳入本版本导航" : "用户确认页面对应关系";
    w.navigation!.confirmed = false;
    delete w.export;
    this.save(id, w);
  }
  confirmNavigation(id: string) {
    requirePhase(this.workspace(id), ["data"]);
    const w = this.state(id),
      nav = w.navigation;
    if (!nav?.items.length || !nav.visitedUrls.length)
      throw new Error("请先从已登录的线上环境识别页面关系");
    if (nav.progress?.status === "running") throw new Error("请等待识别结束");
    if (nav.items.some((i) => !i.pageId && !i.ignored))
      throw new Error("请先匹配或忽略待确认项");
    if (!nav.items.some((i) => i.pageId && !i.ignored))
      throw new Error("请至少匹配一个页面");
    nav.confirmed = true;
    this.save(id, w);
  }
  dataset(id: string, pageId: string, json: string) {
    requirePhase(this.workspace(id), ["data"]);
    const w = this.state(id);
    if (
      !w.baseline?.candidates[pageId] ||
      typeof json !== "string" ||
      json.length > 1000000
    )
      throw new Error("页面或数据无效");
    const value = JSON.parse(json);
    if (
      !value ||
      !Array.isArray(value.responses) ||
      value.responses.length > 150 ||
      value.responses.some(
        (r: any) =>
          typeof r.url !== "string" ||
          !Object.hasOwn(r, "data") ||
          r.url.length > 2000,
      )
    )
      throw new Error("请提供包含 responses 的模拟数据 JSON");
    // Browser login state never enters prototype datasets.
    if (value.session || value.local || value.stores)
      throw new Error("数据填充仅接受接口演示数据，不导入登录状态或凭证");
    const before = this.codeHash(id, w.baseline.candidates[pageId]);
    if (before !== w.baseline.codeHashes[pageId])
      throw new Error("冻结源码发生变化");
    validateDataset(
      this.source.revision(id, w.baseline.candidates[pageId]).mocks,
      value,
    );
    delete w.datasets[pageId];
    w.datasets[pageId] = {
      responses: value.responses,
      ...(value.demo ? { demo: value.demo } : {}),
    };
    delete w.export;
    this.save(id, w);
  }
  notes(id: string, note: Omit<RequirementNote, "id"> & { id?: string }) {
    requirePhase(this.workspace(id), ["iterate"]);
    const w = this.state(id),
      s = this.source.state(id);
    if (
      !s.snapshot?.pages.some((p) => p.id === note.pageId) ||
      typeof note.text !== "string" ||
      !note.text.trim() ||
      note.text.length > 4000 ||
      String(note.elementId ?? "").length > 300 ||
      String(note.stateLabel ?? "").length > 200
    )
      throw new Error("请填写有效页面和不超过 4000 字的需求说明");
    const item = {
      id: note.id ?? randomUUID(),
      pageId: note.pageId,
      elementId: note.elementId,
      stateLabel: note.stateLabel,
      text: note.text.trim(),
    };
    w.notes = [...w.notes.filter((n) => n.id !== item.id), item];
    delete w.export;
    this.save(id, w);
  }
  removeNote(id: string, noteId: string) {
    requirePhase(this.workspace(id), ["iterate"]);
    const w = this.state(id);
    w.notes = w.notes.filter((n) => n.id !== noteId);
    delete w.export;
    this.save(id, w);
  }
  fingerprint(id: string) {
    const s = this.source.state(id),
      w = this.state(id);
    return hash({
      candidates: s.candidates,
      datasets: w.datasets,
      notes: w.notes,
      navigation: w.navigation?.items,
      phase: w.phase,
    });
  }
  compare(id: string, pageId: string) {
    const w = this.state(id),
      s = this.source.state(id),
      beforeId = w.baseline?.candidates[pageId],
      afterId = s.candidates[pageId];
    if (!beforeId || !afterId) throw new Error("该页面没有可比较的基线");
    const before = this.source.revision(id, beforeId),
      after = this.source.revision(id, afterId);
    if (before.independent || after.independent)
      return {
        beforeId,
        afterId,
        request: this.versions.details(id, afterId)?.request ?? "",
        files:
          before.independent?.html === after.independent?.html
            ? []
            : [
                {
                  path: "prototype.html",
                  before: (
                    before.independent?.html ?? this.versions.read(id, beforeId)
                  ).slice(0, 16000),
                  after: (
                    after.independent?.html ?? this.versions.read(id, afterId)
                  ).slice(0, 16000),
                },
              ],
      };
    const paths = [
      ...new Set([
        ...Object.keys(before.overrides),
        ...Object.keys(after.overrides),
      ]),
    ];
    const read = (revision: typeof before, path: string) =>
      revision.overrides[path] ??
      readFileSync(
        projectPath(
          this.workspace(id),
          `source-project/${revision.snapshot.id}/${path}`,
        ),
        "utf8",
      );
    const files = paths
      .map((path) => ({
        path,
        before: read(before, path),
        after: read(after, path),
      }))
      .filter((f) => f.before !== f.after)
      .map((f) => ({
        ...f,
        before: f.before.slice(0, 16000),
        after: f.after.slice(0, 16000),
      }));
    return {
      beforeId,
      afterId,
      request: this.versions.details(id, afterId)?.request ?? "",
      files,
    };
  }
  deliveryHtml(id: string, versionId: string): string {
    const w = this.state(id),
      details = this.versions.details(id, versionId);
    if (!w.baseline) return this.versions.read(id, versionId);
    if (
      w.phase !== "iterate" ||
      !details?.bundle ||
      !w.export ||
      w.export.fingerprint !== this.fingerprint(id)
    )
      throw new Error("请先审核并导出当前完整版本 HTML，再准备发布材料");
    const latest = this.versions.details(id, w.export.versionId);
    if (latest?.bundle?.coreFingerprint !== details.bundle.coreFingerprint)
      throw new Error("原型内容或数据已变化，请重新生成文档及截图");
    return this.versions.read(id, w.export.versionId);
  }
  async export(id: string) {
    return this.locked(id, async () => {
      requirePhase(this.workspace(id), ["data", "iterate"]);
      const s = this.source.state(id),
        w = this.state(id);
      if (!s.snapshot || !w.baseline)
        throw new Error("请先完成页面绘制并固定现状");
      const beforeFingerprint = this.fingerprint(id);
      const pages = [];
      for (const page of s.snapshot.pages) {
        const vid = s.candidates[page.id];
        if (!vid || !this.versions.list(id).find((v) => v.id === vid)?.approved)
          throw new Error(`请先审核「${page.title}」的当前方案`);
        this.source.assertValidated(id, vid);
        pages.push({
          id: page.id,
          title: page.title,
          route: page.route,
          html: await this.source.previewHtml(id, vid),
        });
      }
      const fingerprint = this.fingerprint(id);
      if (fingerprint !== beforeFingerprint)
        throw new Error("方案在导出过程中变化，请重新导出");
      if (w.export?.fingerprint === fingerprint) {
        this.versions.read(id, w.export.versionId);
        return w.export;
      }
      const html = exportVersionHtml(
        this.projects.context(id).name,
        pages,
        w.notes,
        w.navigation,
      );
      const version = this.versions.create(id, html, [], null, {
        request: "本迭代全部已审核页面与需求说明",
        changes: { added: [], removed: [], changed: [], sourceChanged: true },
        bundle: {
          fingerprint,
          coreFingerprint: hash({
            candidates: s.candidates,
            datasets: w.datasets,
            navigation: w.navigation?.items,
          }),
          pageIds: pages.map((p) => p.id),
          context: JSON.stringify({
            pages: s.snapshot.pages,
            notes: w.notes,
            changes: s.snapshot.pages.map((p) => ({
              page: p.title,
              request: this.versions.details(id, s.candidates[p.id])?.request,
              modifiedFiles: Object.keys(
                this.source.revision(id, s.candidates[p.id]).overrides,
              ),
            })),
          }).slice(0, 45000),
        },
        page: {
          taskId: "release",
          title: this.projects.context(id).name,
          module: "版本交付",
        },
      });
      this.versions.approve(id, version.id);
      const path = projectPath(
        this.workspace(id),
        `exports/${version.id}.html`,
      );
      atomicWrite(path, html);
      w.export = {
        versionId: version.id,
        fingerprint,
        path,
        createdAt: new Date().toISOString(),
      };
      this.save(id, w);
      return w.export;
    });
  }
}
