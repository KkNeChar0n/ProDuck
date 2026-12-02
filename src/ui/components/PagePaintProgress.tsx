import { pendingPageReview } from "../../prototypes/page-gate";
import type { PrototypeVersion } from "../../contracts/workbench";
import { useEffect, useState } from "react";
import type { DiscoveryRun, DiscoveryState } from "../../contracts/discovery";
import { desktop, errorText } from "../bridge";
import { latestDescendant } from "../../prototypes/lineage";
export function PagePaintProgress({
  projectId,
  onOpen,
  onStatus,
}: {
  projectId: string;
  onOpen: (id: string) => void;
  onStatus?: (text: string) => void;
}) {
  const [versions, setVersions] = useState<PrototypeVersion[]>([]);
  const [run, setRun] = useState<DiscoveryRun | null>(null),
    [activity, setActivity] = useState<DiscoveryState["activity"]>(null),
    [stopping, setStopping] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true,
      loading = false;
    const poll = async () => {
      if (loading) return;
      loading = true;
      try {
        const [s, v] = await Promise.all([
          desktop().discovery.state(projectId),
          desktop().workbench.versions(projectId),
        ]);
        if (alive) {
          setRun(s.run);
          setVersions(v);
          setActivity(s.activity);
        }
      } catch (e) {
        if (alive) setError(errorText(e));
      } finally {
        loading = false;
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 1500);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [projectId]);
  useEffect(() => {
    const tasks = run?.pageTasks ?? [],
      failed = tasks.filter((p) => p.state === "failed").length;
    onStatus?.(
      tasks.length
        ? `已完成 ${tasks.filter((p) => p.state === "done").length}/${tasks.length} 页${failed ? ` · ${failed} 页失败，展开可重试` : ""}`
        : "",
    );
  }, [run, onStatus]);
  if (!run?.pageTasks?.length) return null;
  const tasks = run.pageTasks,
    done = tasks.filter((p) => p.state === "done").length;
  return (
    <section className="page-paint-progress" aria-label="逐页绘制任务">
      <strong>
        页面清单 · 已生成 {done}/{tasks.length} 页 · 已通过{" "}
        {
          tasks.filter(
            (t) =>
              t.versionId &&
              versions.find(
                (v) => v.id === latestDescendant(versions, t.versionId!),
              )?.approved,
          ).length
        }{" "}
        页
      </strong>
      <p className="muted">
        选择一页开始制作，保留页面底稿并补充模拟交互。生成后请查看原型、完成检查并通过，再手动选择下一页；不会自动连画。
      </p>
      {(activity || run.state === "running" || run.phase === "generating") && (
        <div role="status">
          <p>
            {activity?.stopping
              ? "正在停止：不会开始后续页面，已有成果保留。"
              : "当前任务正在执行。等待模型响应期间也可以停止；失败页面不会自动反复重跑。"}
          </p>
          <button
            disabled={stopping || activity?.stopping}
            onClick={async () => {
              setStopping(true);
              try {
                await desktop().discovery.cancel(projectId);
                const next = await desktop().discovery.state(projectId);
                setRun(next.run);
                setActivity(next.activity);
              } catch (e) {
                setError(errorText(e));
              } finally {
                setStopping(false);
              }
            }}
          >
            {stopping || activity?.stopping ? "正在停止…" : "停止当前任务"}
          </button>
        </div>
      )}
      {pendingPageReview(run, versions) && (
        <p role="status">
          请先打开「{pendingPageReview(run, versions)!.title}
          」的最新原型体验并通过，再选择其他页。
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="page-paint-list">
        {tasks.map((task) => (
          <div key={task.id} className="page-paint-item">
            <span>
              {task.module} · {task.title}
            </span>
            <small>
              {
                (
                  {
                    pending: "等待绘制",
                    running:
                      task.paintPhase === "reviewing"
                        ? "正在渲染核对"
                        : task.paintPhase === "repairing"
                          ? "正在修复布局偏移"
                          : "正在补充交互",
                    done: versions.find(
                      (v) =>
                        v.id ===
                        latestDescendant(versions, task.versionId ?? ""),
                    )?.approved
                      ? "已通过，可选择下一页"
                      : "待你体验并通过",
                    failed: "绘制失败",
                  } as const
                )[task.state]
              }{" "}
              · {task.layout?.version === 2 ? "交互补充" : "区域"}{" "}
              {task.parts.filter((p) => p.state === "done").length}/
              {task.parts.length}
            </small>
            {task.parts
              .filter((p) => p.state === "running")
              .map((p) => (
                <p className="muted" key={p.id}>
                  {p.requestedAt
                    ? `本次请求已等待 ${Math.max(0, Math.floor((Date.now() - Date.parse(p.requestedAt)) / 1000))} 秒`
                    : "等待模型响应"}
                  {p.characters
                    ? ` · 已收到 ${p.characters} 字符${p.lastOutputAt ? ` · 最近输出 ${Math.max(0, Math.floor((Date.now() - Date.parse(p.lastOutputAt)) / 1000))} 秒前` : ""}`
                    : " · 尚未收到正文，模型可能仍在推理；可随时停止"}
                  {p.error ? ` · ${p.error}` : ""}
                </p>
              ))}
            {task.error && <p role="alert">{task.error}</p>}
            {task.visualReview && (
              <p className="muted">
                {task.visualReview.imageMode} ·{" "}
                {task.visualReview.path
                  ? "已渲染，待视觉核对"
                  : "视觉核对未完成"}
                {task.visualReview.warning
                  ? ` · ${task.visualReview.warning}`
                  : ""}
              </p>
            )}
            {!!task.visualReview?.interactions?.length && (
              <details>
                <summary>
                  自动点击检查（{task.visualReview.interactions.length} 个入口）
                </summary>
                <p>仅验证局部状态变化与弹窗关闭，不代表业务流程已通过。</p>
                {task.visualReview.interactions.map((i, n) => (
                  <p key={n}>
                    {i.label}：{i.result}
                  </p>
                ))}
              </details>
            )}
            {task.visualReview?.path && (
              <button
                onClick={() =>
                  void desktop()
                    .discovery.openPageReview(projectId, run.id, task.id)
                    .catch((e) => setError(errorText(e)))
                }
              >
                查看原图与原型对照
              </button>
            )}
            {task.versionId && (
              <button
                onClick={() =>
                  void desktop()
                    .workbench.versions(projectId)
                    .then((v) => onOpen(latestDescendant(v, task.versionId!)))
                    .catch((e) => setError(errorText(e)))
                }
              >
                查看页面原型
              </button>
            )}
            {task.versionId && (
              <button
                disabled={
                  busy ||
                  !!activity ||
                  run.state === "running" ||
                  run.phase === "generating" ||
                  !!pendingPageReview(run, versions, task.captureId)
                }
                onClick={() => {
                  setBusy(true);
                  setError("");
                  void desktop()
                    .discovery.generateCandidate(
                      projectId,
                      run.id,
                      task.id,
                      true,
                    )
                    .then((result) => {
                      setRun(result);
                      if (result.prototypeVersionId)
                        onOpen(result.prototypeVersionId);
                    })
                    .catch((e) => setError(errorText(e)))
                    .finally(() => setBusy(false));
                }}
              >
                重新绘制此页
              </button>
            )}
            {(task.state === "failed" || task.state === "pending") && (
              <button
                disabled={
                  busy ||
                  !!activity ||
                  run.state === "running" ||
                  run.phase === "generating" ||
                  !!pendingPageReview(run, versions, task.captureId)
                }
                onClick={() => {
                  setBusy(true);
                  setError("");
                  void desktop()
                    .discovery.generateCandidate(projectId, run.id, task.id)
                    .then((result) => {
                      setRun(result);
                      if (!result.prototypeError && result.prototypeVersionId)
                        onOpen(result.prototypeVersionId);
                    })
                    .catch((e) => setError(errorText(e)))
                    .finally(() => setBusy(false));
                }}
              >
                {task.state === "pending" ? "开始制作此页" : "重试此页"}
              </button>
            )}
            {task.parts.length > 1 && (
              <details>
                <summary>
                  {task.layout?.version === 2 ? "交互补充任务" : "区域任务"}
                </summary>
                {task.parts.map((p, i) => (
                  <p key={p.id}>
                    区域 {i + 1} ·{" "}
                    {p.state === "done"
                      ? "已完成"
                      : p.state === "running"
                        ? "绘制中"
                        : p.state === "failed"
                          ? "失败"
                          : "等待"}
                    {p.error ? `：${p.error}` : ""}
                  </p>
                ))}
              </details>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
