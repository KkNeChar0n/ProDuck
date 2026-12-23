import { useEffect, useState } from "react";
import type {
  SourceProjectState,
  ReferenceStates,
} from "../../contracts/source-project";
import { desktop, errorText } from "../bridge";
export function ReferencePanel({
  projectId,
  state,
  currentPageId,
  onChange,
  disabled = false,
}: {
  projectId: string;
  state: SourceProjectState | null;
  currentPageId?: string;
  onChange: () => Promise<void>;
  disabled?: boolean;
}) {
  const [url, setUrl] = useState(state?.browserReference?.url || ""),
    [pageId, setPageId] = useState(currentPageId || ""),
    [operation, setOperation] = useState<
      "open" | "capture" | "authorize" | null
    >(null),
    [notice, setNotice] = useState<{
      kind: "progress" | "success" | "error";
      text: string;
    } | null>(null),
    [expanded, setExpanded] = useState(!state?.snapshot);
  useEffect(() => {
    setUrl(state?.browserReference?.url || "");
    setPageId(currentPageId || "");
    setNotice(null);
  }, [projectId]);
  useEffect(() => {
    setPageId(currentPageId || "");
  }, [currentPageId]);
  useEffect(() => {
    if (state?.browserReference?.url) setUrl(state.browserReference.url);
  }, [state?.browserReference?.url]);
  const [states, setStates] = useState<ReferenceStates | null>(null);
  const [observation, setObservation] = useState<{
    text: string;
    screenshot: string;
    at: string;
  } | null>(null);
  useEffect(() => {
    let live = true;
    setObservation(null);
    setStates(null);
    if (pageId)
      void desktop()
        .sourceProject.referenceStates(projectId, pageId)
        .then((v) => {
          if (live) setStates(v);
        })
        .catch(() => {
          if (live) setStates(null);
        });
    return () => {
      live = false;
    };
  }, [
    projectId,
    pageId,
    state?.references?.[pageId]?.capturedAt,
    state?.task?.state,
  ]);
  const busy = !!operation,
    ref = state?.references?.[pageId || state.lastReferencePageId || ""];
  async function run(
    kind: "open" | "capture" | "authorize",
    action: () => Promise<string>,
  ) {
    setOperation(kind);
    setNotice({
      kind: "progress",
      text:
        kind === "open"
          ? "正在打开独立 Chrome…"
          : kind === "authorize"
            ? "正在确认浏览器连接与授权…"
            : "正在读取页面截图与布局，请稍候…",
    });
    let completed = "";
    try {
      completed = await action();
      setNotice({ kind: "success", text: completed });
      await onChange();
    } catch (e) {
      setNotice({
        kind: "error",
        text: (completed ? completed + " 界面刷新失败：" : "") + errorText(e),
      });
    } finally {
      setOperation(null);
    }
  }
  async function capture(navigate: boolean) {
    const next = await desktop().sourceProject.captureReference(
      projectId,
      pageId || undefined,
      navigate,
    );
    const target = next.snapshot?.pages.find(
      (p) => p.id === (next.lastReferencePageId || pageId),
    );
    return `已保存「${target?.title || "当前页"}」的截图、文字和布局参考。${next.approvedMemoryHash ? "可到「绘制原型」制作或按新方式重绘。" : "接下来可点击「开始理解」。"}`;
  }
  return (
    <details
      className="paper"
      aria-label="浏览器视觉参考"
      open={expanded}
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary>
        浏览器自动参考（可选）
        {operation === "capture"
          ? " · 正在读取"
          : notice?.kind === "error"
            ? " · 读取未完成"
            : state?.browserReference?.authorized
              ? " · 已授权，绘制时自动浏览"
              : ref
                ? " · 已保存参考"
                : ""}
      </summary>
      <p className="muted">
        登录并授权一次即可。绘制每页时，Agent
        会结合源码自行查找对应页面、打开菜单、表单或详情，取得依据后再画原型。不会提交线上业务变更。
      </p>
      <label>
        系统地址
        <input
          aria-label="参考系统地址"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://example.com"
        />
      </label>
      <button
        disabled={disabled || busy || !url.trim()}
        onClick={() =>
          void run("open", async () => {
            await desktop().sourceProject.openReference(projectId, url);
            return "Chrome 已打开。请登录系统，然后点击「已登录，允许自动浏览」。";
          })
        }
      >
        {operation === "open" ? "正在打开…" : "打开参考 Chrome"}
      </button>
      <div className="source-page-actions">
        <button
          disabled={disabled || busy || !state?.browserReference}
          onClick={() =>
            void run("authorize", async () => {
              await desktop().sourceProject.authorizeReference(projectId, true);
              return "已授权。接下来正常理解产品、绘制原型即可，Agent 会按当前任务自动浏览，无需逐页采集。";
            })
          }
        >
          {operation === "authorize" ? "正在确认…" : "已登录，允许自动浏览"}
        </button>
        {state?.browserReference?.authorized && (
          <button
            disabled={disabled || busy}
            onClick={() =>
              void run("authorize", async () => {
                await desktop().sourceProject.authorizeReference(
                  projectId,
                  false,
                );
                return "已关闭自动浏览，已保存参考仍保留。";
              })
            }
          >
            关闭自动浏览
          </button>
        )}
      </div>
      {notice && (
        <p
          className={notice.kind === "error" ? "error" : "notice"}
          role={notice.kind === "error" ? "alert" : "status"}
          aria-live="polite"
        >
          {notice.text}
        </p>
      )}
      <details>
        <summary>手动补充参考（特殊页面，可选）</summary>
        <label>
          参考对应的页面
          <select
            aria-label="参考对应的页面"
            value={pageId}
            disabled={busy}
            onChange={(e) => setPageId(e.target.value)}
          >
            <option value="">自动匹配当前网址（未匹配时新增页面）</option>
            {state?.snapshot?.pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.moduleTitle} · {p.title}
              </option>
            ))}
          </select>
        </label>
        <div className="source-page-actions">
          <button
            disabled={disabled || busy}
            onClick={() => void run("capture", () => capture(false))}
          >
            {operation === "capture" ? "正在读取…" : "读取当前页作为补充"}
          </button>
          <button
            disabled={disabled || busy || !pageId}
            onClick={() => void run("capture", () => capture(true))}
          >
            自动打开并读取所选页
          </button>
        </div>
      </details>
      {ref && (
        <p className="muted">
          已绑定：
          {state?.snapshot?.pages.find(
            (p) => p.id === (pageId || state.lastReferencePageId),
          )?.title || ref.title}{" "}
          · {new Date(ref.capturedAt).toLocaleString()}
          <br />
          {ref.url}
        </p>
      )}
      {!!states?.states.length && (
        <details>
          <summary>本页已观察的状态（{states.states.length}）</summary>
          <p>
            {states.completed
              ? "已完成目标状态采集"
              : "尚未完成，已保留中间状态"}
          </p>
          <select
            aria-label="查看页面状态"
            defaultValue=""
            onChange={(e) => {
              const key = e.target.value;
              if (key)
                void desktop()
                  .sourceProject.referenceObservation(projectId, pageId, key)
                  .then(setObservation)
                  .catch((e) =>
                    setNotice({ kind: "error", text: errorText(e) }),
                  );
            }}
          >
            <option value="">选择状态查看依据</option>
            {states.states.map((o, i) => (
              <option key={o.id} value={o.id}>
                {i + 1}. {o.label}
              </option>
            ))}
          </select>
          {observation && (
            <>
              <img
                alt="已采集的页面状态"
                src={"data:image/png;base64," + observation.screenshot}
                style={{ width: "100%" }}
              />
              <p>{observation.text.slice(0, 2000)}</p>
            </>
          )}
        </details>
      )}
      <p className="muted">
        同一目标状态的参考可复用；重绘或新的局部修改会按目标重新检查。浏览中找不到目标会暂停问你，不会用不确定的页面继续绘制。
      </p>
    </details>
  );
}
