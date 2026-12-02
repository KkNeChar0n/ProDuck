/** Runs only inside the isolated, network-disabled candidate preview. */
export const interactionTargets = `(() => Array.from(document.querySelectorAll('button,[role="button"],summary,input[type="submit"]'))
  .map((e,index)=>({e,index})).filter(({e})=>!e.disabled && e.getBoundingClientRect().width>0 && e.getBoundingClientRect().height>0)
  .slice(0,8).map(({e,index})=>({index,label:(e.innerText||e.getAttribute('aria-label')||e.value||e.tagName).trim().slice(0,80)})))()`;
export function interactionClick(index: number) {
  if (!Number.isInteger(index) || index < 0) throw new Error("无效检查目标");
  return `(async()=>{
    const signature=()=>JSON.stringify({html:document.body.innerHTML,text:document.body.innerText,values:Array.from(document.querySelectorAll('input,select,textarea')).map(e=>[e.value,e.checked]),hash:location.hash});
    const e=document.querySelectorAll('button,[role="button"],summary,input[type="submit"]')[${index}];
    if(!e)return {result:'目标已变化，待人工检查'};
    const before=signature();e.click();await new Promise(r=>setTimeout(r,100));
    const changed=signature()!==before;
    const dialog=Array.from(document.querySelectorAll('dialog,[role="dialog"]')).find(d=>d.getBoundingClientRect().width>0&&d.getBoundingClientRect().height>0);
    let close='';
    if(dialog){
      const cancel=Array.from(dialog.querySelectorAll('button,[role="button"]')).find(b=>/取消|关闭|返回|cancel|close/i.test(b.innerText||b.getAttribute('aria-label')||''));
      if(cancel){cancel.click();await new Promise(r=>setTimeout(r,50));close=dialog.getBoundingClientRect().width===0||!dialog.isConnected?'；弹窗关闭已验证':'；关闭后仍可见，待人工检查';}
      else close='；弹窗已打开，关闭入口待人工检查';
    }
    return {result:(changed?'点击后页面状态有变化':'未检测到页面变化，待人工检查')+close};
  })()`;
}
