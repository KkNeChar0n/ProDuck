import { ImageAttachments, pasteImages } from "./ImageAttachments";
import type { PromptImage } from "../../contracts/prompt-images";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { TalkContext, TalkState } from "../../contracts/talk";
import { desktop, errorText } from "../bridge";
export function TalkDialog({
  id,
  name,
  context,
  onClose,
  onUse,
}: {
  id: string;
  name: string;
  context: TalkContext;
  onClose: () => void;
  onUse?: (message: { id: string; text: string }) => boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<TalkState>();
  const [images, setImages] = useState<PromptImage[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const running =
    sending || state?.messages.some((m) => m.status === "streaming");
  useEffect(() => {
    dialog.current?.showModal();
    let live = true,
      updated = false;
    const unsubscribe = desktop().talk.onUpdate((next) => {
      if (next.releaseId === id && live) {
        updated = true;
        setState(next);
      }
    });
    void desktop()
      .talk.history(id)
      .then((next) => {
        if (live && !updated) setState(next);
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
      unsubscribe();
    };
  }, [id]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [state]);
  async function send() {
    if ((!text.trim() && !images.length) || running || !state) return;
    const value = text || "请结合附图讨论当前页面。";
    setSending(true);
    setText("");
    setError("");
    try {
      await desktop().talk.send(id, value, { ...context, images });
      setImages([]);
    } catch (e) {
      setError(errorText(e));
      setText(value);
    } finally {
      setSending(false);
    }
  }
  return createPortal(
    <dialog
      ref={dialog}
      className="talk-dialog"
      aria-labelledby="talk-title"
      onCancel={onClose}
    >
      <header className="talk-header">
        <span className="talk-avatar">✳</span>
        <div>
          <strong id="talk-title">Produck · Talk</strong>
          <small>{name}</small>
        </div>
        <button type="button" aria-label="关闭 Talk" onClick={onClose}>
          ×
        </button>
      </header>
      <p className="talk-notice">仅沟通，不执行操作 · 记录保存在当前版本</p>
      <div className="talk-history" role="log" aria-label="版本沟通记录">
        {!state ? (
          <p className="muted">正在读取聊天记录…</p>
        ) : (
          !state.messages.length && (
            <div className="talk-empty">
              聊聊当前页面、设计思路或遇到的问题。
              <br />
              这里的讨论不会修改原型。
            </div>
          )
        )}
        {state?.messages.map((m) => (
          <article key={m.id} className={`talk-message ${m.role}`}>
            <div className="prompt-images">
              {m.images?.map((image, i) => (
                <img
                  key={i}
                  src={`data:image/png;base64,${image.base64}`}
                  alt={`消息附图 ${i + 1}`}
                />
              ))}
            </div>
            <small>
              {m.role === "user" ? "我" : "Produck"} ·{" "}
              {new Date(m.createdAt).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </small>
            <div className="talk-bubble">
              {m.text ||
                (m.status === "streaming" ? "正在思考…" : "未收到回复")}
            </div>
            {m.status === "complete" && m.text && onUse && (
              <button
                type="button"
                className="text-link"
                onClick={() => {
                  if (onUse({ id: m.id, text: m.text })) onClose();
                  else
                    setError(
                      "这条讨论加上当前输入超过3000字，请先缩短输入，或复制其中要采用的部分。",
                    );
                }}
              >
                放入修改输入框
              </button>
            )}
            {m.status !== "complete" && (
              <small className={m.status === "failed" ? "error" : "muted"}>
                {m.status === "streaming"
                  ? "正在回复…"
                  : m.status === "failed"
                    ? `回复失败：${m.error ?? "请重试"}`
                    : m.status === "cancelled"
                      ? "已停止"
                      : "上次回复中断"}
              </small>
            )}
          </article>
        ))}
        <div ref={bottom} />
      </div>
      <form
        className="talk-compose"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <textarea
          onPaste={(e) => void pasteImages(e, images, setImages, setError)}
          disabled={running}
          autoFocus
          aria-label="Talk 消息"
          placeholder="输入想讨论的内容…"
          maxLength={6000}
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <ImageAttachments
          images={images}
          onChange={setImages}
          disabled={running}
        />
        <div>
          <small>
            Enter 发送 · Shift+Enter 换行
            <br />
            长对话参考最近记录，全部历史仍保留
          </small>
          {running ? (
            <button
              type="button"
              onClick={() => {
                void desktop()
                  .talk.cancel(id)
                  .catch((e) => setError(errorText(e)));
              }}
            >
              停止回复
            </button>
          ) : (
            <button
              className="primary"
              disabled={!state || (!text.trim() && !images.length)}
            >
              发送
            </button>
          )}
        </div>
      </form>
    </dialog>,
    document.body,
  );
}
