"use strict";
const accessPanel=el("accessPanel");
let flags=[];
async function accessSettings(allow=null,clear=false){
  const state=await invokeObservation("access",{allow,clear});
  flags=state.allow;
  el("features").replaceChildren(...state.labels.map((label,i)=>{
    const toggle=document.createElement("input");
    toggle.type="checkbox";toggle.checked=flags[i];
    toggle.onchange=()=>{flags[i]=toggle.checked};
    const wrap=document.createElement("label");
    wrap.append(toggle,document.createTextNode(label));
    return wrap;
  }));
  el("events").textContent=state.events.slice().reverse().map(line=>{
    const [time,...rest]=line.split(" ");
    return new Date(Number(time)*1000).toLocaleTimeString()+"  "+rest.join(" ");
  }).join("\n") || "本次启动暂无记录";
}

async function applyAccess(values){
  if(!values[0]){
    if(watchSession)await stopWatch("已关闭窗口读取");
    if(acquiring || observed?.origin || !el("picker").hidden)await cancelObservation();
    for(const key of Array.from(pins.keys()))removePin(key);
  }
  await accessSettings(values);
  el("permissions").textContent="会话权限 · "+flags.filter(Boolean).length+"/6";
}

el("permissions").onclick=async()=>{
  try{
    await accessSettings();
    accessPanel.showModal();
  }catch(e){el("error").textContent=String(e)}
};
el("saveAccess").onclick=async e=>{
  if(!e.isTrusted)return;
  try{await applyAccess([...flags]);accessPanel.close()}catch(error){el("events").textContent=String(error)}
};
el("cancelAccess").onclick=()=>accessPanel.close();
el("clearEvents").onclick=async()=>{const keep=flags;await accessSettings(null,true);flags=keep;Array.from(el("features").querySelectorAll("input")).forEach((b,i)=>b.checked=flags[i])};
async function emergency(){
  if(el("planner").open)closePlanner();
  if(lookup)closeLookup();
  if(running)stop();
  if(el("flows").open)el("flows").close();if(accessPanel.open)accessPanel.close();
  await applyAccess(Array(6).fill(false));
  el("notice").textContent="六项会话权限均已关闭。恢复请打开会话权限。";
}
el("lockAll").onclick=()=>emergency().catch(e=>el("error").textContent=String(e));
document.addEventListener("keydown",e=>{
  if(e.key==="F8" && !e.repeat){
    e.preventDefault();
    emergency().catch(err=>el("error").textContent=String(err));
  }
});


el("pilot").onclick=async e=>{
  if(!e.isTrusted || el("pilot").disabled)return;
  el("pilot").disabled=true;
  el("pilotStatus").textContent="正在写入并回读测试字段…";
  try{
    await invokeObservation("pilot");
    el("pilotStatus").textContent="UIA 和 Win32 回读一致，临时进程已关闭。";
  }catch(error){el("pilotStatus").textContent=String(error)}
  finally{el("pilot").disabled=false}
};
