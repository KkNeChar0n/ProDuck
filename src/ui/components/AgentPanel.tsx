import { taskFeedback } from "../../contracts/task-feedback";
import { ImageAttachments, pasteImages } from "./ImageAttachments";
import type { PromptImage } from "../../contracts/prompt-images";
import { ClarificationPanel } from "./ClarificationPanel";
import { TalkDialog } from "./TalkDialog";
import { ModelWorkPanel } from "./ModelWorkPanel";
import type { ElementSelection } from "../../contracts/workbench";
import type { PrototypeContext, WorkbenchStep } from "./Workbench";
import { useEffect, useState, useRef } from "react";
import { desktop, errorText } from "../bridge";
import type { Project } from "../../contracts/projects";
interface Message {
  role: "user" | "assistant";
  text: string;
  id: string;
  stage?: WorkbenchStep;
}
export function AgentPanel({
  project,
  onSettings,
  prototypeContext,
  workflowStep,
  onCollapse,
}: {
  project?: Project;
  onSettings: () => void;
  prototypeContext?: PrototypeContext | null;
  workflowStep?: WorkbenchStep;
  onCollapse?: () => void;
}) {
  const sending = useRef(false);
  const draftVersion = useRef<string | undefined>(undefined);
  const [feedback, setFeedback] = useState("");
  const [images, setImages] = useState<PromptImage[]>([]);
  const [talkOpen, setTalkOpen] = useState(false);
  const [hasWork, setHasWork] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]),
    [prompt, setPrompt] = useState(""),
    [running, setRunning] = useState(false),
    [error, setError] = useState("");
  const [targets, setTargets] = useState<
    { element: ElementSelection; prompt: string }[]
  >([]);
  useEffect(() => {
    setTargets([]);
    setPrompt("");
    setImages([]);
    setFeedback("");
    setError("");
    draftVersion.current = undefined;
  }, [project?.id]);
  useEffect(() => {
    const version = prototypeContext?.versionId;
    if (!version) return;
    if (
      draftVersion.current &&
      draftVersion.current !== version &&
      !sending.current
    ) {
      setTargets([]);
      setPrompt("");
      setImages([]);
    }
    draftVersion.current = version;
  }, [prototypeContext?.versionId]);
  useEffect(() => {
    if (!prototypeContext?.picks.length) return;
    setTargets((items) => {
      const next = [...items];
      for (const element of prototypeContext.picks) {
        if (
          !next.some((item) => item.element.id === element.id) &&
          next.length < 12
        )
          next.push({ element, prompt: "" });
      }
      return next;
    });
  }, [prototypeContext?.picks]);
  const canSend =
    !!project &&
    (!["draw", "iterate"].includes(workflowStep || "") || !!prototypeContext) &&
    (targets.length
      ? targets.every((item) => item.prompt.trim())
      : !!prompt.trim() || !!images.length);
  useEffect(() => {
    if (!project) return;
    return desktop().models.onDelta((delta) => {
      if (delta.projectId !== project.id) return;
      setMessages((items) =>
        items.map((m) =>
          m.id === delta.requestId ? { ...m, text: m.text + delta.text } : m,
        ),
      );
    });
  }, [project?.id]);
  useEffect(
    () => () => {
      if (project)
        void desktop()
          .models.cancel(project.id)
          .catch(() => {});
    },
    [project?.id],
  );
  async function send() {
    if (!project || !canSend || sending.current) return;
    sending.current = true;
    setFeedback("已提交，正在处理…");
    setError("");
    const requestId = crypto.randomUUID(),
      text = prompt || (images.length ? "请结合附图调整当前页面。" : "");
    const submittedTargets = targets;
    setMessages((items) => [
      ...items,
      {
        id: crypto.randomUUID(),
        role: "user",
        stage: workflowStep,
        text: [
          text,
          ...submittedTargets.map(
            (item, i) => `${i + 1}. #${item.element.id}：${item.prompt}`,
          ),
        ]
          .filter(Boolean)
          .join("\n"),
      },
      { id: requestId, role: "assistant", text: "", stage: workflowStep },
    ]);
    setRunning(true);
    try {
      if (prototypeContext) {
        const version = await desktop().workbench.generate(
          project.id,
          prototypeContext.captureId,
          text,
          prototypeContext.versionId,
          undefined,
          submittedTargets.length
            ? {
                baselineId: prototypeContext.versionId,
                contentHash: prototypeContext.contentHash,
                items: submittedTargets.map((item) => ({
                  elementId: item.element.id,
                  prompt: item.prompt,
                })),
              }
            : undefined,
          images,
        );
        // The workbench polls independently. Its later switch to our own result
        // must not erase a new draft typed/pasted after this request completes.
        draftVersion.current = version.id;
        setMessages((items) =>
          items.map((m) =>
            m.id === requestId
              ? { ...m, text: "修改已保存为新候选版本，请在原型中体验后确认。" }
              : m,
          ),
        );
      } else await desktop().models.stream(project.id, requestId, text, images);
      setFeedback(
        prototypeContext
          ? "修改已保存，请在画布检查新的原型。"
          : "回复已完成。",
      );
      setPrompt("");
      setTargets([]);
      setImages([]);
    } catch (error) {
      const waiting = errorText(error).includes("等待你回答澄清问题");
      setFeedback(
        waiting
          ? "需要确认关键问题，请查看上方问询；你的输入已保留。"
          : "这次请求尚未完成，描述和图片已保留。",
      );
      setError(waiting ? "" : taskFeedback(errorText(error)));
      setMessages((items) =>
        items.map((m) =>
          m.id === requestId && !m.text
            ? {
                ...m,
                text: waiting
                  ? "任务已暂停，请回答上方的需求澄清问题。"
                  : "此次请求未完成。",
              }
            : m,
        ),
      );
    } finally {
      sending.current = false;
      setRunning(false);
    }
  }
  return (
    <aside
      className="agent-panel"
      data-prototype-version={prototypeContext?.versionId ?? ""}
    >
      <header>
        <div>
          <span className="agent-symbol">✳</span>
          <strong>Produck</strong>
        </div>
        <span className="muted">与你一起完成</span>
        {onCollapse && (
          <button
            className="panel-collapse"
            aria-label="收起右侧工具栏"
            title="收起右侧工具栏"
            onClick={onCollapse}
          >
            ⇥
          </button>
        )}
      </header>
      <div className="messages" aria-live="polite">
        {project && <ClarificationPanel key={project.id} id={project.id} />}
        <div id="workbench-controls" />
        {workflowStep !== "sources" && workflowStep !== "data" && project && (
          <details className="work-records" key={workflowStep}>
            <summary>查看模型工作记录</summary>
            <ModelWorkPanel
              key={project.id}
              scope={project.id}
              onHasRecords={setHasWork}
            />
          </details>
        )}
        {workflowStep !== "sources" &&
          workflowStep !== "data" &&
          (messages.length ? (
            messages
              .filter((m) => !workflowStep || m.stage === workflowStep)
              .map((m) => (
                <div
                  key={m.id}
                  className={`message ${m.role === "user" ? "user" : ""}`}
                >
                  <div className="message-label">
                    {m.role === "user" ? "你" : "Produck"}
                  </div>
                  {m.text || "等待模型响应…"}
                </div>
              ))
          ) : hasWork || workflowStep ? null : (
            <div className="message">
              <div className="message-label">准备开始</div>
              {project
                ? `「${project.name}」已准备好。配置项目模型后，可以从一次讨论开始。`
                : "创建项目后即可配置模型并开始对话。"}
              <div className="evidence">
                在原型页发送要求会生成新候选；其他页面问答会参考已审核的项目理解。模型输入与回复保存在当前版本的工作记录中。
              </div>
              {project && (
                <button className="link" onClick={onSettings}>
                  配置模型
                </button>
              )}
            </div>
          ))}
      </div>
      {workflowStep !== "sources" && workflowStep !== "data" && (
        <div className="composer">
          <div className="context-chip">
            {project?.name ?? "尚未选择项目"}
            {prototypeContext?.element &&
              ` · ${prototypeContext.element.tag} #${prototypeContext.element.id}`}
          </div>
          {prototypeContext && (
            <section className="element-editor">
              <div className="element-editor-heading">
                <strong>
                  {prototypeContext.mode === "iteration"
                    ? "设计本次变更"
                    : "纠正复刻"}
                </strong>
                <button
                  type="button"
                  disabled={running}
                  aria-label="元素拾取器"
                  aria-pressed={prototypeContext.picking}
                  onClick={() =>
                    void prototypeContext
                      .togglePicker()
                      .catch((e) => setError(errorText(e)))
                  }
                >
                  {prototypeContext.picking ? "结束拾取" : "⌖ 拾取元素"}
                </button>
              </div>
              <small>
                点击原型后逐条填写，最多 12 处，一起提交。切换原型将清空选择。
              </small>
              <div className="element-prompt-list">
                {targets.map((item, index) => (
                  <div className="element-prompt" key={item.element.id}>
                    <div>
                      <strong>
                        {index + 1}.{" "}
                        {item.element.text.slice(0, 45) || item.element.tag}
                      </strong>
                      <button
                        type="button"
                        disabled={running}
                        aria-label={`移除元素 ${index + 1}`}
                        onClick={() =>
                          setTargets((items) =>
                            items.filter(
                              (x) => x.element.id !== item.element.id,
                            ),
                          )
                        }
                      >
                        ×
                      </button>
                    </div>
                    <small title={item.element.id}>
                      {item.element.tag} · #{item.element.id}
                    </small>
                    <textarea
                      aria-label={`元素 ${index + 1} 修改要求`}
                      placeholder="仅针对这个元素的修改要求…"
                      rows={2}
                      maxLength={2000}
                      disabled={running}
                      value={item.prompt}
                      onChange={(e) =>
                        setTargets((items) =>
                          items.map((x) =>
                            x.element.id === item.element.id
                              ? { ...x, prompt: e.target.value }
                              : x,
                          ),
                        )
                      }
                    />
                  </div>
                ))}
              </div>
              {!!targets.length && (
                <small>
                  已选 {targets.length}/12 处 · 每处都填写后可统一提交
                </small>
              )}
            </section>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <textarea
              onPaste={(e) => void pasteImages(e, images, setImages, setError)}
              aria-label="修改要求"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              disabled={!project || running}
              placeholder={
                prototypeContext
                  ? targets.length
                    ? "整体补充要求（可选）…"
                    : "描述你希望如何调整当前页面…"
                  : "描述你的产品问题…"
              }
              rows={targets.length ? 2 : 4}
              maxLength={3000}
            />
            {feedback && (
              <p className="composer-feedback" role="status">
                {feedback}
              </p>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <ImageAttachments
              images={images}
              onChange={setImages}
              disabled={running}
            />
            <small>可直接粘贴图片，最多 4 张。</small>
            <div className="composer-actions">
              <small>
                {prototypeContext
                  ? "修改当前原型 · 自动保存新版本"
                  : "单次问答 · 可查看工作记录"}
              </small>
              <button
                type="button"
                className="talk-trigger"
                disabled={!project}
                onClick={() => setTalkOpen(true)}
              >
                <svg
                  aria-hidden="true"
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                >
                  <path d="M4 4h16v12H9l-5 4V4Z" />
                </svg>{" "}
                Talk
              </button>
              {running ? (
                <button
                  type="button"
                  onClick={() =>
                    project &&
                    (prototypeContext
                      ? desktop().workbench.cancel(project.id)
                      : desktop().models.cancel(project.id)
                    ).catch((e) => setError(errorText(e)))
                  }
                >
                  取消
                </button>
              ) : (
                <button
                  className={targets.length ? "primary" : "send"}
                  type="submit"
                  aria-label="发送修改要求"
                  disabled={!canSend}
                >
                  {targets.length ? `提交 ${targets.length} 处` : "↑"}
                </button>
              )}
            </div>
          </form>
        </div>
      )}
      {talkOpen && project && (
        <TalkDialog
          key={project.id}
          id={project.id}
          name={project.name}
          context={{
            prototypeId: prototypeContext?.versionId,
            stage: workflowStep,
          }}
          onUse={
            prototypeContext && ["draw", "iterate"].includes(workflowStep || "")
              ? (message) => {
                  const next = [
                    prompt,
                    `我选定的讨论内容（记录 ${message.id}）：\n${message.text}`,
                  ]
                    .filter(Boolean)
                    .join("\n\n");
                  if (next.length > 3000) return false;
                  setPrompt(next);
                  setFeedback(
                    "讨论内容已放入输入框，请确认后提交；尚未执行修改。",
                  );
                  return true;
                }
              : undefined
          }
          onClose={() => setTalkOpen(false)}
        />
      )}
    </aside>
  );
}
