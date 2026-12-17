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
  let ok=false;
  try {
    await settle();
    check(get("steps").children.length === 4);
    await edit("点击 10 20；点击 2000 320");
    check(get("run").disabled && get("error").textContent.includes("第 2 步"));
    await edit("等待 5000；输入 不应播放");
    get("run").click();
    check(get("input").readOnly);
    document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}));
    check(get("status").textContent === "已停止" && !get("input").readOnly);
    await edit("输入 <b>羽令</b>");
    get("run").click();
    check(get("bubble").textContent.includes("<b>羽令</b>") && !get("bubble").children.length);
    for(let i=0;i<60 && !get("stop").disabled;i++) await wait(100);
    check(get("status").textContent.includes("已完成"));
    get("clear").click();
    check(!get("steps").children.length && get("run").disabled);
    ok=true;
  } finally {
    await window.__TAURI__.core.invoke("smoke_result",{ok});
  }
})();
