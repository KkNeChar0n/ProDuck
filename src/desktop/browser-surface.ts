import { prototypeCsp } from "../prototypes/policy.js";
import { fileURLToPath } from "node:url";
import type { PreviewState, RestoreResult } from "../contracts/workbench.js";
import { WebContentsView, type BrowserWindow } from "electron";
import { randomUUID, createHash } from "node:crypto";
import type { SurfaceBounds } from "../contracts/workbench.js";
export class PrototypeSurface {
  private view: WebContentsView | null = null;
  private attached = false;
  private sourceWidth?: number;
  constructor(private getWindow: () => BrowserWindow | null) {}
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
    if (!this.view) throw new Error("请先加载原型");
    await this.selectionMode(false);
    const text = await this.view.webContents.executeJavaScript(
      "document.body.innerText.slice(0,18000)",
    );
    const image = await this.view.webContents.capturePage();
    if (image.isEmpty()) throw new Error("页面尚未绘制完成");
    return { text, png: image.toPNG() };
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
  show(bounds: SurfaceBounds) {
    const win = this.getWindow(),
      view = this.view;
    if (!win || !view || win.isDestroyed()) return;
    if (!Object.values(bounds).every(Number.isFinite))
      throw new Error("预览区域无效");
    const size = win.getContentBounds(),
      x = Math.max(0, Math.round(bounds.x)),
      y = Math.max(0, Math.round(bounds.y));
    if (!this.attached) {
      win.contentView.addChildView(view);
      this.attached = true;
    }
    if (this.sourceWidth)
      view.webContents.setZoomFactor(
        Math.max(
          0.1,
          Math.min(
            1,
            Math.min(bounds.width, size.width - x) / this.sourceWidth,
          ),
        ),
      );
    view.setBounds({
      x,
      y,
      width: Math.max(0, Math.min(Math.round(bounds.width), size.width - x)),
      height: Math.max(0, Math.min(Math.round(bounds.height), size.height - y)),
    });
  }
  hide() {
    const win = this.getWindow();
    if (win && !win.isDestroyed() && this.view && this.attached)
      win.contentView.removeChildView(this.view);
    this.attached = false;
  }
  close() {
    this.hide();
    if (this.view && !this.view.webContents.isDestroyed())
      this.view.webContents.close();
    this.view = null;
  }
}
