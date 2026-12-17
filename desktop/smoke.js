// Run inside the hidden WebView2 window with the real Rust command.
(async () => {
  const get = id => document.getElementById(id);
  const wait = ms => new Promise(r => setTimeout(r,ms));
  const check = ok => { if (!ok) throw new Error("smoke check failed") };
  const settle = async () => {
    for (let i=0;i<80 && get("status").textContent === "校验中";i++) await wait(50);
  };
  const edit = async text => {
    get("input").value = text;
    get("input").dispatchEvent(new Event("input"));
    await settle();
  };
  let ok=false,stage=3;
  try {
    await settle();
    stage++; check(get("steps").children.length === 4);
    await edit("点击 10 20；点击 2000 320");
    stage++; check(get("run").disabled && get("error").textContent.includes("第 2 步"));
    await edit("等待 5000；输入 不应播放");
    get("run").click();
    stage++; check(get("input").readOnly);
    document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}));
    stage++; check(get("status").textContent === "已停止" && !get("input").readOnly);
    await edit("输入 <b>羽令</b>");
    get("run").click();
    stage++; check(get("bubble").textContent.includes("<b>羽令</b>") && !get("bubble").children.length);
    for(let i=0;i<60 && !get("stop").disabled;i++) await wait(100);
    stage++; check(get("status").textContent.includes("已完成"));
    get("clear").click();
    stage++; check(!get("steps").children.length && get("run").disabled);
    // Exercise actual decoding, aspect-fit hit testing, invokeObservation and a disposable native window.
    const canvas=document.createElement("canvas");
    canvas.width=80; canvas.height=160;
    canvas.getContext("2d").fillRect(0,0,80,160);
    const png=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
    await importStill(png);
    stage++; check(get("frame").width===80 && !get("frame").hidden);
    const r=get("frame").getBoundingClientRect();
    stage++; check(r.width>0 && Math.abs(r.height/r.width-2)<0.02);
    stage++; check(boardPoint(r.left-1,r.top)===null);
    get("board").dispatchEvent(new MouseEvent("click",{clientX:Math.round(r.left+r.width/2),clientY:Math.round(r.top+r.height/2)}));
    await settle();
    stage++; check(get("steps").children.length===1 && get("mapping").textContent.includes("离线"));
    stage++; check(pixelAt({width:1920,height:1080,origin:[-1920,80]},1000,1000).desktop.join(",")==="-1,1159");
    await importStill(new Blob(["invalid"],{type:"image/png"}));
    stage++; check(get("frame").hidden && get("notice").textContent.includes("失败"));
    await chooseWindow();
    stage++; check(get("capture").disabled && get("windows").options.length===2);
    get("windows").selectedIndex=1;
    get("windows").dispatchEvent(new Event("change"));
    const key=get("windows").value;
    stage++; check(!get("capture").disabled);
    await sampleWindow();
    stage++; check(get("frame").width===96 && get("frame").height===64);
    stage++; check(get("mapping").textContent.includes("桌面"));
    const reused=await invokeObservation("snapshot",{key}).then(()=>true,()=>false);
    stage++; check(!reused);
    await cancelObservation();
    stage++; check(get("frame").hidden && get("frame").width===0);
    await chooseWindow();
    get("windows").selectedIndex=1;
    const pending=sampleWindow();
    await cancelObservation();
    await pending;
    stage++; check(get("frame").hidden && get("picker").hidden);
    await invokeObservation("open_lab",{input:"点击 500 320；输入 WinQ；等待 500；按键 Enter"});
    ok=true;
  } finally {
    if (!ok) await window.__TAURI__.core.invoke("smoke_result",{ok,stage,diagnostic:[typeof initObservation,typeof fill,get("status").textContent,get("error").textContent,get("notice").textContent].join(" / ")});
  }
})();
