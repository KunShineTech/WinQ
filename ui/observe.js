"use strict";
// A still image has its own pixel grid. Only a window frame has a desktop origin.
let observed = null, revision = 0, acquiring = false, marker = [500,500];
let watchSession=null;
let reviewedFrame=0, blockedPlan=false;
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
  el("inspect").disabled=el("watch").disabled=el("capture").disabled;
  el("ocr").disabled=active || acquiring || !observed || !!reading;
  el("pinWindow").disabled=active || acquiring || !inventory;
  el("pins").querySelectorAll("button").forEach(b=>b.disabled=active || acquiring || !el("picker").hidden);
  el("askControl").disabled=active || acquiring || !inventory;
  el("refreshControl").disabled=active || acquiring || !selectedControl()?.name.trim();
  el("usePoint").disabled=active || acquiring || !selectedControl();
  el("controlQuery").disabled=el("controlRows").disabled=el("controlType").disabled=active;
  if(watchSession) el("release").textContent="停止并保留";
  el("windows").disabled=active || acquiring;
  el("run").disabled=active || acquiring || !el("picker").hidden || !plan.length;
  const stale=reviewedFrame!==revision && plan.some(s=>s.point);
  el("recheck").hidden=!stale || blockedPlan;
  el("recheck").disabled=el("run").disabled;
  el("lab").disabled=el("run").disabled || blockedPlan || stale;
  el("openFlows").disabled=el("openPlanner").disabled=active || acquiring || !el("picker").hidden;
}

function dropFrame() {
  clearReading();
  clearControls();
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
  if (watchSession) return stopWatch("已停止观察");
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
    el("notice").textContent="识别控件会同时采样并读取控件名称，仅在本地显示。Esc 取消。";
  });
}

function sampleWindow() {
  const key=el("windows").value;
  if (!key) return;
  return acquire("正在采样，按 Esc 取消…",async current=>{
    const bytes=await invokeObservation("snapshot",{key});
    if (!current()) return;
    paintWindow(bytes);
  });
}

function paintWindow(bytes) {
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength<20) throw new Error("无法识别采样数据");
    const view=new DataView(bytes);
    const [left,top,width,height,dpi]=[0,4,8,12,16].map(i=>view.getInt32(i,true));
    dimensions(width,height);
    if (bytes.byteLength!==20+width*height*4) throw new Error("采样数据不完整");
    const image=new ImageData(new Uint8ClampedArray(bytes,20),width,height);
    showStill({width,height,dpi,origin:[left,top]},ctx=>ctx.putImageData(image,0,0));
}

// Compare a sparse grid for a change hint. The entire frame is always displayed.
function signature(bytes) {
  const pixels=new Uint8Array(bytes,20);
  const stride=4*Math.max(1,Math.floor(pixels.length/4/4096));
  let h=2166136261;
  for(let i=0;i<pixels.length;i+=stride){
    h=Math.imul(h^(pixels[i]|pixels[i+1]<<8|pixels[i+2]<<16),16777619);
  }
  return h;
}

function stopWatch(reason) {
  const session=watchSession;
  if(!session) return;
  watchSession=null;
  clearTimeout(session.next);
  clearTimeout(session.limit);
  ++revision;
  acquiring=false;
  el("board").classList.remove("live");
  el("release").classList.remove("watching");
  el("source").textContent=observed?"窗口快照":"模拟画布";
  el("notice").textContent=reason+(observed?"，已保留最后一帧。":"。");
  observationControls(running);
  return invokeObservation("forget");
}

async function startWatch() {
  const key=el("windows").value;
  if(!key || acquiring || running || watchSession) return;
  const session=watchSession={count:0,started:performance.now()};
  acquiring=true;
  ++revision;
  closePicker();
  dropFrame();
  el("notice").textContent="正在观察所选窗口…";
  el("release").classList.add("watching");
  el("board").classList.add("live");
  observationControls(false);
  session.limit=setTimeout(()=>{if(session===watchSession)stopWatch("已到一分钟上限")},60000);
  async function tick() {
    if(session!==watchSession) return;
    try{
      const start=performance.now();
      const data=await invokeObservation("watch_frame",{key,first:session.count===0});
      if(session!==watchSession) return;
      paintWindow(data);
      ++revision;
      const hash=signature(data);
      const hint=session.count===0?"首帧":hash===session.hash?"抽样像素未变":"检测到变化";
      session.hash=hash;
      session.count++;
      const elapsed=Math.round(performance.now()-start);
      el("source").textContent="观察中";
      el("notice").textContent="第 "+session.count+" 帧 · "+hint+" · 采样 "+elapsed+" ms · Esc 停止并保留";
      if(session.count>=30) return stopWatch("已到 30 帧上限");
      session.next=setTimeout(tick,2000);
    } catch(e) {
      if(session===watchSession) return stopWatch(String(e.message||e));
    }
  }
  return tick();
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
  el("watch").onclick=startWatch;
  document.addEventListener("visibilitychange",()=>{if(document.hidden && watchSession) stopWatch("窗口已隐藏，观察停止")});
  window.addEventListener("pagehide",()=>{if(watchSession) stopWatch("窗口已关闭")});
  el("windows").onchange=()=>observationControls(running);
  el("release").onclick=cancelObservation;
  new ResizeObserver(()=>{placeMarker(...marker);outlineControl();showLine()}).observe(el("board"));
}
