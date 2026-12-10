import { prototypeCsp } from "./policy.js";
import {
  createOfflineApi,
  type DemoStore,
} from "../source-project/offline-api.js";
import type { VersionNavigation } from "../contracts/navigation.js";
import {
  pageNavigationBridge,
  bundleNavigationRuntime,
} from "./navigation-runtime.js";
import type { RequirementNote } from "../contracts/version-workflow.js";
import {
  previewCookieBootstrap,
  previewRuntimeBootstrap,
} from "./preview-environment.js";
const json = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");
const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export function exportVersionHtml(
  title: string,
  pages: { id: string; title: string; route?: string; html: string }[],
  notes: RequirementNote[],
  navigation?: VersionNavigation,
): string {
  const store: DemoStore = new Map();
  const configs = pages.map((page) => {
    const raw = page.html.match(
      /<script id="produck-demo-config" type="application\/json">([\s\S]*?)<\/script>/,
    )?.[1];
    const config = raw ? JSON.parse(raw) : undefined;
    if (config) createOfflineApi(config.responses, config.demo, store);
    return config;
  });
  const enriched = pages.map((page) => ({
    ...page,
    html: `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${prototypeCsp}"><script>window.__produckSharedData=true;${previewCookieBootstrap}${previewRuntimeBootstrap}</script></head><body>${page.html}<script>${pageNavigationBridge(page.id, navigation)}
(()=>{const notes=${json(notes.filter((n) => n.pageId === page.id))},pageId=${json(page.id)},pins=new Map();
const target=n=>n.elementId?document.querySelector('[data-produck-id="'+CSS.escape(n.elementId)+'"]'):null;
function update(){for(const n of notes){const el=target(n);let pin=pins.get(n.id);if(!pin){pin=document.createElement('button');pin.textContent='!';pin.title=n.text;pin.setAttribute('aria-label','查看需求说明');pin.style.cssText='position:fixed;width:18px;height:18px;padding:0;line-height:16px;border:1px solid #b48225;border-radius:2px;background:#fff0bf;color:#765314;font-weight:bold;z-index:2147483647;cursor:pointer';pin.onclick=e=>{e.preventDefault();e.stopPropagation();parent.postMessage({type:'produck-note',pageId,noteId:n.id},'*')};document.body.appendChild(pin);pins.set(n.id,pin)}const r=el?.getBoundingClientRect();pin.hidden=!r||r.width===0||r.height===0;if(r){pin.style.left=Math.max(0,Math.min(innerWidth-20,r.right-9))+'px';pin.style.top=Math.max(0,Math.min(innerHeight-20,r.top-9))+'px'}}}
window.addEventListener('message',e=>{if(e.source!==parent||e.data?.type!=='produck-locate')return;const n=notes.find(n=>n.id===e.data.noteId),el=n&&target(n);if(el&&el.getBoundingClientRect().width){el.scrollIntoView({block:'center'});const old=el.style.outline;el.style.outline='3px solid #d6a137';setTimeout(()=>el.style.outline=old,2000)}else parent.postMessage({type:'produck-note-missing',pageId,noteId:n?.id},'*')});setInterval(update,500);update()})();
</script></body></html>`,
  }));
  return `<!doctype html><html lang="zh-CN" data-produck-bundle="true"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><style>
*{box-sizing:border-box}body{margin:0;font:14px system-ui;background:#f6f4ec;color:#26352a}header{height:48px;display:flex;align-items:center;gap:12px;padding:8px 16px;border-bottom:1px solid #d6d8ca}select,button{font:inherit;padding:6px 10px;border:1px solid #c7ccbd;border-radius:5px;background:white;color:inherit}header strong{flex:1}#stage{position:absolute;inset:48px 0 0}iframe{width:100%;height:100%;border:0;background:white}aside{display:none;position:absolute;right:0;top:48px;bottom:0;width:16.6667vw;min-width:220px;overflow:auto;padding:12px;background:#faf9f3;border-left:1px solid #d5d8ca;z-index:5}body.notes-open aside{display:block}body.notes-open #stage{right:max(16.6667vw,220px)}.note{display:block;width:100%;text-align:left;margin:10px 0;padding:10px;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.5}.note.active{border-color:#b48225;background:#fff5d8}.hint{color:#766742;font-size:12px}#notice{white-space:pre-wrap}
#system-menu{position:absolute;left:12px;top:50px;z-index:10;width:260px;max-height:80vh;overflow:auto;padding:12px;background:#fffdf7;border:1px solid #d5d8ca;box-shadow:0 10px 30px #0002;border-radius:8px}#system-menu button{display:block;width:100%;text-align:left;margin:4px 0}#system-menu details{padding-left:10px}#system-menu summary{padding:8px 0;cursor:pointer}#system-menu .active{background:#e4ebd9}#route-notice{position:fixed;bottom:12px;left:50%;transform:translateX(-50%);z-index:20;background:#fff2cd;color:#755b24;padding:8px 16px;border-radius:8px;max-width:80vw}#route-notice:empty{display:none}
</style></head><body><header><button id="toggle-menu">☰ 系统菜单</button><button id="nav-back" aria-label="返回上一页" disabled>←</button><button id="nav-forward" aria-label="前进" disabled>→</button><strong>${escape(title)}</strong><select id="pages" aria-label="页面"></select><button id="toggle-notes">需求说明 (${notes.length})</button></header><nav id="system-menu" aria-label="系统菜单" hidden></nav><p id="route-notice" role="status"></p><main id="stage"></main><aside aria-label="需求说明列表"><strong>需求说明</strong><p class="hint">点击条目定位元素；弹窗内标记需先打开相应状态。</p><p id="notice" role="status"></p><div id="notes"></div></aside><script>
(()=>{const pages=${json(enriched)},notes=${json(notes)},frames=new Map(),stage=document.getElementById('stage'),select=document.getElementById('pages');
for(const p of pages){const o=document.createElement('option');o.value=p.id;o.textContent=p.title;select.appendChild(o)}
const dataStore=new Map(),configs=${json(configs)},requests=new Map();pages.forEach((p,i)=>{const c=configs[i];if(c)requests.set(p.id,(${createOfflineApi.toString()})(c.responses,c.demo,dataStore))});
window.addEventListener('message',e=>{const d=e.data;if(d?.type!=='produck-data-request')return;const entry=[...frames.entries()].find(([,f])=>f.contentWindow===e.source);if(!entry||!Number.isSafeInteger(d.id)||typeof d.url!=='string'||typeof d.method!=='string')return;try{const request=requests.get(entry[0]);if(!request)throw new Error('页面未注册本地数据');const value=request(d.url,d.method,d.body).data;e.source.postMessage({type:'produck-data-result',id:d.id,value},'*')}catch(error){e.source.postMessage({type:'produck-data-result',id:d.id,error:String(error.message||error)},'*')}});
function pageDocument(p,route){return p.html.replace('<head>','<head><scr'+'ipt>window.__produckInitialRoute='+JSON.stringify(route||p.route||'/').replace(/</g,'\\u003c')+';</scr'+'ipt>')}
function show(id,route){for(const f of frames.values())f.remove();frames.clear();let f=frames.get(id);if(!f){const p=pages.find(p=>p.id===id);if(!p)return;f=document.createElement('iframe');f.setAttribute('sandbox','allow-scripts allow-forms');f.title=p.title;f.name=p.id;f.srcdoc=pageDocument(p,route);frames.set(id,f);stage.appendChild(f)}else{f.srcdoc=pageDocument(pages.find(p=>p.id===id),route)}f.hidden=false;select.value=id;return f}
${bundleNavigationRuntime(navigation)}
function activate(n,locate=true){document.body.classList.add('notes-open');document.querySelectorAll('.note').forEach(b=>b.classList.toggle('active',b.dataset.note===n.id));const f=navigate(n.pageId);document.getElementById('notice').textContent=n.stateLabel?'所需状态：'+n.stateLabel:'';if(locate&&f){const send=()=>f.contentWindow.postMessage({type:'produck-locate',noteId:n.id},'*');if(f.contentDocument?.readyState==='complete')send();else {f.addEventListener('load',send,{once:true});setTimeout(send,100)}}}
for(const n of notes){const b=document.createElement('button');b.className='note';b.dataset.note=n.id;b.textContent=(pages.find(p=>p.id===n.pageId)?.title||'页面')+'\\n'+n.text+(n.stateLabel?'\\n状态：'+n.stateLabel:'');b.onclick=()=>activate(n);document.getElementById('notes').appendChild(b)}
window.addEventListener('message',e=>{const d=e.data;if(!d)return;if(d.type==='produck-route'){if(!Array.from(frames.values()).some(f=>f.contentWindow===e.source))return;routeMessage(d);return}if(frames.get(d.pageId)?.contentWindow!==e.source)return;const n=notes.find(n=>n.id===d.noteId&&n.pageId===d.pageId);if(!n)return;if(d.type==='produck-note')activate(n,false);if(d.type==='produck-note-missing')document.getElementById('notice').textContent=n.elementId?'当前未找到目标，请打开所需状态；若元素已删除，需要重新定位说明。':'此条为页面整体说明。'});
select.onchange=()=>navigate(select.value);document.getElementById('toggle-notes').onclick=()=>document.body.classList.toggle('notes-open');if(pages[0])navigate(pages[0].id)})();
</script></body></html>`;
}
