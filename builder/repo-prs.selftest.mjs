import assert from "node:assert/strict";
import {decide,newWords,samePatch,pass,finish} from "./repo-prs.mjs";
const T=Date.parse("2026-01-02T12:00:00Z"),ago=h=>new Date(T-h*3600000).toISOString();
const H="a".repeat(40),OLD="b".repeat(40);
const base={n:1,title:"Fix menu",head:H,base:"main",draft:false,fork:false,labels:[],mergeable:"MERGEABLE",state:"CLEAN",requested:[],
  threads:[],comments:[],reviews:[{by:"ann",state:"APPROVED",at:ago(1),commit:H,body:""}],checks:[{name:"ci",state:"SUCCESS"}],rules:{approvals:1,lastPush:false}};
const o={me:"me",base:"main",now:T},go=(p={},s={},x={})=>decide({...base,...p},s,{...o,...x});
assert.equal(go().do,"merge");
for(const [p,re] of [[{draft:true},/Draft/],[{fork:true},/fork/],[{base:"dev"},/not main/],[{labels:["Blocked"]},/Label/],[{partial:true},/Too long/],[{mergeable:"UNKNOWN"},/working out/],
  [{reviews:[]},/1 more approval/],[{checks:[]},/no check/],[{checks:[{state:"PENDING"}]},/running/],[{state:"BLOCKED"},/still blocks/],
  [{reviews:[{...base.reviews[0],commit:OLD}]},/fresh approval/],[{rules:{approvals:3}},/2 more approvals/],
  [{reviews:[{...base.reviews[0],by:"me"}]},/1 more approval/],
  [{comments:[{by:"me",at:ago(0.2),body:"please hold this until Monday"}]},/hold/]]){
  const d=go(p);assert.equal(d.do,"wait",JSON.stringify(p));assert.match(d.why,re);
}
// A repository a person merges is never merged here, whatever its state.
const person=go({}, {}, {merge:"person",mergeBy:"cto"});
assert.equal(person.do,"wait");assert.equal(person.ready,true);assert.match(person.why,/cto merges/);
// Behind is not a reason to push; a conflict is, within its limits.
assert.equal(go({state:"BEHIND"}).do,"wait");
const C={mergeable:"CONFLICTING",state:"DIRTY"};
assert.equal(go(C).do,"update");
assert.equal(go(C,{updates:[ago(0.5)]}).do,"wait");
assert.equal(go(C,{updates:[ago(9),ago(6),ago(3)]}).do,"wait");
assert.equal(go(C,{updates:[ago(40),ago(30),ago(26)]}).do,"update");
assert.equal(go(C,{hard:H}).do,"fix");
// Our own base update does not void an approval, unless the repository asks for one on the last push.
const older={reviews:[{...base.reviews[0],commit:OLD}]},carried={carried:{to:H,from:[OLD]}};
assert.equal(go(older,carried).do,"merge");
const last=go({...older,rules:{approvals:1,lastPush:true}},carried);
assert.equal(last.do,"wait");assert.deepEqual(last.request,["ann"]);
assert.deepEqual(go({...older,requested:["bob"],rules:{approvals:1,lastPush:true}},carried).request,[]);
// Review points: one fix per new word, then it waits for the person.
const asks={by:"bob",state:"CHANGES_REQUESTED",at:ago(2),commit:H,body:"Please rename it"};
const f=go({reviews:[asks]});assert.equal(f.do,"fix");
assert.equal(go({reviews:[asks]},{tried:{[f.key]:1}}).do,"wait");
assert.equal(go({reviews:[asks]},{tried:{[f.key]:1},retry:f.key}).do,"fix");
assert.equal(go({reviews:[asks]},{tried:{[f.key]:2},retry:f.key}).do,"wait");
assert.equal(go({reviews:[asks]},{fixes:[ago(1),ago(2),ago(3)]}).do,"wait");
const answered=go({reviews:[asks],comments:[{by:"me",at:ago(1),body:"Done"}]});
assert.equal(answered.do,"wait");assert.deepEqual(answered.request,["bob"]);
assert.equal(go({threads:[{resolved:false,comments:[{by:"bob",at:ago(1),body:"why?"}]}]}).do,"fix");
assert.equal(go({checks:[{state:"FAILURE"}]}).do,"fix");
const opts={...o,bots:["robo"]};
assert.equal(newWords({...base,comments:[{by:"robo",at:ago(0),body:"x"},{by:"ci[bot]",at:ago(0),body:"x"}]},opts).length,0);
assert.equal(newWords({...base,reviews:[{...base.reviews[0],body:"Looks right to me."}]},opts).length,0);
assert.equal(newWords({...base,reviews:[{...base.reviews[0],body:"Approved, one nit: rename it"}]},opts).length,1);
// Money first goes to the owner: its points are never fixed here, its conflict still is.
const money={askFirst:["Billing"]},paid={labels:["Billing Module"]};
assert.equal(go({...paid,reviews:[asks]},{},money).do,"ask");
assert.equal(go({...paid,...C,reviews:[asks]},{},money).do,"update");
assert.equal(go({labels:["Feed"],reviews:[asks]},{},{askFirst:["fee"]}).do,"fix");
assert.equal(go({title:"New fees",reviews:[asks]},{},{askFirst:["fee"]}).do,"ask");
const only=go({...paid,...C,reviews:[asks]},{hard:H},money);assert.equal(only.do,"fix");assert.equal(only.mergeOnly,true);

const d=(f,...l)=>`diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1 +1 @@\n ctx\n${l.join("\n")}\n`;
assert(samePatch(d("x","-a","+b"),d("x","-a","+b").replace("@@ -1 +1 @@","@@ -90 +90 @@")));
assert(!samePatch(d("x","-a","+b","+author"),d("x","-a","+b")));
assert(!samePatch(d("x","+b","+b"),d("x","+b")));
assert(!samePatch(d("x","+b"),d("y","+b")));
assert(samePatch(d("I","+1")+d("x","+b"),d("I","+2")+d("x","+b"),["I"]));
assert(!samePatch(d("x","+++ note"),d("x","+b")));

async function run(pr,over={},st={},mode="follow",extra={}){
  const log=[],io={me:"me",policy:async()=>({base:"main"}),list:async()=>[pr],read:async()=>pr,allowed:()=>true,holder:()=>null,
    claim:()=>{log.push("claim");return true},release:()=>log.push("release"),request:async(r,p,w)=>log.push("request "+w),tell:()=>log.push("tell"),
    update:async()=>{log.push("update");return {pushed:OLD}},merge:async()=>{log.push("merge");return {merged:"abc"}},fix:async()=>{log.push("fix");return {pid:1}},...over};
  const report=await pass({rows:[{repo:"org/any",mode}],state:st,io,now:()=>T,...extra});
  return {log,st,report};
}
let r=await run(base);assert.deepEqual(r.log,["claim","merge","release"]);
for(const mode of ["monitor","draft"])assert.deepEqual((await run(base,{},{},mode)).log,[]);
assert.deepEqual((await run(base,{},{},"build")).log,["claim","merge","release"]);
for(const pr of [base,{...base,...C},{...base,reviews:[asks]}]){
  assert.deepEqual((await run(pr,{},{},"follow",{preview:true})).log,[]);
  assert.deepEqual((await run(pr,{allowed:()=>false})).log,[]);
  assert.deepEqual((await run(pr,{holder:()=>"session"})).log,[]);
  assert.deepEqual((await run(pr,{claim:()=>false})).log,[]);
  assert.deepEqual((await run(pr,{read:async()=>({...pr,head:OLD})})).log,["claim","release"]);
}
assert.deepEqual((await run(base,{read:async()=>({...base,draft:true})})).log,["claim","release"]);
r=await run({...base,...C});assert.deepEqual(r.log,["claim","update","release"]);
assert.deepEqual(r.st.prs["org/any#1"].carried,{to:OLD,from:[H]});
r=await run({...base,...C},{update:async()=>({hard:"x.md"})});assert.equal(r.st.prs["org/any#1"].hard,H);
r=await run({...base,...C},{update:async()=>{throw Error("boom")}});assert.deepEqual(r.log,["claim","release"]);
r=await run({...base,reviews:[asks]});assert.deepEqual(r.log,["claim","fix"]);assert.equal(r.st.job.key,"org/any#1");
assert.deepEqual((await run({...base,reviews:[asks]},{},{job:{key:"org/z#9"}})).log,[]);
assert.deepEqual((await run({...base,reviews:[asks]},{fix:async()=>null})).log,["claim","release"]);
let end=finish(r.st,{outcome:"fixed",note:"Done"});assert.equal(end.ok,true);assert.equal(r.st.job,undefined);
r=await run({...base,reviews:[asks]});end=finish(r.st,null);assert.equal(end.ok,false);
assert.equal(decide({...base,reviews:[asks]},r.st.prs["org/any#1"],o).do,"fix");
r=await run({...base,reviews:[asks],comments:[{by:"me",at:ago(1),body:"Done"}]});assert.deepEqual(r.log,["request bob"]);
assert.deepEqual((await run({...base,reviews:[asks],comments:[{by:"me",at:ago(1),body:"Done"}]},{},r.st)).log,[]);
r=await run(base,{list:async()=>{throw Error("502")}});assert.equal(r.report[0].n,null);
// A finished job settles the words it was given, with or without a comment of ours; a newer word starts the next one.
const thanks={...base,comments:[{by:"bob",at:ago(0.5),body:"Thanks!"}]};
r=await run(thanks);assert.deepEqual(r.log,["claim","fix"]);finish(r.st,{outcome:"nothing to do"});
const settled=r.st.prs["org/any#1"];assert.equal(decide(thanks,settled,o).do,"merge");
assert.equal(decide({...thanks,head:OLD,reviews:[{...base.reviews[0],commit:OLD}]},settled,o).do,"merge");
assert.equal(decide({...thanks,comments:[...thanks.comments,{by:"bob",at:ago(0.1),body:"One more"}]},settled,o).do,"fix");
assert.equal(decide({...base,reviews:[asks]},{handled:Date.parse(asks.at)},o).do,"wait");
// Red checks alone get two jobs, then a person, also when every push makes a new commit.
const red={checks:[{name:"ci",state:"FAILURE"}]};
assert.equal(go(red,{redRuns:1}).do,"fix");assert.equal(go(red,{redRuns:2}).on,"you");assert.equal(go({...red,reviews:[asks]},{redRuns:2}).do,"fix");
// Bots and people who cannot push neither approve nor start work.
for(const x of [{bot:true},{canPush:false}])assert.equal(go({reviews:[{...base.reviews[0],...x}]}).do,"wait");
assert.equal(go({reviews:[{...asks,canPush:false}]}).do,"fix");
for(const x of [{bot:true},{outsider:true}])assert.equal(go({comments:[{by:"z",at:ago(0),body:"coverage 80%",...x}]}).do,"merge");
// One clone per repository: no base update under a running job there.
r=await run({...base,...C},{},{job:{key:"org/any#9",repo:"org/any"}});assert.deepEqual(r.log,[]);
assert.deepEqual((await run({...base,...C},{},{job:{key:"org/z#9",repo:"org/z"}})).log,["claim","update","release"]);
// The owner hears about the same business point once, whatever happens to the commit or the checks.
const k1=go({...paid,reviews:[asks]},{},money).key;
assert.equal(go({...paid,...red,head:OLD,reviews:[asks]},{},money).key,k1);
// What a job leaves to the owner holds the PR until the owner speaks: no review request, no merge, no second job.
r=await run({...base,reviews:[asks]});
assert.deepEqual(finish(r.st,{outcome:"fixed",decisions:[{point:"Which name do we use?"},"Keep the limit?"," "]},T).decisions,["Which name do we use?","Keep the limit?"]);
const open1=r.st.prs["org/any#1"];
let dd=decide({...base,reviews:[asks],comments:[{by:"me",at:ago(1),body:"Typos fixed"}]},open1,o);
assert.equal(dd.do,"wait");assert.equal(dd.on,"you");assert.equal(dd.request,undefined);assert.match(dd.why,/2\).*Which name/);
assert.equal(decide(base,open1,o).on,"you");
assert.equal(decide({...base,...C},open1,o).do,"update");
assert.equal(decide({...base,comments:[{by:"ann",at:ago(-1),body:"And a typo here"}]},open1,{...o,now:T+2*3600000}).do,"fix");
assert.equal(decide({...base,comments:[{by:"me",at:ago(-1),body:"Use the first name"}]},open1,o).do,"merge");
console.log("Repository PR lane checks passed");
