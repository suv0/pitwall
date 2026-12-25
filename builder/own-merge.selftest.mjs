// Your own PR: ready by GitHub's rule, and merged only where policy.ownAutoMerge is on. One case per stop.
import assert from "node:assert/strict";
import {decide,pass,finish,cardOf,openCards,mergeCards,settleOnApproval,smallNote,probeKeys,probeChanged} from "./repo-prs.mjs";
const T=Date.parse("2026-01-02T12:00:00Z"),ago=m=>new Date(T-m*60000).toISOString(),H="a".repeat(40),OLD="b".repeat(40);
const approval={by:"ann",state:"APPROVED",at:ago(20),commit:H,body:"No major issues. See my comment for the small points."};
const note={by:"ann",at:ago(20.05),body:"**Findings**\n1. [minor] the pointer is off by one, this is wrong\n2. [nit] a line still points to a closed question"};
const pr={n:1,title:"Words for a page",author:"me",head:H,baseOid:"c1",base:"main",draft:false,fork:false,labels:[],mergeable:"MERGEABLE",state:"CLEAN",requested:[],
  threads:[],comments:[note],reviews:[approval],checks:[],rules:{approvals:1,lastPush:true},reviewDecision:"APPROVED",holdNotes:[],files:["docs/pages.md","INDEX.md"]};
const person={me:"me",base:"main",now:T,merge:"person",holdPushes:true,strictHolds:true,precheck:true,cards:true,holdLabels:["Needs review"]};
const auto={...person,ownAutoMerge:true,youMerge:["payments","order","billing"]};
const spent={fixes:[ago(100),ago(90),ago(80)]};
const card=(x={})=>({...cardOf({point:"Which name do we use?",raisedBy:["cy"],...x},T-3600000)});

// The real case: an approval on the head with small notes, the fix rounds used up, old cards open.
let s={...spent,cards:[card()]},d=decide(pr,s,person);
assert.equal(d.do,"wait");assert.equal(d.ready,true,d.why);assert.match(d.why,/kept for you/);
assert.equal(decide(pr,s,auto).do,"merge",decide(pr,s,auto).why);
// Without the policy, the old behaviour stays: the notes are a fix round.
assert.match(decide(pr,spent,{...person,holdPushes:false}).why,/fix rounds/);
// The owner gate is a note where a person merges, and no gate at all for the owner's own auto merge.
const gate={ownersGate:true},owned={...pr,owners:{groups:[{files:["docs/pages.md"],owners:["bo"]}],unowned:[]}};
d=decide(owned,{},{...person,...gate});assert.equal(d.ready,true);assert.match(d.why,/Note: Needs an approving review from bo/);
assert.equal(decide(owned,{},{...auto,...gate}).do,"merge");
assert.equal(decide(owned,{},{...person,...gate,merge:"auto"}).ready,undefined,"another auto merge is still held by the gate");

// One case per stop. None may merge.
const stop=(p,re,opts=auto,st={})=>{const r=decide({...pr,...p},st,opts);assert.notEqual(r.do,"merge",JSON.stringify(p));assert.match(r.why,re,JSON.stringify(p)+" "+r.why)};
stop({draft:true},/Draft/);
stop({labels:["Needs review"]},/Label Needs review/);
stop({labels:["Needs review"]},/Label Needs review/,{...auto,holdLabels:[]});
stop({labels:["Blocked"]},/Label Blocked/);
stop({mergeable:"CONFLICTING",state:"DIRTY",comments:[]},/conflicts/i);
stop({state:"BLOCKED"},/still blocks/);
stop({state:"UNKNOWN"},/still blocks/);
stop({reviews:[]},/approval|wrote something|small|more/,auto);
stop({reviews:[{...approval,commit:OLD,body:""}],comments:[]},/fresh approval/);
stop({reviews:[approval,{by:"bo",state:"CHANGES_REQUESTED",at:ago(5),commit:H,body:""}]},/bo wrote|look again/);
stop({threads:[{resolved:false,path:"a",comments:[{by:"ann",at:ago(19),body:"[minor] x"}]}]},/open thread/);
stop({threads:[{resolved:false,path:"a",comments:[{by:"me",at:ago(19),body:"done"}]}]},/not resolved/);
stop({comments:[{by:"ann",at:ago(5),body:"one more thing: this number is wrong"}]},/ann wrote/);
stop({comments:[{by:"ann",at:ago(20.05),body:"**1 thing to fix before merge.** [minor] x"}]},/ann wrote/);
stop({comments:[{by:"ann",at:ago(20.05),body:"[major] the refund runs twice"}]},/ann wrote/);
stop({comments:[note,{by:"bo",at:ago(5),body:"please hold this until Monday"}]},/bo/);
stop({holdNotes:[{by:"bo",at:ago(500),body:"do not merge yet",where:"issue 4"}]},/hold note/);
stop({checks:[{name:"ci",state:"FAILURE"}]},/red check|fix/);
stop({checks:[{name:"ci",state:"PENDING"}]},/running/);
stop({rules:{approvals:2,lastPush:true}},/approval|wrote/);
stop({reviewDecision:"REVIEW_REQUIRED"},/review rule/);
stop({author:"other"},/Not your PR/);
stop({},/own check is off/,{...auto,precheck:false});
stop({files:["docs/the-payments-part.md"]},/you merge: it changes/);
stop({files:["docs/the-order-part.md"]},/you merge: it changes/);
stop({files:["docs/billing.md"]},/you merge: it changes/);
stop({files:null},/could not be read/);
assert.equal(decide({...pr,files:["docs/border.md"]},{},auto).do,"merge");
stop({},/hands-off/,{...auto,ignore:[1]});
// An open decision the PR cannot stand without still holds it, until who raised it approves afterwards.
stop({},/Your decision/,auto,{cards:[card({blocks:true})]});
// Marked as holding: an approval alone does not release it.
s={cards:[card({blocks:true,raisedBy:["ann"]})]};
let lines=settleOnApproval(pr,s,auto);assert.equal(openCards(s).length,1);assert.match(decide(pr,s,auto).why,/Your decision/);
assert.ok(lines.some(l=>l.by==="ann"&&/pointer/.test(l.text)),"the notes go to the follow-up list");
// Kept notes stay kept when a later base update makes the approval stale: no job starts for them again.
s={};settleOnApproval(pr,s,auto);
assert.equal(decide({...pr,reviews:[{...approval,commit:OLD}]},s,auto).do,"wait");
assert.equal(smallNote("minor: the token is logged"),false);
assert.equal(smallNote("this is unsafe [nit]"),false);

// The loop: the check runs again right before a merge, one merge per repository per pass, no check means no merge.
const run=async(prs,policy,extra={})=>{const log=[],state={prs:{}};const io={me:"me",policy:async()=>({...auto,base:"main",...policy}),list:async()=>prs,read:async(r,n)=>prs.find(p=>p.n===n),
  allowed:()=>true,holder:()=>null,claim:()=>true,release:()=>{},request:async()=>{},tell:()=>{},precheck:async()=>{log.push("check");return {ok:true}},
  merge:async(r,p)=>{log.push("merge "+p.n);return {merged:"abc"}},followUp:()=>log.push("follow"),...extra};
  await pass({rows:[{repo:"o/r",mode:"follow"}],state,io,now:()=>T});return {log,state}};
let r=await run([pr,{...pr,n:2}],{});
assert.deepEqual(r.log.filter(x=>/^merge/.test(x)),["merge 1"]);assert.equal(r.state.prs["o/r#2"].do,"wait");assert.match(r.state.prs["o/r#2"].why,/Next in line/);
assert.equal(r.log.filter(x=>x==="check").length,3,"cached check, then a fresh one before the merge, then the second PR's");
let n=0;r=await run([pr],{},{precheck:async()=>({ok:++n<2,why:"master moved"})});
assert.ok(!r.log.some(x=>/^merge/.test(x)));assert.match(r.state.prs["o/r#1"].why,/master moved/);
r=await run([pr],{},{precheck:undefined});assert.ok(!r.log.some(x=>/^merge/.test(x)));
r=await run([pr],{},{holder:()=>"another session"});assert.ok(!r.log.some(x=>/^merge/.test(x)));
r=await run([pr],{},{allowed:()=>false});assert.ok(!r.log.some(x=>/^merge/.test(x)));
r=await run([pr],{ownAutoMerge:false});assert.ok(!r.log.some(x=>/^merge/.test(x)));assert.equal(r.state.prs["o/r#1"].ready,true);

// The newest job can say it left nothing open.
const st={job:{key:"k"},prs:{k:{cards:[card()],decisions:["Which name do we use?"]}}};
finish(st,{outcome:"fixed",decisions:[],allSettled:true},T,{cards:true});assert.equal(openCards(st.prs.k).length,0);assert.equal(st.prs.k.decisions,undefined);
const m={job:{key:"k",mergeOnly:true},prs:{k:{cards:[card()]}}};
finish(m,{outcome:"fixed",decisions:[],allSettled:true},T,{cards:true});assert.equal(openCards(m.prs.k).length,1);

// From the fresh read of the diff: none of these may merge by itself.
for(const body of ["[nit] spacing. The rule in 4.2 is wrong, please fix.","No major issues, but 4.2 contradicts the business rules.","Approved. Wait for Docs PR 1300 to merge first.","`[major]` the cap should be 14 days","Section 4 should say 14 days, not 7. Please change it."])
  assert.notEqual(decide({...pr,comments:[],reviews:[{...approval,body}]},{},auto).do,"merge",body);
const major={...pr,comments:[{...note,body:"1. [major] the cap is lost"},{by:"me",at:ago(1),body:"will fix tonight"}]};
assert.match(decide(major,{},auto).why,/may ask for a change/);
for(const body of ["Approved. The payment wording reads well.","LGTM, nothing wrong here.","No bug found, low risk."])
  assert.equal(decide({...pr,comments:[],reviews:[{...approval,body}]},{},person).ready,true,body);
assert.match(decide(pr,{cards:[card({})]},{...auto,now:T}).why,/kept for you/);
assert.match(decide(pr,{cards:[{...card(),at:ago(1)}]},auto).why,/Your decision/,"an approval older than the card releases nothing");
for(const f of ["notes/payment-notes.md","design/payment-providers.md"])assert.match(decide({...pr,files:[f]},{},auto).why,/you merge/);
s={cards:[card({blocks:true,raisedBy:["ann"]})]};settleOnApproval(pr,s,auto);assert.equal(openCards(s).length,1,"a blocking card is yours");
s={cards:[card({raisedBy:["ann"]})]};settleOnApproval(pr,s,auto);assert.equal(openCards(s).length,0);
assert.equal(mergeCards(s.cards,[card({raisedBy:["ann"]})])[0].status,"open","raised again, open again");
// Something changes while the check runs: no merge.
let live=pr;r=await run([pr],{},{read:async()=>live,precheck:async()=>{live={...pr,labels:["Needs review"]};return {ok:true}}});
assert.ok(!r.log.some(x=>/^merge/.test(x)));
let on=true;r=await run([pr],{},{allowed:()=>on,precheck:async()=>{on=false;return {ok:true}}});assert.ok(!r.log.some(x=>/^merge/.test(x)));

// A graded review is judged by its grades, wherever its first tag stands.
const graded="**Review of abc1234**\n\n**Earlier points**\n\n1. The wrong login line: fixed.\n\n**Findings**\n\n1. [minor] the pointer is wrong";
for(const more of ["\n2. [major] the cap is lost","\n2. [high] the total is wrong","\n2. The total in 4.2 is wrong, please fix it.","\nWait for Docs PR 1300 to merge first."])
  assert.equal(smallNote(graded+more),false,more);
assert.equal(smallNote("The customer password is written to the page.\n1. [nit] spacing"),false);
const re={...card(),at:ago(1)},held2=mergeCards([{...card(),at:ago(60)}],[re]);
assert.match(decide(pr,{cards:mergeCards(held2,[{...card(),at:ago(60),derived:true}])},auto).why,/Your decision/,"working out options keeps the later time");
for(const x of [{comments:[note,{by:"cy",at:ago(40),body:"[major] the total is wrong"},{by:"me",at:ago(1),body:"noted"}]},
  {reviews:[approval,{by:"cy",state:"COMMENTED",commit:OLD,at:ago(3),body:"the total is wrong"}],comments:[{by:"me",at:ago(1),body:"noted"}]}])
  assert.notEqual(decide({...pr,...x},{},auto).do,"merge");
assert.equal(decide({...pr,comments:[{by:"cy",at:ago(5),body:"the total is wrong"},{by:"me",at:ago(1),body:"noted"}]},{},auto).do,"wait","anyone's later note is read");
const again=mergeCards([{...card(),at:ago(60)}],[{...card(),at:ago(1)}]);assert.match(decide(pr,{cards:again},auto).why,/Your decision/,"raised again after the approval");

const a=probeKeys([{key:"o/r#1",head:H,reviewDecision:"REVIEW_REQUIRED"}]),b=probeKeys([{key:"o/r#1",head:H,reviewDecision:"APPROVED"}]);
assert.deepEqual(probeChanged(a,b),["o/r#1"]);assert.deepEqual(probeChanged(a,a),[]);
console.log("own PR ready and merge checks passed");
