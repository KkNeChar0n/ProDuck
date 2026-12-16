import {
  previewCookieBootstrap,
  previewRuntimeBootstrap,
} from "../prototypes/preview-environment.js";
import { BrowserWindow } from "electron";
import { randomUUID } from "node:crypto";
import {
  capturePageFoundation,
  type PageFoundation,
} from "../source-project/page-foundation.js";
/** Run the local compiled presentation offline, then discard its runtime entirely. */
export async function captureSourceFoundation(
  html: string,
  signal: AbortSignal,
): Promise<PageFoundation> {
  const win = new BrowserWindow({
    show: false,
    width: 1440,
    height: 900,
    webPreferences: {
      partition: "produck-foundation-" + randomUUID(),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
    },
  });
  const wc = win.webContents;
  const stop = () => {
    if (!win.isDestroyed()) win.destroy();
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    signal.throwIfAborted();
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    wc.on("will-navigate", (e) => e.preventDefault());
    wc.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
    wc.session.on("will-download", (e) => e.preventDefault());
    wc.session.webRequest.onBeforeRequest({ urls: ["<all_urls>"] }, (d, cb) =>
      cb({ cancel: !d.url.startsWith("data:") && !d.url.startsWith("about:") }),
    );
    await wc.loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(
          html.replace(
            /<head>/i,
            () =>
              `<head><script>${previewCookieBootstrap}${previewRuntimeBootstrap}</script>`,
          ),
        ),
    );
    let ready = false;
    for (let i = 0; i < 30; i++) {
      signal.throwIfAborted();
      ready = await wc.executeJavaScript(
        "(()=>{const root=document.querySelector('#app')||document.body;return !!window.__produckMounted && (!!root.innerText.trim() || !!root.querySelector('input,button,table,canvas'))})()",
      );
      if (ready) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw Error("源码未能离线展示有效页面，改用页面依据补画");
    await new Promise((r) => setTimeout(r, 200));
    signal.throwIfAborted();
    await wc.executeJavaScript(
      "document.querySelectorAll('#produck-offline-banner,#produck-notice').forEach(e=>e.remove())",
    );
    return await wc.executeJavaScript(
      `(${capturePageFoundation.toString()})()`,
    );
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
}
