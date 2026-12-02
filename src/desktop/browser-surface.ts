import { validCamera } from "../prototypes/canvas-camera.js";
import { prototypeCsp } from "../prototypes/policy.js";
import { fileURLToPath } from "node:url";
import type { PreviewState, RestoreResult } from "../contracts/workbench.js";
import {
  View,
  WebContentsView,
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
  private view: WebContentsView | null = null;
  private attached = false;
  private container: View | null = null;
  private camera?: CanvasCamera;
  private clip?: SurfaceBounds;
  private dragging = false;
  private sourceWidth?: number;
  constructor(private getWindow: () => BrowserWindow | null) {
    ipcMain.on("preview:canvas-gesture", this.gesture);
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
    ipcMain.removeListener("preview:canvas-gesture", this.gesture);
  }

  async load(html: string, viewport?: { width: number; height: number }) {
    this.close();
    this.sourceWidth =
      viewport && Number.isFinite(viewport.width) && viewport.width >= 320
        ? viewport.width
        : undefined;
    const view = new WebContentsView({
      webPreferences: {
        preload: fileURLToPath(
          new URL("./preview-preload.cjs", import.meta.url),
        ),
        partition: `produck-preview-${randomUUID()}`,
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
      },
    });
    this.view = view;
    view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    view.webContents.on("will-navigate", (e) => e.preventDefault());
    view.webContents.on("will-redirect", (e) => e.preventDefault());
    view.webContents.session.setPermissionRequestHandler((_w, _p, cb) =>
      cb(false),
    );
    view.webContents.session.on("will-download", (e) => e.preventDefault());
    view.webContents.session.webRequest.onBeforeRequest(
      { urls: ["<all_urls>"] },
      (details, callback) =>
        callback({
          cancel:
            !details.url.startsWith("data:") &&
            !details.url.startsWith("about:"),
        }),
    );
    // The policy is parsed before any generated markup or script.
    const document = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${prototypeCsp}"></head><body>${html}</body></html>`;
    await view.webContents.loadURL(
      "data:text/html;charset=utf-8," + encodeURIComponent(document),
    );
  }
  async snapshot() {
    const view = this.view;
    if (!view) throw new Error("请先加载原型");
    await this.selectionMode(false);
    const bounds = view.getBounds(),
      zoom = view.webContents.getZoomFactor(),
      camera = this.camera;
    try {
      if (camera) {
        view.webContents.setZoomFactor(1);
        view.setBounds({
          ...bounds,
          width: camera.width,
          height: camera.height,
        });
        await view.webContents.executeJavaScript(
          "new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))",
        );
      }
      const text = await view.webContents.executeJavaScript(
        "document.body.innerText.slice(0,18000)",
      );
      const image = await view.webContents.capturePage();
      if (image.isEmpty()) throw new Error("页面尚未绘制完成");
      return { text, png: image.toPNG() };
    } finally {
      if (!view.webContents.isDestroyed()) {
        view.webContents.setZoomFactor(zoom);
        view.setBounds(bounds);
      }
    }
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
    const size = win.getContentBounds(),
      x = Math.max(0, Math.round(bounds.x)),
      y = Math.max(0, Math.round(bounds.y));
    if (!this.container) {
      this.container = new View();
      this.container.addChildView(view);
    }
    if (!this.attached) {
      win.contentView.addChildView(this.container);
      this.attached = true;
    }
    this.container.setBounds({
      x,
      y,
      width: Math.max(0, Math.min(Math.round(bounds.width), size.width - x)),
      height: Math.max(0, Math.min(Math.round(bounds.height), size.height - y)),
    });
    this.camera = camera;
    this.clip = { ...bounds, x, y };
    if (camera) {
      view.webContents.setZoomFactor(camera.zoom);
      view.setBounds({
        x: Math.round(camera.x),
        y: Math.round(camera.y),
        width: Math.round(camera.width * camera.zoom),
        height: Math.round(camera.height * camera.zoom),
      });
      if (this.dragging !== camera.dragging) {
        this.dragging = camera.dragging;
        view.webContents.send("canvas:drag-mode", camera.dragging);
      }
    } else {
      const zoom = this.sourceWidth
        ? Math.max(0.1, Math.min(1, bounds.width / this.sourceWidth))
        : 1;
      view.webContents.setZoomFactor(zoom);
      view.setBounds({
        x: 0,
        y: 0,
        width: Math.round(bounds.width),
        height: Math.round(bounds.height),
      });
    }
  }
  hide() {
    const win = this.getWindow();
    if (win && !win.isDestroyed() && this.container && this.attached)
      win.contentView.removeChildView(this.container);
    this.attached = false;
  }
  close() {
    this.hide();
    if (this.view && !this.view.webContents.isDestroyed())
      this.view.webContents.close();
    this.view = null;
    this.container = null;
    this.camera = undefined;
    this.clip = undefined;
    this.dragging = false;
  }
}
