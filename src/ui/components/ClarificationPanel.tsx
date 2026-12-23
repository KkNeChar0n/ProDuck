import { clarificationDisplay } from "../../contracts/clarification-display";
import { ImageAttachments, pasteImages } from "./ImageAttachments";
import type { PromptImage } from "../../contracts/prompt-images";
import { taskFeedback } from "../../contracts/task-feedback";
import { validationErrorIssues } from "../../contracts/validation-feedback";
import { useEffect, useState } from "react";
import type { ClarificationRecord } from "../../contracts/clarification";
import { desktop, errorText } from "../bridge";
function Question({
  id,
  record,
  refresh,
}: {
  id: string;
  record: ClarificationRecord;
  refresh: () => Promise<void>;
}) {
  const [option, setOption] = useState(""),
    [text, setText] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [images, setImages] = useState<PromptImage[]>([]);
  const q = record.question;
  const issues = validationErrorIssues(record.error || "");
  async function perform(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError(taskFeedback(errorText(e)));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="clarification-card" aria-label="需求澄清">
      <strong>
        {record.status === "pending"
          ? "需要你确认，任务已暂停"
          : issues.length
            ? "部分操作尚未自动确认"
            : "任务执行未完成"}
      </strong>
      {record.status === "pending" && q ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void perform(() =>
              desktop().clarifications.answer(id, record.id, q.id, {
                optionId: option || undefined,
                text,
                images,
              }),
            );
          }}
        >
          <p>{q.question}</p>
          <p className="muted">{q.reason}</p>
          <fieldset disabled={busy}>
            <legend>选择一个方向，或直接输入你的想法</legend>
            {q.options.map((o) => (
              <label key={o.id} className="clarification-option">
                <input
                  type="radio"
                  name={q.id}
                  value={o.id}
                  checked={option === o.id}
                  onChange={() => setOption(o.id)}
                />
                <span>{o.label}</span>
              </label>
            ))}
            <label className="clarification-option">
              <input
                type="radio"
                name={q.id}
                checked={!option}
                onChange={() => setOption("")}
              />
              <span>输入我的想法</span>
            </label>
            <textarea
              onPaste={(e) => void pasteImages(e, images, setImages, setError)}
              aria-label="我的真实想法"
              placeholder="可以补充规则、举例，或说明你想要的实际效果…"
              maxLength={4000}
              rows={4}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <ImageAttachments
              images={images}
              onChange={setImages}
              disabled={busy}
            />
          </fieldset>
          <small>
            可直接粘贴图片。小问题会自主处理，只有无法继续时才再问你。
          </small>
          <div className="source-actions">
            <button
              type="submit"
              className="primary"
              disabled={busy || (!option && !text.trim() && !images.length)}
            >
              提交回答并重新检查
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void perform(() =>
                  desktop().clarifications.cancel(id, record.id),
                )
              }
            >
              取消这个任务
            </button>
          </div>
        </form>
      ) : (
        <>
          {issues.length ? (
            <>
              {issues.map((issue, index) => (
                <div key={index}>
                  <p>
                    <strong>{issue.scene}</strong>
                  </p>
                  <p>{issue.reason}</p>
                  <p>你可以：{issue.next}</p>
                </div>
              ))}
              <p className="muted">
                原型已保留。这是自动检查没测完，不代表该功能一定不能用；手动确认正常后，可在原型处点击「人工确认通过」。
              </p>
            </>
          ) : (
            <p>{taskFeedback(record.error || "")}</p>
          )}
          <div className="source-actions">
            <button
              disabled={busy}
              onClick={() =>
                void perform(() =>
                  desktop().clarifications.retry(id, record.id),
                )
              }
            >
              重试并继续
            </button>
            <button
              disabled={busy}
              onClick={() =>
                void perform(() =>
                  desktop().clarifications.cancel(id, record.id),
                )
              }
            >
              取消这个任务
            </button>
          </div>
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!!record.history.length && (
        <details>
          <summary>本任务已确认的问答（{record.history.length} 轮）</summary>
          {record.history.map((h, i) => (
            <div className="clarification-history" key={i}>
              <strong>{h.question}</strong>
              <p>{h.answer}</p>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}
export function ClarificationPanel({ id }: { id: string }) {
  const [activeSource, setActiveSource] = useState<{
    snapshotId?: string;
    pageId?: string;
    state: string;
  }>();
  const [records, setRecords] = useState<ClarificationRecord[]>([]),
    [error, setError] = useState("");
  async function refresh() {
    setRecords(await desktop().clarifications.list(id));
  }
  useEffect(() => {
    let live = true,
      inFlight = false;
    const poll = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const [next, source] = await Promise.all([
          desktop().clarifications.list(id),
          desktop().sourceProject.state(id),
        ]);
        if (live) {
          setRecords(next);
          setActiveSource(
            source.task
              ? {
                  snapshotId: source.snapshot?.id,
                  pageId: source.task.pageId,
                  state: source.task.state,
                }
              : undefined,
          );
          setError("");
        }
      } catch (e) {
        if (live) setError(errorText(e));
      } finally {
        inFlight = false;
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 900);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [id]);
  const { current, historical: history } = clarificationDisplay(
    records,
    activeSource,
  );
  const checking = records.some((r) => r.status === "checking");
  return (
    <div className="clarification-panel">
      {error && <p className="error">无法读取需求问询：{error}</p>}
      {checking && <p role="status">正在检查目标、约束及可实现范围…</p>}
      {current.map((r) => (
        <Question
          key={r.question?.id ?? r.id}
          id={id}
          record={r}
          refresh={refresh}
        />
      ))}
      {!!history.length && (
        <details className="clarification-archive">
          <summary>需求问询记录</summary>
          {history.map((r) => (
            <div key={r.id}>
              <strong>
                {r.status === "cancelled"
                  ? "已取消任务"
                  : r.status === "ready"
                    ? "已明确，正在继续"
                    : r.status === "failed"
                      ? "此前未完成（仅供查阅）"
                      : "已完成"}
              </strong>
              {r.error && <p>{taskFeedback(r.error)}</p>}
              {r.understanding && <p>{r.understanding}</p>}
              {r.history.map((h, i) => (
                <div className="clarification-history" key={i}>
                  <strong>{h.question}</strong>
                  <p>{h.answer}</p>
                </div>
              ))}
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
