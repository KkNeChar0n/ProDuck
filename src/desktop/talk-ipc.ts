import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import type { ProjectRepository } from "../projects/repository.js";
import type { ModelService } from "../agent/model-service.js";
import type { TalkContext } from "../contracts/talk.js";
import { TalkService } from "../talk/service.js";
export function registerTalkIpc(
  models: ModelService,
  projects: ProjectRepository,
  getWindow: () => BrowserWindow | null,
) {
  const service = new TalkService(projects, models, (state) => {
    const win = getWindow();
    if (win && !win.webContents.isDestroyed())
      win.webContents.send("talk:update", state);
  });
  const trusted = (event: IpcMainInvokeEvent) => {
    const win = getWindow();
    if (
      !win ||
      event.sender !== win.webContents ||
      event.senderFrame !== win.webContents.mainFrame
    )
      throw new Error("Untrusted caller");
  };
  ipcMain.handle("talk:history", (e, id: string) => {
    trusted(e);
    return service.history(id);
  });
  ipcMain.handle(
    "talk:send",
    (e, id: string, text: string, context: TalkContext) => {
      trusted(e);
      return service.send(id, text, context);
    },
  );
  ipcMain.handle("talk:cancel", (e, id: string) => {
    trusted(e);
    service.cancel(id);
  });
  return () => service.stop();
}
