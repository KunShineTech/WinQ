const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const source = file=>fs.readFileSync(path.join(__dirname,"../ui",file),"utf8");

// Deferred mock IPC: the old operation can still complete after the user cancels.
function page() {
  const items=new Map(), events={}, messages=[];
  function el(id){
    if(!items.has(id)) items.set(id,{value:"",open:true,hidden:true,style:{},textContent:"",
      replaceChildren(){},setAttribute(){},querySelectorAll(){return []},focus(){},close(){this.open=false},
      classList:{toggle(){},add(){},remove(){}},getBoundingClientRect(){return {left:0,top:0,width:100,height:100}}});
    return items.get(id);
  }
  function invoke(name,args) {
    let send;
    const response=new Promise(resolve=>{send=resolve});
    messages.push({name,args,send});
    if(name.startsWith("cancel") || name==="forget")send();
    return response;
  }
  const context=vm.createContext({el,TextDecoder,TextEncoder,window:{__TAURI__:{core:{invoke}},addEventListener:(key,fn)=>events[key]=fn},
    running:false,plan:[],performance:{now:()=>0},clearTimeout(){},setTimeout(){},document:{}});
  const run=code=>vm.runInContext(code,context);
  run(source("observe.js"));run(source("controls.js"));run(source("ocr.js"));run(source("region.js"));run(source("planner.js"));run(source("workflows.js"));
  el("goal").value="原目标";
  el("provider").value="openai";
  return {el,run,messages,events};
}
test("voice invalidates a live request and ignores a late model answer",async()=>{
  const p=page();
  const planning=p.run("generatePlan()");
  const voice=p.run("speakGoal()");
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(p.messages.map(m=>m.name),["propose","cancel_plan","dictate"]);
  assert.equal(p.messages[1].args.id,p.messages[0].args.request.id);
  p.messages[2].send("新目标");await voice;
  p.messages[0].send({id:1,frame:0,steps:["输入 旧任务"]});await planning;
  assert.equal(p.el("goal").value,"新目标");
  assert.equal(p.run("candidate"),null);
  assert.equal(p.el("adopt").disabled,true);
});
test("blur cancels voice and discards a late transcript",async()=>{
  const p=page();const result=p.run("speakGoal()");
  await p.events.blur();
  p.messages[0].send("不得覆盖");await result;
  assert.equal(p.el("goal").value,"原目标");
  assert.equal(p.messages[1].name,"cancel_voice");
});
test("voice always revokes image consent and cannot submit automatically",async()=>{
  const p=page();p.el("attach").checked=true;
  const result=p.run("speakGoal()");
  p.messages[0].send("按键 Enter");await result;
  assert.equal(p.el("attach").checked,false);
  assert.equal(p.messages.length,1);
});
test("late frame after stop cannot repaint or reschedule",async()=>{
  const p=page();p.el("windows").value="1-0";
  const job=p.run("startWatch()");
  await p.run('stopWatch("测试")');p.messages[0].send(null);await job;
  assert.equal(p.run("watchSession"),null);
  assert.equal(p.run("observed"),null);
  assert.equal(p.el("notice").textContent,"测试。");
});
test("frame signature distinguishes sample changes",()=>{
  const p=page();
  assert.equal(p.run("const f=new ArrayBuffer(36); const h=signature(f); h===signature(f)"),true);
  assert.equal(p.run("new Uint8Array(f)[24]=255; h!==signature(f)"),true);
});

test("changed frame invalidates a prepared JPEG before network use",async()=>{
  const p=page();
  p.el("attach").checked=true;
  p.run('observed={}; attachment={frame:revision,data:"jpeg"}; revision++');
  await p.run("generatePlan()");
  assert.equal(p.messages.length,0);
  assert.equal(p.run("attachment"),null);
  assert.match(p.el("feedback").textContent,/失效/);
});

test("the prepared JPEG is used for exactly one request",async()=>{
  const p=page();
  p.el("attach").checked=true;
  p.run('observed={}; attachment={frame:revision,data:"jpeg"}');
  const job=p.run("generatePlan()");
  assert.equal(p.messages[0].args.request.image,"jpeg");
  assert.equal(p.el("attachment").hidden,true);
  assert.equal(p.run("attachment"),null);
  p.messages[0].send({id:0});await job;
  const next=p.run("generatePlan()");
  assert.equal(p.messages[1].args.request.image,null);
  p.messages[1].send({id:0});await next;
});

test("odd-size half crops partition all source pixels without overlap",()=>{
  const p=page();
  assert.equal(p.run('presetRegion(101,99,"left").w'),51);
  assert.equal(p.run('presetRegion(101,99,"right").x'),51);
  assert.equal(p.run('presetRegion(101,99,"right").w'),50);
  assert.equal(p.run('presetRegion(101,99,"top").h+presetRegion(101,99,"bottom").h'),99);
});
test("reverse drag clips to bounds and rejects an empty selection",()=>{
  const p=page();
  assert.equal(p.run('JSON.stringify(regionOf(400,200,[1.2,.75],[.25,-1]))'),'{"x":100,"y":0,"w":300,"h":150}');
  assert.throws(()=>p.run("regionOf(40,20,[.1,.1],[.1,.9])"),/选区为空/);
});
test("CSS scaling and negative desktop origins do not rescale source pixels",()=>{
  const p=page();
  for(const zoom of [1,1.25,1.5,2]){
    const rect={left:15,top:32,width:640/zoom,height:360/zoom};
    p.el("selector").getBoundingClientRect=()=>rect;
    const result=p.run("regionOf(1920,1080,[0,0],relativePoint({clientX:"+(15+rect.width/2)+",clientY:"+(32+rect.height/2)+"}))");
    assert.equal(result.w,960);assert.equal(result.h,540);
    assert.equal(p.run("pixelAt({origin:[-1920,-1080],width:1920,height:1080,dpi:"+zoom*96+"},1000,1000).desktop.join()"),"-1,-1");
  }
});
test("losing capture clears consent instead of attaching the full frame",()=>{
  const p=page();
  p.el("attach").checked=true;
  p.run("attachment={data:'old'};drag={id:42};selector.onlostpointercapture({pointerId:42})");
  assert.equal(p.run("attachment"),null);
  assert.equal(p.el("attach").checked,false);
  assert.equal(p.messages.length,0);
});

test("semantic search combines words with exact control type",()=>{
  const p=page();
  p.run('const button={name:"WinQ 确认",kind:50000}');
  assert.equal(p.run('matchesControl(button,"确认 winq 按钮","50000")'),true);
  assert.equal(p.run('matchesControl(button,"确认","50004")'),false);
  assert.equal(p.run('matchesControl(button,"确认 取消","")'),false);
});
test("control centers map to inclusive image endpoints",()=>{
  const p=page();
  assert.equal(p.run('controlCenter([79,159,1,1],{width:80,height:160}).join()'),"1000,1000");
  assert.equal(p.run('controlCenter([0,0,80,160],{width:80,height:160}).join()'),"500,500");
  assert.equal(p.run('controlCenter([0,0,1,1],{width:1,height:1}).join()'),"0,0");
});
test("a stale control snapshot cannot append a command",()=>{
  const p=page();
  p.run('observed={};inventory={frame:revision,rows:[]};revision++');
  p.el("usePoint").onclick();
  assert.equal(p.el("input").value,"");
  assert.equal(p.messages.length,0);
});

test("invalid or truncated control data cannot produce a highlight",()=>{
  const p=page();
  p.run(`function sample(rect){
    const json=new TextEncoder().encode(JSON.stringify({limited:false,rows:[{kind:50000,enabled:true,name:"ok",depth:1,rect}]}));
    const bytes=new Uint8Array(20+4*4*4+json.length);
    const header=new DataView(bytes.buffer);
    header.setInt32(8,4,true);header.setInt32(12,4,true);bytes.set(json,84);
    return bytes.buffer;
  }`);
  assert.equal(p.run("decodeControls(sample([0,0,4,4])).frame.byteLength"),84);
  assert.throws(()=>p.run("decodeControls(sample([1,1,4,4]))"),/超出画面/);
  assert.throws(()=>p.run("decodeControls(sample([0,0,4,4]).slice(0,84))"),/长度异常/);
});
test("cancelling inspection suppresses the late frame and control list",async()=>{
  const p=page();p.el("windows").value="9-0";
  const pending=p.run("inspectWindow()");
  await p.run("cancelObservation()");
  p.messages[0].send(null);await pending;
  assert.equal(p.run("inventory"),null);
  assert.equal(p.el("controlPanel").hidden,true);
  assert.equal(p.el("notice").textContent,"已清除画面，指令仍保留。");
});

function lookupPage(){
  const p=page();
  p.el("locator").showModal=function(){this.open=true};
  p.run(`observed={width:80,height:60};
    const row={name:"保存",kind:50000,depth:1,enabled:true,rect:[1,2,10,10]};
    inventory={rows:[{...row,name:"窗口",depth:0},row,{...row,name:"",depth:1},{...row,name:"取消",enabled:false}],frame:revision};
    function point(){}`);
  const list=p.el("controlRows");
  Object.defineProperty(list,"value",{get(){return String(this.selectedIndex)},set(n){this.selectedIndex=Number(n)}});
  return p;
}
async function requestLookup(p){
  const opening=p.run("openLookup()");
  assert.equal(p.messages.length,1);
  p.messages[0].send({model:"sample",endpoint:"http://127.0.0.1:8080"});
  await opening;
  p.el("intent").value="保留更改";
  return p.run("sendLookup()");
}
test("lookup sends only reviewed names and roles and never appends input",async()=>{
  const p=lookupPage(), job=requestLookup(p);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(p.messages[1].name,"locate_control");
  assert.equal(JSON.stringify(p.messages[1].args.request.entries),'[{"name":"保存","role":"按钮"}]');
  p.messages[1].send(1);await job;
  assert.equal(p.el("controlRows").value,"1");
  assert.equal(p.el("input").value,"");
  assert.equal(p.el("candidateList").textContent,"");
});
test("canceled lookup ignores late matches",async()=>{
  const p=lookupPage(),job=requestLookup(p);
  await new Promise(resolve=>setImmediate(resolve));
  p.run("closeLookup()");
  p.messages[1].send(1);await job;
  assert.equal(p.messages[2].name,"cancel_plan");
  assert.equal(p.el("controlRows").selectedIndex,-1);
});
test("a duplicate name cannot be silently selected",async()=>{
  const p=lookupPage();
  p.run("inventory.rows.push({...row})");
  const job=requestLookup(p);
  await new Promise(resolve=>setImmediate(resolve));
  p.messages[1].send(1);await job;
  assert.equal(p.el("controlRows").selectedIndex,-1);
  assert.equal(p.el("usePoint").disabled,true);
});
test("re-identification uses the new rectangle and rejects partial or changed snapshots",()=>{
  const p=lookupPage();
  p.run("inventory.rows[1]={...row,rect:[20,30,10,10]}; restoreControl({row,unique:true})");
  assert.match(p.el("controlInfo").textContent,/20, 30/);
  for(const change of ["inventory.limited=true","inventory.limited=false;inventory.rows[1].depth++","inventory.rows=[]"]){
    p.run(change+";restoreControl({row,unique:true})");
    assert.equal(p.el("controlRows").selectedIndex,-1);
    assert.equal(p.el("usePoint").disabled,true);
  }
});

test("window geometry reports signed movement and DPI independently",()=>{
 const p=page();
 const info=p.run("geometryChange({origin:[0,100],width:400,height:200,dpi:96},{origin:[-1600,30],width:600,height:300,dpi:144},4,6)");
 assert.match(info,/-1600, -70/);
 assert.match(info,/96 → 144/);
 assert.match(info,/4 → 6/);
});

test("OCR cross-check needs matching name, geometry and uniqueness",()=>{
  const p=page();
  p.run('const line={text:"保 存",rect:[8,4,10,6]},btn={name:"保存",depth:1,enabled:true,rect:[2,1,40,30]}');
  assert.equal(p.run('controlForLine(line,[btn])===btn'),true);
  assert.equal(p.run('controlForLine(line,[btn,btn])'),null);
  assert.equal(p.run('controlForLine(line,[{...btn,rect:[100,80,40,30]}])'),null);
  assert.equal(p.run('controlForLine(line,[{...btn,name:"关闭"}])'),null);
});

test("goal followups are editable, undoable and clear image consent",()=>{
 const p=page();p.el("attach").checked=true;
 p.el("followup").value="正文改为周五";
 p.el("mergeGoal").onclick();
 assert.match(p.el("goal").value,/正文改为周五/);
 assert.equal(p.el("attach").checked,false);
 assert.equal(p.messages.length,0);
 p.el("undoGoal").onclick();
 assert.equal(p.el("goal").value,"原目标");
});
test("workflow parameters cannot introduce a second command",()=>{
  const {run,el}=page();
  for(const v of ["","a；按键 Enter","a;b","a\n等待 50","{x}"]){
    el("flowValue").value=v;
    assert.throws(()=>run('expandFlow("输入 {{文本}}",el("flowValue").value)'));
  }
  assert.throws(()=>run('expandFlow("点击 {{文本}}","500 320")'));
  assert.equal(run('expandFlow("输入 {{文本}}","$&")'),"输入 $&");
});
test("an edited workflow rejects late preview results",async()=>{
  const {run,el,messages}=page();
  el("flowSource").value="向下滚动";
  const pending=run('el("previewFlow").onclick()');
  el("flowValue").oninput();
  messages[0].send([[{}],{Ok:{notes:[]}}]);
  await pending;
  assert.equal(el("loadFlow").disabled,true);
  assert.equal(el("flowResult").textContent,"");
});
