import { NavigationPanel } from "./NavigationPanel";
import { useEffect, useState } from "react";
import { desktop } from "../bridge";
import type { VersionWorkflowState } from "../../contracts/version-workflow";
import type { SourcePage } from "../../contracts/source-project";
export function DataFillPanel({
  id,
  workflow,
  pages,
  busy,
  run,
  select,
  preview,
}: {
  id: string;
  workflow: VersionWorkflowState;
  pages: SourcePage[];
  busy: boolean;
  run: (fn: () => Promise<unknown>) => void;
  select: (pageId: string) => void;
  preview: (versionId: string) => void;
}) {
  const [url, setUrl] = useState(workflow.capture?.url ?? ""),
    [page, setPage] = useState(pages[0]?.id ?? ""),
    [json, setJson] = useState("");
  useEffect(() => {
    if (page) {
      select(page);
      setJson(
        JSON.stringify(workflow.datasets[page] ?? { responses: [] }, null, 2),
      );
    }
  }, [page, JSON.stringify(workflow.datasets[page])]);
  return (
    <section className="data-fill-panel">
      <h3>数据填充与页面串联</h3>
      <p>
        页面代码已固定。可从已登录系统采集演示数据，数据填充可跳过；随后核对菜单和页面串联。
      </p>
      <label>
        填充页面
        <select value={page} onChange={(e) => setPage(e.target.value)}>
          {pages.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
      </label>
      <label>
        系统地址
        <input
          aria-label="数据采集地址"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://example.com"
        />
      </label>
      <div className="source-actions">
        <button
          disabled={busy || !url}
          onClick={() =>
            run(() => desktop().versionWorkflow.openDataBrowser(id, url))
          }
        >
          打开浏览器并登录
        </button>
        <button
          disabled={busy || !workflow.capture || !page}
          onClick={() => run(() => desktop().versionWorkflow.collect(id, page))}
        >
          已登录，开始采集
        </button>
        {workflow.capture?.status === "running" && (
          <button
            onClick={() => void desktop().versionWorkflow.cancelCollection(id)}
          >
            停止采集
          </button>
        )}
      </div>
      {workflow.capture && <p role="status">{workflow.capture.message}</p>}
      <p>只读取页面数据，不执行新增、编辑或删除操作；登录状态不会放进原型。</p>
      <details>
        <summary>查看或手动填写演示数据</summary>
        <textarea
          aria-label="演示数据 JSON"
          rows={10}
          value={json}
          onChange={(e) => setJson(e.target.value)}
        />
        <button
          disabled={busy || !page}
          onClick={() =>
            run(() => desktop().versionWorkflow.dataset(id, page, json))
          }
        >
          保存数据并预览
        </button>
      </details>
      <NavigationPanel
        id={id}
        workflow={workflow}
        pages={pages}
        busy={busy}
        run={run}
        preview={preview}
      />
      <div className="source-actions">
        <button
          disabled={busy || !workflow.navigation?.confirmed}
          onClick={() =>
            run(() => desktop().versionWorkflow.beginIteration(id, true))
          }
        >
          跳过数据，进入正式迭代
        </button>
        <button
          className="primary"
          disabled={busy || !workflow.navigation?.confirmed}
          onClick={() =>
            run(() => desktop().versionWorkflow.beginIteration(id, false))
          }
        >
          数据与串联完成，开始迭代
        </button>
      </div>
    </section>
  );
}
