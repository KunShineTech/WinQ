"use strict";
const dialog = el("planner");
let ollamaName="";
const goalVersions=[];
function resetContext(){
  goalVersions.length=0;
  el("followup").value="";
  el("undoGoal").disabled=true;
}
function setGoal(text){
  el("goal").value=text;
  clearAttachment();
  invalidateDraft("请核对完整目标，按需重新勾选附图。");
}
el("mergeGoal").onclick=()=>{
  if(pendingId!==null || voiceId!==null)return;
  const base=el("goal").value.trim(),extra=el("followup").value.trim();
  if(!base || !extra)return invalidateDraft("请填写原目标和补充内容。");
  const merged=base+"。最新补充（冲突处以此为准）："+extra;
  if(merged.length>500 || goalVersions.length>=3)return invalidateDraft("目标上限 500 字，最多补充三次，请直接编辑目标。");
  goalVersions.push(base);
  setGoal(merged);
  el("followup").value="";
  el("undoGoal").disabled=false;
};
el("undoGoal").onclick=()=>{
  if(pendingId!==null || voiceId!==null || !goalVersions.length)return;
  setGoal(goalVersions.pop());
  el("undoGoal").disabled=!goalVersions.length;
};
let lanConfig=null,configError="";
let sequence=0, pendingId=null, candidate=null, expiryTimer;

function invalidateDraft(message="") {
  clearTimeout(expiryTimer);
  candidate=null;
  el("forecast").hidden=true;
  el("forecast").textContent="";
  el("draft").replaceChildren();
  el("adopt").disabled=true;
  el("feedback").textContent=message;
}

function optionsChanged() {
  invalidateDraft();
  resetContext();
  el("clarify").hidden=el("provider").value==="demo";
  const local=el("provider").value==="ollama";
  const lan=el("provider").value==="openai";
  el("voiceInfo").textContent=local || lan ? voiceHelp : "本地听写支持「记下」加内容或「浏览便签」。点击后开启麦克风。";
  if(!el("model").readOnly) ollamaName=el("model").value;
  el("model").readOnly=lan;
  el("model").value=lan?(lanConfig?.model || ""):ollamaName;
  el("modelLabel").textContent=lan?"模型 ID":"本机已安装的模型名";
  el("localOptions").hidden=!(local || lan);
  el("offlineOptions").hidden=local || lan;
  el("destination").textContent=lan
    ?(lanConfig?"点击生成后，目标及本次勾选的画面将通过明文 HTTP 发送到 "+lanConfig.endpoint+"。":configError)
    :"目标及勾选的画面将发送至 127.0.0.1:11434。请确认本机服务可信。";
  clearAttachment();
  el("attach").disabled=!observed;
  el("imageHint").textContent=observed ? "附上当前画面（仅此次）" : "未加载画面，可先导入或采样";
}

function busyPlanner(on) {
  el("dictate").textContent=on?"打断并听写":"语音输入";
  for (const id of ["provider","goal","model","generate"]) el(id).disabled=on;
  el("followup").disabled=el("mergeGoal").disabled=on;
  el("undoGoal").disabled=on || !goalVersions.length;
  el("attach").disabled=on || !observed;
  el("cancelPlan").textContent=on?"取消请求":"关闭";
  el("generate").textContent=on?"生成中…":"生成候选计划";
  dialog.querySelectorAll("[data-goal]").forEach(b=>b.disabled=on);
}

function closePlanner() {
  resetContext();
  stopVoice();
  const id=pendingId;
  pendingId=null;
  if (id!==null) invokeObservation("cancel_plan",{id}).catch(()=>{});
  invalidateDraft();
  busyPlanner(false);
  clearAttachment();
  el("goal").value="";
  dialog.close();
}

let attachment=null;
function clearAttachment(){
  resetRegion();
  discardJPEG();
  el("attach").checked=false;
  el("attachment").hidden=true;
}

function discardJPEG(){
  attachment=null;
  el("outgoing").removeAttribute?.("src");
  el("sizeInfo").textContent="";
}

function prepareAttachment(region){
  invalidateDraft();
  if(!el("attach").checked || !observed || el("provider").value==="demo")return clearAttachment();
  try{
    const frame=el("frame");
    region??=presetRegion(frame.width,frame.height,el("area").value);
    paintRegion(region);
    const data=jpgFrame(region);
    if(data.length>2000000)throw Error("图片过大，请缩小后再试。");
    attachment={data,frame:revision};
    el("outgoing").src="data:image/jpeg;base64,"+data;
    el("sizeInfo").textContent="本次附图 · JPEG · "+Math.ceil(data.length*0.75/1024)+" KiB · 画面 #"+revision;
    el("attachment").hidden=false;
  }catch(e){
    discardJPEG();
    el("attachment").hidden=false;
    invalidateDraft(String(e.message||e));
  }
}

function jpgFrame(region) {
  const src=el("frame"), copy=document.createElement("canvas");
  const {x,y,w,h}=region || presetRegion(src.width,src.height,"full");
  const scale=Math.min(1,1280/Math.max(w,h));
  copy.width=Math.max(1,Math.round(w*scale));
  copy.height=Math.max(1,Math.round(h*scale));
  const ctx=copy.getContext("2d");
  ctx.fillStyle="#fff";
  ctx.fillRect(0,0,copy.width,copy.height);
  // Isolate source pixels before downsampling so filters cannot sample outside the selection.
  let cropped=src;
  if(w!==src.width || h!==src.height){
    cropped=document.createElement("canvas");
    cropped.width=w; cropped.height=h;
    cropped.getContext("2d").drawImage(src,x,y,w,h,0,0,w,h);
  }
  ctx.drawImage(cropped,0,0,copy.width,copy.height);
  if(cropped!==src)cropped.width=cropped.height=0;
  const data=copy.toDataURL("image/jpeg",0.82).split(",")[1];
  copy.width=copy.height=0;
  if(!data) throw Error("无法准备图片");
  return data;
}

async function generatePlan() {
  if(pendingId!==null || voiceId!==null || !dialog.open) return;
  if(el("followup").value.trim())return invalidateDraft("请先合并补充内容或清空补充框。");
  const goal=el("goal").value.trim();
  if(!goal) return invalidateDraft("请先填写目标。");
  const provider=el("provider").value;
  if(provider==="openai" && configError) return invalidateDraft(configError);
  const useImage=provider!=="demo" && el("attach").checked;
  const image=useImage && observed && attachment?.frame===revision?attachment.data:null;
  clearAttachment();
  if(useImage && !image)return invalidateDraft("附图已失效，请重新勾选并核对预览。");
  const id=++sequence;
  pendingId=id;
  busyPlanner(true);
  invalidateDraft(useImage?"正在发送目标与当前画面…":"正在生成候选计划…");
  try {
    const request={id,frame:revision,provider,goal,model:el("model").value.trim(),image};
    const result=await invokeObservation("propose",{request});
    if(pendingId!==id || !dialog.open) return;
    if(result.id!==id || result.frame!==revision) return invalidateDraft("画面或请求已变化，请重新生成。");
    el("forecast").textContent=forecastText(result.forecast);
    el("forecast").hidden=false;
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

el("openPlanner").onclick=async ()=>{
  if(!lanConfig && !configError){
    try {lanConfig=await invokeObservation("openai_config")}
    catch(e){configError=String(e.message||e)+"。请修正配置后重启 WinQ。"}
  }
  if(dialog.open)return;
  if(running || acquiring || !el("picker").hidden) return;
  el("provider").value="openai";
  optionsChanged();
  voiceControls(false);
  dialog.showModal();
  el("goal").focus();
};
el("provider").onchange=optionsChanged;
el("attach").oninput=()=>prepareAttachment();
el("followup").oninput=el("model").oninput=()=>invalidateDraft();
el("goal").oninput=()=>{goalVersions.length=0;el("undoGoal").disabled=true;invalidateDraft()};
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
  clearAttachment();
  voiceControls(true,"正在启动本地听写，请说一句中文。按 Esc 可取消。");
  try{
    if(old!==null)await invokeObservation("cancel_plan",{id:old});
    if(voiceId!==id || !dialog.open)return;
    const text=await invokeObservation("dictate",{id,notes:el("provider").value==="demo"});
    if(voiceId!==id || !dialog.open)return;
    voiceId=null;
    voiceControls(false,"听写完成，请先核对文字。仅点击生成后才会提交目标。");
    resetContext();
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
