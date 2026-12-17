"use strict";
const dialog = el("planner");
let ollamaName="";
const lanModel="qwen/qwen4-35b-a3b";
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
  const lan=el("provider").value==="openai";
  el("voiceInfo").textContent=local || lan ? voiceHelp : "本地听写支持「记下」加内容或「浏览便签」。点击后开启麦克风。";
  if(!el("model").readOnly) ollamaName=el("model").value;
  el("model").readOnly=lan;
  el("model").value=lan?lanModel:ollamaName;
  el("modelLabel").textContent=lan?"模型 ID":"本机已安装的模型名";
  el("localOptions").hidden=!(local || lan);
  el("offlineOptions").hidden=local || lan;
  el("destination").textContent=lan
    ?"点击生成后，目标及本次勾选的画面将通过明文 HTTP 发送到 192.168.2.179:1234。"
    :"目标及勾选的画面将发送至 127.0.0.1:11434。请确认本机服务可信。";
  el("attach").checked=false;
  el("attach").disabled=!observed;
  el("imageHint").textContent=observed ? "附上当前画面（仅此次）" : "未加载画面，可先导入或采样";
}

function busyPlanner(on) {
  el("dictate").textContent=on?"打断并听写":"语音输入";
  for (const id of ["provider","goal","model","generate"]) el(id).disabled=on;
  el("attach").disabled=on || !observed;
  el("cancelPlan").textContent=on?"取消请求":"关闭";
  el("generate").textContent=on?"生成中…":"生成候选计划";
  dialog.querySelectorAll("[data-goal]").forEach(b=>b.disabled=on);
}

function closePlanner() {
  stopVoice();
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
  if(pendingId!==null || voiceId!==null || !dialog.open) return;
  const goal=el("goal").value.trim();
  if(!goal) return invalidateDraft("请先填写目标。");
  const provider=el("provider").value;
  const useImage=provider!=="demo" && observed && el("attach").checked;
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
  el("provider").value="openai";
  optionsChanged();
  voiceControls(false);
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
dialog.oncancel=e=>{e.preventDefault();if(voiceId!==null) stopVoice();else closePlanner()};
el("adopt").onclick=()=>{
  if(!candidate || candidate.frame!==revision || candidate.expires<=performance.now())
    return invalidateDraft("候选计划已失效，请重新生成。");
  const lines=candidate.steps.join("\n");
  closePlanner();
  fill(lines);
};

let voiceId=null, voiceSerial=0;
const voiceHelp="点击后开启麦克风，本地听写一句中文。语音会中断当前规划，不会自动提交。";
function voiceControls(active, message=voiceHelp){
  busyPlanner(active);
  el("generate").textContent="生成候选计划";
  el("cancelPlan").textContent="关闭";
  el("dictate").textContent=active?"取消听写":pendingId!==null?"打断并听写":"语音输入";
  el("dictate").setAttribute("aria-pressed",String(active));
  el("voiceInfo").classList.toggle("listening",active);
  el("voiceInfo").textContent=message;
}

function stopVoice(){
  if(voiceId===null)return;
  const id=voiceId;
  voiceId=null;
  voiceControls(false,"已停止听写，未替换目标。");
  return invokeObservation("cancel_voice",{id}).catch(()=>{});
}

async function speakGoal(){
  if(!dialog.open)return;
  if(voiceId!==null)return stopVoice();
  const old=pendingId;
  pendingId=null;
  const id=voiceId=voiceSerial=Math.max(Date.now(),voiceSerial+1);
  invalidateDraft();
  el("attach").checked=false;
  voiceControls(true,"正在启动本地听写，请说一句中文。按 Esc 可取消。");
  try{
    if(old!==null)await invokeObservation("cancel_plan",{id:old});
    if(voiceId!==id || !dialog.open)return;
    const text=await invokeObservation("dictate",{id,notes:el("provider").value==="demo"});
    if(voiceId!==id || !dialog.open)return;
    voiceId=null;
    voiceControls(false,"听写完成，请先核对文字。仅点击生成后才会提交目标。");
    el("goal").value=text;
    el("goal").focus();
  }catch(e){
    if(voiceId!==id)return;
    voiceId=null;
    voiceControls(false,String(e.message||e));
  }
}
el("dictate").onclick=e=>{if(e.isTrusted) speakGoal()};
window.addEventListener("blur",stopVoice);
window.addEventListener("pagehide",stopVoice);
