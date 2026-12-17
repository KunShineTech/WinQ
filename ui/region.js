"use strict";
// Coordinates here are source pixel edges, independent of screen DPI and desktop origin.
function regionOf(width,height,a,b){
  const edge=(v,max)=>Math.max(0,Math.min(max,Math.round(v*max)));
  const x=edge(Math.min(a[0],b[0]),width),y=edge(Math.min(a[1],b[1]),height);
  const w=edge(Math.max(a[0],b[0]),width)-x,h=edge(Math.max(a[1],b[1]),height)-y;
  if(!w || !h)throw Error("选区为空，请重新拖动或选择范围。");
  return {x,y,w,h};
}

function presetRegion(width,height,name){
  const ranges={full:[0,0,1,1],left:[0,0,.5,1],right:[.5,0,1,1],top:[0,0,1,.5],bottom:[0,.5,1,1]};
  const [x,y,u,v]=ranges[name];
  return regionOf(width,height,[x,y],[u,v]);
}

const selector=el("selector");
let drag=null;
function resetRegion(){
  drag=null;
  selector.width=selector.height=0;
  el("area").value="full";
  el("regionInfo").textContent="";
}

function paintRegion({x,y,w,h}){
  const src=el("frame");
  const scale=Math.min(1,900/src.width,380/src.height);
  selector.width=Math.max(1,Math.round(src.width*scale));
  selector.height=Math.max(1,Math.round(src.height*scale));
  const ctx=selector.getContext("2d");
  ctx.drawImage(src,0,0,selector.width,selector.height);
  const sx=selector.width/src.width,sy=selector.height/src.height;
  ctx.beginPath();
  ctx.rect(0,0,selector.width,selector.height);
  ctx.rect(x*sx,y*sy,w*sx,h*sy);
  ctx.fillStyle="rgba(5,30,33,.6)";
  ctx.fill("evenodd");
  ctx.lineWidth=3;
  ctx.strokeStyle="#36f6bd";
  ctx.strokeRect(x*sx,y*sy,w*sx,h*sy);
  const origin=observed.origin;
  el("regionInfo").textContent="原图 ("+x+", "+y+") · "+w+" × "+h+" px"+
    (origin?" · 桌面 ("+(origin[0]+x)+", "+(origin[1]+y)+")":"");
}

function relativePoint(e){
  const box=selector.getBoundingClientRect();
  return [(e.clientX-box.left)/box.width,(e.clientY-box.top)/box.height];
}
function dragRegion(e){
  const src=el("frame");
  return regionOf(src.width,src.height,drag.start,relativePoint(e));
}

selector.onpointerdown=e=>{
  if(drag || !e.isPrimary || e.button!==0 || !el("attach").checked)return;
  selector.setPointerCapture(e.pointerId);
  drag={id:e.pointerId,start:relativePoint(e),frame:revision};
  el("area").value="custom";
  discardJPEG();
  invalidateDraft("松开指针后核对发送预览。");
};
selector.onpointermove=e=>{
  if(drag?.id!==e.pointerId)return;
  try{paintRegion(dragRegion(e))}catch{el("regionInfo").textContent="拖动选择要发送的区域";}
};
selector.onpointerup=e=>{
  if(drag?.id!==e.pointerId)return;
  try{
    if(drag.frame!==revision)throw Error("画面已变化，请重新勾选。");
    const region=dragRegion(e);
    drag=null;
    prepareAttachment(region);
  }catch(error){
    clearAttachment();
    invalidateDraft(error.message);
  }
};
selector.onpointercancel=selector.onlostpointercapture=e=>{
  if(drag?.id===e.pointerId){
    clearAttachment();
    invalidateDraft("框选已取消，未附图。");
  }
};
el("area").onchange=()=>{drag=null;prepareAttachment()};
