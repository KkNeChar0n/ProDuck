import { useState } from "react";
import { desktop, errorText } from "../bridge";
export function DeleteScope({
  kind,
  id,
}: {
  kind: "project" | "release";
  id: string;
}) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const label = kind === "project" ? "项目" : "版本";
  return (
    <section className="delete-scope">
      <h3>删除{label}</h3>
      <p className="muted">
        {kind === "project"
          ? "永久清理本项目及全部版本的本地内容和专属凭证。"
          : "永久清理本版本的任务和成果，保留项目配置、共享资料及其他版本。"}{" "}
        原始源码和线上内容保留。确认后应用会停止当前工作并重启。
      </p>
      <button
        type="button"
        disabled={busy}
        style={{
          color: "#b42318",
          textDecoration: "underline",
          border: 0,
          background: "transparent",
        }}
        onClick={async () => {
          setBusy(true);
          setMessage("");
          try {
            const accepted = await (
              kind === "project" ? desktop().projects : desktop().releases
            ).delete(id);
            if (accepted) setMessage("正在停止当前工作，重启后完成删除…");
            else setBusy(false);
          } catch (e) {
            setMessage(errorText(e));
            setBusy(false);
          }
        }}
      >
        {busy ? "正在处理…" : `删除${label}`}
      </button>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
