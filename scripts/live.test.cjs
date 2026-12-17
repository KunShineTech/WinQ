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
  const context=vm.createContext({el,window:{__TAURI__:{core:{invoke}},addEventListener:(key,fn)=>events[key]=fn},
    running:false,plan:[],performance:{now:()=>0},clearTimeout(){},setTimeout(){},document:{}});
  const run=code=>vm.runInContext(code,context);
  run(source("observe.js"));run(source("planner.js"));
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
