"use strict";
const el = id => document.getElementById(id);
const examples = [
  "点击 500 320\n输入 WinQ 羽令\n等待 500\n按键 Enter",
  "向下滚动\n等待 800\n向上滚动",
  "移动 160 300\n点击 750 640\n移动 500 500"
];
let version = 0, plan = [], timer, running = false, offset = 0;

function point(x, y) {
  placeMarker(x,y);
  el("coords").textContent = "X " + x + "　 Y " + y;
}

function reset() {
  point(500,500);
  offset = 0;
  el("grid").style.transform = "";
  el("bubble").hidden = true;
}

function controls(active) {
  running = active; observationControls(active);
  el("input").readOnly = active;
  el("stop").disabled = !active;

  document.querySelectorAll(".examples button").forEach(b => b.disabled = active);
}

function list() {
  el("steps").replaceChildren(...plan.map((s,i) => {
    const row = document.createElement("li");
    for (const [tag, value] of [["em",String(i+1).padStart(2,"0")],["b",s.title],["span",s.detail]]) {
      const cell = document.createElement(tag);
      cell.textContent = value;
      cell.title = value;
      row.append(cell);
    }
    return row;
  }));
}

function forecastText({notes,title,body}){
  const lines=notes.map(note=>note.replace(/^已保存 /,"预计保存 "));
  if(title) lines.push("未保存标题　"+title);
  if(body) lines.push("未保存正文　"+body);
  return lines.join("\n") || "预计不会保存便签";
}

el("recheck").onclick=()=>{
  if(el("recheck").disabled || el("recheck").hidden)return;
  reviewedFrame=revision;
  observationControls(running);
};

let validation=Promise.resolve();
function refresh(){
  validation=validateInput();
  return validation;
}
async function validateInput() {
  if(!el("input").value.trim())reviewedFrame=revision;
  el("preflight").hidden=true;
  blockedPlan=false;
  const token = ++version;
  const input = el("input").value;
  plan = [];
  controls(false);
  reset();
  list();
  el("error").textContent = "";
  el("status").textContent = input.trim() ? "校验中" : "等待指令";
  if (!input.trim()) return;
  try {
    const [result,prediction] = await window.__TAURI__.core.invoke("inspect_plan",{input});
    if (version !== token) return;
    plan = result;
    if(!plan.some(s=>s.point))reviewedFrame=revision;
    blockedPlan=!!prediction.Err;
    const panel=el("preflight");
    panel.hidden=false;
    panel.classList.toggle("warn",blockedPlan);
    panel.textContent=blockedPlan?"仅可预演 · "+prediction.Err:forecastText(prediction.Ok);
    list();
    controls(false);
    el("status").textContent = plan.length + " 步 · 就绪";
  } catch (error) {
    if (version !== token) return;
    el("status").textContent = "无法预演";
    el("error").textContent = typeof error === "string" ? error : "请从 WinQ 桌面应用打开";
  }
}

function play() {
  if (running || el("run").disabled || !plan.length) return;
  const token = ++version;
  controls(true);
  reset();
  list();
  function tick(i) {
    if (token !== version) return;
    const rows = el("steps").children;
    if (i) {
      rows[i-1].className = "done";
      rows[i-1].firstChild.textContent = "✓";
    }
    if (i === plan.length) {
      controls(false);
      el("status").textContent = "已完成 · " + i + " 步";
      return;
    }
    const step = plan[i];
    rows[i].className = "active";
    rows[i].scrollIntoView({block:"nearest"});
    el("status").textContent = "预演中　" + (i+1) + " / " + plan.length;
    if (step.point) point(...step.point);
    if (step.kind === "scroll") {
      offset += step.title.includes("下") ? -20 : 20;
      el("grid").style.transform = "translateY(" + offset + "px)";
    }
    el("bubble").hidden = false;
    el("bubble").textContent = step.title + "　" + step.detail;
    timer = setTimeout(() => tick(i+1),step.duration_ms);
  }
  tick(0);
}

function stop() {
  if (!running) return;
  version++;
  clearTimeout(timer);
  controls(false);
  el("status").textContent = "已停止";
  el("bubble").hidden = true;
  el("steps").querySelector(".active")?.classList.remove("active");
}

function fill(value) {
  if (running) return;
  if(!el("input").value.trim() || !value.startsWith(el("input").value))reviewedFrame=revision;
  el("input").value = value;
  return refresh();
}
el("input").oninput = refresh;
el("run").onclick = play;
el("stop").onclick = stop;
el("clear").onclick = () => {fill(""); el("input").focus()};
document.querySelectorAll("[data-i]").forEach(b => b.onclick = () => fill(examples[b.dataset.i]));
el("board").onclick = e => {
  if (running || acquiring || !el("picker").hidden) return;
  const p = boardPoint(e.clientX,e.clientY);
  if (!p) return;
  const [x,y] = p;
  fill((el("input").value.trim()+"\n点击 "+x+" "+y).trim());
  point(x,y);
};
document.addEventListener("keydown", e => {
  if (el("flows").open || el("accessPanel").open || e.isComposing || el("locator").open || el("planner").open) return;
  if (e.key === "Escape") { if (running) stop(); else cancelObservation(); }
  if (e.ctrlKey && e.key === "Enter") { e.preventDefault(); play() }
});
document.addEventListener("DOMContentLoaded",()=>{initObservation();fill(examples[0])});

el("lab").onclick=async()=>{
  if (el("lab").disabled) return;
  el("lab").disabled=true;
  el("error").textContent="";
  try {
    await window.__TAURI__.core.invoke("open_lab",{input:el("input").value});
  } catch (e) {
    el("error").textContent=String(e);
  } finally {
    observationControls(running);
  }
};
