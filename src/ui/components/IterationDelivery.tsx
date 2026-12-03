import { useEffect, useState } from "react";
import { desktop } from "../bridge";
import type { VersionWorkflowState } from "../../contracts/version-workflow";
import type { SourcePage } from "../../contracts/source-project";
import type { ElementSelection } from "../../contracts/workbench";
export function IterationDelivery({
  id,
  workflow,
  page,
  picks,
  busy,
  run,
  onExport,
  onDocuments,
  select,
}: {
  id: string;
  workflow: VersionWorkflowState;
  page?: SourcePage;
  picks: ElementSelection[];
  busy: boolean;
  run: (fn: () => Promise<unknown>) => void;
  onExport: (versionId: string) => void;
  onDocuments: () => void;
  select: (versionId: string) => void;
}) {
  const [comparison, setComparison] = useState<Awaited<
    ReturnType<ReturnType<typeof desktop>["versionWorkflow"]["compare"]>
  > | null>(null);
  useEffect(() => setComparison(null), [id, page?.id]);
  const [text, setText] = useState(""),
    [stateLabel, setStateLabel] = useState("");
  return (
    <section className="iteration-delivery">
      <p className="notice">正在修改本版本的独立副本，现状基线保持不变。</p>
      {page && (
        <details>
          <summary>与现状基线对比</summary>
          <button
            disabled={busy}
            onClick={() =>
              run(async () =>
                setComparison(
                  await desktop().versionWorkflow.compare(id, page.id),
                ),
              )
            }
          >
            查看本次修改
          </button>
          {comparison && (
            <>
              <p>{comparison.request}</p>
              <button onClick={() => select(comparison.beforeId)}>
                查看现状基线（只读）
              </button>
              <button onClick={() => select(comparison.afterId)}>
                返回迭代副本
              </button>
              {comparison.files.length ? (
                comparison.files.map((f) => (
                  <details key={f.path}>
                    <summary>{f.path}</summary>
                    <small>修改前</small>
                    <pre>{f.before}</pre>
                    <small>修改后</small>
                    <pre>{f.after}</pre>
                  </details>
                ))
              ) : (
                <p>当前副本尚未修改源代码。</p>
              )}
            </>
          )}
        </details>
      )}
      <details>
        <summary>需求说明与方形标记（{workflow.notes.length}）</summary>
        <p>拾取一个元素可绑定说明，不选择则作为页面整体说明。</p>
        <small>
          {page ? `当前页面：${page.title}` : "先选择一个页面"}
          {picks.at(-1)
            ? ` · ${picks.at(-1)!.text?.slice(0, 50) ?? picks.at(-1)!.id}`
            : ""}
        </small>
        <textarea
          aria-label="需求说明"
          placeholder="例如：该字段取值于已选项目的名称"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <input
          placeholder="所需页面状态，例如：打开新增弹窗（可选）"
          value={stateLabel}
          onChange={(e) => setStateLabel(e.target.value)}
        />
        <button
          disabled={busy || !page || !text.trim()}
          onClick={() =>
            run(async () => {
              await desktop().versionWorkflow.saveNote(id, {
                pageId: page!.id,
                elementId: picks.at(-1)?.id,
                text,
                stateLabel,
              });
              setText("");
            })
          }
        >
          保存说明
        </button>
        {workflow.notes.map((n) => (
          <div className="saved-note" key={n.id}>
            <p>{n.text}</p>
            <small>
              {n.elementId ? "已绑定元素" : "页面整体说明"}
              {n.stateLabel ? ` · ${n.stateLabel}` : ""}
            </small>
            <button
              disabled={busy}
              onClick={() =>
                run(() => desktop().versionWorkflow.removeNote(id, n.id))
              }
            >
              移除
            </button>
          </div>
        ))}
      </details>
      <div className="source-actions">
        <button
          className="primary"
          disabled={busy}
          onClick={() =>
            run(async () => {
              const result = await desktop().versionWorkflow.export(id);
              onExport(result.versionId);
            })
          }
        >
          审核完成，导出版本 HTML
        </button>
        <button disabled={busy || !workflow.export} onClick={onDocuments}>
          文档撰写与发布
        </button>
      </div>
      <small>导出包含全部已审核页面和说明。文档截图请在版本总览里保存。</small>
    </section>
  );
}
