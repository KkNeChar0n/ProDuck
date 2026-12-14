import { searchPageMemory, confirmPageMemory } from "../projects/captures.js";
import { listSources, importSource } from "../projects/sources.js";
import {
  dialog,
  ipcMain,
  shell,
  type BrowserWindow,
  type IpcMainInvokeEvent,
} from "electron";
import type { ProjectRepository } from "../projects/repository.js";
import type { ProjectConnection } from "../contracts/projects.js";
export function registerProjectIpc(
  repository: ProjectRepository,
  getWindow: () => BrowserWindow | null,
  deleteAndRestart?: (kind: "project" | "release", id: string) => void,
) {
  const handle = (channel: string, fn: (...args: any[]) => unknown) =>
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      const window = getWindow();
      if (
        !window ||
        event.sender !== window.webContents ||
        event.senderFrame !== window.webContents.mainFrame
      )
        throw new Error("Untrusted caller");
      return fn(...args);
    });
  for (const kind of ["project", "release"] as const) {
    handle(
      `${kind === "project" ? "projects" : "releases"}:delete`,
      async (id: string) => {
        const target =
          kind === "project" ? repository.get(id) : repository.release(id);
        if (!deleteAndRestart) throw Error("删除服务不可用，请重新打开应用");
        const result = await dialog.showMessageBox(getWindow()!, {
          type: "warning",
          title: kind === "project" ? "删除项目" : "删除版本",
          message: `确定永久删除${kind === "project" ? "项目" : "版本"}「${target.name}」？`,
          detail:
            (kind === "project"
              ? "将删除本项目全部版本、任务、原型、文档、记忆、工作空间及专属凭证。"
              : "将删除该版本的任务、问询、聊天、原型及文档。保留项目配置、共享资料和其他版本。") +
            "原始源码、手动导出的文件及飞书/云效线上内容不会删除。此操作无法撤销。请先关闭 Produck 的独立 Chrome；确认后应用会停止当前工作并重启完成清理。",
          buttons: ["取消", "永久删除并重启"],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        });
        if (result.response !== 1) return false;
        deleteAndRestart(kind, id);
        return true;
      },
    );
  }
  handle("projects:sources", (id: string) =>
    listSources(repository.shared(id).workspace),
  );
  handle("projects:import-source", async (id: string) => {
    const project = repository.shared(id);
    const picked = await dialog.showOpenDialog(getWindow()!, {
      title: "导入交接资料",
      properties: ["openFile"],
      filters: [{ name: "交接文档", extensions: ["md", "txt", "html", "htm"] }],
    });
    if (picked.canceled) return null;
    return importSource(project.workspace, picked.filePaths[0]);
  });
  handle("releases:create", (projectId: string, name: string) => {
    const release = repository.createRelease(projectId, name);
    return repository.selectRelease(projectId, release.id);
  });
  handle("releases:select", (projectId: string, releaseId: string) =>
    repository.selectRelease(projectId, releaseId),
  );
  handle("releases:update", (id: string, name: string, url: string) =>
    repository.updateRelease(id, name, url),
  );
  handle("projects:state", () => repository.state());
  handle("projects:select", (id: string) => repository.select(id));
  handle("projects:create", async (name: string) => {
    if (typeof name !== "string" || !name.trim() || name.length > 80)
      throw new Error("请输入有效的项目名称");
    const window = getWindow()!;
    const selection = await dialog.showOpenDialog(window, {
      title: "选择项目工作空间的父文件夹",
      properties: ["openDirectory", "createDirectory"],
      buttonLabel: "在此创建独立工作空间",
    });
    if (selection.canceled) return null;
    const project = repository.create(name, selection.filePaths[0]);
    repository.select(project.id);
    return repository.state();
  });
  handle("projects:connections", (id: string) => repository.connections(id));
  handle(
    "projects:save-connection",
    (id: string, connection: ProjectConnection) =>
      repository.saveConnection(id, connection),
  );
  handle("projects:confirm-memory", (id: string, captureId: string) =>
    confirmPageMemory(repository.shared(id).workspace, captureId),
  );
  handle("projects:page-memory", (id: string, query: string) =>
    searchPageMemory(repository.shared(id).workspace, query),
  );
  handle("projects:memory", (id: string) =>
    repository.readMemory(repository.shared(id).id),
  );
  handle("projects:reveal", (id: string) => {
    shell.showItemInFolder(repository.shared(id).workspace);
  });
}
