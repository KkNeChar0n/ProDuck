import { readableRequest } from "../source-project/reference-policy.js";
import { boundedLayout } from "../source-project/reference-evidence.js";
import {
  capturePageFoundation,
  type PageFoundation,
} from "../source-project/page-foundation.js";
import {
  canOpenReference,
  type ReferenceObservation,
} from "../source-project/reference-agent.js";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
export interface BrowserSample {
  url: string;
  title: string;
  text: string;
  tables: string[][][];
  links: { url: string; text: string }[];
  menu?: { url?: string; text: string; parents: string[] }[];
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
    [
      ...u.searchParams.keys(),
      ...new URLSearchParams(u.hash.split("?")[1] ?? "").keys(),
    ].some((k) => /token|secret|password|authorization|action/i.test(k))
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
  private queryUntil = 0;
  private blockedRequests: { method: string; path: string; reason: string }[] =
    [];
  private client?: Cdp;
  constructor(
    private profile: string,
    private executable = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ) {}
  get available() {
    return !!this.port;
  }
  async open(url: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const valid = safeDataUrl(url);
    this.origin = new URL(valid).origin;
    if (!existsSync(this.executable))
      throw new Error("未找到 Chrome，请安装 Google Chrome 后再采集数据");
    await this.disconnect();
    mkdirSync(this.profile, { recursive: true });
    const portFile = join(this.profile, "DevToolsActivePort");
    if (await this.reconnect(portFile)) {
      signal?.throwIfAborted();
      // Keep the current page and login state when reconnecting after an app restart.
      const response = await fetch(`http://127.0.0.1:${this.port}/json/list`, {
        signal: AbortSignal.timeout(2000),
      });
      const tabs = (await response.json()) as { type: string; url: string }[];
      if (
        tabs.some((t) => {
          try {
            return t.type === "page" && new URL(t.url).origin === this.origin;
          } catch {
            return false;
          }
        })
      )
        return;
      const opened = await fetch(
        `http://127.0.0.1:${this.port}/json/new?${encodeURIComponent(valid)}`,
        { method: "PUT", signal: AbortSignal.timeout(3000) },
      );
      if (!opened.ok) throw new Error("无法打开参考页面，请重试");
      return;
    }
    this.port = undefined;
    rmSync(portFile, { force: true });
    signal?.throwIfAborted();
    const child = spawn(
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
    this.child = child;
    let failure = "";
    child.on("error", (error) => {
      failure = error.message;
    });
    child.on("exit", (code, signal) => {
      failure =
        code === 0
          ? "参考 Chrome 窗口仍在，但连接记录已丢失。请关闭 Produck 打开的独立 Chrome 窗口，再点「打开参考 Chrome」。无需清除登录资料。"
          : `Chrome 启动进程退出（${signal || code}），请重新打开参考 Chrome`;
      if (this.child === child) this.child = undefined;
    });
    for (let i = 0; i < 200; i++) {
      if (signal?.aborted) {
        if (this.child === child) {
          child.kill();
          this.child = undefined;
        }
        signal.throwIfAborted();
      }
      if (await this.reconnect(portFile)) {
        signal?.throwIfAborted();
        return;
      }
      if (failure) break;
      await sleep(100);
    }
    if (this.child === child) {
      child.kill();
      this.child = undefined;
    }
    throw new Error(failure || "20 秒内未连接到参考 Chrome，请重试");
  }
  private async reconnect(portFile: string) {
    try {
      const [rawPort, browserPath] = readFileSync(portFile, "utf8")
        .trim()
        .split("\n");
      const port = Number(rawPort);
      if (
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65535 ||
        !browserPath?.startsWith("/devtools/browser/")
      )
        return false;
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
        signal: AbortSignal.timeout(1000),
      });
      if (!response.ok) return false;
      const info = (await response.json()) as { webSocketDebuggerUrl?: string };
      if (
        !info.webSocketDebuggerUrl ||
        new URL(info.webSocketDebuggerUrl).pathname !== browserPath
      )
        return false;
      this.port = port;
      return true;
    } catch {
      return false;
    }
  }

  async connect() {
    if (!this.port) throw new Error("请先打开数据浏览器并手动登录");
    const tabs = (await (
      await fetch(`http://127.0.0.1:${this.port}/json/list`, {
        signal: AbortSignal.timeout(5000),
      })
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
      const readable = readableRequest(
        e.request.method,
        e.request.url,
        e.request.postData,
        Date.now() < this.queryUntil &&
          new URL(e.request.url).origin === this.origin,
      );
      if (!readable)
        this.blockedRequests = [
          ...this.blockedRequests,
          {
            method: e.request.method,
            path: new URL(e.request.url).pathname,
            reason: "未确认是只读查询，已阻止该请求",
          },
        ].slice(-20);
      void client
        .send(readable ? "Fetch.continueRequest" : "Fetch.failRequest", {
          requestId: e.requestId,
          ...(!readable ? { errorReason: "BlockedByClient" } : {}),
        })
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
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      signal.throwIfAborted();
      const state = await c.send("Runtime.evaluate", {
        returnByValue: true,
        expression:
          "({url:location.href,ready:document.readyState,body:!!document.body})",
      });
      const value = state.result?.value;
      try {
        ready =
          value?.body &&
          value.ready !== "loading" &&
          new URL(value.url).origin === this.origin;
      } catch {
        ready = false;
      }
      if (ready) break;
      await sleep(100);
    }
    if (!ready)
      throw new Error(
        "业务页面尚未加载完成，请确认 Chrome 中已打开业务系统、完成登录且没有网络错误，然后重试。",
      );
    const result = await c.send("Runtime.evaluate", {
      returnByValue: true,
      expression: `(()=>{const clean=s=>String(s||'').replace(/(?:Bearer\\s+)[\\w.\\-]+/gi,'[已移除凭证]').slice(0,18000);return {url:location.href,title:document.title,text:clean(document.body.innerText),menu:Array.from(document.querySelectorAll('nav a,aside a,[role="menuitem"],.el-menu-item,.ant-menu-item,.el-sub-menu__title,.ant-menu-submenu-title')).filter(el=>el.getBoundingClientRect().width>0).slice(0,150).map(el=>{const a=el.matches('a')?el:el.querySelector('a[href]');const raw=a?.getAttribute('href')||el.getAttribute('data-route')||el.getAttribute('data-index');const parents=[];let p=el.parentElement;while(p&&p!==document.body){if(p.matches('li,[role="group"],.el-sub-menu,.ant-menu-submenu')){const heading=p.querySelector(':scope > .el-sub-menu__title,:scope > .ant-menu-submenu-title,:scope > [role="menuitem"],:scope > a,:scope > span,:scope > button');const groupLabel=p.getAttribute('aria-label')||document.getElementById(p.getAttribute('aria-labelledby')||'')?.innerText;const label=groupLabel||(p.getAttribute('role')==='group'?'':heading?.innerText);if(label&&(groupLabel||heading!==el))parents.unshift(clean(label).slice(0,80))}p=p.parentElement}return {text:clean(el.innerText).slice(0,80),url:raw&&(raw.startsWith('/')||raw.startsWith('#')||raw.startsWith('http'))?new URL(raw,location.href).href:undefined,parents:parents.slice(0,6)}}),tables:Array.from(document.querySelectorAll('table')).slice(0,8).map(t=>Array.from(t.querySelectorAll('tr')).slice(0,16).map(r=>Array.from(r.querySelectorAll('th,td')).slice(0,20).map(c=>clean(c.innerText).slice(0,250)))),links:Array.from(document.querySelectorAll('a[href]')).slice(0,150).map(a=>({url:a.href,text:a.innerText.slice(0,80)}))}})()`,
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
    sample.menu = (sample.menu ?? []).filter((item) => {
      if (!item.text.trim()) return false;
      if (!item.url) return true;
      try {
        safeDataUrl(item.url, this.origin);
        return true;
      } catch {
        return false;
      }
    });
    return sample;
  }
  async visual(signal: AbortSignal, includeFoundation = true) {
    const sample = await this.sample(signal);
    const client = this.client!;
    const result = await client.send("Runtime.evaluate", {
      returnByValue: true,
      expression: `JSON.stringify({viewport:{width:innerWidth,height:innerHeight,pixelRatio:devicePixelRatio},elements:Array.from(document.querySelectorAll('header,nav,aside,main,section,h1,h2,h3,table,th,td,label,input,select,textarea,button,a,[role="dialog"]')).filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&r.top<innerHeight&&r.bottom>0}).slice(0,160).map(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {tag:e.tagName,text:(e.innerText||e.getAttribute('aria-label')||e.getAttribute('placeholder')||'').slice(0,120),type:e.getAttribute('type'),required:e.required,rect:[r.x,r.y,r.width,r.height].map(Math.round),color:s.color,background:s.backgroundColor,font:s.font,border:s.border,padding:s.padding}})})`,
    });
    const shot = await client.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    signal.throwIfAborted();
    let foundation: PageFoundation | undefined;
    if (includeFoundation) {
      const assets: Record<string, string> = {};
      // Read only resources already loaded by the browser; never fetch new URLs or credentials.
      try {
        const tree = await client.send("Page.getResourceTree", {});
        const resources = tree.frameTree?.resources || [];
        let bytes = 0;
        const selected = resources
          .filter((r: any) => ["Image", "Font"].includes(r.type))
          .slice(0, 40);
        const results = await Promise.allSettled(
          selected.map((resource: any) =>
            client.send("Page.getResourceContent", {
              frameId: tree.frameTree.frame.id,
              url: resource.url,
            }),
          ),
        );
        signal.throwIfAborted();
        for (const [i, result] of results.entries()) {
          if (result.status !== "fulfilled") continue;
          const resource = selected[i],
            data = result.value;
          const mime =
            resource.type === "Font" &&
            resource.mimeType === "application/octet-stream"
              ? "font/woff2"
              : resource.mimeType;
          if (
            data.base64Encoded &&
            /^(image\/(png|jpeg|webp|gif|svg\+xml)|font\/|application\/(font|x-font|vnd.ms-fontobject))/i.test(
              mime,
            ) &&
            bytes + data.content.length < 4000000
          ) {
            assets[resource.url] = `data:${mime};base64,${data.content}`;
            bytes += data.content.length;
          }
        }
      } catch {
        signal.throwIfAborted();
      }
      const captured = await client.send("Runtime.evaluate", {
        returnByValue: true,
        expression: `(${capturePageFoundation.toString()})(${JSON.stringify(assets)})`,
      });
      if (captured.exceptionDetails)
        throw Error("页面底稿采集失败，请重试当前页面");
      foundation = captured.result?.value;
    }
    signal.throwIfAborted();
    return {
      sample,
      foundation,
      layout: boundedLayout(String(result.result?.value || "[]"), 20000),
      screenshot: String(shot.data || ""),
    };
  }
  async observe(signal: AbortSignal): Promise<ReferenceObservation> {
    const visual = await this.visual(signal, false);
    const result = await this.client!.send("Runtime.evaluate", {
      returnByValue: true,
      expression: `(()=>{const elements=Array.from(document.querySelectorAll('a[href],button,[role="button"],[role="menuitem"],.el-sub-menu__title,.ant-menu-submenu-title,input[type="search"],input[placeholder*="搜索"],input[placeholder*="关键词"],input[aria-label*="查询"]')).filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&!e.disabled}).slice(0,160);window.__produckReferenceControls=elements;return {loginRequired:Array.from(document.querySelectorAll('input[type="password"]')).some(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0}),controls:elements.map((e,id)=>({id,text:(e.innerText||e.getAttribute('aria-label')||e.getAttribute('title')||e.getAttribute('placeholder')||'').trim().slice(0,160),kind:e.matches('input')?'input':e.matches('a[href]')?'link':e.matches('[role="menuitem"],.el-sub-menu__title,.ant-menu-submenu-title')?'menu':'button',url:e.matches('a[href]')?e.href:undefined}))}})()`,
    });
    signal.throwIfAborted();
    const observation = result.result?.value;
    if (!observation || !Array.isArray(observation.controls))
      throw Error("无法识别当前页面入口，请重试");
    const diagnostics = await this.client!.send("Runtime.evaluate", {
      returnByValue: true,
      expression: `(()=>{const visible=e=>!!(e.getBoundingClientRect().width&&e.getBoundingClientRect().height);return {loading:[...document.querySelectorAll('[aria-busy="true"],.el-loading-mask,.ant-spin-spinning')].some(visible),permissionDenied:/无权访问|没有访问权限|访问被拒绝/.test(document.body.innerText)}})()`,
    });
    return {
      ...visual,
      ...observation,
      diagnostics: {
        ...diagnostics.result?.value,
        blockedRequests: [...this.blockedRequests],
      },
    };
  }
  async clickReference(id: number, signal: AbortSignal) {
    signal.throwIfAborted();
    if (!Number.isInteger(id) || id < 0 || id >= 160)
      throw Error("页面入口无效");
    const c = this.client!;
    const result = await c.send("Runtime.evaluate", {
      returnByValue: true,
      expression: `(()=>{const e=window.__produckReferenceControls?.[${id}];if(!e?.isConnected||e.disabled)return null;const r=e.getBoundingClientRect();if(!r.width||!r.height)return null;return {text:(e.innerText||e.getAttribute('aria-label')||e.getAttribute('title')||e.getAttribute('placeholder')||'').trim().slice(0,160),kind:e.matches('input')?'input':e.matches('a[href]')?'link':e.matches('[role="menuitem"],.el-sub-menu__title,.ant-menu-submenu-title')?'menu':'button',url:e.matches('a[href]')?e.href:undefined,submit:e.type==='submit'&&!!e.form}})()`,
    });
    const control = result.result?.value;
    const query =
      control && /^(查询|搜索|筛选|query|search)$/i.test(control.text.trim());
    if (!control || (control.submit && !query) || !canOpenReference(control))
      throw Error(
        "该入口可能提交真实数据，未执行；请提供页面入口说明或仅按源码绘制",
      );
    if (control.url) safeDataUrl(control.url, this.origin);
    if (query) this.queryUntil = Date.now() + 10000;
    this.blockedRequests = [];
    signal.throwIfAborted();
    const clicked = await c.send("Runtime.evaluate", {
      returnByValue: true,
      expression: `(()=>{const e=window.__produckReferenceControls?.[${id}];if(!e?.isConnected)return false;const text=(e.innerText||e.getAttribute('aria-label')||e.getAttribute('title')||e.getAttribute('placeholder')||'').trim().slice(0,160);if(text!==${JSON.stringify(control.text)})return false;const old=e.getAttribute('target');if(e.matches('a'))e.setAttribute('target','_self');e.click();if(old===null)e.removeAttribute('target');else e.setAttribute('target',old);return true})()`,
    });
    if (!clicked.result?.value) throw Error("页面入口已变化，请重试");
    await this.waitForReference("", signal);
    signal.throwIfAborted();
  }
  async navigate(url: string, signal: AbortSignal) {
    if (signal.aborted) throw new Error("采集已停止");
    const navigation = await this.client!.send("Page.navigate", {
      url: safeDataUrl(url, this.origin),
    });
    if (navigation.errorText)
      throw Error("页面导航失败：" + navigation.errorText);
    await this.waitForReference("", signal);
    if (signal.aborted) throw new Error("采集已停止");
  }
  async waitForReference(text: string, signal: AbortSignal) {
    let previous = "",
      stable = 0;
    for (let i = 0; i < 32; i++) {
      signal.throwIfAborted();
      const result = await this.client!.send("Runtime.evaluate", {
        returnByValue: true,
        expression: `(()=>{const visible=e=>!!(e.getBoundingClientRect().width&&e.getBoundingClientRect().height);return {text:document.body?.innerText?.slice(0,18000)||'',loading:document.readyState==='loading'||[...document.querySelectorAll('[aria-busy="true"],.el-loading-mask,.ant-spin-spinning')].some(visible)}})()`,
      });
      const value = result.result?.value;
      if (value && !value.loading && (!text || value.text.includes(text))) {
        stable = previous === value.text ? stable + 1 : 0;
        if (stable >= 2) return;
      } else stable = 0;
      previous = value?.text ?? "";
      await sleep(250);
    }
    if (text) throw Error("等待目标内容仍未出现：" + text);
  }
  async scrollReference(delta: number, signal: AbortSignal) {
    signal.throwIfAborted();
    if (!Number.isFinite(delta) || Math.abs(delta) > 1500)
      throw Error("滚动范围无效");
    await this.client!.send("Runtime.evaluate", {
      expression: `(()=>{const nodes=[...document.querySelectorAll('[role="dialog"],dialog,aside,main,section,div')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.height&&e.scrollHeight>e.clientHeight&&/(auto|scroll)/.test(getComputedStyle(e).overflowY)});const el=nodes.at(-1);(el||window).scrollBy(0,${delta})})()`,
    });
    await this.waitForReference("", signal);
  }
  async fillReference(id: number, value: string, signal: AbortSignal) {
    signal.throwIfAborted();
    if (
      !Number.isInteger(id) ||
      id < 0 ||
      id >= 160 ||
      typeof value !== "string" ||
      value.length > 300
    )
      throw Error("查询输入无效");
    this.queryUntil = Date.now() + 10000;
    const result = await this.client!.send("Runtime.evaluate", {
      returnByValue: true,
      expression: `(()=>{const e=window.__produckReferenceControls?.[${id}];if(!e?.isConnected||e.disabled||e.readOnly||!e.matches('input[type="search"],input[placeholder*="搜索"],input[placeholder*="关键词"],input[aria-label*="查询"]')||['password','hidden'].includes(e.type))return false;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return true})()`,
    });
    if (!result.result?.value)
      throw Error("该输入不是已识别的查询字段，未填写");
    await this.waitForReference("", signal);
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
