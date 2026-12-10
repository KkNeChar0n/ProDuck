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
    [operation, setOperation] = useState<"open" | "capture" | null>(null),
    [notice, setNotice] = useState<{
      kind: "progress" | "success" | "error";
      text: string;
    } | null>(null),
    [expanded, setExpanded] = useState(!state?.snapshot);
  useEffect(() => {
    setUrl("");
    setPageId(currentPageId || "");
    setNotice(null);
  }, [projectId]);
  useEffect(() => {
    if (currentPageId) setPageId(currentPageId);
  }, [currentPageId]);
  const busy = !!operation,
    ref = state?.references?.[pageId || state.lastReferencePageId || ""];
  async function run(kind: "open" | "capture", action: () => Promise<string>) {
    setOperation(kind);
    setNotice({
      kind: "progress",
      text:
        kind === "open"
          ? "正在打开独立 Chrome…"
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
        浏览器视觉参考（可选）
        {operation === "capture"
          ? " · 正在读取"
          : notice?.kind === "error"
            ? " · 读取未完成"
            : ref
              ? " · 已保存参考"
              : ""}
      </summary>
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
          void run("open", async () => {
            await desktop().sourceProject.openReference(projectId, url);
            return "Chrome 已打开。请登录并回到目标页面，然后读取参考。";
          })
        }
      >
        {operation === "open" ? "正在打开…" : "打开参考 Chrome"}
      </button>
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
          {operation === "capture" ? "正在读取…" : "已登录，读取当前页"}
        </button>
        <button
          disabled={disabled || busy || !pageId}
          onClick={() => void run("capture", () => capture(true))}
        >
          自动打开并读取所选页
        </button>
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
      <p className="muted">
        默认按网址绑定到已有页面，不会重复创建任务。弹窗或特定记录可手动选择对应页面再读取。支持图像的模型会同时收到截图；其他模型使用可见布局与样式依据。
      </p>
    </details>
  );
}
