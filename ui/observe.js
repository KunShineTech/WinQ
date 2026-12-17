"use strict";
// A still image has its own pixel grid. Only a window frame has a desktop origin.
let observed = null, revision = 0, acquiring = false, marker = [500,500];
const invokeObservation = (name,args) => window.__TAURI__.core.invoke(name,args);
const idleHint = "点击画布添加坐标，范围 0–1000。仅预演。";

function boardPoint(cx,cy) {
  const box = el(observed ? "frame" : "board").getBoundingClientRect();
  if (!box.width || !box.height || cx<box.left || cy<box.top || cx>box.right || cy>box.bottom) return null;
  return [Math.round(1000*(cx-box.left)/box.width),Math.round(1000*(cy-box.top)/box.height)];
}

function pixelAt(meta,x,y) {
  const px = Math.round(x*(meta.width-1)/1000);
  const py = Math.round(y*(meta.height-1)/1000);
  return {px,py,desktop:meta.origin ? [meta.origin[0]+px,meta.origin[1]+py] : null};
}

function placeMarker(x,y) {
  marker=[x,y];
  const board=el("board"), outer=board.getBoundingClientRect();
  const rect=observed ? el("frame").getBoundingClientRect() : outer;
  el("pointer").style.left=(rect.left-outer.left-board.clientLeft+x*rect.width/1000)+"px";
  el("pointer").style.top=(rect.top-outer.top-board.clientTop+y*rect.height/1000)+"px";
  el("pointer").style.transform = "translate(-2px,-2px) scale("+(x>930?-1:1)+","+(y>880?-1:1)+")";
  if (!observed) { el("mapping").textContent=idleHint; return }
  const {px,py,desktop}=pixelAt(observed,x,y);
  el("mapping").textContent="图像像素 ("+px+", "+py+")"+(desktop ? "　采样时桌面 ("+desktop.join(", ")+")" : "　离线图片无桌面坐标");
}

function observationControls(active) {
  el("choose").disabled=el("import").disabled=active || acquiring;
  el("release").disabled=active || (!observed && !acquiring && el("picker").hidden);
  el("release").textContent=acquiring || !el("picker").hidden ? "取消采样" : "移除画面";
  el("capture").disabled=active || acquiring || !el("windows").value;
  el("windows").disabled=active || acquiring;
  el("run").disabled=active || acquiring || !el("picker").hidden || !plan.length;
  el("lab").disabled=el("run").disabled;
  el("openPlanner").disabled=active || acquiring || !el("picker").hidden;
}

function dropFrame() {
  observed=null;
  const canvas=el("frame");
  canvas.hidden=true;
  canvas.width=canvas.height=0;
  el("grid").hidden=false;
  el("source").textContent="模拟画布";
  el("bubble").hidden=true;
  placeMarker(...marker);
}

function closePicker() {
  el("picker").hidden=true;
  el("windows").replaceChildren();
}

function cancelObservation() {
  if (running) return;
  ++revision;
  acquiring=false;
  closePicker();
  dropFrame();
  el("notice").textContent="已清除画面，指令仍保留。";
  observationControls(false);
  return invokeObservation("forget");
}

function dimensions(width,height) {
  if (width<1 || height<1 || width>8192 || height>8192 || width*height>16000000) {
    throw new Error("图像单边不能超过 8192 像素，总像素不能超过 1600 万");
  }
}

function showStill(meta,paint) {
  const canvas=el("frame");
  canvas.width=meta.width;
  canvas.height=meta.height;
  paint(canvas.getContext("2d"));
  observed=meta;
  canvas.hidden=false;
  el("grid").hidden=true;
  el("source").textContent=meta.origin ? "窗口快照" : "离线图片";
  el("notice").textContent=meta.width+" × "+meta.height+" px"+(meta.dpi ? "　窗口 DPI "+meta.dpi : "")+"　·　静态画面，点击添加位置";
  placeMarker(...marker);
}

async function acquire(message,work) {
  if (running || acquiring) return;
  const token=++revision;
  acquiring=true;
  closePicker();
  dropFrame();
  el("notice").textContent=message;
  observationControls(false);
  try {
    await work(()=>token===revision);
  } catch(error) {
    if (token===revision) {
      dropFrame();
      el("notice").textContent=typeof error==="string" ? error : error.message;
    }
  } finally {
    if (token===revision) {
      acquiring=false;
      observationControls(running);
    }
  }
}

function importStill(file) {
  return acquire("正在本机解码图片…",async current=>{
    await invokeObservation("forget");
    if (!current()) return;
    if (!["image/png","image/jpeg","image/webp"].includes(file.type) || file.size>16*1024*1024) {
      throw new Error("请选择 16 MiB 以内的 PNG、JPEG 或 WebP 图片");
    }
    const image=await createImageBitmap(file).catch(()=>{throw new Error("图片解码失败，请更换文件")});
    try {
      if (!current()) return;
      dimensions(image.width,image.height);
      showStill({width:image.width,height:image.height},ctx=>ctx.drawImage(image,0,0));
    } finally {image.close()}
  });
}

function chooseWindow() {
  return acquire("正在读取窗口列表…",async current=>{
    const rows=await invokeObservation("sources");
    if (!current()) return;
    if (!rows.length) throw new Error("没有可采样的窗口，请先还原目标窗口");
    const menu=el("windows");
    menu.add(new Option("请选择目标窗口",""));
    for (const [key,title] of rows) menu.add(new Option(title,key));
    el("picker").hidden=false;
    el("notice").textContent="只读取所选窗口的一帧，包括标题栏。按 Esc 取消。";
  });
}

function sampleWindow() {
  const key=el("windows").value;
  if (!key) return;
  return acquire("正在采样，按 Esc 取消…",async current=>{
    const bytes=await invokeObservation("snapshot",{key});
    if (!current()) return;
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength<20) throw new Error("无法识别采样数据");
    const view=new DataView(bytes);
    const [left,top,width,height,dpi]=[0,4,8,12,16].map(i=>view.getInt32(i,true));
    dimensions(width,height);
    if (bytes.byteLength!==20+width*height*4) throw new Error("采样数据不完整");
    const image=new ImageData(new Uint8ClampedArray(bytes,20),width,height);
    showStill({width,height,dpi,origin:[left,top]},ctx=>ctx.putImageData(image,0,0));
  });
}

function initObservation() {
  el("import").onclick=()=>el("file").click();
  el("file").onchange=e=>{
    const file=e.target.files[0];
    e.target.value="";
    if (file) importStill(file);
  };
  el("choose").onclick=chooseWindow;
  el("capture").onclick=sampleWindow;
  el("windows").onchange=()=>observationControls(running);
  el("release").onclick=cancelObservation;
  new ResizeObserver(()=>placeMarker(...marker)).observe(el("board"));
}
