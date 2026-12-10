import type { VersionNavigation } from "../contracts/navigation.js";
const json = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");
/** Navigation is an export overlay; frozen page sources remain byte-for-byte intact. */
export function pageNavigationBridge(
  pageId: string,
  navigation?: VersionNavigation,
) {
  return `(()=>{const items=${json(navigation?.items.filter((i) => i.pageId && !i.ignored) ?? [])},current=${json(pageId)};
 document.addEventListener('click',e=>{const target=e.target instanceof Element?e.target:null;if(!target)return;const a=target.closest('a[href]');if(a){const href=a.getAttribute('href');if(!href||href==='#'||href.startsWith('javascript:')||(/^#[^/]/.test(href)))return;e.preventDefault();e.stopImmediatePropagation();parent.postMessage({type:'produck-route',route:href,pageId:current},'*');return}
 const menu=target.closest('[role="menuitem"],.el-menu-item,.ant-menu-item');if(!menu)return;const label=menu.textContent.trim();const matches=items.filter(i=>i.kind==='menu'&&i.label.trim()===label);const ids=[...new Set(matches.map(i=>i.pageId))];if(ids.length===1&&ids[0]!==current){e.preventDefault();e.stopImmediatePropagation();parent.postMessage({type:'produck-route',targetPage:ids[0],pageId:current},'*')}},true);window.__produckNavigationReady=true;
})();`;
}
export function bundleNavigationRuntime(navigation?: VersionNavigation) {
  return `const navigation=${json(navigation?.items.filter((i) => i.pageId && !i.ignored) ?? [])};
const routeKey=value=>{try{const u=new URL(value,'https://prototype.invalid');return (u.hash.startsWith('#/')?u.hash.slice(1):u.pathname+u.search).replace(/\\/$/,'')||'/'}catch{return ''}};
const resolveRoute=value=>{const key=routeKey(value),path=key.split('?')[0];let ids=[...new Set(navigation.filter(i=>i.url&&routeKey(i.url)===key).map(i=>i.pageId))];if(!ids.length)ids=[...new Set(navigation.filter(i=>i.url&&routeKey(i.url).split('?')[0]===path).map(i=>i.pageId))];if(ids.length===1)return pages.find(p=>p.id===ids[0]);if(ids.length>1)return null;const matches=(pattern)=>{const a=routeKey(pattern).split('?')[0].split('/'),b=path.split('/');return a.length===b.length&&a.every((part,i)=>part.startsWith(':')||part===b[i])};const exact=pages.filter(p=>p.route&&routeKey(p.route).split('?')[0]===path);const direct=exact.length?exact:pages.filter(p=>p.route&&matches(p.route));return direct.length===1?direct[0]:null};
const trail=[],back=document.getElementById('nav-back'),forward=document.getElementById('nav-forward');let position=-1;
const navigate=(id,record=true,route)=>{if(!pages.some(p=>p.id===id))return;const f=show(id,route);if(record&&(trail[position]?.id!==id||trail[position]?.route!==route)){trail.splice(position+1);trail.push({id,route});position=trail.length-1}back.disabled=position<=0;forward.disabled=position>=trail.length-1;document.querySelectorAll('[data-nav-page]').forEach(b=>b.classList.toggle('active',b.dataset.navPage===id));document.getElementById('route-notice').textContent='';if(route&&f){const send=()=>f.contentWindow.postMessage({type:'produck-route-context',route},'*');send();f.addEventListener('load',send,{once:true})}return f};
back.onclick=()=>{if(position>0){position--;navigate(trail[position].id,false,trail[position].route)}};forward.onclick=()=>{if(position<trail.length-1){position++;navigate(trail[position].id,false,trail[position].route)}};
const menu=document.getElementById('system-menu'),groups=new Map();
function menuButton(label,id,parent,route){const b=document.createElement('button');b.textContent=label;b.dataset.navPage=id;b.onclick=()=>{navigate(id,true,route);menu.hidden=true};parent.appendChild(b)}
const included=new Set();for(const item of navigation.filter(i=>i.kind==='menu')){if(!pages.some(p=>p.id===item.pageId))continue;let parent=menu,key='';for(const label of item.parents){key+=JSON.stringify(label);if(!groups.has(key)){const group=document.createElement('details');group.open=true;const summary=document.createElement('summary');summary.textContent=label;group.appendChild(summary);parent.appendChild(group);groups.set(key,group)}parent=groups.get(key)}menuButton(item.label,item.pageId,parent,item.url);included.add(item.pageId)}
const remaining=pages.filter(p=>!included.has(p.id));if(remaining.length){const group=document.createElement('details');group.open=true;const summary=document.createElement('summary');summary.textContent=navigation.length?'其他原型页面':'原型页面';group.appendChild(summary);menu.appendChild(group);for(const p of remaining)menuButton(p.title,p.id,group)}
document.getElementById('toggle-menu').onclick=()=>menu.hidden=!menu.hidden;
const routeMessage=(d)=>{const p=d.targetPage?pages.find(p=>p.id===d.targetPage):resolveRoute(d.route);if(p)navigate(p.id,true,d.route);else document.getElementById('route-notice').textContent='该目标未纳入当前原型或尚未匹配，请从系统菜单选择页面。'};
`;
}
