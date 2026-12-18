"use strict";
const by = id => document.getElementById(id);
const callLab = (name,args) => window.__TAURI__.core.invoke(name,args);
const pause = ms => new Promise(resolve=>setTimeout(resolve,ms));
let paused=false,confirmed=0;
let current=null, busy=false, ended=false, deadline=0, ticker;
let field="title", privateCopy="", saved=0;

function note(text) {
  const row=document.createElement("div");
  row.textContent=text;
  by("notes").prepend(row);
}
for (let i=10;i>0;i--) note("示例便签　"+String(i).padStart(2,"0"));

function selectField(name) {
  field=name;
  for (const id of ["title","body"]) by(id).parentElement.classList.toggle("selected",id===field);
}
selectField("title");
const fieldName = name => name==="title"?"标题":"正文";
function explain(s) {
  if (s.kind==="click") return "选中"+fieldName(s.point[1]<500?"title":"body")+"输入框";
  if (s.kind==="move") return "移动橙色定位点，系统鼠标保持原位";
  if (s.kind==="text") return field ? "追加到"+fieldName(field)+"输入框" : "当前没有选中字段，输入将停止";
  if (s.kind==="wait") return "等待结束后再请求下一次审批";
  if (s.kind==="scroll") return "滚动下方的示例便签列表";
  return {Enter:"将当前内容保存到本页",Tab:"切换标题与正文",Esc:"取消选中输入框",
    "Ctrl+C":"复制本字段到窗口内部缓冲区","Ctrl+V":"将内部缓冲区追加到本字段"}[s.detail];
}

function readResult(){
  const list=by("notes"), dot=by("dot");
  return {field,title:by("title").value,body:by("body").value,clipboard:privateCopy,
    saved:Array.from(list.children).slice(0,saved).map(row=>row.textContent),
    dot:dot.hidden?null:[dot.style.left,dot.style.top].map(v=>Math.round(parseFloat(v)*10)),
    scroll:Math.round(list.scrollTop*100)};
}

function fingerprint() {
  return JSON.stringify(readResult());
}

// Only modifies controls owned by this document. No keyboard injection, OS clipboard or network.
function applyLocal(s) {
  const before=fingerprint();
  const list=by("notes");
  const box=field && by(field);
  switch(s.kind){
    case "move":
    case "click": {
      const [x,y]=s.point;
      const dot=by("dot");
      dot.hidden=false;
      dot.style.left=x/10+"%";
      dot.style.top=y/10+"%";
      by("where").textContent="X "+x+"　Y "+y;
      if (s.kind==="click") selectField(y<500?"title":"body");
      break;
    }
    case "scroll":
      list.scrollTop+=(s.title==="向下滚动"?1:-1)*list.clientHeight;
      break;
    case "text":
      if (box) box.value+=s.detail;
      break;
    case "key":
      switch(s.detail) {
        case "Tab": selectField(field==="title"?"body":"title"); break;
        case "Esc": selectField(null); break;
        case "Ctrl+C": if (box && box.value) privateCopy=box.value; break;
        case "Ctrl+V": if (box) box.value+=privateCopy; break;
        case "Enter": {
          const text=[by("title").value,by("body").value].filter(Boolean).join(" · ");
          if (!text) return false;
          note("已保存 "+(++saved)+"　"+text);
          list.scrollTop=0;
          by("title").value=by("body").value="";
          selectField("title");
          break;
        }
        default: return false;
      }
      break;
    default: return false;
  }
  return before!==fingerprint();
}

function finish(reason,success=false) {
  if (ended) return;
  ended=true;
  if(listening)callLab("cancel_voice",{id:listening}).catch(()=>{});
  by("voiceTask").disabled=true;
  by("adjust").hidden=true;
  by("suspend").disabled=true;
  by("taskState").textContent=(success?"已完成":"已中止")+" · 已复核 "+confirmed+" 步";
  clearInterval(ticker);
  by("allow").disabled=by("deny").disabled=true;
  by("message").textContent=reason;
  by("message").classList.toggle("halt",!success);
  by("count").textContent=success?"已完成":"已停止";
  by("ttl").textContent="已完成的操作保留至窗口关闭";
  if (!success) callLab("lab_stop").catch(()=>{});
  privateCopy="";
}

function updateTime() {
  if (ended || !deadline) return;
  const left=Math.ceil((deadline-performance.now())/1000);
  if (left<=0) return finish("已过期，请关闭此窗口并重新提交。");
  by("ttl").textContent="计划剩余 "+left+" 秒";
}

function showReview(r) {
  current=r;
  by("adjust").hidden=true;
  by("voiceTask").hidden=by("allow").hidden=by("suspend").hidden=false;
  by("progress").max=r.total;
  by("progress").value=r.index;
  by("taskState").textContent="任务 #"+r.id+" · 等待审批";
  by("suspend").disabled=false;
  deadline=Math.min(deadline || Infinity,performance.now()+r.remaining_ms);
  updateTime();
  if (ended) return;
  by("count").textContent="第 "+(r.index+1)+" / "+r.total+" 步";
  by("verb").textContent=r.step.title;
  by("detail").textContent=r.step.detail;
  by("effect").textContent=explain(r.step);
  by("message").textContent="等待你批准本步。";
  busy=false;
  by("allow").disabled=false;
}

function checkTarget() {
  if (ended) throw new Error("已停止");
  if (!document.hasFocus() || document.hidden || performance.now()>=deadline)
    throw new Error("窗口已失焦或计划过期。");
}

async function approve(event) {
  if (!event.isTrusted || event.detail>1 || busy || ended || paused || !current) return;
  busy=true;
  by("suspend").disabled=true;
  by("taskState").textContent="正在执行第 "+(current.index+1)+" 步";
  by("allow").disabled=true;
  const {id,index,step}=current;
  try {
    checkTarget();
    const before=fingerprint();
    const action=await callLab("lab_approve",{id,index});
    checkTarget();
    if (JSON.stringify(action)!==JSON.stringify(step) || before!==fingerprint())
      throw new Error("审批目标已改变。");
    const waiting=action.kind==="wait";
    if (waiting) {
      by("message").textContent="等待中，可按 Esc 中止。";
      await pause(action.duration_ms+5);
      checkTarget();
      if (before!==fingerprint()) throw new Error("等待期间目标已改变。");
    }
    if(!waiting && !applyLocal(action)){
      if(action.kind!=="scroll" || !current.changes_left || before!==fingerprint())throw Error("没有产生预期效果，已停止，不会重试。");
      await callLab("lab_pause",{id,index,actual:readResult(),paused:true});
      checkTarget();
      if(before!==fingerprint())throw Error("现场变化，已停止。");
      paused=true;
      busy=false;
      by("voiceTask").hidden=true;
      by("suspend").hidden=by("allow").hidden=true;
      by("adjust").hidden=false;
      by("beforePlan").textContent=current.remaining.map(stepLine).join("\n");
      by("afterPlan").value=current.remaining.slice(1).map(stepLine).join("\n");
      by("remainingBudget").textContent="可调整 "+current.changes_left+" 次";
      by("taskState").textContent="暂停 · 滚动无位移";
      by("message").textContent="已建议移除本步。请核对剩余步骤，或拒绝并停止。";
      return;
    }
    by("message").textContent="正在复核便签状态…";
    const after=fingerprint();
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    checkTarget();
    if(after!==fingerprint()) throw Error("画面更新期间结果发生变化，已停止。");
    const next=await callLab("lab_confirm",{id,index,actual:readResult()});
    checkTarget();
    if (after!==fingerprint()) throw new Error("结果已变化，请重新检查。");
    const row=document.createElement("li");
    row.textContent=(index+1)+"　"+step.title+" · "+step.detail+"　✓ 已复核";
    by("history").append(row);
    by("history").scrollTop=by("history").scrollHeight;
    confirmed=index+1;
    by("progress").value=confirmed;
    by("done").textContent=(index+1)+" 步已确认";
    if (!next) return finish("全部动作已复核，已保存 "+saved+" 条便签。",true);
    await pause(400);
    checkTarget();
    showReview(next);
  } catch (e) {finish(String(e.message || e))}
}

async function togglePause(event){
  if(!event.isTrusted || event.detail>1 || busy || ended || !current)return;
  busy=true;
  by("suspend").disabled=by("allow").disabled=true;
  try{
    checkTarget();
    const {id,index}=current;
    const before=fingerprint();
    const next=await callLab("lab_pause",{id,index,actual:readResult(),paused:!paused});
    checkTarget();
    if(before!==fingerprint())throw Error("现场已变化，停止恢复。");
    paused=!paused;
    busy=false;
    by("suspend").disabled=false;
    by("suspend").textContent=paused?"核对并恢复":"暂停任务";
    if(!paused)return showReview(next);
    by("allow").hidden=true;
    if(current.changes_left>0){
      const original=current.remaining.map(stepLine).join("\n");
      by("beforePlan").textContent=by("afterPlan").value=original;
      by("remainingBudget").textContent="可调整 "+current.changes_left+" 次 · 剩余最多 "+(8-index)+" 步";
      by("adjust").hidden=false;
    }
    by("taskState").textContent="暂停中 · 第 "+(index+1)+" 步待批";
    by("message").textContent="暂停期间继续计时。恢复后仍需批准本步。";
  }catch(e){finish(String(e.message||e))}
}
function stepLine(s){
  if(s.point)return s.title+" "+s.point.join(" ");
  if(s.kind==="wait")return "等待 "+s.duration_ms;
  if(s.kind==="scroll")return s.title;
  return s.title+" "+s.detail;
}

async function revise(event){
  if(!event.isTrusted || event.detail>1 || busy || ended || !paused || !current?.changes_left)return;
  busy=true;
  by("replaceTail").disabled=by("suspend").disabled=by("afterPlan").disabled=true;
  try{
    checkTarget();
    const {id,index}=current,before=fingerprint();
    const next=await callLab("lab_revise",{id,index,actual:readResult(),input:by("afterPlan").value});
    checkTarget();
    if(before!==fingerprint())return finish("调整期间现场发生变化，已停止。");
    paused=false;
    by("suspend").textContent="暂停任务";
    showReview(next);
  }catch(e){
    if(!ended){
      if(!document.hasFocus() || document.hidden || performance.now()>=deadline || String(e).includes("已停止"))finish(String(e));
      else by("message").textContent="未替换："+String(e.message||e);
    }
  }finally{
    busy=false;
    by("replaceTail").disabled=by("afterPlan").disabled=false;
    by("suspend").disabled=ended;
  }
}
by("replaceTail").onclick=revise;
let listening=0;
async function taskVoice(event){
  if(!event.isTrusted || event.detail>1 || busy || ended || !current || by("suspend").hidden || (paused && !by("adjust").hidden && by("beforePlan").textContent!==by("afterPlan").value))return;
  const id=listening=Date.now();
  const expected=paused?"恢复任务":"暂停任务";
  busy=true;
  by("message").textContent="请说「"+expected+"」。按 Esc 停止任务。";
  by("voiceTask").disabled=by("suspend").disabled=by("allow").disabled=by("replaceTail").disabled=true;
  try{
    checkTarget();
    const text=await callLab("task_voice",{id});
    checkTarget();
    if(text!==expected)throw Error("没有识别到「"+expected+"」，任务状态保持不变。");
    busy=false;
    await togglePause(event);
  }catch(error){
    if(!ended)by("message").textContent=String(error.message||error);
  }finally{
    listening=0;
    busy=false;
    by("voiceTask").disabled=by("suspend").disabled=by("replaceTail").disabled=ended;
    by("allow").disabled=ended || paused;
  }
}
by("voiceTask").onclick=taskVoice;
by("suspend").onclick=togglePause;
by("allow").onclick=approve;
by("deny").onclick=()=>finish("已拒绝，后续动作已取消。");
let acquiredFocus=document.hasFocus();
window.addEventListener("focus",()=>{ acquiredFocus=true });
window.addEventListener("blur",()=>{ if (current && acquiredFocus) finish("窗口失焦，已停止。") });
window.addEventListener("pagehide",()=>finish("窗口已关闭。"));
document.addEventListener("visibilitychange",()=>{if(current && acquiredFocus && document.hidden) finish("窗口已隐藏。")});
for (const name of ["pointerdown","wheel","focusin"]) {
  document.querySelector("article").addEventListener(name,()=>finish("检测到手动接管，已停止。"),true);
}
document.addEventListener("keydown",e=>{
  if(e.key==="Escape") finish("已按 Esc 停止。");
  else if(paused && e.target===by("afterPlan"))return;
  else if(e.repeat || !["Tab","Enter"," ","Shift"].includes(e.key))
    finish("检测到键盘接管，已停止。");
});
const labReady=callLab("lab_review").then(r=>{
  if (ended) return;
  ticker=setInterval(updateTime,250);
  showReview(r);
}).catch(e=>finish(String(e)));
