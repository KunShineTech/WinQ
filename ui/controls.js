"use strict";
const controlNames=["按钮","日历","复选框","组合框","编辑框","链接","图像","列表项","列表","菜单","菜单栏","菜单项","进度条","单选按钮","滚动条","滑块","微调框","状态栏","选项卡","选项卡项","文本","工具栏","提示","树","树节点","自定义","分组","拇指","数据网格","数据项","文档","拆分按钮","窗口","窗格","标题组","列头","表格","标题栏","分隔符","缩放控件","应用栏"];
const controlType=id=>controlNames[id-50000] || "控件 "+id;
let inventory=null;

function clearControls(){
  if(lookup)closeLookup();
  el("locateStatus").textContent="";
  inventory=null;
  el("controlPanel").hidden=el("highlight").hidden=true;
  el("controlQuery").value="";
  el("controlRows").replaceChildren();
  el("controlType").replaceChildren();
  el("controlInfo").textContent="";
}

function decodeControls(bytes){
  if(!(bytes instanceof ArrayBuffer) || bytes.byteLength<=20)throw Error("控件结果不完整");
  const header=new DataView(bytes);
  const w=header.getInt32(8,true),h=header.getInt32(12,true);
  dimensions(w,h);
  const end=20+w*h*4;
  if(end>=bytes.byteLength || bytes.byteLength-end>262144)throw Error("控件数据长度异常");
  const info=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(new Uint8Array(bytes,end)));
  if(!Array.isArray(info.rows) || info.rows.length>160 || typeof info.limited!=="boolean")throw Error("控件列表无效");
  for(const r of info.rows){
    if(typeof r.name!=="string" || r.name.length>192 || !Number.isInteger(r.kind) ||
       !Number.isInteger(r.depth) || r.depth<0 || r.depth>10 || typeof r.enabled!=="boolean" ||
       !Array.isArray(r.rect) || r.rect.length!==4 || !r.rect.every(Number.isInteger))throw Error("控件信息无效");
    const [x,y,a,b]=r.rect;
    if(x<0 || y<0 || a<1 || b<1 || x+a>w || y+b>h)throw Error("控件超出画面");
  }
  return {info,frame:bytes.slice(0,end)};
}

function matchesControl(r,query,type){
  const text=(controlType(r.kind)+" "+r.name).toLowerCase();
  return (!type || String(r.kind)===type) && query.toLowerCase().trim().split(/\s+/).every(term=>text.includes(term));
}

function refreshControls(){
  el("locateStatus").textContent="";
  if(!inventory)return;
  const list=el("controlRows"),q=el("controlQuery").value,type=el("controlType").value;
  list.replaceChildren();
  inventory.rows.forEach((r,i)=>{
    if(matchesControl(r,q,type)){
      const label="　".repeat(r.depth)+controlType(r.kind)+" · "+(r.name || "未命名")+(r.enabled?"":"（不可用）");
      list.add(new Option(label,String(i)));
    }
  });
  list.selectedIndex=list.length?0:-1;
  el("controlCount").textContent=list.length+" / "+inventory.rows.length+(inventory.limited?" · 已截断":"");
  selectControl();
}

function selectedControl(){
  const list=el("controlRows");
  if(!observed || inventory?.frame!==revision || list.selectedIndex<0)return null;
  return inventory.rows[Number(list.value)];
}
function controlCenter([x,y,w,h],meta){
  const axis=(n,size)=>size===1?0:Math.round(n*1000/(size-1));
  return [axis(x+(w-1)/2,meta.width),axis(y+(h-1)/2,meta.height)];
}
function outlineControl(){
  if(!inventory)return;
  const r=selectedControl(),box=el("highlight");
  box.hidden=!r;
  if(!r)return;
  const [x,y,w,h]=r.rect;
  const board=el("board"),outer=board.getBoundingClientRect(),frame=el("frame").getBoundingClientRect();
  const sx=frame.width/observed.width,sy=frame.height/observed.height;
  Object.assign(box.style,{left:frame.left-outer.left-board.clientLeft+x*sx+"px",
    top:frame.top-outer.top-board.clientTop+y*sy+"px",width:w*sx+"px",height:h*sy+"px"});
}
function selectControl(){
  const r=selectedControl();
  el("refreshControl").disabled=!r?.name.trim() || running || acquiring;
  el("usePoint").disabled=!r || running || acquiring;
  outlineControl();
  if(!r){el("controlInfo").textContent="无匹配控件，请调整搜索条件。";return}
  const [x,y,w,h]=r.rect;
  const center=controlCenter(r.rect,observed);
  el("controlInfo").textContent="原图 ("+x+", "+y+") · "+w+" × "+h+" px · 中心 "+center.join(", ");
  if(!running)point(...center);
}

async function inspectWindow(previous=null){
  const key=previous?.pin || (previous?inventory?.key:el("windows").value);
  if(!key)return;
  return acquire("正在采样并读取控件，按 Esc 取消…",async current=>{
    const data=await invokeObservation(previous?.pin?"revisit_window":previous?"refresh_controls":"controls",{key});
    if(!current())return;
    const {info,frame}=decodeControls(data);
    paintWindow(frame);
    inventory={...info,key,frame:revision};
    const menu=el("controlType");
    menu.add(new Option("全部类型",""));
    for(const kind of new Set(info.rows.map(r=>r.kind)))menu.add(new Option(controlType(kind),String(kind)));
    el("controlPanel").hidden=false;
    el("notice").textContent="本地控件快照 · 内容可能变化。定位不会点击原窗口。";
    refreshControls();
    if(previous){
      restoreControl(previous);
      if(previous.meta)el("notice").textContent=geometryChange(previous.meta,observed,previous.count,inventory.rows.length);
    }
  });
}
el("inspect").onclick=()=>inspectWindow();
el("controlQuery").oninput=el("controlType").onchange=refreshControls;
el("controlRows").onchange=()=>{el("locateStatus").textContent="";selectControl()};
el("usePoint").onclick=()=>{
  const r=selectedControl();
  if(!r || running || acquiring)return;
  const xy=controlCenter(r.rect,observed);
  const spec=(el("input").value.trim()+"\n移动 "+xy.join(" ")).trim();
  if(spec.length>2000 || plan.length>=8){el("error").textContent="请先缩短指令再追加位置";return}
  fill(spec);
  point(...xy);
};

function matchingRows(rows,target){
  return rows.filter(r=>r.kind===target.kind && r.name.trim().toLowerCase()===target.name.trim().toLowerCase());
}

function restoreControl(previous){
  const found=matchingRows(inventory.rows,previous.row);
  const unique=previous.unique && !inventory.limited && found.length===1 && found[0].depth===previous.row.depth && found[0].enabled===previous.row.enabled;
  el("controlRows").selectedIndex=unique?inventory.rows.indexOf(found[0]):-1;
  selectControl();
  el("locateStatus").textContent=unique?"已按名称和类型重新定位，请核对高亮。已有指令未修改。":"控件缺失、重名、状态变化或列表不完整，请手动选择。";
}

el("refreshControl").onclick=()=>{
  const row=selectedControl();
  if(!row?.name.trim() || acquiring || running)return;
  return inspectWindow({row,meta:observed,count:inventory.rows.length,unique:!inventory.limited && matchingRows(inventory.rows,row).length===1});
};

let lookup=null;
function lookupRows(rows,query,type){
  return rows.filter(r=>r.depth>0 && r.enabled && r.name.trim() && matchesControl(r,query,type));
}

function closeLookup(){
  const id=lookup?.id;
  lookup=null;
  if(id)invokeObservation("cancel_plan",{id}).catch(()=>{});
  el("locator").close();
  el("candidateList").textContent=el("intent").value="";
  el("intent").disabled=false;
  el("sendLookup").disabled=true;
}

async function openLookup(){
  if(!inventory || running || acquiring || lookup)return;
  const rows=lookupRows(inventory.rows,el("controlQuery").value,el("controlType").value);
  if(!rows.length || rows.length>40){
    el("locateStatus").textContent="请用名称或类型筛选至 1–40 个可用、有名称的子控件。";
    return;
  }
  const entries=rows.map(r=>({name:r.name,role:controlType(r.kind)}));
  const session=lookup={rows,entries,frame:revision,id:null};
  el("locateHost").textContent="正在读取配置…";
  el("candidateCount").textContent="将发送目标和下列 "+entries.length+" 项的编号、类型及名称。请检查敏感文字。";
  el("candidateList").textContent=entries.map((r,i)=>(i+1)+"　"+r.role+" · "+r.name).join("\n");
  el("lookupInfo").textContent="不发送截图或坐标。结果仅高亮，不执行动作。";
  el("sendLookup").disabled=true;
  el("locator").showModal();
  el("intent").focus();
  try{
    const c=await invokeObservation("openai_config");
    if(lookup!==session)return;
    el("locateHost").textContent="明文 HTTP · "+c.endpoint+" · "+c.model;
    el("sendLookup").disabled=false;
  }catch(e){if(lookup===session)el("locateHost").textContent=String(e)}
}

async function sendLookup(){
  const s=lookup,goal=el("intent").value.trim();
  if(!s || s.id || s.frame!==revision || el("sendLookup").disabled)return;
  if(!goal){el("lookupInfo").textContent="请先填写定位目标。";return}
  s.id=++sequence;
  el("sendLookup").disabled=el("intent").disabled=true;
  el("lookupInfo").textContent="正在定位，按 Esc 取消等待。";
  el("controlRows").selectedIndex=-1;
  selectControl();
  try{
    const index=await invokeObservation("locate_control",{request:{id:s.id,goal,entries:s.entries}});
    if(lookup!==s || s.frame!==revision || !inventory)return;
    const hit=Number.isInteger(index)?s.rows[index-1]:null;
    const match=hit && matchingRows(inventory.rows,hit).length===1 && inventory.rows.includes(hit);
    s.id=null;
    closeLookup();
    if(match)el("controlRows").value=String(inventory.rows.indexOf(hit));
    selectControl();
    el("locateStatus").textContent=match?"模型建议："+hit.name+"。请核对高亮后再追加指令。":"未找到唯一匹配，请调整筛选或手动选择。";
  }catch(e){
    if(lookup!==s)return;
    s.id=null;
    el("lookupInfo").textContent=String(e.message||e);
    el("sendLookup").disabled=el("intent").disabled=false;
  }
}

el("askControl").onclick=openLookup;
el("sendLookup").onclick=e=>{if(e.isTrusted)sendLookup()};
el("quitLookup").onclick=closeLookup;
el("locator").oncancel=e=>{e.preventDefault();closeLookup()};

const pins=new Map();
function geometryChange(old,next,n,m){
  const [x,y]=next.origin.map((v,i)=>v-old.origin[i]);
  return "窗口位移 ("+x+", "+y+") px · "+old.width+"×"+old.height+" → "+next.width+"×"+next.height+
    " · DPI "+old.dpi+" → "+next.dpi+" · 控件 "+n+" → "+m;
}
function removePin(key){
  const pin=pins.get(key);
  if(!pin)return;
  clearTimeout(pin.timer);
  pin.element.remove();
  pins.delete(key);
  el("pinStrip").hidden=!pins.size;
  invokeObservation("unpin_window",{key}).catch(()=>{});
}
async function pinWindow(){
  const row=selectedControl();
  if(!row || running || acquiring || !inventory)return;
  const key=inventory.key,frame=revision;
  if(pins.has(key)){el("locateStatus").textContent="该窗口已固定。";return}
  const previous={pin:key,row,meta:observed,count:inventory.rows.length,
    unique:!!row.name.trim() && !inventory.limited && matchingRows(inventory.rows,row).length===1};
  try{
    await invokeObservation("pin_window",{key});
    if(frame!==revision){await invokeObservation("unpin_window",{key});return}
    const element=document.createElement("span"),open=document.createElement("button"),remove=document.createElement("button");
    open.textContent=inventory.rows.find(r=>r.depth===0)?.name || "窗口 "+key;
    open.title=open.textContent+" · "+row.name;
    open.onclick=()=>{if(pins.has(key) && !running && !acquiring && el("picker").hidden)return inspectWindow(previous)};
    remove.textContent="×";
    remove.setAttribute("aria-label","取消固定 "+open.textContent);
    remove.onclick=()=>removePin(key);
    element.append(open,remove);
    el("pins").append(element);
    pins.set(key,{element,timer:setTimeout(()=>removePin(key),120000)});
    el("pinStrip").hidden=false;
    el("locateStatus").textContent="已固定窗口及所选控件，两分钟后自动移除。";
  }catch(e){if(frame===revision)el("locateStatus").textContent=String(e)}
}
el("pinWindow").onclick=pinWindow;
