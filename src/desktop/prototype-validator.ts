import { runScenarios } from "./prototype-scenarios.js";
import { parseScenarios } from "../contracts/prototype-scenarios.js";
import { BrowserWindow } from "electron";
import { randomUUID } from "node:crypto";
import type {
  PrototypeValidation,
  PrototypeValidator,
} from "../contracts/prototype-validation.js";
import {
  previewCookieBootstrap,
  previewRuntimeBootstrap,
} from "../prototypes/preview-environment.js";
import { prototypeCsp } from "../prototypes/policy.js";
import { sourceRuntimeVersion } from "../source-project/compiler.js";
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Every interaction executes inside a fresh, offline, disposable page. No user session or IPC.
export const validatePrototype: PrototypeValidator = async (
  html,
  signal,
  scenarios,
) => {
  signal.throwIfAborted();
  const window = new BrowserWindow({
    show: false,
    width: 1440,
    height: 900,
    webPreferences: {
      partition: "produck-check-" + randomUUID(),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });
  const wc = window.webContents;
  const bundled = html.includes('data-produck-bundle="true"');
  const report: PrototypeValidation = {
    status: "passed",
    runtimeVersion: sourceRuntimeVersion,
    checkedAt: new Date().toISOString(),
    steps: [],
    errors: [],
    repairs: 0,
    scenarioCount: 0,
    coverage:
      "已检查页面挂载、运行异常、可见基础操作及表单输入；不代表全部业务路径通过，仍需人工验收。",
  };
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-navigate", (e) => e.preventDefault());
  wc.on("will-redirect", (e) => e.preventDefault());
  wc.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  wc.session.on("will-download", (e) => e.preventDefault());
  wc.session.webRequest.onBeforeRequest({ urls: ["<all_urls>"] }, (d, cb) =>
    cb({ cancel: !d.url.startsWith("data:") && !d.url.startsWith("about:") }),
  );
  const errors = new Set<string>();
  wc.on("console-message", (e) => {
    if (
      e.level === "error" &&
      !/Content.Security.Policy|net::ERR_BLOCKED_BY_CLIENT/.test(e.message)
    )
      errors.add(e.message.slice(0, 1000));
  });
  wc.on("render-process-gone", (_e, d) =>
    errors.add("页面渲染进程退出：" + d.reason),
  );
  const close = () => {
    if (!window.isDestroyed()) window.destroy();
  };
  const timer = setTimeout(
    () => {
      errors.add("自检运行超过时限，尚未完成全部场景");
      close();
    },
    scenarios?.length ? 120000 : 30000,
  );
  signal.addEventListener("abort", close, { once: true });
  const evaluate = async (code: string) => {
    signal.throwIfAborted();
    if (bundled) {
      const name = await wc.executeJavaScript(
        "document.querySelector('#stage iframe:not([hidden])')?.name",
      );
      const frame = wc.mainFrame.framesInSubtree
        .filter((f) => f.name === name)
        .at(-1);
      if (!frame) return undefined;
      return frame.executeJavaScript(
        "window.__produckBundledCheck=true;window.__produckCheckVisible=e=>{const r=e.getBoundingClientRect();return !!(r.width&&r.height)&&getComputedStyle(e).visibility!=='hidden'};" +
          code,
      );
    }
    return wc.executeJavaScript(code);
  };
  const state = () =>
    evaluate(
      `(()=>{const app=window.__produckIndependent?document.body:document.querySelector('#app');const marker=document.querySelector('#produck-runtime-issue')?.getAttribute('content');const visible=window.__produckCheckVisible;return {mounted:!!window.__produckMounted,text:app?.innerText?.slice(0,18000),nodes:app?.querySelectorAll('*').length||0,error:marker,inputs:[...document.querySelectorAll('input,textarea,select')].filter(visible).length}})()`,
    );
  const inspect = async (label: string) => {
    await pause(250);
    signal.throwIfAborted();
    const s = await state();
    if (s.error && !String(s.error).startsWith("该页面尚未制作"))
      errors.add(String(s.error));
    report.steps.push({
      label,
      status: errors.size ? "failed" : "passed",
      detail: errors.size ? [...errors].join("\n") : "未发现运行异常",
    });
    return s;
  };
  try {
    const document = bundled
      ? html
      : `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${prototypeCsp}"><script>${previewCookieBootstrap}${previewRuntimeBootstrap}window.__produckCheckRoutes=[];window.addEventListener('message',e=>{if(e.source===window&&e.data?.type==='produck-route')window.__produckCheckRoutes.push(e.data.route)});window.addEventListener('produck-route-observed',e=>window.__produckCheckRoutes.push(e.detail));window.alert=()=>{};window.confirm=()=>true;window.prompt=(_,value="")=>value;window.__produckCheckVisible=e=>{const r=e.getBoundingClientRect();if(!r.width||!r.height||getComputedStyle(e).visibility==='hidden')return false;const x=Math.max(0,Math.min(innerWidth-1,r.left+r.width/2)),y=Math.max(0,Math.min(innerHeight-1,r.top+r.height/2));const top=document.elementFromPoint(x,y);return !!top&&(top===e||e.contains(top))};</script></head><body>${html}</body></html>`;
    const reload = async () => {
      await wc.loadURL(
        "data:text/html;charset=utf-8," + encodeURIComponent(document),
      );
      for (let i = 0; i < 20; i++) {
        const s = await state();
        if (s?.mounted) break;
        await pause(100);
      }
      if (bundled)
        await evaluate(
          "window.__produckCheckVisible=e=>{const r=e.getBoundingClientRect();return !!(r.width&&r.height)&&getComputedStyle(e).visibility!=='hidden'};window.__produckBundledCheck=true",
        );
      await pause(250);
    };
    await reload();
    let s = await state();
    for (let i = 0; i < 16 && !s.mounted && !s.error; i++) {
      await pause(150);
      s = await state();
    }
    if (!s.mounted || s.nodes < 2 || !s.text?.trim())
      errors.add("页面未成功挂载或内容为空");
    await inspect("首次加载与页面内容");
    report.interactionOutline = await evaluate(
      `(()=>[...document.querySelectorAll('button,a,input,select,textarea,form,table,tbody,tr,th,td,dialog,[role="dialog"],[role="button"]')].slice(0,160).map(e=>({tag:e.tagName,id:e.id,classes:e.className,name:e.getAttribute('name'),type:e.getAttribute('type'),required:e.required,value:e.value,text:(e.textContent||'').trim().slice(0,100)})))()`,
    );
    report.interactionOutline = JSON.stringify(report.interactionOutline).slice(
      0,
      12000,
    );
    if (scenarios?.length) {
      const plan = parseScenarios(scenarios);
      const evidence = await evaluate(
        `(()=>({interactive:[...document.querySelectorAll('button,[role="button"]')].some(e=>/新增|新建|编辑|保存|提交|下一步|查询|搜索|详情/.test(e.textContent)),required:!!document.querySelector('[required],[aria-required="true"]'),emptyTables:[...document.querySelectorAll('table')].filter(t=>t.querySelector('tbody')&&[...t.querySelectorAll('tbody tr')].filter(r=>r.querySelector('td')&&r.textContent.trim()&&!/暂无|没有数据|no data|no records/i.test(r.textContent)).length<3).length}))()`,
      );
      if (evidence.interactive && !plan.some((s) => s.purpose === "flow"))
        errors.add("页面有主要操作，但未提供主流程结果测试");
      if (evidence.required && !plan.some((s) => s.purpose === "validation"))
        errors.add("页面有必填校验，但未提供错误输入测试");
      const clicks = plan.flatMap((s) =>
        s.steps
          .filter((step) => step.action === "click")
          .map((step) => step.selector),
      );
      const uncovered = await evaluate(
        `(()=>{const selectors=${JSON.stringify(clicks)};return [...document.querySelectorAll('button,[role="button"]')].filter(e=>window.__produckCheckVisible(e)&&!e.disabled&&/新增|新建|添加|编辑|保存|提交|下一步|查询|搜索|详情/.test(e.textContent)&&!/删除|支付|下载|导出/.test(e.textContent)&&!selectors.some(selector=>{try{return [...document.querySelectorAll(selector)].some(n=>n===e||e.contains(n)||(e.closest('table,[role="table"]')&&e.closest('table,[role="table"]')===n.closest('table,[role="table"]')&&e.tagName===n.tagName&&e.className===n.className&&e.getAttribute('type')===n.getAttribute('type')&&e.textContent.trim()===n.textContent.trim()))}catch{return false}})).map(e=>e.textContent.trim().slice(0,60))})()`,
      );
      if (uncovered.length)
        errors.add(
          "自检用例未覆盖主要入口：" + [...new Set(uncovered)].join("、"),
        );
      if (evidence.emptyTables && !plan.some((s) => s.initialData === "empty"))
        errors.add(
          "列表没有足够的演示记录，需要先准备至少 3 条可测试的模拟数据",
        );
    }
    if (!errors.size) {
      // Bounded discovery: click actual visible controls, never links/downloads/destructive commands.
      const visited: string[] = [];
      let attempted = 0;
      for (let round = 0; round < 12; round++) {
        const control = await evaluate(
          `(()=>{const visible=window.__produckCheckVisible;const inputs=[...document.querySelectorAll('input,textarea,select')].some(e=>visible(e)&&!e.disabled);const seen=${JSON.stringify(visited)};const buttons=[...document.querySelectorAll('button,[role="button"]')].filter(e=>visible(e)&&!e.disabled&&/新建|新增|添加|编辑|详情|查询|搜索|下一步|提交|保存|验证|认证|登录|^返回/.test(e.innerText)&&!/删除|移除|注销|支付|下载|导出/.test(e.innerText)&&!(inputs&&/^返回/.test(e.innerText.trim()))).map(e=>({e,text:e.innerText.trim().slice(0,70),key:(e.getAttribute('data-produck-id')||e.id||e.tagName)+':'+e.innerText.trim().slice(0,70)})).filter(x=>!seen.includes(x.key));buttons.sort((a,b)=>Number(/提交.*认证|提交验证/.test(b.text))-Number(/提交.*认证|提交验证/.test(a.text)));const x=buttons[0];if(!x)return null;document.querySelectorAll('[data-produck-check]').forEach(e=>e.removeAttribute('data-produck-check'));x.e.setAttribute('data-produck-check','active');return {key:'active',identity:x.key,text:x.text}})()`,
        );
        if (!control) break;
        visited.push(control.identity);
        attempted++;
        const clicked = await evaluate(
          `(()=>{const e=document.querySelector('[data-produck-check="${control.key}"]');if(!e||e.disabled||!window.__produckCheckVisible(e))return false;e.click();return true})()`,
        );
        if (!clicked) {
          report.steps.push({
            label: control.text,
            status: "skipped",
            detail: "该操作在当前状态不可用",
          });
          continue;
        }
        await inspect("点击：" + control.text);
        if (errors.size) break;
        const filled = await evaluate(
          `(()=>{let count=0;for(const e of document.querySelectorAll('input,textarea,select')){if(!window.__produckCheckVisible(e)||e.disabled||e.readOnly||['file','hidden','submit','button'].includes(e.type))continue;if(e.tagName==='SELECT'){const o=[...e.options].find(o=>o.value&&!o.disabled);if(o)e.value=o.value}else if(e.type==='checkbox'||e.type==='radio')e.checked=true;else{const label=[e.type,e.name,e.placeholder,e.closest('label')?.innerText].join(' ');const value=/email|邮箱/i.test(label)?'demo@example.com':/phone|tel|手机/i.test(label)?'13800138000':/验证码|code/i.test(label)?'123456':e.type==='number'?'1':e.type==='date'?'2026-01-01':/url|网址|域名/i.test(label)?'example.com':/password|密码/i.test(label)?'Demo123456!':'演示数据';const setter=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value')?.set;setter?setter.call(e,value):e.value=value;}e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));count++}return count})()`,
        );
        if (filled) {
          await inspect("填写 " + filled + " 个可见字段");
          const submitted = await evaluate(
            `(()=>{const e=[...document.querySelectorAll('button')].find(e=>window.__produckCheckVisible(e)&&!e.disabled&&/^(保存|提交|下一步|确定|提交验证|确认提交)/.test(e.innerText.trim())&&!/删除|支付/.test(e.innerText));if(!e)return '';e.click();return e.innerText.slice(0,70)})()`,
          );
          if (submitted) await inspect("示例输入后尝试：" + submitted);
        }
        if (errors.size) break;
        await evaluate(
          `(()=>{const e=[...document.querySelectorAll('button')].find(e=>window.__produckCheckVisible(e)&&!e.disabled&&/^(取消|关闭)$/.test(e.innerText.trim()));e?.click()})()`,
        );
      }
      const end = await state();
      if (
        /(?:请先|需要先|必须先|尚未|未完成)[^\n。]{0,28}(?:认证|登录|授权)/.test(
          end.text ?? "",
        )
      ) {
        errors.add("仍停在前置验证提示页，未确认能够进入后续业务页面");
        report.steps.push({
          label: "前置验证后继续操作",
          status: "failed",
          detail: "认证或登录条件仍未完成，不能仅以没有运行异常判定通过",
        });
      }
      if (!attempted)
        report.steps.push({
          label: "基础交互",
          status: "skipped",
          detail: "当前页面没有可自动识别的操作按钮，请人工核对其他交互",
        });
    }
    if (scenarios?.length) {
      const plan = parseScenarios(scenarios);
      const scenarioErrors = await runScenarios(
        plan,
        evaluate,
        reload,
        signal,
        report.steps,
      );
      scenarioErrors.forEach((e) => errors.add(e));
      report.scenarioCount = plan.length;
      report.coverage = `已执行 ${plan.length} 个独立场景（演示数据、主流程及校验，以检查步骤为准）；${bundled ? "已在汇总原型内执行真实页面跳转与结果断言" : "跨页仅确认跳转请求，目标页尚需汇总验证"}。未覆盖的业务分支仍需人工验收。`;
    }
  } catch (error) {
    signal.throwIfAborted();
    errors.add(error instanceof Error ? error.message : String(error));
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", close);
    close();
  }
  report.errors = [...errors];
  report.status = errors.size ? "failed" : "passed";
  return report;
};
