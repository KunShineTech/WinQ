"use strict";
let reading=null, textRows=[];
function clearReading(){
  reading=null;
  textRows=[];
  el("ocrPanel").hidden=el("textBox").hidden=true;
  el("ocrRows").replaceChildren();
  el("ocrCount").textContent="";
  el("ocrInfo").textContent="";
}
function controlForLine(line,rows){
  const norm=s=>s.replace(/\s/g,"").toLowerCase();
  const [a,b,w,h]=line.rect,cx=a+w/2,cy=b+h/2;
  const found=rows.filter(r=>{
    const [x,y,width,height]=r.rect;
    return r.depth>0 && r.enabled && norm(r.name) && norm(r.name)===norm(line.text)
      && cx>=x && cx<x+width && cy>=y && cy<y+height;
  });
  return found.length===1?found[0]:null;
}
function showLine(){
  const row=textRows[el("ocrRows").selectedIndex],box=el("textBox");
  box.hidden=!row || row.frame!==revision;
  if(box.hidden)return;
  const [x,y,w,h]=row.rect;
  const board=el("board"),outer=board.getBoundingClientRect(),frame=el("frame").getBoundingClientRect();
  const sx=frame.width/observed.width,sy=frame.height/observed.height;
  Object.assign(box.style,{left:frame.left-outer.left-board.clientLeft+x*sx+"px",top:frame.top-outer.top-board.clientTop+y*sy+"px",width:w*sx+"px",height:h*sy+"px"});
  const hit=controlForLine(row,inventory?.rows||[]);
  el("ocrInfo").textContent=(hit?"文字与控件位置一致 · "+controlType(hit.kind):"无唯一控件佐证，请人工核对")+" · "+row.text;
}
async function readText(){
  if(reading || !observed || running || acquiring || watchSession)return;
  clearReading();
  const job=reading={frame:revision};
  el("ocrPanel").hidden=false;
  el("ocrInfo").textContent="正在本机识别文字…";
  el("ocrRows").hidden=true;
  el("ocr").disabled=true;
  try{
    const src=el("frame"),canvas=document.createElement("canvas");
    const scale=Math.min(1,2048/Math.max(src.width,src.height));
    const w=canvas.width=Math.max(1,Math.round(src.width*scale)),h=canvas.height=Math.max(1,Math.round(src.height*scale));
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="white";ctx.fillRect(0,0,w,h);ctx.drawImage(src,0,0,w,h);
    const bytes=new Uint8Array(8+4*w*h),view=new DataView(bytes.buffer);
    view.setInt32(0,w,true);view.setInt32(4,h,true);
    bytes.set(ctx.getImageData(0,0,w,h).data,8);
    canvas.width=canvas.height=0;
    const result=await invokeObservation("read_text",bytes);
    if(job!==reading || job.frame!==revision)return;
    textRows=result.rows.map(row=>({frame:revision,text:row.text,rect:row.rect.map((n,i)=>n*(i%2?src.height/h:src.width/w))}));
    const list=el("ocrRows");
    for(const row of textRows)list.add(new Option(row.text));
    if(!textRows.length){el("ocrInfo").textContent="未识别到文字，请检查语言包或换用更清晰的图片。";return}
    list.hidden=false;
    list.selectedIndex=0;
    el("ocrCount").textContent=textRows.length+" 行"+(result.limited?" · 已截断":"");
    showLine();
  }catch(error){
    if(job===reading)el("ocrInfo").textContent=String(error.message||error);
  }finally{
    if(job===reading){reading=null;observationControls(running)}
  }
}
el("ocr").onclick=readText;
el("ocrRows").onchange=showLine;
el("closeOcr").onclick=()=>{clearReading();observationControls(running)};
