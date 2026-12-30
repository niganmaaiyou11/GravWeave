"use strict";
// Confirmations are never queued behind another decision.
function workNotice(title, message, action, destructive=false,doc=document) {
  const active=doc.querySelector("dialog.workNotice[open]");
  if(active){
    if(!action){
      active.querySelector("p").textContent=String(message);
      active.querySelector("h2").textContent=title;
      active.querySelector(".workAccept")?.remove();
      active.querySelector("button").textContent="关闭";
      active.dataset.failure="true";
    }
    return Promise.resolve(false);
  }
  const dlg=doc.createElement("dialog");
  dlg.className="workNotice";
  dlg.setAttribute("aria-labelledby","workTitle");
  dlg.setAttribute("aria-describedby","workText");
  const add=(parent,tag,text)=>{
    const item=doc.createElement(tag);
    item.textContent=text;
    parent.append(item);
    return item;
  };
  add(dlg,"h2",title).id="workTitle";
  add(dlg,"p",String(message)).id="workText";
  const bar=add(dlg,"div","");
  const cancel=add(bar,"button",action?"取消":"关闭");
  cancel.autofocus=true;
  cancel.onclick=()=>dlg.close();
  if(action){
    const accept=add(bar,"button",action);
    accept.className="workAccept"+(destructive?" danger":"");
    accept.onclick=()=>dlg.close("accept");
  }
  dlg.onkeydown=e=>e.stopPropagation();
  doc.body.append(dlg);
  return new Promise(resolve=>{
    dlg.onclose=()=>{
      dlg.remove();
      resolve(dlg.returnValue==="accept"&&!dlg.dataset.failure);
    };
    dlg.showModal();
  });
}
