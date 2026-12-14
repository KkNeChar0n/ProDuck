import { ProjectDeletion } from "../projects/deletion.js";
import { PlatformService } from "../integrations/platform-service.js";
import { registerPlatformIpc } from "./platforms-ipc.js";
import { registerWorkbenchIpc } from "./workbench-ipc.js";
import { app, BrowserWindow, ipcMain, dialog } from "electron";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { openProjectDatabase } from "../projects/storage.js";
import { ProjectRepository } from "../projects/repository.js";
import { registerProjectIpc } from "./projects-ipc.js";
import { MacKeychain } from "../integrations/credentials.js";
import { ModelService } from "../agent/model-service.js";
import { registerModelIpc } from "./models-ipc.js";
const here = dirname(fileURLToPath(import.meta.url));
let window: BrowserWindow | null = null;
function createWindow() {
  window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 960,
    minHeight: 680,
    title: "Produck",
    backgroundColor: "#f6f4ec",
    webPreferences: {
      webviewTag: true,
      preload: join(here, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  void window.loadFile(join(here, "../ui/index.html"));
  window.on("closed", () => {
    window = null;
  });
}
if (!app.requestSingleInstanceLock()) app.quit();
else
  app.whenReady().then(async () => {
    const database = openProjectDatabase(
      join(app.getPath("userData"), "projects.sqlite"),
    );
    const repository = new ProjectRepository(
      database,
      join(app.getPath("userData"), "workspace-state.json"),
    );
    const credentials = new MacKeychain(
      join(here, "../native/produck-keychain"),
    );
    const deletion = new ProjectDeletion(
      database,
      repository,
      credentials,
      app.getPath("userData"),
    );
    try {
      await deletion.resume();
    } catch (error) {
      dialog.showErrorBox(
        "删除尚未完成",
        String(error instanceof Error ? error.message : error) +
          "\n关闭问题后重新打开 Produck，将继续清理；尚未启动任何任务。",
      );
      database.close();
      app.exit(1);
      return;
    }
    registerProjectIpc(
      repository,
      () => window,
      (kind, id) => {
        deletion.request(kind, id);
        app.relaunch();
        app.quit();
      },
    );
    const platforms = new PlatformService(database, credentials);
    registerPlatformIpc(platforms, () => window);
    const modelService = new ModelService(database, credentials);
    const stopModels = registerModelIpc(modelService, () => window, repository);
    const stopWorkbench = registerWorkbenchIpc(
      database,
      repository,
      modelService,
      () => window,
      platforms,
    );
    let stopping = false,
      stopped = false;
    app.on("before-quit", (event) => {
      if (stopped) return;
      event.preventDefault();
      if (stopping) return;
      stopping = true;
      stopModels();
      void stopWorkbench()
        .catch(() => {})
        .finally(() => {
          stopped = true;
          app.quit();
        });
    });
    app.on("will-quit", () => database.close());
    app.on("second-instance", () => {
      window?.show();
      window?.focus();
    });
    ipcMain.handle("app:info", (event) => {
      if (
        !window ||
        event.sender !== window.webContents ||
        event.senderFrame !== window.webContents.mainFrame
      )
        throw new Error("Untrusted caller");
      return {
        name: app.getName(),
        version: app.getVersion(),
        platform: process.platform,
      };
    });
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
