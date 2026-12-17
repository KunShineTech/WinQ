"use strict";
const controlNames=["按钮","日历","复选框","组合框","编辑框","链接","图像","列表项","列表","菜单","菜单栏","菜单项","进度条","单选按钮","滚动条","滑块","微调框","状态栏","选项卡","选项卡项","文本","工具栏","提示","树","树节点","自定义","分组","拇指","数据网格","数据项","文档","拆分按钮","窗口","窗格","标题组","列头","表格","标题栏","分隔符","缩放控件","应用栏"];
const controlType=id=>controlNames[id-50000] || "控件 "+id;
let inventory=null;

function clearControls(){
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
  el("usePoint").disabled=!r || running || acquiring;
  outlineControl();
  if(!r){el("controlInfo").textContent="无匹配控件，请调整搜索条件。";return}
  const [x,y,w,h]=r.rect;
  const center=controlCenter(r.rect,observed);
  el("controlInfo").textContent="原图 ("+x+", "+y+") · "+w+" × "+h+" px · 中心 "+center.join(", ");
  if(!running)point(...center);
}

async function inspectWindow(){
  const key=el("windows").value;
  if(!key)return;
  return acquire("正在采样并读取控件，按 Esc 取消…",async current=>{
    const data=await invokeObservation("controls",{key});
    if(!current())return;
    const {info,frame}=decodeControls(data);
    paintWindow(frame);
    inventory={...info,frame:revision};
    const menu=el("controlType");
    menu.add(new Option("全部类型",""));
    for(const kind of new Set(info.rows.map(r=>r.kind)))menu.add(new Option(controlType(kind),String(kind)));
    el("controlPanel").hidden=false;
    el("notice").textContent="本地控件快照 · 内容可能变化。定位不会点击原窗口。";
    refreshControls();
  });
}
el("inspect").onclick=inspectWindow;
el("controlQuery").oninput=el("controlType").onchange=refreshControls;
el("controlRows").onchange=selectControl;
el("usePoint").onclick=()=>{
  const r=selectedControl();
  if(!r || running || acquiring)return;
  const xy=controlCenter(r.rect,observed);
  const spec=(el("input").value.trim()+"\n移动 "+xy.join(" ")).trim();
  if(spec.length>2000 || plan.length>=8){el("error").textContent="请先缩短指令再追加位置";return}
  fill(spec);
  point(...xy);
};
