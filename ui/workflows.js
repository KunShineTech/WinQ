"use strict";
const flowDialog=el("flows"), checkpoints=[];
let flowEpoch=0, checkedFlow="";
function expandFlow(source,value){
  const input=source.split(/([;；\n])/).map(line=>{
    if(!/[{}]/.test(line))return line;
    if(!/^\s*输入\s+\{\{文本\}\}\s*$/.test(line))throw Error("参数只能用于「输入 {{文本}}」");
    if(!value.trim() || /[;；{}\x00-\x1f\u2028\u2029]/.test(value))throw Error("请填写单行文本，不含分号或花括号");
    return "输入 "+value.trim();
  }).join("");
  if(!input.trim() || input.length>2000)throw Error("请填写 1 至 2000 字的工作流");
  return input;
}
function resetFlow(){
  flowEpoch++;
  checkedFlow="";
  el("loadFlow").disabled=true;
  el("flowResult").textContent="";
}
function showHistory(){
  el("historyList").replaceChildren(new Option("选择检查点（仅本次会话）",""),
    ...checkpoints.map((item,i)=>new Option(item.name,String(i))));
}
function selectFlow(source){
  resetFlow();
  el("flowSource").value=source;
  el("flowValue").value="";
}
el("openFlows").onclick=()=>{
  selectFlow(el("input").value);
  showHistory();
  flowDialog.showModal();
};
el("sampleFlow").onclick=()=>selectFlow("点击 500 320；输入 {{文本}}；按键 Enter");
el("saveFlow").onclick=()=>{
  resetFlow();
  const source=el("flowSource").value.trim();
  if(!source)return;
  checkpoints.unshift({source,name:new Date().toLocaleTimeString()+" · "+source.slice(0,26)});
  if(checkpoints.length>8)checkpoints.pop();
  showHistory();
  el("flowResult").textContent="已保存指令草稿，共 "+checkpoints.length+" 个检查点";
};
el("historyList").onchange=e=>{
  const item=checkpoints[e.target.value];
  if(item)selectFlow(item.source);
};
el("eraseFlows").onclick=()=>{
  checkpoints.length=0;
  showHistory();
  selectFlow("");
};
el("flowSource").oninput=el("flowValue").oninput=resetFlow;
el("previewFlow").onclick=async()=>{
  resetFlow();
  const token=flowEpoch;
  try{
    const input=expandFlow(el("flowSource").value,el("flowValue").value);
    const [steps,prediction]=await invokeObservation("inspect_plan",{input});
    if(token!==flowEpoch || !flowDialog.open)return;
    if(prediction.Err)throw Error(prediction.Err);
    el("flowResult").textContent=steps.length+" 步 · "+forecastText(prediction.Ok)+"\n"+input;
    checkedFlow=input;
    el("loadFlow").disabled=false;
  }catch(e){if(token===flowEpoch)el("flowResult").textContent=String(e)}
};
el("loadFlow").onclick=()=>{
  if(!checkedFlow || running || !flowDialog.open)return;
  fill(checkedFlow);
  flowDialog.close();
};
el("closeFlows").onclick=()=>flowDialog.close();
flowDialog.onclose=()=>selectFlow("");
