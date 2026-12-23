import { useEffect, useRef, useState } from "react";
import type { ModelWorkRecord, ModelWorkSummary } from "../../contracts/models";
import { desktop, errorText } from "../bridge";
export function ModelWorkPanel({
  scope,
  onHasRecords,
}: {
  scope: string;
  onHasRecords: (value: boolean) => void;
}) {
  const [records, setRecords] = useState<ModelWorkSummary[]>([]),
    [selected, setSelected] = useState(""),
    [detail, setDetail] = useState<ModelWorkRecord | null>(null),
    [error, setError] = useState("");
  const output = useRef<HTMLPreElement>(null),
    follow = useRef(true);
  useEffect(() => {
    let alive = true,
      loading = false;
    const poll = async () => {
      if (loading) return;
      loading = true;
      try {
        const list = await desktop().models.workLog(scope);
        if (!alive) return;
        setRecords(list);
        onHasRecords(!!list.length);
        const id = list.some((r) => r.id === selected) ? selected : list[0]?.id;
        const record = id ? await desktop().models.workRecord(scope, id) : null;
        if (alive) {
          setDetail(record);
          setError("");
        }
      } catch (e) {
        if (alive) setError(errorText(e));
      } finally {
        loading = false;
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 1200);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [scope, selected, onHasRecords]);
  useEffect(() => {
    const el = output.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [detail?.output, detail?.id]);
  if (!detail)
    return error ? <p role="alert">工作记录读取失败：{error}</p> : null;
  const active = detail.status === "waiting" || detail.status === "streaming";
  const labels = {
    waiting: "等待模型回复",
    streaming: "正在接收回复",
    completed: "模型回复已完成",
    failed: "请求失败",
    cancelled: "已停止",
    interrupted: "应用退出时未完成",
  };
  return (
    <section className="model-work" aria-label="模型工作上下文">
      <div className="model-work-heading">
        <strong>{detail.stage}</strong>
        <span>{labels[detail.status]}</span>
      </div>
      <p className="muted">
        {detail.model} · {detail.characters} 字符
        {active
          ? ` · 已运行 ${Math.max(0, Math.floor((Date.now() - Date.parse(detail.startedAt)) / 1000))} 秒`
          : ""}
      </p>
      <label>
        工作记录
        <select
          aria-label="选择模型工作记录"
          value={selected}
          onChange={(e) => {
            follow.current = true;
            setSelected(e.target.value);
          }}
        >
          <option value="">跟随最新任务</option>
          {records.map((r) => (
            <option key={r.id} value={r.id}>
              {new Date(r.startedAt).toLocaleTimeString()} · {r.stage} ·{" "}
              {labels[r.status]}
            </option>
          ))}
        </select>
      </label>
      <details key={detail.id}>
        <summary>
          实际输入上下文
          {detail.imageCount ? ` · 附带 ${detail.imageCount} 张图` : ""}
        </summary>
        {detail.inputTruncated && <small>输入过长，仅保留前60000字符。</small>}
        <p>
          {detail.imageCount
            ? `本次实际发送 ${detail.imageCount} 张图片`
            : "本次使用文本参考，未发送图片"}
        </p>
        {detail.evidence?.imageReason && <p>{detail.evidence.imageReason}</p>}
        {detail.evidence?.observationId && (
          <small>页面依据：{detail.evidence.observationId}</small>
        )}
        <pre className="model-work-input">{detail.input}</pre>
      </details>
      <div className="message-label">模型回复</div>
      {detail.outputTruncated && <small>回复过长，显示最近60000字符。</small>}
      <pre
        ref={output}
        className="model-work-output"
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 32;
        }}
      >
        {detail.output ||
          (active
            ? "尚未收到正文，等待模型返回；可在任务面板停止。"
            : "本次没有收到正文。")}
      </pre>
      {detail.error && (
        <p role="alert" className="error">
          {detail.error}
        </p>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <small className="muted">
        显示实际发送的上下文和模型返回的正文；回复完成不等于原型已生成或审核通过。记录保存在当前版本工作空间。
      </small>
    </section>
  );
}
