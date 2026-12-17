"use strict";
const dialog = el("planner");
let sequence=0, pendingId=null, candidate=null, expiryTimer;

function invalidateDraft(message="") {
  clearTimeout(expiryTimer);
  candidate=null;
  el("draft").replaceChildren();
  el("adopt").disabled=true;
  el("feedback").textContent=message;
}

function optionsChanged() {
  invalidateDraft();
  const local=el("provider").value==="ollama";
  el("localOptions").hidden=!local;
  el("offlineOptions").hidden=local;
  el("attach").checked=false;
  el("attach").disabled=!observed;
  el("imageHint").textContent=observed ? "附上当前画面（仅此次）" : "未加载画面，可先导入或采样";
}

function busyPlanner(on) {
  for (const id of ["provider","goal","model","generate"]) el(id).disabled=on;
  el("attach").disabled=on || !observed;
  el("cancelPlan").textContent=on?"取消请求":"关闭";
  el("generate").textContent=on?"生成中…":"生成候选计划";
  dialog.querySelectorAll("[data-goal]").forEach(b=>b.disabled=on);
}

function closePlanner() {
  const id=pendingId;
  pendingId=null;
  if (id!==null) invokeObservation("cancel_plan",{id}).catch(()=>{});
  invalidateDraft();
  busyPlanner(false);
  el("attach").checked=false;
  el("goal").value="";
  dialog.close();
}

function jpgFrame() {
  const src=el("frame"), copy=document.createElement("canvas");
  const scale=Math.min(1,1280/Math.max(src.width,src.height));
  copy.width=Math.max(1,Math.round(src.width*scale));
  copy.height=Math.max(1,Math.round(src.height*scale));
  const ctx=copy.getContext("2d");
  ctx.fillStyle="#fff";
  ctx.fillRect(0,0,copy.width,copy.height);
  ctx.drawImage(src,0,0,copy.width,copy.height);
  const data=copy.toDataURL("image/jpeg",0.82).split(",")[1];
  copy.width=copy.height=0;
  if(!data) throw Error("无法准备图片");
  return data;
}

async function generatePlan() {
  if(pendingId!==null || !dialog.open) return;
  const goal=el("goal").value.trim();
  if(!goal) return invalidateDraft("请先填写目标。");
  const provider=el("provider").value;
  const useImage=provider==="ollama" && observed && el("attach").checked;
  el("attach").checked=false;
  const id=++sequence;
  pendingId=id;
  busyPlanner(true);
  invalidateDraft(useImage?"正在发送目标与当前画面…":"正在生成候选计划…");
  try {
    const request={id,frame:revision,provider,goal,model:el("model").value.trim(),image:useImage?jpgFrame():null};
    const result=await invokeObservation("propose",{request});
    if(pendingId!==id || !dialog.open) return;
    if(result.id!==id || result.frame!==revision) return invalidateDraft("画面或请求已变化，请重新生成。");
    candidate={...result,expires:performance.now()+120000};
    el("draft").replaceChildren(...result.steps.map((line,i)=>{
      const row=document.createElement("li");
      row.textContent=(i+1)+"　"+line;
      return row;
    }));
    el("feedback").textContent=(useImage?"已附图 · ":"")+result.steps.length+" 步已校验。采用后会替换现有指令，不会自动执行。";
    el("adopt").disabled=false;
    expiryTimer=setTimeout(()=>invalidateDraft("候选计划已过期，请重新生成。"),120000);
  } catch(e) {
    if(pendingId===id) invalidateDraft(String(e.message || e));
  } finally {
    if(pendingId===id){pendingId=null;busyPlanner(false)}
  }
}

el("openPlanner").onclick=()=>{
  if(running || acquiring || !el("picker").hidden) return;
  el("provider").value="demo";
  optionsChanged();
  dialog.showModal();
  el("goal").focus();
};
el("provider").onchange=optionsChanged;
for(const id of ["goal","model","attach"]) el(id).oninput=()=>invalidateDraft();
dialog.querySelectorAll("[data-goal]").forEach(b=>b.onclick=()=>{
  el("goal").value=b.dataset.goal;
  invalidateDraft();
});
el("generate").onclick=generatePlan;
el("cancelPlan").onclick=closePlanner;
dialog.oncancel=e=>{e.preventDefault();closePlanner()};
el("adopt").onclick=()=>{
  if(!candidate || candidate.frame!==revision || candidate.expires<=performance.now())
    return invalidateDraft("候选计划已失效，请重新生成。");
  const lines=candidate.steps.join("\n");
  closePlanner();
  fill(lines);
};
