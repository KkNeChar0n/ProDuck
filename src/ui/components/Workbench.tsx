import { taskFeedback } from "../../contracts/task-feedback";
import { ValidationReport } from "./ValidationReport";
import { ModuleUnderstanding } from "./ModuleUnderstanding";
import { ReferencePanel } from "./ReferencePanel";
import { reviewSections } from "../../contracts/page-groups";
import { DataFillPanel } from "./DataFillPanel";
import { IterationDelivery } from "./IterationDelivery";
import type { VersionWorkflowState } from "../../contracts/version-workflow";
import { PrototypeCanvas } from "./PrototypeCanvas";
import { createPortal } from "react-dom";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ElementSelection,
  PrototypeVersion,
  PrototypeDetails,
  PrototypeComparison,
} from "../../contracts/workbench";
import type { SourceProjectState } from "../../contracts/source-project";
import { desktop, errorText } from "../bridge";
import { ProjectSources } from "./ProjectSources";
import { PrototypeChecks } from "./PrototypeChecks";
export type WorkbenchStep =
  "sources" | "understand" | "draw" | "data" | "iterate";
export interface PrototypeContext {
  mode?: "correction" | "iteration";
  element?: ElementSelection | null;
  picks: ElementSelection[];
  picking: boolean;
  togglePicker: () => Promise<void>;
  contentHash: string;
  versionId: string;
  captureId: string;
}
export function Workbench({
  projectId,
  visible,
  onContext,
  onStep,
  onDocuments,
}: {
  projectId: string;
  visible: boolean;
  onContext: (v: PrototypeContext | null) => void;
  onStep: (step: WorkbenchStep) => void;
  onDocuments: () => void;
}) {
  const [host, setHost] = useState<HTMLElement | null>(null),
    [workflow, setWorkflow] = useState<VersionWorkflowState>({
      phase: "understand",
      datasets: {},
      notes: [],
    }),
    [references, setReferences] = useState<
      { id: string; name: string; pages: number }[]
    >([]),
    [importMode, setImportMode] = useState("full"),
    [referenceId, setReferenceId] = useState(""),
    [step, setStep] = useState<WorkbenchStep>("sources"),
    [path, setPath] = useState(""),
    [state, setState] = useState<SourceProjectState | null>(null),
    [versions, setVersions] = useState<PrototypeVersion[]>([]),
    [selected, setSelected] = useState(""),
    [details, setDetails] = useState<PrototypeDetails | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [retrying, setRetrying] = useState(false),
    [ready, setReady] = useState(false),
    [runtimeIssue, setRuntimeIssue] = useState<string | null>(null),
    [reload, setReload] = useState(0),
    [picking, setPicking] = useState(false),
    [picks, setPicks] = useState<ElementSelection[]>([]),
    [stateLabel, setStateLabel] = useState(""),
    [notice, setNotice] = useState(""),
    [compareId, setCompareId] = useState(""),
    [comparison, setComparison] = useState<PrototypeComparison | null>(null);
  const known = useRef("");
  const currentPage = state?.snapshot?.pages.find(
    (p) => p.id === details?.page?.taskId,
  );
  const current = versions.find((v) => v.id === selected),
    running = state?.task?.state === "running";
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const lockReason = running
    ? "当前有任务正在执行；需要进行其他操作时，请先点击上方“停止”。"
    : busy
      ? "正在处理上一项操作，请稍候。"
      : "";
  const frozen = Object.values(workflow.baseline?.candidates ?? {}).includes(
    selected,
  );
  const historical =
    !!state?.archivedPrototypeIds?.includes(selected) ||
    (!!details?.sourceProject &&
      !!state?.snapshot &&
      details.sourceProject.snapshotId !== state.snapshot.id);
  const selfCheckReason =
    lockReason ||
    (historical
      ? "这是之前导入源码的历史原型，请从当前页面清单选择或制作原型。"
      : "") ||
    (frozen ? "这是已固定的现状基线，请进入正式迭代后在副本中自检。" : "");
  const approvalReason =
    lockReason ||
    (historical ? "历史原型仅供查看，请先制作当前版本原型。" : "") ||
    (!ready ? "正在加载原型。" : current?.approved ? "当前页已通过。" : "");
  const taskReviewed =
    !!state?.task?.reviewedVersionId &&
    versions.some((v) => v.id === state.task?.reviewedVersionId && v.approved);
  const togglePicker = useCallback(async () => {
    await desktop().workbench.selectionMode(projectId, !picking);
    setPicking(!picking);
  }, [projectId, picking]);
  useEffect(() => {
    onStep(step);
    if (!["draw", "iterate"].includes(step) && picking) {
      void desktop().workbench.selectionMode(projectId, false);
      setPicking(false);
      setPicks([]);
    }
  }, [step, onStep, projectId, picking]);
  async function perform(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const refresh = useCallback(async () => {
    const [s, v, w, refs] = await Promise.all([
      desktop().sourceProject.state(projectId),
      desktop().workbench.versions(projectId),
      desktop().versionWorkflow.state(projectId),
      desktop().versionWorkflow.references(projectId),
    ]);
    setState(s);
    setVersions(v);
    setWorkflow(w);
    setReferences(refs);
    setStep((previous) =>
      w.phase === "data"
        ? "data"
        : w.phase === "iterate"
          ? "iterate"
          : ["data", "iterate"].includes(previous)
            ? "sources"
            : previous,
    );
    const eligible =
      w.phase === "understand" && s.snapshot
        ? v.filter((item) => Object.values(s.candidates).includes(item.id))
        : v;
    const latest = eligible[0]?.id || "";
    const key = projectId + ":" + (s.snapshot?.id || "") + ":" + latest;
    if (key !== known.current) {
      known.current = key;
      setSelected(latest);
    }
  }, [projectId]);
  useEffect(() => {
    setHost(document.getElementById("workbench-controls"));
    let alive = true,
      inFlight = false;
    const poll = async () => {
      if (!alive || inFlight) return;
      inFlight = true;
      try {
        await refresh();
      } catch (e) {
        if (alive) setError(errorText(e));
      } finally {
        inFlight = false;
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 1200);
    return () => {
      alive = false;
      clearInterval(timer);
      void desktop().workbench.hide();
      onContext(null);
    };
  }, [projectId, refresh]);
  const pendingRoute = useRef<string | undefined>(undefined);
  useEffect(
    () =>
      desktop().workbench.onRoute((route) => {
        if (!state?.snapshot) return;
        const path = route.split("?")[0];
        const exact = state.snapshot.pages.filter((p) => p.route === path);
        const targets = exact.length
          ? exact
          : state.snapshot.pages.filter(
              (p) =>
                p.route === path ||
                new RegExp(
                  "^" +
                    p.route
                      .split("/")
                      .map((s) =>
                        s.startsWith(":")
                          ? "[^/]+"
                          : s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
                      )
                      .join("/") +
                    "$",
                ).test(path),
            );
        if (targets.length !== 1) {
          setError(
            "该跳转尚未确认对应页面，请在右侧说明目标；不会自动制作替代页面。",
          );
          return;
        }
        const versionId = state.candidates[targets[0].id];
        if (!versionId) {
          setError(
            `目标页面「${targets[0].title}」尚未制作，请按模块顺序制作后再体验。`,
          );
          return;
        }
        pendingRoute.current = route;
        setError("");
        setSelected(versionId);
        setReload((value) => value + 1);
      }),
    [state],
  );
  useEffect(() => {
    setReady(false);
    setRuntimeIssue(null);
    setPicks([]);
    setPicking(false);
    setComparison(null);
    if (!selected) {
      setDetails(null);
      void desktop().workbench.hide();
      onContext(null);
      return;
    }
    let alive = true;
    void desktop()
      .workbench.loadPrototype(projectId, selected, pendingRoute.current)
      .then(() => {
        pendingRoute.current = undefined;
        return desktop().workbench.details(projectId, selected);
      })
      .then((d) => {
        if (alive) {
          setDetails(d);
          setReady(true);
        }
      })
      .catch((e) => {
        if (alive) setError(errorText(e));
      });
    return () => {
      alive = false;
    };
  }, [projectId, selected, reload, JSON.stringify(workflow.datasets)]);
  useEffect(() => {
    if (!ready || !selected) return;
    let alive = true,
      polling = false;
    const poll = async () => {
      if (polling) return;
      polling = true;
      try {
        const issue = await desktop().workbench.runtimeIssue(
          projectId,
          selected,
        );
        if (alive) setRuntimeIssue(issue);
      } catch (error) {
        if (alive) setError(errorText(error));
      } finally {
        polling = false;
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [projectId, selected, ready]);
  useEffect(() => {
    if (!picking || !ready) return;
    let active = true;
    const timer = setInterval(
      () =>
        void desktop()
          .workbench.takeSelections(projectId, selected)
          .then((v) => {
            if (active && v.length) setPicks(v);
          })
          .catch((e) => setError(errorText(e))),
      300,
    );
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [projectId, selected, picking, ready]);
  useEffect(() => {
    onContext(
      ["draw", "iterate"].includes(step) &&
        ready &&
        current &&
        !details?.bundle &&
        !historical &&
        !(
          workflow.phase === "iterate" &&
          Object.values(workflow.baseline?.candidates ?? {}).includes(
            current.id,
          )
        )
        ? {
            mode: workflow.phase === "iterate" ? "iteration" : "correction",
            versionId: current.id,
            contentHash: current.contentHash,
            captureId: current.sourceRefs[0] ?? "",
            picks,
            element: picks.at(-1),
            picking,
            togglePicker,
          }
        : null,
    );
  }, [
    step,
    ready,
    current,
    picks,
    picking,
    togglePicker,
    onContext,
    workflow.phase,
    details?.bundle,
    historical,
  ]);
  const controls = (
    <section className="source-workflow">
      <nav className="workflow-phases" aria-label="版本阶段">
        {[
          ["understand", "1 理解产品"],
          ["data", "2 数据与串联"],
          ["iterate", "3 正式迭代"],
        ].map(([key, label]) => (
          <span key={key} className={workflow.phase === key ? "active" : ""}>
            {label}
          </span>
        ))}
      </nav>
      {workflow.phase === "understand" && (
        <nav className="source-steps" aria-label="原型工作流程">
          {[
            ["sources", "1 交接资料"],
            ["understand", "2 理解产品"],
            ["draw", "3 绘制原型"],
          ].map(([key, label]) => (
            <button
              key={key}
              className={step === key ? "active" : ""}
              onClick={() => setStep(key as WorkbenchStep)}
            >
              {label}
            </button>
          ))}
        </nav>
      )}
      {error && (
        <p className="error" role="alert">
          {taskFeedback(error)}
        </p>
      )}
      {["draw", "iterate"].includes(step) && runtimeIssue && (
        <div className="error prototype-runtime-error" role="alert">
          <strong>原型运行异常</strong>
          <p>{runtimeIssue}</p>
          <p>
            页面尚未正常运行，请重新加载；若仍失败，可在调整要求中附上此错误。
          </p>
          <button
            disabled={!ready || busy}
            onClick={() => setReload((value) => value + 1)}
          >
            重新加载原型
          </button>
        </div>
      )}
      {state?.task &&
        (running ||
          (step === "understand" && state.task.action === "understand") ||
          (["draw", "iterate"].includes(step) &&
            state.task.action !== "understand")) && (
          <div
            className={`source-task ${running ? "is-running" : ""}`}
            role="status"
          >
            <strong>
              {taskReviewed
                ? "已人工验收"
                : running
                  ? "正在处理"
                  : state.task.state === "succeeded"
                    ? ["draw", "iterate"].includes(step)
                      ? runtimeIssue
                        ? "原型运行异常"
                        : "原型已生成，待体验审核"
                      : "任务完成"
                    : state.task.state === "waiting-input"
                      ? "等待你的回答"
                      : state.task.state === "cancelled"
                        ? "已停止"
                        : "未完成"}
            </strong>
            <p>
              {taskReviewed
                ? "你已确认当前原型可用，原检查记录仍保留供参考。"
                : ["draw", "iterate"].includes(step) &&
                    state.task.state === "succeeded"
                  ? runtimeIssue
                    ? "生成完成，但页面运行失败，请先处理上方错误。"
                    : "请确认页面可正常操作后再通过审核。"
                  : (state.task.retryBlocked &&
                      taskFeedback(state.task.retryBlocked)) ||
                    taskFeedback(state.task.message)}
            </p>
            {running && (
              <small>
                {state.task.characters
                  ? `模型已输出 ${state.task.characters.toLocaleString()} 字符`
                  : "尚未收到模型输出"}{" "}
                · 已用时{" "}
                {Math.max(
                  0,
                  Math.floor((now - Date.parse(state.task.startedAt)) / 1000),
                )}{" "}
                秒
              </small>
            )}
            {running ? (
              <button
                onClick={() =>
                  void perform(async () => {
                    await desktop().sourceProject.cancel(projectId);
                    await refresh();
                  })
                }
              >
                停止
              </button>
            ) : (
              ["failed", "cancelled"].includes(state.task.state) &&
              (state.task.retryBlocked ? (
                <button
                  disabled={busy}
                  onClick={() => {
                    setSelected(
                      versions.find((v) =>
                        Object.values(state.candidates).includes(v.id),
                      )?.id || "",
                    );
                    setStep("draw");
                    setError("");
                    setNotice(
                      "已返回当前页面清单，请从尚未制作的页面开始。历史原型仍保留在原型版本中。",
                    );
                  }}
                >
                  返回当前页面清单
                </button>
              ) : (
                <button
                  disabled={busy || retrying}
                  onClick={() =>
                    void perform(async () => {
                      setRetrying(true);
                      setNotice("正在重新启动任务…");
                      try {
                        const result =
                          await desktop().sourceProject.retry(projectId);
                        setState(result);
                        if (result.task?.state === "failed") {
                          setError(
                            "重试未完成：" +
                              (result.task.retryBlocked || result.task.message),
                          );
                          setNotice("");
                        } else
                          setNotice(
                            result.task?.state === "waiting-input"
                              ? "任务已恢复，等待你回答当前问题。"
                              : "本次重试已结束，请查看任务结果。",
                          );
                        await refresh();
                      } catch (error) {
                        setNotice("");
                        throw error;
                      } finally {
                        setRetrying(false);
                      }
                    })
                  }
                >
                  {retrying ? "正在重试…" : "重试此任务"}
                </button>
              ))
            )}
          </div>
        )}
      {busy && !running && (
        <p className="notice" role="status">
          正在处理上一项操作，完成后恢复按钮。
        </p>
      )}
      {step === "sources" && (
        <>
          <ProjectSources projectId={projectId} />
          <div className="source-actions">
            <button className="primary" onClick={() => setStep("understand")}>
              继续理解产品
            </button>
            <button className="quiet" onClick={() => setStep("understand")}>
              跳过，暂无交接资料
            </button>
          </div>
        </>
      )}
      {step === "understand" && (
        <>
          <h3>理解产品</h3>
          <p className="muted">
            结合源码、浏览器视觉参考和交接资料理解产品。源码只作依据，不运行原工程。审核后逐页绘制独立原型。
          </p>
          <ReferencePanel
            projectId={projectId}
            state={state}
            onChange={refresh}
            disabled={busy || running}
          />
          {references.length > 0 && (
            <div className="source-import-mode">
              <label>
                绘制方式
                <select
                  aria-label="绘制方式"
                  value={importMode}
                  onChange={(e) => setImportMode(e.target.value)}
                >
                  <option value="full">完全重绘 · 本版本从头开始</option>
                  <option value="compare">对比重绘 · 复用未变化页面</option>
                </select>
              </label>
              {importMode === "compare" && (
                <label>
                  参考版本
                  <select
                    aria-label="参考版本"
                    value={referenceId}
                    onChange={(e) => setReferenceId(e.target.value)}
                  >
                    <option value="">选择其他版本</option>
                    {references.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} · {r.pages} 页
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}
          <label>
            本地项目目录
            <input
              aria-label="本地项目目录"
              value={path}
              onChange={(e) => setPath(e.target.value)}
              placeholder="/Users/你的用户名/项目目录"
            />
          </label>
          <div className="source-actions">
            <button
              disabled={
                busy ||
                running ||
                !path.trim() ||
                (importMode === "compare" && !referenceId)
              }
              onClick={() =>
                void perform(async () => {
                  await desktop().versionWorkflow.import(
                    projectId,
                    path,
                    importMode === "compare" ? referenceId : undefined,
                  );
                  await refresh();
                  setStep("understand");
                })
              }
            >
              导入源码
            </button>
            <button
              disabled={busy || running}
              onClick={() =>
                void perform(async () => {
                  await desktop().versionWorkflow.import(
                    projectId,
                    undefined,
                    importMode === "compare" ? referenceId : undefined,
                  );
                  await refresh();
                  setStep("understand");
                })
              }
            >
              选择文件夹
            </button>
          </div>
          {workflow.comparison && (
            <details className="source-comparison" open>
              <summary>
                对比结果 · {workflow.comparison.changedFiles.length} 个文件变化
              </summary>
              {workflow.comparison.pages.map((p) => (
                <p key={p.pageId}>
                  <strong>
                    {
                      {
                        added: "新增",
                        changed: "重绘",
                        removed: "删除",
                        reused: "已复用",
                        review: "待检查",
                      }[p.status]
                    }{" "}
                    · {p.title}
                  </strong>
                  <small>{p.reason}</small>
                </p>
              ))}
            </details>
          )}
          {state?.snapshot && (
            <p className="notice">
              已导入 {state.snapshot.name} · {state.snapshot.pages.length} 页
            </p>
          )}
          {state?.snapshot ? (
            <>
              <p>
                {state.snapshot.name} · {state.snapshot.pages.length} 个页面
              </p>
              {state.snapshot.warnings.map((w) => (
                <p className="notice" key={w}>
                  {w}
                </p>
              ))}
              <ModuleUnderstanding
                id={projectId}
                state={state}
                disabled={busy || running}
                refresh={refresh}
                draw={() => setStep("draw")}
              />
            </>
          ) : (
            <p className="muted">
              导入源码，或在上方读取浏览器页面后开始理解。两种依据可结合使用。
            </p>
          )}
        </>
      )}
      {["draw", "iterate"].includes(step) && (
        <>
          <h3>{step === "iterate" ? "正式迭代 · 原型修改" : "逐页制作"}</h3>
          {step === "draw" && (
            <ReferencePanel
              projectId={projectId}
              state={state}
              currentPageId={currentPage?.id}
              onChange={refresh}
              disabled={busy || running}
            />
          )}
          <p className="muted">
            {step === "iterate"
              ? "选择页面提出本次设计要求，审核改动后统一导出版本。"
              : "依据页面参考绘制独立原型，内置演示数据。按模块逐页制作并验收。"}
          </p>
          {!state?.approvedMemoryHash && (
            <button onClick={() => setStep("understand")}>
              先审核产品理解
            </button>
          )}
          {selected && details?.sourceProject && (
            <section className="prototype-self-check" aria-label="原型自检">
              {!details.sourceProject.sourceNative && (
                <p className="muted">
                  这是之前生成的页面。有源码时可在下方选择「按新方式重绘」，直接保留原组件和样式，原版本仍保留。
                </p>
              )}
              <strong>
                {runtimeIssue
                  ? "运行出现新异常，请重新自检修复"
                  : details.selfValidation?.status === "passed"
                    ? details.selfValidation.scenarioCount
                      ? "场景自检通过，可开始人工验收"
                      : "基础检查通过，请补充完整交互自检"
                    : details.selfValidation?.status === "failed"
                      ? "部分场景尚未自动确认，可手动验收"
                      : "此页面尚未完成自动自检"}
              </strong>
              {details.selfValidation && (
                <ValidationReport report={details.selfValidation} />
              )}
              <button
                disabled={!!selfCheckReason}
                title={selfCheckReason || "运行交互检查并修复"}
                onClick={() =>
                  void perform(async () => {
                    await desktop().sourceProject.validate(projectId, selected);
                    await refresh();
                  })
                }
              >
                重新自检并修复
              </button>
              {selfCheckReason && <p className="muted">{selfCheckReason}</p>}
            </section>
          )}
          {selected && current && !details?.bundle && (
            <section className="page-review-card" aria-label="当前页面验收">
              <small>当前验收页面</small>
              {details?.foundation && (
                <small>
                  {details.foundation.kind === "source-native"
                    ? "原组件与CSS直接渲染"
                    : details.foundation.kind === "browser"
                      ? "已复用浏览器页面外观"
                      : details.foundation.kind === "source"
                        ? "已复用源码页面外观"
                        : "根据页面依据补画"}{" "}
                  ·{" "}
                  {details.foundation.nodes
                    ? `${details.foundation.nodes} 个结构节点`
                    : details.foundation.kind === "source-native"
                      ? "前端临时数据"
                      : "未取得可复用底稿"}
                </small>
              )}
              {!!details?.foundation?.notes.length && (
                <details>
                  <summary>页面底稿说明</summary>
                  {details.foundation.notes.map((n, i) => (
                    <p key={i}>{n}</p>
                  ))}
                </details>
              )}
              <strong>
                {currentPage?.title ?? details?.page?.title ?? "当前原型"}
              </strong>
              <p>
                {currentPage?.description ?? "请检查当前原型的内容与交互。"}
              </p>
              <p className="muted">
                {currentPage?.reviewHint ??
                  "确认布局与主要操作符合预期后通过。"}
              </p>
              <button
                className="primary"
                disabled={!!approvalReason}
                title={approvalReason || "通过当前页面"}
                onClick={() =>
                  void perform(async () => {
                    await desktop().workbench.approve(projectId, selected, {
                      manual: true,
                    });
                    setDetails(
                      await desktop().workbench.details(projectId, selected),
                    );
                    await refresh();
                  })
                }
              >
                {current.approved ? "当前页已通过" : "人工确认通过"}
              </button>
              <small>
                {current.approved && details?.approval?.mode === "manual"
                  ? "已人工通过 · 原检查记录保留"
                  : !current.approved
                    ? "确认原型可用后即可通过，无需等待自动检查全部通过；检查记录会保留。"
                    : ""}
              </small>
              {!current.approved && approvalReason && (
                <small>{approvalReason}</small>
              )}
            </section>
          )}
          <div className="source-page-list">
            {reviewSections(
              state?.snapshot?.pages ?? [],
              new Set(
                (state?.snapshot?.pages ?? [])
                  .filter(
                    (p) =>
                      versions.find((v) => v.id === state?.candidates[p.id])
                        ?.approved,
                  )
                  .map((p) => p.id),
              ),
            ).map((section) => (
              <section
                className="page-review-section"
                data-approved={section.approved}
                key={section.title}
              >
                <h3>
                  {section.title} ·{" "}
                  {section.groups.reduce((n, g) => n + g.pages.length, 0)} 页
                </h3>
                {section.groups.map((group) => (
                  <section className="source-module" key={group.id}>
                    <h3>
                      {group.title} <small>{group.pages.length} 页</small>
                    </h3>
                    <p className="muted">按列表 → 新增 → 编辑 → 详情顺序制作</p>
                    {group.pages.map((p) => {
                      const version = versions.find(
                        (v) => v.id === state?.candidates[p.id],
                      );
                      return (
                        <div
                          className={`source-page ${version?.id === selected ? "is-current" : ""}`}
                          key={p.id}
                        >
                          <div>
                            <strong>
                              {p.role} · {p.title}
                            </strong>
                            <p className="page-description">
                              {p.description ?? "页面说明待补充。"}
                            </p>
                            <small className="page-review-hint">
                              {p.reviewHint}
                            </small>
                            <small>{p.file}</small>
                            <small>
                              {p.parentPageId
                                ? "所属列表：" +
                                  state?.snapshot?.pages.find(
                                    (x) => x.id === p.parentPageId,
                                  )?.title
                                : p.relationshipEvidence}
                            </small>
                            {!!p.relatedPageIds?.length && (
                              <small>
                                关联：
                                {p.relatedPageIds
                                  .map(
                                    (id) =>
                                      state?.snapshot?.pages.find(
                                        (x) => x.id === id,
                                      )?.title,
                                  )
                                  .filter(Boolean)
                                  .join("、")}
                              </small>
                            )}
                            {!!p.unresolvedRoutes?.length && (
                              <small>
                                待确认跳转：{p.unresolvedRoutes.join("、")}
                              </small>
                            )}
                            <small>
                              {version
                                ? version.approved
                                  ? "已通过"
                                  : "待体验审核"
                                : "尚未制作"}
                            </small>
                          </div>
                          <div className="page-task-actions">
                            {version && (
                              <button onClick={() => setSelected(version.id)}>
                                {version.id === selected ? "正在查看" : "查看"}
                              </button>
                            )}
                            {workflow.phase === "understand" && (
                              <button
                                disabled={
                                  busy ||
                                  running ||
                                  !state?.approvedMemoryHash ||
                                  (!version &&
                                    state?.snapshot?.pages.find(
                                      (x) => !state?.candidates[x.id],
                                    )?.id !== p.id)
                                }
                                onClick={() =>
                                  void perform(async () => {
                                    await desktop().sourceProject.generate(
                                      projectId,
                                      p.id,
                                      !!version,
                                    );
                                    await refresh();
                                  })
                                }
                              >
                                {version ? "按新方式重绘" : "制作独立原型"}
                              </button>
                            )}
                            {workflow.phase === "understand" && (
                              <button
                                className="text-delete"
                                disabled={busy || running}
                                onClick={() =>
                                  void perform(async () => {
                                    const removed =
                                      await desktop().sourceProject.deletePage(
                                        projectId,
                                        p.id,
                                      );
                                    if (removed) {
                                      if (
                                        currentPage?.id === p.id ||
                                        version?.id === selected
                                      ) {
                                        setSelected("");
                                        setDetails(null);
                                        await desktop().workbench.hide();
                                      }
                                      await refresh();
                                    }
                                  })
                                }
                              >
                                删除
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </section>
                ))}
                {!section.approved && (
                  <>
                    {" "}
                    {step === "draw" && workflow.phase === "understand" && (
                      <>
                        <button
                          disabled={
                            busy ||
                            running ||
                            !state?.approvedMemoryHash ||
                            !Object.keys(state?.candidates ?? {}).length
                          }
                          onClick={() =>
                            void perform(async () => {
                              if (
                                await desktop().sourceProject.restartDrawing(
                                  projectId,
                                )
                              ) {
                                setSelected("");
                                setPicks([]);
                                setPicking(false);
                                await refresh();
                              }
                            })
                          }
                        >
                          重新绘制全部页面
                        </button>
                        {!!state?.archivedPrototypeIds?.length &&
                          !Object.keys(state.candidates).length && (
                            <p role="status">
                              已保留最新产品理解，请从第一页点击「制作独立原型」。旧原型可在「原型版本」中查看。
                            </p>
                          )}
                      </>
                    )}
                  </>
                )}
              </section>
            ))}
          </div>
        </>
      )}
      {step === "draw" && (
        <button
          className="primary freeze-baseline"
          disabled={
            busy ||
            running ||
            !state?.snapshot?.pages.length ||
            !state?.snapshot?.pages.every(
              (p) =>
                versions.find((v) => v.id === state?.candidates[p.id])
                  ?.approved,
            )
          }
          onClick={() =>
            void perform(async () => {
              await desktop().versionWorkflow.freeze(projectId);
              await refresh();
            })
          }
        >
          全部审核完成，固定现状并进入数据填充
        </button>
      )}
      {step === "data" && (
        <DataFillPanel
          id={projectId}
          workflow={workflow}
          preview={setSelected}
          pages={state?.snapshot?.pages ?? []}
          busy={busy}
          select={(pageId) => {
            const vid = workflow.baseline?.candidates[pageId];
            if (vid) setSelected(vid);
          }}
          run={(fn) =>
            void perform(async () => {
              await fn();
              await refresh();
              setReload((v) => v + 1);
            })
          }
        />
      )}
      {step === "iterate" && (
        <IterationDelivery
          id={projectId}
          workflow={workflow}
          page={currentPage}
          picks={picks}
          busy={busy}
          run={(fn) =>
            void perform(async () => {
              await fn();
              await refresh();
            })
          }
          onExport={setSelected}
          select={setSelected}
          onDocuments={onDocuments}
        />
      )}
      {["draw", "iterate"].includes(step) && versions.length > 0 && (
        <details className="source-version-tools">
          <summary>
            原型版本 ·{" "}
            {historical || !selected
              ? "历史记录可查看"
              : current?.approved
                ? "已通过"
                : "候选待审核"}
          </summary>
          <label>
            原型版本
            <select
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
            >
              <option value="">选择历史原型查看</option>
              {versions.map((v, i) => (
                <option key={v.id} value={v.id}>
                  {state?.archivedPrototypeIds?.includes(v.id) ? "历史 · " : ""}
                  {versions.length - i} · {v.approved ? "已通过" : "候选"} ·{" "}
                  {new Date(v.createdAt).toLocaleTimeString()}
                </option>
              ))}
            </select>
          </label>
          <div className="source-actions">
            <button
              disabled={!selected || !ready || busy}
              onClick={() => void perform(togglePicker)}
            >
              {picking ? "结束拾取" : "拾取元素"}
            </button>
            <button
              disabled={!selected || busy || running}
              onClick={() =>
                void perform(async () => {
                  await desktop().workbench.restore(projectId, selected);
                  await refresh();
                })
              }
            >
              从此版恢复
            </button>
          </div>
          {selected && (
            <PrototypeChecks
              key={selected}
              projectId={projectId}
              versionId={selected}
              onChange={() => void refresh()}
            />
          )}
          {details && (
            <p className="muted">
              {details.sourceProject?.file}
              <br />
              {details.request}
            </p>
          )}
          <details>
            <summary>版本对比</summary>
            <select
              value={compareId}
              onChange={(e) => setCompareId(e.target.value)}
            >
              <option value="">选择版本</option>
              {versions
                .filter((v) => v.id !== selected)
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.createdAt}
                  </option>
                ))}
            </select>
            <button
              disabled={!compareId}
              onClick={() =>
                void perform(async () =>
                  setComparison(
                    await desktop().workbench.compare(
                      projectId,
                      compareId,
                      selected,
                    ),
                  ),
                )
              }
            >
              比较
            </button>
            {comparison && (
              <>
                <p>{comparison.identical ? "内容相同" : "内容有变化"}</p>
                <pre>{comparison.before.slice(0, 12000)}</pre>
                <pre>{comparison.after.slice(0, 12000)}</pre>
              </>
            )}
          </details>
          {current?.approved && (
            <>
              <label>
                文档截图名称
                <input
                  value={stateLabel}
                  onChange={(e) => setStateLabel(e.target.value)}
                  placeholder="例如：列表 / 新建弹窗"
                />
              </label>
              <button
                disabled={!ready || !stateLabel.trim() || busy}
                onClick={() =>
                  void perform(async () => {
                    await desktop().documents.saveState(
                      projectId,
                      selected,
                      stateLabel,
                    );
                    setNotice("已保存文档截图");
                    setStateLabel("");
                  })
                }
              >
                保存当前状态截图
              </button>
            </>
          )}
          {notice && <p role="status">{notice}</p>}
        </details>
      )}
    </section>
  );
  return (
    <>
      <PrototypeCanvas
        projectId={projectId}
        versionId={selected}
        ready={ready}
        visible={visible}
        viewport={details?.page?.viewport}
        title={currentPage?.title ?? details?.page?.title}
        picking={picking}
        onError={setError}
        onDrag={() => {
          if (picking) {
            void desktop().workbench.selectionMode(projectId, false);
            setPicking(false);
          }
        }}
      />
      {host && visible && createPortal(controls, host)}
    </>
  );
}
