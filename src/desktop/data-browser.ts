import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
export interface BrowserSample {
  url: string;
  title: string;
  text: string;
  tables: string[][][];
  links: { url: string; text: string }[];
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export function safeDataUrl(value: string, origin?: string): string {
  const u = new URL(value);
  if (
    !["https:", "http:"].includes(u.protocol) ||
    u.username ||
    u.password ||
    (origin && u.origin !== origin)
  )
    throw new Error("请选择业务系统的同源 HTTP(S) 页面");
  if (
    /(?:logout|logoff|delete|remove|destroy|revoke|submit|approve|cancel|purchase|pay)(?:\b|\/)/i.test(
      u.pathname + u.hash,
    ) ||
    [...u.searchParams.keys()].some((k) =>
      /token|secret|password|authorization|action/i.test(k),
    )
  )
    throw new Error("该地址可能触发操作或包含凭证，不能作为数据采集入口");
  return u.href;
}
class Cdp {
  private next = 0;
  private pending = new Map<
    number,
    {
      resolve: (x: any) => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private events = new Map<string, (params: any) => void>();
  constructor(private socket: WebSocket) {
    socket.addEventListener("message", (e) => {
      const message = JSON.parse(String(e.data));
      if (message.id) {
        const p = this.pending.get(message.id);
        if (p) {
          clearTimeout(p.timer);
          this.pending.delete(message.id);
          message.error
            ? p.reject(new Error(message.error.message))
            : p.resolve(message.result);
        }
      } else this.events.get(message.method)?.(message.params);
    });
    socket.addEventListener("close", () => {
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error("数据浏览器已关闭"));
      }
      this.pending.clear();
    });
  }
  static async connect(url: string) {
    const socket = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.close();
        reject(new Error("连接数据浏览器超时"));
      }, 15000);
      socket.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      socket.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          reject(new Error("无法连接数据浏览器"));
        },
        { once: true },
      );
    });
    return new Cdp(socket);
  }
  on(event: string, callback: (params: any) => void) {
    this.events.set(event, callback);
  }
  send(method: string, params: unknown = {}) {
    const id = ++this.next;
    return new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("读取浏览器超时"));
      }, 15000);
      this.pending.set(id, { resolve, reject, timer });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    this.socket.close();
  }
}
export class DataBrowser {
  private child?: ChildProcess;
  private port?: number;
  private origin = "";
  private client?: Cdp;
  constructor(
    private profile: string,
    private executable = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ) {}
  async open(url: string) {
    const valid = safeDataUrl(url);
    this.origin = new URL(valid).origin;
    if (!existsSync(this.executable))
      throw new Error("未找到 Chrome，请安装 Google Chrome 后再采集数据");
    if (!this.child) {
      mkdirSync(this.profile, { recursive: true });
      const portFile = join(this.profile, "DevToolsActivePort");
      rmSync(portFile, { force: true });
      this.child = spawn(
        this.executable,
        [
          `--user-data-dir=${this.profile}`,
          "--remote-debugging-port=0",
          "--no-first-run",
          "--no-default-browser-check",
          valid,
        ],
        { stdio: "ignore" },
      );
      let failed = false;
      this.child.on("error", () => (failed = true));
      this.child.on("exit", () => {
        this.child = undefined;
        this.port = undefined;
      });
      for (let i = 0; i < 100 && !existsSync(portFile) && !failed; i++)
        await sleep(100);
      if (failed || !existsSync(portFile))
        throw new Error("无法启动独立 Chrome 数据浏览器");
      this.port = Number(readFileSync(portFile, "utf8").split("\n")[0]);
    } else
      await fetch(
        `http://127.0.0.1:${this.port}/json/new?${encodeURIComponent(valid)}`,
        { method: "PUT" },
      );
  }
  async connect() {
    if (!this.port) throw new Error("请先打开数据浏览器并手动登录");
    const tabs = (await (
      await fetch(`http://127.0.0.1:${this.port}/json/list`)
    ).json()) as any[];
    const tab = tabs.find(
      (t) =>
        t.type === "page" &&
        (() => {
          try {
            return new URL(t.url).origin === this.origin;
          } catch {
            return false;
          }
        })(),
    );
    if (!tab) throw new Error("登录后请回到业务系统页面，再开始采集");
    this.client?.close();
    const client = (this.client = await Cdp.connect(tab.webSocketDebuggerUrl));
    client.on("Fetch.requestPaused", (e) => {
      void client
        .send(
          ["GET", "HEAD", "OPTIONS"].includes(e.request.method)
            ? "Fetch.continueRequest"
            : "Fetch.failRequest",
          {
            requestId: e.requestId,
            ...(!["GET", "HEAD", "OPTIONS"].includes(e.request.method)
              ? { errorReason: "BlockedByClient" }
              : {}),
          },
        )
        .catch(() => {});
    });
    await client.send("Fetch.enable", {
      patterns: [{ urlPattern: "*", requestStage: "Request" }],
    });
    return client;
  }
  async sample(signal: AbortSignal): Promise<BrowserSample> {
    if (signal.aborted) throw new Error("采集已停止");
    const c = this.client ?? (await this.connect());
    const result = await c.send("Runtime.evaluate", {
      returnByValue: true,
      expression: `(()=>{const clean=s=>String(s||'').replace(/(?:Bearer\\s+)[\\w.\\-]+/gi,'[已移除凭证]').slice(0,18000);return {url:location.href,title:document.title,text:clean(document.body.innerText),tables:Array.from(document.querySelectorAll('table')).slice(0,8).map(t=>Array.from(t.querySelectorAll('tr')).slice(0,16).map(r=>Array.from(r.querySelectorAll('th,td')).slice(0,20).map(c=>clean(c.innerText).slice(0,250)))),links:Array.from(document.querySelectorAll('a[href]')).slice(0,150).map(a=>({url:a.href,text:a.innerText.slice(0,80)}))}})()`,
    });
    if (signal.aborted) throw new Error("采集已停止");
    const sample = result.result?.value as BrowserSample;
    if (!sample) throw new Error("页面未提供可读取的数据");
    safeDataUrl(sample.url, this.origin);
    sample.links = sample.links.filter((link) => {
      try {
        safeDataUrl(link.url, this.origin);
        return !!link.text.trim();
      } catch {
        return false;
      }
    });
    return sample;
  }
  async navigate(url: string, signal: AbortSignal) {
    if (signal.aborted) throw new Error("采集已停止");
    await this.client!.send("Page.navigate", {
      url: safeDataUrl(url, this.origin),
    });
    await sleep(800);
    if (signal.aborted) throw new Error("采集已停止");
  }
  async disconnect() {
    const c = this.client;
    this.client = undefined;
    if (c) {
      await c.send("Fetch.disable").catch(() => {});
      c.close();
    }
  }
  close() {
    this.client?.close();
    this.client = undefined;
    this.child?.kill();
    this.child = undefined;
    this.port = undefined;
  }
}
