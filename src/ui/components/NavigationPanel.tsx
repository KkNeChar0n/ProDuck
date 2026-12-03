import type { VersionWorkflowState } from "../../contracts/version-workflow";
import type { SourcePage } from "../../contracts/source-project";
import { desktop } from "../bridge";
export function NavigationPanel({
  id,
  workflow,
  pages,
  busy,
  run,
  preview,
}: {
  id: string;
  workflow: VersionWorkflowState;
  pages: SourcePage[];
  busy: boolean;
  run: (fn: () => Promise<unknown>) => void;
  preview: (versionId: string) => void;
}) {
  const nav = workflow.navigation,
    pending = nav?.items.filter((i) => !i.pageId && !i.ignored).length ?? 0;
  const progress = nav?.progress,
    running = progress?.status === "running";
  const available = !!nav?.items.some((i) => i.pageId && !i.ignored);
  return (
    <section className="navigation-panel">
      <h3>页面串联</h3>
      <p>
        登录线上环境后，识别菜单层级及页面对应关系，汇总为可内部跳转的
        HTML。页面源码保持不变。
      </p>
      <div className="source-actions">
        <button
          disabled={busy || !workflow.capture}
          onClick={() =>
            run(() => desktop().versionWorkflow.collectNavigation(id))
          }
        >
          {nav ? "继续识别 / 补充菜单" : "已登录，识别页面关系"}
        </button>
        {running && (
          <button
            onClick={() => void desktop().versionWorkflow.cancelCollection(id)}
          >
            停止识别
          </button>
        )}
      </div>
      {progress && (
        <p role="status">
          {progress.message}
          {running &&
            `（${progress.completed}/${progress.total}，${Math.round((progress.completed / Math.max(1, progress.total)) * 100)}%）`}
        </p>
      )}
      <small>
        每次最多读取 12
        个安全页面，可再次继续。折叠菜单请在浏览器展开后补充识别；不会点击新增、删除等操作。
      </small>
      {nav && (
        <>
          <p>
            已观察 {nav.visitedUrls.length} 个页面 ·{" "}
            {nav.items.filter((i) => i.pageId && !i.ignored).length}{" "}
            个关系已匹配 · {pending} 项待确认
          </p>
          <details open={pending > 0}>
            <summary>查看菜单关系与待匹配项</summary>
            <div className="navigation-items">
              {nav.items.map((item) => (
                <article key={item.id}>
                  <strong>{[...item.parents, item.label].join(" / ")}</strong>
                  <small>
                    {item.kind === "menu" ? "菜单" : "页面链接"} · {item.reason}
                  </small>
                  <small title={item.sourceUrl}>
                    {item.url || `未观察到地址（来源：${item.sourceUrl}）`}
                  </small>
                  <select
                    aria-label={`匹配 ${item.label}`}
                    disabled={busy || running}
                    value={item.ignored ? "__ignore" : (item.pageId ?? "")}
                    onChange={(e) => {
                      const value = e.target.value;
                      if (value)
                        run(() =>
                          desktop().versionWorkflow.mapNavigation(
                            id,
                            item.id,
                            value === "__ignore" ? null : value,
                          ),
                        );
                    }}
                  >
                    <option value="" disabled>
                      请选择对应页面
                    </option>
                    {pages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                    <option value="__ignore">不纳入本版本导航</option>
                  </select>
                </article>
              ))}
            </div>
          </details>
          <div className="source-actions">
            <button
              disabled={busy || running || !available}
              onClick={() =>
                run(async () => {
                  const result =
                    await desktop().versionWorkflow.previewNavigation(id);
                  preview(result.versionId);
                })
              }
            >
              预览整站原型
            </button>
            <button
              disabled={busy || running || !available}
              onClick={() => run(() => desktop().versionWorkflow.export(id))}
            >
              导出单个 HTML
            </button>
            <button
              className="primary"
              disabled={
                busy || running || !available || pending > 0 || nav.confirmed
              }
              onClick={() =>
                run(() => desktop().versionWorkflow.confirmNavigation(id))
              }
            >
              {nav.confirmed ? "串联已确认" : "确认页面串联"}
            </button>
          </div>
          <small>
            未匹配到线上菜单的原型仍可从“其他原型页面”进入；确认前请在整站预览中体验跳转。
          </small>
        </>
      )}
    </section>
  );
}
