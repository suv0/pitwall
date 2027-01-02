import assert from "node:assert/strict";
import fs from "node:fs";
const targets=await(await fetch("http://127.0.0.1:9237/json/list")).json();
const page=targets.find(t=>t.type==="page"&&t.url.includes("47810"))??targets.find(t=>t.type==="page"&&t.url==="about:blank");
const ws=new WebSocket(page.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
let seq=0;const pending=new Map(),errors=[],posts=[];
ws.onmessage=e=>{const d=JSON.parse(e.data);if(d.id){const p=pending.get(d.id);pending.delete(d.id);d.error?p.reject(d.error):p.resolve(d.result)}else if(d.method==="Runtime.exceptionThrown")errors.push(d.params.exceptionDetails.exception?.description??d.params.exceptionDetails.text);else if(d.method==="Network.requestWillBeSent"&&d.params.request.method==="POST")posts.push(d.params.request.postData)};
const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const ev=async expression=>{const e=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(e.exceptionDetails)throw Error(JSON.stringify(e.exceptionDetails));return e.result.value};
await send("Runtime.enable");await send("Page.enable");await send("Network.enable");
for(const width of [1440,390]){
  await send("Emulation.setDeviceMetricsOverride",{width,height:width===390?844:1000,deviceScaleFactor:1,mobile:width===390});
  await send("Page.navigate",{url:"http://127.0.0.1:47810/?qa="+Date.now()+"#builder/project"});await delay(2400);
  const board=await ev("({demo:S?.demo,columns:document.querySelectorAll('.project-column').length,cards:document.querySelectorAll('.project-item').length,bodyWidth:document.documentElement.scrollWidth,inner:innerWidth,visible:document.querySelector('#projectKanban')?.getBoundingClientRect().width,active:location.hash})");
  if(board.bodyWidth>board.inner+1)console.log(await ev("(()=>{const el=document.querySelector('.project-kanban');const before=document.documentElement.scrollWidth;el.style.display='none';const hidden=document.documentElement.scrollWidth;el.style.display='';return {before,hidden,wide:[...document.querySelectorAll('body *')].filter(e=>e.clientWidth>0&&e.scrollWidth>e.clientWidth+20).map(e=>[e.tagName,e.id,String(e.className),e.clientWidth,e.scrollWidth,getComputedStyle(e).overflowX]).slice(0,15)}})()"));
  assert.ok(board.columns===6&&board.cards===5&&board.visible>0&&board.bodyWidth<=board.inner+1,JSON.stringify(board));
  const shot=await send("Page.captureScreenshot",{format:"png"});fs.writeFileSync("../project-kanban-"+width+".png",Buffer.from(shot.data,"base64"));
  const result=await ev("(()=>{const card=document.querySelector('[data-project-item=demo1]');const select=card.querySelector('select');const to=card.dataset.projectFrom==='Engineering'?'Todo':'Engineering';select.value=to;select.dispatchEvent(new Event('change',{bubbles:true}));return to;})()");
  await delay(1800);const actual=await(await fetch("http://127.0.0.1:47810/api/state")).json();assert.equal(actual.projectBoard.rows.find(r=>r.item==="demo1").values.status,result);
  console.log(width,JSON.stringify(board),"verified demo move",result);
}
assert.equal(errors.length,0,JSON.stringify(errors)); console.log("POSTs",posts);ws.close();
