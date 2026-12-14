import { useState } from "react";
import type { SourceProjectState } from "../../contracts/source-project";
import type {
  ModuleApproval,
  ModuleKnowledge,
} from "../../contracts/product-knowledge";
import { desktop, errorText } from "../bridge";
function ModuleReview({
  module,
  state,
  disabled,
  approve,
}: {
  module: ModuleKnowledge;
  state: SourceProjectState;
  disabled: boolean;
  approve: (input: ModuleApproval) => void;
}) {
  const [summary, setSummary] = useState(module.summary);
  const [pages, setPages] = useState(
    module.pageIds.map((pageId) => ({
      pageId,
      markdown: module.pages[pageId].markdown,
    })),
  );
  return (
    <div className="module-review">
      <h4>{module.title} · 待你审批</h4>
      <label>
        模块说明
        <textarea
          aria-label="模块说明"
          maxLength={1500}
          value={summary}
          disabled={disabled}
          onChange={(e) => setSummary(e.target.value)}
        />
      </label>
      {pages.map((page, i) => (
        <details key={page.pageId} open={pages.length === 1}>
          <summary>
            {state.snapshot?.pages.find((p) => p.id === page.pageId)?.title} ·
            页面理解条目
          </summary>
          <textarea
            className="source-memory"
            aria-label={`页面理解 ${page.pageId}`}
            maxLength={6000}
            value={page.markdown}
            disabled={disabled}
            onChange={(e) =>
              setPages((old) =>
                old.map((p, n) =>
                  n === i ? { ...p, markdown: e.target.value } : p,
                ),
              )
            }
          />
        </details>
      ))}
      <button
        className="primary"
        disabled={
          disabled || !summary.trim() || pages.some((p) => !p.markdown.trim())
        }
        onClick={() => approve({ summary, pages })}
      >
        审批通过当前模块
      </button>
      <p className="muted">
        审批后保存为检索条目，不会自动开始下一模块。可在审批前直接修改以上理解。
      </p>
    </div>
  );
}
export function ModuleUnderstanding({
  id,
  state,
  disabled,
  refresh,
  draw,
}: {
  id: string;
  state: SourceProjectState;
  disabled: boolean;
  refresh: () => Promise<void>;
  draw: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [query, setQuery] = useState("");
  const index = state.knowledge,
    current = index?.modules.find((m) => m.status !== "approved");
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      await refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const locked = busy || disabled;
  return (
    <section className="module-understanding">
      <p>
        先梳理模块框架，再逐模块理解。每个模块审批后才可继续；绘制时按页面检索已审核条目。
      </p>
      {!index ? (
        <button
          className="primary"
          disabled={locked}
          onClick={() =>
            void run(() => desktop().sourceProject.prepareKnowledge(id))
          }
        >
          {state.approvedMemoryHash
            ? "整理为逐模块知识库（保留已有原型）"
            : "生成模块框架"}
        </button>
      ) : (
        <>
          <p role="status">
            模块审批：
            {index.modules.filter((m) => m.status === "approved").length}/
            {index.modules.length} · 页面条目：
            {index.modules.reduce((n, m) => n + Object.keys(m.pages).length, 0)}
            /{state.snapshot?.pages.length}
          </p>
          <details className="module-framework" open>
            <summary>模块框架与顺序</summary>
            <ol>
              {index.modules.map((m) => (
                <li key={m.id}>
                  <strong>{m.title}</strong> ·{" "}
                  {m.status === "approved"
                    ? "已审批"
                    : m.status === "review"
                      ? "待审批"
                      : "待理解"}
                  <small>
                    {m.pageIds
                      .map(
                        (id) =>
                          state.snapshot?.pages.find((p) => p.id === id)?.title,
                      )
                      .join(" → ")}
                  </small>
                </li>
              ))}
            </ol>
          </details>
          {current?.status === "pending" && (
            <button
              className="primary"
              disabled={locked}
              onClick={() =>
                void run(() => desktop().sourceProject.understand(id))
              }
            >
              {Object.keys(current.pages).length ? "继续理解" : "开始理解"}：
              {current.title}
            </button>
          )}
          {current?.status === "review" && (
            <ModuleReview
              key={current.id}
              module={current}
              state={state}
              disabled={locked}
              approve={(input) =>
                void run(() =>
                  desktop().sourceProject.approveModule(id, current.id, input),
                )
              }
            />
          )}
          {!current && (
            <button className="primary" disabled={locked} onClick={draw}>
              全部模块已审批，进入绘制
            </button>
          )}
          <details>
            <summary>检索已审核知识条目</summary>
            <input
              aria-label="检索知识条目"
              placeholder="搜索模块、页面或规则"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {index.modules
              .filter((m) => m.status === "approved")
              .flatMap((m) =>
                m.pageIds.map((pageId) => ({
                  m,
                  pageId,
                  p: state.snapshot?.pages.find((p) => p.id === pageId),
                })),
              )
              .filter(({ m, pageId, p }) =>
                `${m.title} ${p?.title} ${m.pages[pageId].markdown}`
                  .toLowerCase()
                  .includes(query.toLowerCase()),
              )
              .map(({ m, pageId, p }) => (
                <details key={pageId}>
                  <summary>
                    {m.title} / {p?.title}
                  </summary>
                  <pre style={{ whiteSpace: "pre-wrap" }}>
                    {m.pages[pageId].markdown}
                  </pre>
                  <small>
                    源码依据：
                    {Object.keys(m.pages[pageId].sourceHashes).join("、") ||
                      "浏览器页面"}{" "}
                    · 浏览器采集：{m.pages[pageId].referenceAt || "无"}
                  </small>
                </details>
              ))}
          </details>
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  );
}
