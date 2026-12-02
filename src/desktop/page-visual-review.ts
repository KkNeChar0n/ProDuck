import {
  interactionTargets,
  interactionClick,
} from "../prototypes/interaction-check.js";
import { BrowserWindow, nativeImage } from "electron";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type { Capture } from "../contracts/workbench.js";
import { atomicWrite, projectPath } from "../projects/storage.js";
import { prototypeCsp } from "../prototypes/policy.js";
const escape = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
/** Isolated local render; no network, host privileges, dialogs or navigation. */
export async function reviewPage(
  workspace: string,
  sourceWorkspace: string,
  capture: Capture,
  html: string,
  taskId: string,
  signal: AbortSignal,
  baseline?: string,
) {
  signal.throwIfAborted();
  const source = nativeImage.createFromBuffer(
    readFileSync(projectPath(sourceWorkspace, capture.screenshotPath)),
  );
  const size =
    capture.viewport ??
    (source.isEmpty() ? { width: 1440, height: 900 } : source.getSize());
  const width = Math.round(Math.max(320, Math.min(3840, size.width))),
    height = Math.round(Math.max(240, Math.min(2160, size.height)));
  const win = new BrowserWindow({
    show: false,
    width,
    height,
    useContentSize: true,
    webPreferences: {
      partition: `review-${randomUUID()}`,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      disableDialogs: true,
      backgroundThrottling: false,
    },
  });
  const warnings: string[] = [];
  const abort = () => {
    if (!win.isDestroyed()) win.destroy();
  };
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 20000);
  try {
    win.webContents.session.setPermissionRequestHandler((_w, _p, cb) =>
      cb(false),
    );
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.webContents.session.webRequest.onBeforeRequest((d, cb) =>
      cb({ cancel: !d.url.startsWith("data:") }),
    );
    win.webContents.on("console-message", (_e, level, message) => {
      if (level >= 3)
        warnings.push(
          message.replace(/data:text\/html[^\s]*/g, "[本地原型]").slice(0, 250),
        );
    });
    async function render(content: string) {
      const secured = content.replace(
        /<head[^>]*>/i,
        (m) =>
          `${m}<meta http-equiv="Content-Security-Policy" content="${prototypeCsp}">`,
      );
      await win.loadURL(
        "data:text/html;charset=utf-8," + encodeURIComponent(secured),
      );
      await win.webContents.executeJavaScript(
        "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,100))))",
      );
    }
    const measure = `(()=>Object.fromEntries(['aside','header','main','table'].map(s=>{const e=document.querySelector(s);if(!e)return [s,null];const r=e.getBoundingClientRect();return [s,{x:r.x,y:r.y,width:r.width,height:r.height}]})))()`;
    let before:
      | Record<
          string,
          { x: number; y: number; width: number; height: number } | null
        >
      | undefined;
    if (baseline) {
      await render(baseline);
      before = await win.webContents.executeJavaScript(measure);
      warnings.length = 0;
    }
    await render(html);
    const layoutIssues: string[] = [];
    if (before) {
      const after = await win.webContents.executeJavaScript(measure);
      for (const [selector, rect] of Object.entries(before)) {
        if (!rect || rect.width === 0 || rect.height === 0) continue;
        if (!after[selector]) {
          layoutIssues.push(`${selector} 原有区域消失`);
          continue;
        }
        for (const key of ["x", "y", "width"] as const)
          if (Math.abs(rect[key] - after[selector][key]) > 4)
            layoutIssues.push(
              `${selector} ${key} 从 ${Math.round(rect[key])} 变为 ${Math.round(after[selector][key])}`,
            );
      }
    }
    signal.throwIfAborted();
    const shot = await win.webContents.capturePage();
    const candidate = shot.resize({ width, height }),
      reference = source.isEmpty() ? null : source.resize({ width, height });
    let difference: number | undefined;
    if (reference) {
      const a = reference.toBitmap(),
        b = candidate.toBitmap();
      let changed = 0;
      for (let i = 0; i < Math.min(a.length, b.length); i += 4)
        if (
          Math.max(
            Math.abs(a[i] - b[i]),
            Math.abs(a[i + 1] - b[i + 1]),
            Math.abs(a[i + 2] - b[i + 2]),
          ) > 32
        )
          changed++;
      difference = Math.round(
        (changed / (Math.min(a.length, b.length) / 4)) * 100,
      );
    }
    const interactions: { label: string; result: string }[] = [];
    const targets = (await win.webContents.executeJavaScript(
      interactionTargets,
    )) as { index: number; label: string }[];
    for (const target of targets) {
      signal.throwIfAborted();
      await render(html); // Each click starts from a clean, local candidate state.
      try {
        const result = await win.webContents.executeJavaScript(
          interactionClick(target.index),
        );
        interactions.push({ label: target.label, result: result.result });
      } catch (e) {
        interactions.push({
          label: target.label,
          result: "点击执行失败，需修复",
        });
        warnings.push(String(e).slice(0, 250));
      }
    }
    const interactionIssues = [...new Set(warnings)].slice(0, 3);
    const prefix = `prototypes/reviews/${taskId}`;
    atomicWrite(projectPath(workspace, `${prefix}.png`), candidate.toPNG());
    const warning =
      [...new Set([...warnings, ...layoutIssues])].slice(0, 3).join("；") ||
      undefined;
    const path = `${prefix}.html`;
    const report = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';img-src data:"><title>页面视觉对照</title><style>body{font:15px system-ui;margin:24px;background:#f6f6f6}main{display:flex;gap:20px;align-items:start}section{min-width:0;flex:1}img{width:100%;border:1px solid #ccc}p{line-height:1.6}</style><h1>${escape(capture.title)} · 待人工核对</h1><p>同视口 ${width} × ${height}。${difference === undefined ? "原截图不可读取" : `差异像素占比 ${difference}%（不是相似度评分）`}。请对照侧栏宽度、标题、表格密度与按钮位置。自动渲染不代表交互验收通过。</p>${warning ? `<p>运行提示：${escape(warning)}</p>` : ""}<h2>有限交互检查（最多8个入口，不代替完整验收）</h2><ul>${interactions.map((i) => `<li>${escape(i.label)}：${escape(i.result)}</li>`).join("")}</ul><main><section><h2>采集原图</h2>${reference ? `<img src="${reference.toDataURL()}">` : "无可用截图"}</section><section><h2>候选原型</h2><img src="${candidate.toDataURL()}"></section></main></html>`;
    atomicWrite(projectPath(workspace, path), report);
    return {
      path,
      difference,
      warning,
      layoutIssues,
      interactions,
      interactionIssues,
    };
  } catch (e) {
    signal.throwIfAborted();
    return {
      warning: `视觉核对未完成：${e instanceof Error ? e.message : "渲染失败"}`,
    };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    abort();
  }
}
