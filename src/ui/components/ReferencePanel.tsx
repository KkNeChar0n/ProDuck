import { useEffect, useState } from "react";
import type { SourceProjectState } from "../../contracts/source-project";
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
  const [url, setUrl] = useState(""),
    [pageId, setPageId] = useState(currentPageId || ""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [expanded, setExpanded] = useState(!state?.snapshot);
  useEffect(() => {
    setUrl("");
    setPageId(currentPageId || "");
    setMessage("");
  }, [projectId]);
  useEffect(() => {
    if (currentPageId) setPageId(currentPageId);
  }, [currentPageId]);
  const ref = state?.references?.[pageId];
  async function run(action: () => Promise<unknown>, message: string) {
    setBusy(true);
    setMessage("");
    try {
      await action();
      await onChange();
      setMessage(message);
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="paper"
      open={expanded}
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary>浏览器视觉参考（可选）</summary>
      <p className="muted">
        源码帮助理解规则；浏览器提供实际布局。先在独立 Chrome
        登录，再读取页面。首次确认登录后，制作后续页面时会自动读取尚未绑定的页面参考。不提交线上业务操作。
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
          void run(
            () => desktop().sourceProject.openReference(projectId, url),
            "Chrome 已打开。请登录并回到目标页面，然后读取参考。",
          )
        }
      >
        打开参考 Chrome
      </button>
      <label>
        参考对应的页面
        <select
          aria-label="参考对应的页面"
          value={pageId}
          onChange={(e) => setPageId(e.target.value)}
        >
          <option value="">从当前浏览器页面新增任务（无源码也可用）</option>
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
          onClick={() =>
            void run(
              () =>
                desktop().sourceProject.captureReference(
                  projectId,
                  pageId || undefined,
                  false,
                ),
              "已保存当前页面的截图、文字和布局参考。",
            )
          }
        >
          {busy ? "正在读取…" : "已登录，读取当前页"}
        </button>
        <button
          disabled={disabled || busy || !pageId}
          onClick={() =>
            void run(
              () =>
                desktop().sourceProject.captureReference(
                  projectId,
                  pageId,
                  true,
                ),
              "已自动打开所选页面并保存视觉参考。",
            )
          }
        >
          自动打开并读取所选页
        </button>
      </div>
      {ref && (
        <p className="muted">
          已绑定：{ref.title} · {new Date(ref.capturedAt).toLocaleString()}
          <br />
          {ref.url}
        </p>
      )}
      <p className="muted">
        弹窗或特定记录可先在 Chrome
        打开，再读取当前状态。支持图像的模型会同时收到截图；其他模型使用可见布局与样式依据。
      </p>
      {message && <p role="status">{message}</p>}
    </details>
  );
}
