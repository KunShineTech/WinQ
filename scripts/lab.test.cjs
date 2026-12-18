// Isolated playback tests. No WebView, native input, real IPC or time delays.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const code = fs.readFileSync(require("node:path").join(__dirname,"../ui/lab.js"),"utf8");
const text = {kind:"text",title:"输入",detail:"羽令"};
const save = {kind:"key",title:"按键",detail:"Enter"};
const wait = {kind:"wait",title:"等待",detail:"500 ms",duration_ms:500};
function page(steps) {
  const elements=new Map(), calls=[], events={}, timers=[];
  const item=()=>({value:"",hidden:true,scrollTop:0,style:{},classList:{toggle(){}},parentElement:{classList:{toggle(){}}},
    addEventListener(){}, children:[],prepend(row){this.children.unshift(row)},append(row){this.children.push(row)}});
  const get=id=>{if(!elements.has(id))elements.set(id,item());return elements.get(id)};
  const view=i=>i<steps.length?{id:1,index:i,total:steps.length,remaining_ms:120000,step:steps[i],remaining:steps.slice(i),changes_left:2}:null;
  const invoke=async(name,args)=>{
    calls.push(name);
    if(name==="task_voice")return calls.filter(n=>n==="task_voice").length===1?"暂停任务":"恢复任务";
    if(name==="lab_review")return view(0);
    if(name==="lab_revise")return {...view(args.index),step:save};
    if(name==="lab_pause")return args.paused?null:view(args.index);
    if(name==="lab_approve")return steps[args.index];
    if(name==="lab_confirm"){
      if(!args.actual)throw Error("未确认");
      return view(args.index+1);
    }
  };
  const context=vm.createContext({
    window:{__TAURI__:{core:{invoke}},addEventListener:(key,fn)=>{events[key]=fn}},
    document:{hasFocus:()=>true,hidden:false,getElementById:get,querySelector:get,
      createElement:item,addEventListener:(key,fn)=>{events[key]=fn}},
    requestAnimationFrame:fn=>fn(),performance:{now:()=>10},setInterval:()=>1,clearInterval(){},
    setTimeout:(fn,ms)=>{if(ms===400)fn();else timers.push(fn)}
  });
  vm.runInContext(code,context);
  return {get,calls,events,timers,ready:vm.runInContext("labReady",context),
    click:()=>get("allow").onclick({isTrusted:true,detail:1})};
}
test("approval advances by exactly one step",async()=>{
  const p=page([text,save]);await p.ready;
  await p.click();
  assert.equal(p.get("title").value,"羽令");
  assert.equal(p.get("history").children.length,1);
  await p.click();
  assert.equal(p.get("notes").children[0].textContent,"已保存 1　羽令");
  assert.equal(p.get("count").textContent,"已完成");
});
test("reject before approval",async()=>{
  const p=page([text]);await p.ready;p.get("deny").onclick();await p.click();
  assert.deepEqual(p.calls,["lab_review","lab_stop"]);
});
test("blur while waiting suppresses confirmation and all later input",async()=>{
  const p=page([wait,text]);await p.ready;const pending=p.click();
  await new Promise(resolve=>setImmediate(resolve));p.events.blur();
  p.timers.shift()();await pending;await p.click();
  assert.deepEqual(p.calls,["lab_review","lab_approve","lab_stop"]);
  assert.equal(p.get("title").value,"");
});
test("empty note cannot trigger repeat or the next action",async()=>{
  const p=page([save,text]);await p.ready;await p.click();await p.click();
  assert.equal(p.get("count").textContent,"已停止");
  assert.equal(p.calls.filter(c=>c==="lab_approve").length,1);
});

test("pause and resume require a new approval without repeating confirmed text",async()=>{
  const p=page([text,save]);await p.ready;await p.click();
  const toggle=()=>p.get("suspend").onclick({isTrusted:true,detail:1});
  await toggle();await p.click();
  assert.equal(p.get("allow").disabled,true);
  await toggle();assert.equal(p.get("history").children.length,1);
  await p.click();assert.equal(p.get("notes").children[0].textContent,"已保存 1　羽令");
  assert.equal(p.get("progress").value,2);
});

test("revising the tail returns to review without replaying or saving",async()=>{
  const p=page([text,wait]);await p.ready;await p.click();
  await p.get("suspend").onclick({isTrusted:true});
  assert.equal(p.get("beforePlan").textContent,"等待 500");
  p.get("afterPlan").value="按键 Enter";
  await p.get("replaceTail").onclick({isTrusted:true});
  assert.equal(p.get("detail").textContent,"Enter");
  assert.equal(p.get("title").value,"羽令");
  assert.equal(p.calls.filter(c=>c==="lab_approve").length,1);
});

test("voice pause and resume never count as approval",async()=>{
  const p=page([text,save]);await p.ready;
  const voice=()=>p.get("voiceTask").onclick({isTrusted:true,detail:1});
  await voice();assert.equal(p.get("allow").disabled,true);
  await voice();assert.equal(p.get("allow").disabled,false);
  assert.equal(p.calls.includes("lab_approve"),false);
  assert.equal(p.get("title").value,"");
});
