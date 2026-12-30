// A used-up check limit stops the check and the asking, never the fixing, and the lane says who was answered but not asked again.
import assert from "node:assert/strict";
import {checkFirst,decide,pass} from "./repo-prs.mjs";
const T=Date.parse("2026-01-02T12:00:00Z"),ago=h=>new Date(T-h*3600000).toISOString(),H="a".repeat(40),OLD="b".repeat(40);
const base={n:1,title:"Fix menu",author:"me",head:H,base:"main",draft:false,fork:false,labels:[],mergeable:"MERGEABLE",state:"BLOCKED",requested:[],threads:[],checks:[{name:"ci",state:"SUCCESS"}],rules:{approvals:1},
  reviews:[{by:"ann",state:"CHANGES_REQUESTED",at:ago(5),commit:OLD,body:"Please rename it"}],comments:[{by:"me",at:ago(1),body:"Done"}]};
const full={status:"error",why:"PR check budget full. Automatic retry after 2026-01-03T00:00:00Z",retry:true};
const run=async(pr,io={},s={},policy={},opts={})=>{const log=[],state={prs:{"org/any#1":s}};
  const report=await pass({rows:[{repo:"org/any",mode:"follow"}],state,now:()=>T,...opts,io:{me:"me",policy:async()=>({base:"main",reviewCheck:true,requireCleanReview:true,...policy}),list:async()=>[pr],read:async()=>pr,allowed:()=>true,holder:()=>null,claim:()=>true,release:()=>{},tell:()=>{},
    reviewCheck:async()=>{log.push("paid");return full},request:async(r,p,who)=>log.push("ask "+who.join(",")),fix:async()=>{log.push("fix");return {pid:1}},...io}});
  return {log,why:report.at(-1).why,s:state.prs["org/any#1"],state}};

// No check left: nobody is asked, and the status names who was answered and is not on GitHub's list.
let r=await run(base);
assert.deepEqual(r.log,["paid"]);assert.match(r.why,/check budget full/i);assert.match(r.why,/not in GitHub's list of requested reviewers: ann/);
// Already on GitHub's list: a plain wait, and no check is started for it.
r=await run({...base,requested:["Ann"]});
assert.deepEqual(r.log,[]);assert.equal(r.why,"Answered; waits for ann to look again");
// Asked now: the line does not say the opposite. A request GitHub refused is said.
r=await run(base,{reviewCheck:async()=>({status:"clean"})});
assert.deepEqual(r.log,["ask ann"]);assert.doesNotMatch(r.why,/not in GitHub's list/);
r=await run(base,{reviewCheck:async()=>({status:"clean"}),request:async()=>{throw Error("no")}});
assert.match(r.why,/not in GitHub's list of requested reviewers: ann/);
// Asked on this commit before, but gone from the list: said, not asked twice.
r=await run(base,{},{requested:H,requestedWho:["ann"]});
assert.deepEqual(r.log,[]);assert.match(r.why,/not in GitHub's list of requested reviewers: ann/);
// The dry run says it too and does nothing.
r=await run(base,{},{},{},{preview:true});
assert.deepEqual(r.log,[]);assert.match(r.why,/not in GitHub's list of requested reviewers: ann/);

// A new point is worked on while no check is left, once per commit and points.
const asks={...base,comments:[]},held={note:full.why};
r=await run(asks,{fixAdmission:async()=>({hold:false})},held);
assert.deepEqual(r.log,["fix"]);
delete r.state.job;const again=await run(asks,{fixAdmission:async()=>({hold:false})},{...r.s,note:full.why});
assert.deepEqual(again.log,[]);

// A free read written down for this commit opens the way, whatever the lane remembered; without one it stays shut and nothing is bought.
const clean=async()=>({status:"clean",verified:true,why:"read"}),none=async()=>({status:"none"});
for(const s of [{budgetWait:{head:H,until:"2026-01-03T00:00:00Z"}},{check:{head:H,key:H,status:"findings",fixTried:true,at:ago(2),findings:[{severity:"must",problem:"x"}]}},{check:{head:H,key:H,status:"error",final:true,tries:2,at:ago(0.1),why:"stopped"},evidenceRefresh:H+":"+ago(0.1)}]){
  r=await run(base,{reviewEvidence:none},structuredClone(s));assert.deepEqual(r.log,[],JSON.stringify(s));
  r=await run(base,{reviewEvidence:clean},structuredClone(s));assert.deepEqual(r.log,["ask ann"],JSON.stringify(s));assert.equal(r.s.budgetWait,undefined);
}
const d=await checkFirst({},base,{budgetWait:{head:H,until:"x"}},{do:"wait",request:["ann"]},{io:{reviewEvidence:async()=>({status:"clean",verified:false})},policy:{},stamp:()=>ago(0)});
assert.equal(d.request,undefined,"an unverified answer opens nothing");

// Someone who left points in a plain review, no verdict, is asked again too, but no check is bought for that alone.
const said={...base,reviews:[{by:"cy",state:"COMMENTED",at:ago(5),commit:OLD,body:"The second row is wrong"}]};
r=await run(said);assert.deepEqual(r.log,[],"no paid check");assert.match(r.why,/not in GitHub's list of requested reviewers: cy/);
r=await run(said,{reviewEvidence:clean});assert.deepEqual(r.log,["ask cy"]);assert.doesNotMatch(r.why,/not in GitHub's list/);
r=await run(said,{},{},{reviewCheck:false});assert.deepEqual(r.log,["ask cy"]);
r=await run({...said,requested:["cy"]});assert.deepEqual(r.log,[]);
r=await run({...said,reviews:[{...said.reviews[0],commit:H}]});assert.deepEqual(r.log,[],"nothing new was pushed since");
r=await run({...said,reviews:[{...said.reviews[0],bot:true}]});assert.deepEqual(r.log,[]);
assert.equal(decide(said,{},{me:"me",base:"main",now:T}).request.length,0);
console.log("Answered reviewers and the check limit: passed");
