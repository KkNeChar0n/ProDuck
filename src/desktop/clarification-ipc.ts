import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import {
  ClarificationService,
  NeedsInputError,
} from "../clarification/service.js";
import type { ClarificationRecord } from "../contracts/clarification.js";
export function registerClarificationIpc(
  service: ClarificationService,
  getWindow: () => BrowserWindow | null,
  resume: (record: ClarificationRecord) => Promise<unknown>,
  cancel: (record: ClarificationRecord) => void,
) {
  const active = new Set<string>();
  const trusted = (e: IpcMainInvokeEvent) => {
    const win = getWindow();
    if (
      !win ||
      e.sender !== win.webContents ||
      e.senderFrame !== win.webContents.mainFrame
    )
      throw new Error("Untrusted caller");
  };
  const start = (record: ClarificationRecord) => {
    if (active.has(record.id)) throw new Error("正在恢复该任务，请勿重复提交");
    active.add(record.id);
    void resume(record)
      .catch((error) => {
        if (!(error instanceof NeedsInputError))
          service.fail(
            record.releaseId,
            record.id,
            error instanceof Error ? error.message : String(error),
          );
      })
      .finally(() => active.delete(record.id));
  };
  ipcMain.handle("clarifications:list", (e, id: string) => {
    trusted(e);
    return service.list(id);
  });
  ipcMain.handle(
    "clarifications:answer",
    (
      e,
      id: string,
      recordId: string,
      questionId: string,
      answer: {
        optionId?: string;
        text?: string;
        images?: import("../contracts/prompt-images.js").PromptImage[];
      },
    ) => {
      trusted(e);
      if (active.has(recordId)) throw new Error("正在恢复任务");
      start(service.answer(id, recordId, questionId, answer));
    },
  );
  ipcMain.handle("clarifications:retry", (e, id: string, recordId: string) => {
    trusted(e);
    const r = service.get(id, recordId);
    if (!["failed", "answered"].includes(r.status))
      throw new Error("该任务不需要重新检查");
    start(r);
  });
  ipcMain.handle("clarifications:cancel", (e, id: string, recordId: string) => {
    trusted(e);
    if (active.has(recordId))
      throw new Error("任务已恢复，请通过任务的停止按钮取消");
    cancel(service.cancel(id, recordId));
  });
}
