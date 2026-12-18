// Hidden window. Test local controls separately without granting a user approval.
(async()=>{
  let stage=23,ok=false,diagnostic="";
  function check(value) {stage++;if(!value) throw Error("lab check "+stage)}
  try {
    await labReady;
    if(await callLab("task_voice",{id:Date.now()+10})!=="暂停任务")throw Error("task voice fixture");
    check(current?.total===4 && current.step.kind==="click");
    by("allow").click();
    await pause(40);
    check(!busy && by("history").children.length===0 && by("dot").hidden);
    if(await callLab("access",{allow:[true,true,true,true,true,true],clear:true}).then(()=>true,()=>false))throw Error("unexpected permission change");
    check(await callLab("sources").then(()=>false,()=>true));
    check(await callLab("open_lab",{input:"输入 hi"}).then(()=>false,()=>true));
    const actions=await callLab("preview",{input:"点击 200 100；输入 <b>羽令</b>；按键 Ctrl+C；按键 Tab；按键 Ctrl+V；按键 Enter；向下滚动；向上滚动"});
    check(applyLocal(actions[0]) && field==="title" && readResult().dot.join(",")==="200,100");
    check(!applyLocal(actions[0]));
    check(applyLocal(actions[1]) && by("title").value==="<b>羽令</b>");
    check(applyLocal(actions[2]) && applyLocal(actions[3]) && applyLocal(actions[4]));
    check(by("body").value===by("title").value);
    check(applyLocal(actions[5]) && !by("notes").firstChild.children.length && saved===1 && readResult().saved[0]==="已保存 1　<b>羽令</b> · <b>羽令</b>");
    check(applyLocal(actions[6]) && applyLocal(actions[7]));
    check(!applyLocal(actions[7]));
    check(await callLab("lab_approve",{id:current.id,index:0}).then(()=>false,()=>true));
    by("pad").dispatchEvent(new Event("pointerdown",{bubbles:true}));
    check(ended && by("allow").disabled && by("message").textContent.includes("接管"));
    ok=true;
  } catch(error) {diagnostic=String(error)+" / "+by("message").textContent+" / "+JSON.stringify(current)}
  finally {await window.__TAURI__.core.invoke("smoke_result",{ok,stage,diagnostic})}
})();
