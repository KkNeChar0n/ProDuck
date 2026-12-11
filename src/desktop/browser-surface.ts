import {
  createOfflineApi,
  type DemoStore,
} from "../source-project/offline-api.js";
import {
  previewCookieBootstrap,
  previewRuntimeBootstrap,
} from "../prototypes/preview-environment.js";
import { validCamera } from "../prototypes/canvas-camera.js";
import { prototypeCsp } from "../prototypes/policy.js";
import { fileURLToPath } from "node:url";
import type { PreviewState, RestoreResult } from "../contracts/workbench.js";
import {
  type WebContents,
  ipcMain,
  type BrowserWindow,
  type IpcMainEvent,
} from "electron";
import { randomUUID, createHash } from "node:crypto";
import type {
  SurfaceBounds,
  CanvasCamera,
  CanvasGesture,
} from "../contracts/workbench.js";
export class PrototypeSurface {
  private view: { webContents: WebContents } | null = null;
  private pending?: () => void;
  private detachGuard?: () => void;
  private camera?: CanvasCamera;
  private clip?: SurfaceBounds;
  private dragging = false;
  private demoStore: DemoStore = new Map();
  private demoScope?: string;
  private demoRequest?: ReturnType<typeof createOfflineApi>;
  constructor(private getWindow: () => BrowserWindow | null) {
    ipcMain.on("preview:canvas-gesture", this.gesture);
    ipcMain.on("preview:route", this.route);
  }
  private data = (event: Electron.IpcMainInvokeEvent, input: any) => {
    if (
      event.sender !== this.view?.webContents ||
      event.senderFrame !== this.view.webContents.mainFrame ||
      !input ||
      typeof input.url !== "string" ||
      input.url.length > 4000 ||
      typeof input.method !== "string"
    )
      throw new Error("无效原型数据请求");
    try {
      if (!this.demoRequest) throw new Error("本地数据尚未初始化");
      return {
        value: this.demoRequest(input.url, input.method, input.body).data,
      };
    } catch (error) {
      return {
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };

  private route = (event: IpcMainEvent, route: unknown) => {
    if (
      event.sender !== this.view?.webContents ||
      event.senderFrame !== this.view.webContents.mainFrame ||
      typeof route !== "string" ||
      route.length > 2000 ||
      !route.startsWith("/") ||
      route.startsWith("//")
    )
      return;
    this.getWindow()?.webContents.send("prototype:route", route);
  };
  async routeContext(route: string) {
    await this.view?.webContents.executeJavaScript(
      `window.postMessage({type:'produck-route-context',route:${JSON.stringify(route)}},'*')`,
    );
  }
  private gesture = (event: IpcMainEvent, input: CanvasGesture) => {
    if (
      event.sender !== this.view?.webContents ||
      event.senderFrame !== this.view.webContents.mainFrame ||
      !this.camera ||
      !this.clip
    )
      return;
    let gesture: CanvasGesture;
    if (
      input?.kind === "pan" &&
      [input.dx, input.dy].every(
        (n) => Number.isFinite(n) && Math.abs(n) <= 2000,
      )
    )
      gesture = input;
    else if (
      input?.kind === "zoom" &&
      [input.delta, input.x, input.y].every(Number.isFinite) &&
      Math.abs(input.delta) <= 2000 &&
      input.x >= 0 &&
      input.y >= 0 &&
      input.x <= this.camera.width &&
      input.y <= this.camera.height
    )
      gesture = {
        ...input,
        x: this.clip.x + this.camera.x + input.x * this.camera.zoom,
        y: this.clip.y + this.camera.y + input.y * this.camera.zoom,
      };
    else return;
    const window = this.getWindow();
    if (window && !window.isDestroyed())
      window.webContents.send("canvas:gesture", gesture);
  };
  dispose() {
    this.close();
    this.detachGuard?.();
    ipcMain.removeListener("preview:canvas-gesture", this.gesture);
    ipcMain.removeListener("preview:route", this.route);
  }

  async load(
    html: string,
    viewport?: { width: number; height: number },
    session?: { scope: string; route?: string },
  ) {
    this.close();
    const win = this.getWindow();
    if (!win || win.isDestroyed()) throw new Error("窗口已关闭");
    if (!session?.route || this.demoScope !== session.scope)
      this.demoStore = new Map();
    this.demoScope = session?.scope;
    const raw = html.match(
      /<script id="produck-demo-config" type="application\/json">([\s\S]*?)<\/script>/,
    )?.[1];
    const config = raw ? JSON.parse(raw) : undefined;
    this.demoRequest = config
      ? createOfflineApi(config.responses, config.demo, this.demoStore)
      : undefined;
    const initial = JSON.stringify(session?.route ?? "").replace(
      /</g,
      "\\u003c",
    );
    const host = win.webContents;
    const partition = `produck-preview-${randomUUID()}`;
    const document = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${prototypeCsp}"><script>window.__produckSharedData=${!!config};window.__produckInitialRoute=${initial};${previewCookieBootstrap}${previewRuntimeBootstrap}</script></head><body>${html}</body></html>`;
    const preload = fileURLToPath(
      new URL("./preview-preload.cjs", import.meta.url),
    );
    await new Promise<void>((resolve, reject) => {
      let accepted = false,
        settled = false;
      const cleanup = () => {
        clearTimeout(timeout);
        host.removeListener("did-attach-webview", attached);
        this.pending = undefined;
      };
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        accepted = true;
        cleanup();
        reject(error);
      };
      const guard = (
        event: Electron.Event,
        preferences: Electron.WebPreferences,
        params: Record<string, string>,
      ) => {
        if (
          accepted ||
          params.partition !== partition ||
          params.src !== "about:blank"
        ) {
          event.preventDefault();
          return;
        }
        accepted = true;
        Object.assign(preferences, {
          preload,
          sandbox: true,
          nodeIntegration: false,
          nodeIntegrationInSubFrames: false,
          nodeIntegrationInWorker: false,
          contextIsolation: true,
          webSecurity: true,
          webviewTag: false,
        });
      };
      const attached = (_event: Electron.Event, guest: WebContents) => {
        if (!accepted) {
          guest.close();
          return;
        }
        this.view = { webContents: guest };
        // Register before loading the document, on the exact guest that sends requests.
        // Closing/recreating another surface cannot remove this guest's data channel.
        guest.ipc.handle("preview:data", this.data);
        guest.setBackgroundThrottling(false);
        guest.setWindowOpenHandler(() => ({ action: "deny" }));
        guest.on("will-navigate", (e) => e.preventDefault());
        guest.on("will-redirect", (e) => e.preventDefault());
        guest.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
        guest.session.on("will-download", (e) => e.preventDefault());
        guest.session.webRequest.onBeforeRequest(
          { urls: ["<all_urls>"] },
          (details, callback) =>
            callback({
              cancel:
                !details.url.startsWith("data:") &&
                !details.url.startsWith("about:"),
            }),
        );
        void guest
          .loadURL(
            "data:text/html;charset=utf-8," + encodeURIComponent(document),
          )
          .then(
            () => {
              if (settled) return;
              settled = true;
              cleanup();
              resolve();
            },
            (e) => fail(e),
          );
      };
      const timeout = setTimeout(
        () => fail(new Error("原型画布载入超时，请重新打开页面")),
        15000,
      );
      this.pending = () => fail(new Error("原型加载已取消"));
      this.detachGuard?.();
      this.detachGuard = () =>
        host.removeListener("will-attach-webview", guard);
      host.on("will-attach-webview", guard);
      host.on("did-attach-webview", attached);
      host.send("preview:mount", {
        partition,
        width: viewport?.width ?? 1440,
        height: viewport?.height ?? 900,
      });
    });
  }
  async snapshot() {
    const view = this.view;
    if (!view) throw new Error("请先加载原型");
    await this.selectionMode(false);
    let text = await view.webContents.executeJavaScript(
      "document.body.innerText.slice(0,18000)",
    );
    const activeFrame = await view.webContents.executeJavaScript(
      "document.querySelector('#stage iframe:not([hidden])')?.name ?? ''",
    );
    const frame =
      activeFrame &&
      view.webContents.mainFrame.framesInSubtree.find(
        (frame) => frame.name === activeFrame,
      );
    if (frame)
      text +=
        "\n当前页面内容：\n" +
        (await frame.executeJavaScript(
          "document.body.innerText.slice(0,18000)",
        ));
    // Guest frame submission can lag DOM readiness, especially just after a reload.
    // Bound the wait, including hidden-workbench captures, instead of hanging on RAF.
    await view.webContents.executeJavaScript(
      "new Promise(r=>{const t=setTimeout(r,300);requestAnimationFrame(()=>requestAnimationFrame(()=>{clearTimeout(t);r()}))})",
    );
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const image = await view.webContents.capturePage(undefined, {
          stayHidden: true,
          stayAwake: true,
        });
        if (!image.isEmpty()) return { text, png: image.toPNG() };
      } catch (error) {
        if (view.webContents.isDestroyed())
          throw new Error("原型已关闭，请重新打开页面");
        if (!String(error).includes("UnknownVizError")) throw error;
      }
      await new Promise((r) => setTimeout(r, 100 * (attempt + 1)));
    }
    throw new Error("页面尚未绘制完成，请稍后重试保存截图");
  }

  async runtimeIssue(): Promise<string | null> {
    if (!this.view || this.view.webContents.isDestroyed()) return null;
    return this.view.webContents.executeJavaScriptInIsolatedWorld(999, [
      {
        code: "document.getElementById('produck-runtime-issue')?.getAttribute('content')?.slice(0,2000) || (document.getElementById('produck-notice')?.hidden === false ? document.getElementById('produck-notice').textContent.slice(0,2000) : null)",
      },
    ]);
  }
  async selectionMode(enabled: boolean) {
    if (!this.view) throw new Error("请先加载原型");
    await this.view.webContents.executeJavaScriptInIsolatedWorld(999, [
      { code: `globalThis.__produckPreview.mode(${enabled})` },
    ]);
  }
  async selection() {
    if (!this.view) return null;
    return this.view.webContents.executeJavaScriptInIsolatedWorld(999, [
      { code: "globalThis.__produckPreview.selection()" },
    ]);
  }
  async takeSelections() {
    if (!this.view) return [];
    return this.view.webContents.executeJavaScriptInIsolatedWorld(999, [
      { code: "globalThis.__produckPreview.takeSelections()" },
    ]);
  }
  async captureState(): Promise<PreviewState> {
    if (!this.view) throw new Error("请先加载原型");
    const value = await this.view.webContents.executeJavaScriptInIsolatedWorld(
      999,
      [{ code: "globalThis.__produckPreview.capture()" }],
    );
    if (JSON.stringify(value).length > 100000)
      throw new Error("页面状态过大，请清空部分模拟数据后再修改");
    return value;
  }
  async restoreState(value: PreviewState): Promise<RestoreResult> {
    if (!this.view) throw new Error("请先加载原型");
    return this.view.webContents.executeJavaScriptInIsolatedWorld(999, [
      { code: `globalThis.__produckPreview.restore(${JSON.stringify(value)})` },
    ]);
  }
  show(bounds: SurfaceBounds, camera?: CanvasCamera) {
    const win = this.getWindow(),
      view = this.view;
    if (!win || !view || win.isDestroyed()) return;
    if (
      !Object.values(bounds).every(Number.isFinite) ||
      bounds.width < 0 ||
      bounds.height < 0
    )
      throw new Error("预览区域无效");
    if (camera && !validCamera(camera)) throw new Error("画布相机参数无效");
    this.camera = camera;
    this.clip = bounds;
    win.webContents.send("preview:layout", { bounds, camera });
    if (camera && this.dragging !== camera.dragging) {
      this.dragging = camera.dragging;
      view.webContents.send("canvas:drag-mode", camera.dragging);
    }
  }

  hide() {
    const win = this.getWindow();
    if (win && !win.isDestroyed()) win.webContents.send("preview:hide");
  }
  close() {
    this.pending?.();
    this.hide();
    if (this.view && !this.view.webContents.isDestroyed())
      this.view.webContents.close();
    this.view = null;
    const win = this.getWindow();
    if (win && !win.isDestroyed()) win.webContents.send("preview:unmount");
    this.camera = undefined;
    this.clip = undefined;
    this.dragging = false;
  }
}
