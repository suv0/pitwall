import assert from "node:assert/strict";
import {decide,newWords,samePatch,pass,finish,cardOf,mergeCards,cardsFromStrings,collapseCards,hashText,replyCandidates,applyVerdicts,markPosted,PICK_MARK,checkFirst} from "./repo-prs.mjs";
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
// An existing request to Bob must not suppress Ann's stale review.
assert.deepEqual(go({...older,requested:["bob"],rules:{approvals:1,lastPush:true}},carried).request,["ann"]);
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
// Docs PR pick buttons (2026-12-21): cards with options, one decision clears at a time, a pick is written once.
{
  const C2={cards:true},q1={point:"S1: add the exception?",question:"Should the notes add the exception?",label:"S1 exception",link:"https://github.com/o/r/pull/1#discussion_r11",
    options:[{text:"Add it",why:"line 4076 drops the row"},{text:"Leave it"}],pick:0,evidence:[{path:"design.md",line:4076,quote:"drops the row"},{path:"",quote:"x"}],raisedBy:["@grace","bad name!"]};
  const card=cardOf(q1,T);
  assert.equal(card.options.length,2);assert.equal(card.pick,0);assert.equal(card.evidence.length,1);assert.deepEqual(card.raisedBy,["grace"]);assert.equal(card.status,"open");
  assert.equal(cardOf(q1,T+5).id,card.id);assert.notEqual(cardOf({...q1,point:"Other"},T).id,card.id);
  assert.equal(cardOf({point:"One option only",options:["a"],pick:0}).options.length,0);assert.equal(cardOf({point:"x",options:["a","b"],pick:5}).pick,null);
  for(const bad of [null,""," ",3,true])assert.equal(cardOf(bad),null);
  assert.equal(cardOf("Plain old string").options.length,0);
  // The old string form keeps working: decisions stay strings, cards sit beside them.
  r=await run({...base,reviews:[asks]});
  end=finish(r.st,{outcome:"fixed",decisions:[q1,"Keep the limit?"]},T,C2);
  let st=r.st.prs["org/any#1"];
  assert.deepEqual(end.decisions,["S1: add the exception?","Keep the limit?"]);assert.deepEqual(st.decisions,end.decisions);assert.equal(st.cards.length,2);
  // Off switch: exactly the old wait, cleared by any comment of yours.
  assert.match(decide(base,st,o).why,/Your decisions \(2\)/);
  assert.equal(decide({...base,comments:[{by:"me",at:ago(-1),body:"ok"}]},st,o).do,"merge");
  // On: a comment of yours alone clears nothing; only a judged answer or a posted pick does, one card at a time.
  assert.equal(decide({...base,comments:[{by:"me",at:ago(-1),body:"ok"}]},st,{...o,...C2}).on,"you");
  const [c1,c2]=st.cards;
  markPosted(st,c1.id,{url:"u",commit:"c"});assert.deepEqual(st.decisions,["Keep the limit?"]);
  assert.match(decide(base,st,{...o,...C2}).why,/^Your decision: Keep the limit\?$/);
  applyVerdicts(st,[{id:c2.id,answered:false,why:"He asked a question back"}],T,T);
  assert.match(decide(base,st,{...o,...C2}).why,/does not settle it yet: He asked a question back/);
  applyVerdicts(st,[{id:c2.id,answered:true,quote:"keep it"},{id:"nope",answered:true}],T+1,T);
  assert.equal(st.decisions,undefined);assert.equal(st.judgedNewest,T+1);assert.equal(decide(base,st,{...o,...C2}).do,"merge");
  // A later job's list merges by id: a posted card stays posted, so it is never asked or posted twice.
  r.st.job={key:"org/any#1"};finish(r.st,{outcome:"fixed",decisions:[q1,"Brand new?"]},T+9,C2);
  assert.equal(st.cards.find(c=>c.id===c1.id).status,"posted");assert.deepEqual(st.decisions,["Brand new?"]);
  // Richer options from a later job win; a plain string never wipes options.
  assert.equal(mergeCards([cardOf("S2",T)],[cardOf({point:"S2",options:["a","b"],pick:1},T)])[0].pick,1);
  assert.equal(mergeCards([cardOf({point:"S2",options:["a","b"],pick:1},T)],[cardOf("S2",T)])[0].options.length,2);
  // Old state with strings only gets cards once.
  const old={decisions:["A?","B?"],decisionsAt:ago(2)};assert.equal(cardsFromStrings(old,T),true);assert.equal(old.cards.length,2);assert.equal(cardsFromStrings(old,T),false);
  // ...and ones he already answered under the old rule (a comment of his after them) do not come back.
  const done={decisions:["A?"],decisionsAt:ago(2)};cardsFromStrings(done,T,{...base,comments:[{by:"me",at:ago(1),body:"go"}]},"me");
  assert.equal(done.cards[0].status,"answered");assert.equal(done.decisions,undefined);
  // A string left while the rule was off joins the existing cards when it goes back on.
  const mixed={cards:[{...cardOf("X?",T),status:"posted"}],decisions:["Y?"],decisionsAt:ago(1)};
  assert.equal(cardsFromStrings(mixed,T),true);assert.deepEqual(mixed.cards.map(c=>c.status),["posted","open"]);assert.equal(decide(base,mixed,{...o,...C2}).on,"you");
  // With the rule off, a job's decisions stay plain strings: no cards are made.
  r=await run({...base,reviews:[asks]});finish(r.st,{outcome:"fixed",decisions:[q1]},T);assert.equal(r.st.prs["org/any#1"].cards,undefined);
  // An okayed pick runs one job; the same words never run twice on the same commit; edited words after the okay don't count.
  const s3={decisions:["A?"],cards:[cardOf("A?",Date.parse(ago(3)))]},id=s3.cards[0].id,words="@ann on A: yes.";
  const pick={[id]:{id,status:"okayed",words,hash:hashText(words)}};
  let a=decide(base,s3,{...o,...C2,picks:pick});assert.equal(a.do,"fix");assert.deepEqual(a.apply,[id]);
  assert.equal(decide({...base,reviews:[asks]},s3,{...o,...C2,picks:pick}).do,"fix");
  assert.equal(decide(base,s3,{...o,...C2,picks:{[id]:{...pick[id],status:"draft"}}}).on,"you");
  assert.equal(decide(base,s3,{...o,...C2,picks:{[id]:{...pick[id],words:"changed"}}}).on,"you");
  const stuck=decide(base,{...s3,applyTried:{[a.key]:1},note:"No commit"},{...o,...C2,picks:pick});
  assert.equal(stuck.on,"you");assert.match(stuck.why,/did not go through \(No commit\).*Your decision/);
  // A failed pick never holds the PR: new review points still start a fix round.
  assert.equal(decide({...base,reviews:[asks]},{...s3,applyTried:{[a.key]:1}},{...o,...C2,picks:pick}).do,"fix");
  assert.equal(decide({...base,reviews:[asks]},{...s3,applyTried:{[a.key]:1}},{...o,...C2,picks:pick}).apply,undefined);
  // The same words okayed again after a failure run again (a new okay time).
  assert.equal(decide(base,{...s3,applyTried:{[a.key]:1}},{...o,...C2,picks:{[id]:{...pick[id],okAt:"later"}}}).do,"fix");
  assert.equal(decide(base,s3,{...o,picks:pick}).on,"you");
  // pass: an apply job takes the claim, is not a fix round, and its finish leaves the cards alone.
  r=await run(base,{policy:async()=>({base:"main",cards:true}),picks:()=>pick},{prs:{"org/any#1":structuredClone(s3)}});
  assert.deepEqual(r.log,["claim","fix"]);assert.deepEqual(r.st.job.apply,[id]);assert.equal(r.st.prs["org/any#1"].fixes,undefined);
  end=finish(r.st,{outcome:"applied",commit:"c".repeat(40)},T,C2);
  assert.equal(end.ok,true);assert.equal(end.commit,"c".repeat(40));assert.deepEqual(end.apply,[id]);assert.equal(r.st.prs["org/any#1"].cards[0].status,"open");
  r.st.job={key:"org/any#1",apply:[id]};assert.equal(finish(r.st,{outcome:"applied"},T).ok,false);
  r.st.job={key:"org/any#1",apply:[id]};assert.equal(finish(r.st,{outcome:"nothing to change"},T).ok,true);
  // pass judges only your unmarked comments, once per newest comment, and never in a preview.
  const mine=[{by:"me",at:ago(1),body:"Go with yes"},{by:"me",at:ago(0.5),body:"Done\n"+PICK_MARK("abc12345")},{by:"ann",at:ago(0.4),body:"ok"}];
  assert.deepEqual(replyCandidates({...base,comments:mine},s3,"me").map(x=>x.body),["Go with yes"]);
  assert.deepEqual(replyCandidates({...base,comments:[{by:"me",at:ago(1),body:"I'll come back on point 2\n<!-- autobuild -->"}]},s3,"me"),[]);
  // A judge that fails backs off: no second call within 30 minutes.
  let fails=0;const failing=async()=>{fails++;return null};
  r=await run({...base,comments:mine},{policy:async()=>({base:"main",cards:true}),judge:failing},{prs:{"org/any#1":structuredClone(s3)}});
  assert.equal(fails,1);assert.equal(r.st.prs["org/any#1"].judgeFail.n,1);
  await run({...base,comments:mine},{policy:async()=>({base:"main",cards:true}),judge:failing},r.st);assert.equal(fails,1);
  let asked=0;const judge=async(row,pr,cards,said)=>{asked++;return [{id:cards[0].id,answered:true,quote:said[0].body}]};
  r=await run({...base,comments:mine},{policy:async()=>({base:"main",cards:true}),judge},{prs:{"org/any#1":structuredClone(s3)}});
  assert.equal(asked,1);assert.equal(r.st.prs["org/any#1"].cards[0].status,"answered");
  r=await run({...base,comments:mine},{policy:async()=>({base:"main",cards:true}),judge:async()=>{throw Error("down")}},{prs:{"org/any#1":structuredClone(s3)}});
  assert.equal(r.st.prs["org/any#1"].cards[0].status,"open");assert.equal(r.st.prs["org/any#1"].judgedNewest,undefined);
  asked=0;await run({...base,comments:mine},{policy:async()=>({base:"main",cards:true}),judge},{prs:{"org/any#1":{...structuredClone(s3),judgedNewest:Date.parse(ago(1))}}});assert.equal(asked,0);
  asked=0;await run({...base,comments:mine},{policy:async()=>({base:"main",cards:true}),judge},{prs:{"org/any#1":structuredClone(s3)}},"follow",{preview:true});assert.equal(asked,0);
  asked=0;await run({...base,comments:mine},{policy:async()=>({base:"main"}),judge},{prs:{"org/any#1":structuredClone(s3)}});assert.equal(asked,0);
  // One decision, one card (2026-12-22): the open words a job leaves never come back as a second card without its link.
  r=await run({...base,reviews:[asks]});finish(r.st,{outcome:"fixed",decisions:[q1]},T,C2);st=r.st.prs["org/any#1"];
  assert.equal(cardsFromStrings(st,T),false);assert.equal(st.cards.length,1);
  // Twins already saved fold into one: the card with options wins, a posted twin's state carries over, a pick in progress wins.
  const rich=cardOf(q1,T),bare=cardOf(q1.point,T);assert.notEqual(rich.id,bare.id);
  assert.deepEqual(collapseCards([rich,bare]).map(c=>c.id),[rich.id]);assert.deepEqual(collapseCards([bare,rich]).map(c=>c.id),[rich.id]);
  const kept=collapseCards([rich,{...bare,status:"posted",posted:{url:"u"}}]);assert.equal(kept.length,1);assert.equal(kept[0].status,"posted");assert.equal(kept[0].options.length,2);
  assert.equal(collapseCards([rich,bare],id=>id===bare.id)[0].id,bare.id);assert.equal(collapseCards([rich,cardOf("Other",T)]).length,2);
  // The same question on two threads stays two decisions; the old rule's guessed answer never closes the card with options.
  assert.equal(collapseCards([rich,cardOf({...q1,link:"https://github.com/o/r/pull/1#discussion_r99"},T)]).length,2);
  const guess={...bare,status:"answered",answer:"Answered before pick buttons",judged:{answered:true,why:"old rule"}};
  assert.equal(collapseCards([rich,guess])[0].status,"open");assert.equal(collapseCards([rich,{...bare,status:"answered",answer:"yes",judged:{answered:true}}])[0].status,"answered");
  r=await run(base,{policy:async()=>({base:"main",cards:true})},{prs:{"org/any#1":{cards:[rich,bare],decisions:[q1.point,q1.point]}}});
  assert.equal(r.st.prs["org/any#1"].cards.length,1);assert.deepEqual(r.st.prs["org/any#1"].decisions,[q1.point]);
  // A card with no options gets them from io.recard, keeps its id and is marked derived; a failing call backs off.
  const plain=()=>({prs:{"org/any#1":{cards:[cardOf("S9: keep the limit or drop it?",T)],decisions:["S9: keep the limit or drop it?"]}}});
  let calls=0;const recard=async(row,pr,cards)=>{calls++;return cards.map(c=>({id:c.id,question:"Keep the limit?",options:[{text:"Keep it"},{text:"Drop it"}],pick:0,evidence:[{path:"a.md",line:3,quote:"the limit"}]}))};
  r=await run(base,{policy:async()=>({base:"main",cards:true}),recard},plain());
  let pc=r.st.prs["org/any#1"].cards;assert.equal(calls,1);assert.equal(pc.length,1);assert.equal(pc[0].options.length,2);assert.equal(pc[0].derived,true);assert.equal(pc[0].pick,0);assert.equal(pc[0].evidence.length,1);
  await run(base,{policy:async()=>({base:"main",cards:true}),recard},r.st);assert.equal(calls,1);
  calls=0;r=await run(base,{policy:async()=>({base:"main",cards:true}),recard},plain(),"follow",{preview:true});assert.equal(calls,0);assert.ok(r.report.some(x=>/Would work out options for 1 decision$/.test(x.why)));
  let bad=0;const broken=async()=>{bad++;throw Error("no")};
  r=await run(base,{policy:async()=>({base:"main",cards:true}),recard:broken},plain());assert.equal(r.st.prs["org/any#1"].recardFail.n,1);assert.equal(r.st.prs["org/any#1"].cards[0].optionsTried,1);assert.equal(r.st.prs["org/any#1"].cards[0].optionsWait,true);
  await run(base,{policy:async()=>({base:"main",cards:true}),recard:broken},r.st);assert.equal(bad,1);
  const none=async()=>[];r=await run(base,{policy:async()=>({base:"main",cards:true}),recard:none},plain());
  for(let i=0;i<4;i++)await run(base,{policy:async()=>({base:"main",cards:true}),recard:none},r.st);
  assert.equal(r.st.prs["org/any#1"].cards[0].optionsTried,3);
  calls=0;await run(base,{policy:async()=>({base:"main"}),recard},plain());assert.equal(calls,0);
}
// Taking the base in is upkeep: the fix-round cap, a tried fix or a red run never holds a conflict (2026-12-22).
{
  const capped={fixes:[ago(1),ago(2),ago(3)]},cr={reviews:[asks],...C};
  const u=go(cr,capped);assert.equal(u.do,"update");assert.match(u.why,/taking it in only/);
  assert.equal(go(cr,{...capped,updates:[ago(0.5)]}).do,"wait","the update gap still holds");
  assert.equal(go(cr,{...capped,updates:[ago(9),ago(6),ago(3)]}).do,"wait","the daily updates still hold");
  const fk=go(cr).key;assert.equal(go(cr,{tried:{[fk]:1}}).do,"wait","a tried fix still waits: a base update would start the same round again");
  assert.equal(go({...cr,checks:[{state:"FAILURE"}],reviews:[]},{redRuns:2}).do,"update","still red: the base is still taken in");
  assert.equal(go({reviews:[asks]},capped).do,"wait","no conflict: the cap holds as before");
  const h=go(cr,{...capped,hard:H});assert.equal(h.do,"fix");assert.equal(h.baseOnly,true);assert.equal(h.mergeOnly,true);assert.equal(h.spoken,0);
  assert.equal(go(cr,{...capped,hard:H,baseTried:H}).do,"wait","one merge-only job per commit");
  assert.equal(go({reviews:[asks],...C},{...capped,hard:H},{askFirst:["menu"]}).do,"wait","a business PR with a hard conflict still waits for you");
  const ig=go(cr,capped,{ignore:[1]});assert.equal(ig.do,"wait");assert.match(ig.why,/hands-off/);
  assert.match(go(base,{},{ignore:["1"]}).why,/hands-off/,"even a ready PR is left alone");
  let judged=0,recarded=0;const off=await run({...base,...cr},{policy:async()=>({base:"main",cards:true,ignore:[1]}),judge:async()=>{judged++;return null},recard:async()=>{recarded++;return []}},{prs:{"org/any#1":{cards:[{id:"c1",point:"Which one?",status:"open"}],keep:1}}});
  assert.deepEqual(off.log,[]);assert.equal(judged+recarded,0,"no card work on a hands-off PR");assert.equal(off.st.prs["org/any#1"].keep,1,"its stored row stays");assert.match(off.report[0].why,/hands-off/);
  const st={prs:{"org/any#1":{...capped,hard:H}}},rr=await run({...base,...cr},{},st);
  assert.deepEqual(rr.log,["claim","fix"]);
  const s1=st.prs["org/any#1"];assert.equal(s1.fixes.length,3,"not a fix round");assert.equal(s1.baseTried,H);assert.equal(st.job.baseOnly,true);assert.equal(st.job.spoken,0);
  s1.retry="earlier";s1.waitsOn="person";
  const fin=finish(st,{outcome:"fixed",note:"merged main",decisions:[{point:"New question"}]},T,{cards:true});
  assert.equal(s1.handled,undefined,"review points stay unanswered");assert.equal(s1.retry,"earlier");assert.equal(s1.waitsOn,"person");
  assert.deepEqual(fin.decisions,[]);assert.equal(s1.cards,undefined,"no cards from a merge-only job");assert.equal(st.job,undefined);
}
// Live base-branch rules (2026-12-23): the count, last push, required checks, up to date, GitHub's review decision.
assert.equal(go({rules:{approvals:1}}).do,"merge");
assert.match(go({rules:{approvals:3}}).why,/2 more approvals \(1 of 3\)/);
assert.equal(go({reviews:[base.reviews[0],{...base.reviews[0],by:"bob"},{...base.reviews[0],by:"cy"}],rules:{approvals:3}}).do,"merge");
assert.match(go({rules:{approvals:1,checks:["build"]}}).why,/Required check not green yet: build/);
assert.equal(go({rules:{approvals:1,checks:["ci"]}}).do,"merge");
assert.match(go({state:"BEHIND",rules:{approvals:1,upToDate:true}}).why,/up to date/);
assert.match(go({reviewDecision:"REVIEW_REQUIRED",rules:{approvals:1,codeOwners:true}}).why,/code owner/);
assert.equal(go({reviewDecision:"APPROVED"}).do,"merge");
// Extra hold labels, and the hands-off list.
assert.match(go({labels:["Needs review"]},{},{holdLabels:["Needs review"]}).why,/Label Needs review/);
assert.equal(go({labels:["Needs review"]}).do,"merge");
assert.match(go({n:1200},{},{ignore:[1200]}).why,/hands-off/);
// Strict holds: a note anywhere, before the approval too, from the body or a linked issue; lifted by the same person.
const HS={handled:T},holdC={by:"bob",at:ago(3),body:"Please hold this until the docs merge"};
assert.equal(go({comments:[holdC]},HS).do,"merge","the old rule reads only notes after the approvals");
assert.match(go({comments:[holdC]},HS,{strictHolds:true}).why,/bob wrote a hold note/);
assert.equal(go({comments:[holdC,{by:"bob",at:ago(2),body:"Docs merged, go ahead"}]},HS,{strictHolds:true}).do,"merge");
assert.equal(go({comments:[holdC],reviews:[base.reviews[0],{...base.reviews[0],by:"bob",at:ago(0.5)}]},HS,{strictHolds:true}).do,"merge");
assert.match(go({comments:[holdC,{by:"ann",at:ago(2),body:"go ahead"}]},HS,{strictHolds:true}).why,/bob wrote a hold note/,"only the same person lifts it");
assert.match(go({holdNotes:[{by:"cto",at:ago(5),body:"Don't merge before Monday",where:"issue 9"}]},HS,{strictHolds:true}).why,/cto wrote a hold note in issue 9/);
// Document wording is not a hold: code, diagrams, quote lines and quoted words are skipped; plain "waits for" is not strong.
for(const body of ["Now: ``We wait for a video to read `ready`.``","```mermaid\nP[\"a payout holding it\"]\n```","> holding until the dispute ends","The doc says \"do not merge the two rows\"","A payout built from this row would wait for the wrong signal."])
  assert.equal(go({comments:[{by:"bob",at:ago(3),body}]},HS,{strictHolds:true}).do,"merge",body);
assert.match(go({comments:[{by:"bob",at:ago(3),body:"Holding this until the CTO answers"}]},HS,{strictHolds:true}).why,/bob wrote a hold note/);
assert.match(go({comments:[holdC,{by:"bob",at:ago(2),body:"> okay to merge"}]},HS,{strictHolds:true}).why,/bob wrote a hold note/,"quoted lift cannot clear hold");
assert.match(go({comments:[holdC,{by:"bob",at:ago(2),body:"I am not okay to merge"}]},HS,{strictHolds:true}).why,/bob wrote a hold note/,"negated lift cannot clear hold");
// Owners: the author's own files need nothing more; others need their owner's approval, a secondary only while the
// primary is away, or the CTO's; an unowned file waits for the named person's merge; an unreadable list never merges.
const own=(groups,unowned=[])=>({owners:{groups,unowned},author:"me"});
const OG={ownersGate:true,cto:"boss",unownedBy:"Boss"};
assert.equal(go(own([{files:["a.md"],owners:["me"]}]),{},OG).do,"merge");
assert.match(go(own([{files:["b.md"],owners:["zed"]}]),{},OG).why,/approving review from zed \(or boss\) for b.md/);
assert.equal(go({...own([{files:["b.md"],owners:["ann"]}])},{},OG).do,"merge","ann owns b.md and approved");
assert.equal(go({...own([{files:["b.md"],owners:["zed"]}]),reviews:[{...base.reviews[0],by:"boss"}]},{},OG).do,"merge","the CTO's approval counts");
assert.match(go(own([{files:["b.md"],owners:["zed"],secondary:["ann"]}]),{},OG).why,/zed/,"a secondary does not count while the primary is here");
assert.equal(go(own([{files:["b.md"],owners:["zed"],secondary:["ann"],away:true}]),{},OG).do,"merge");
assert.match(go(own([{files:["a.md"],owners:["me"]}],["CLAUDE.md"]),{},OG).why,/Needs Boss's merge: CLAUDE.md/);
assert.match(go({owners:{error:"the list changed shape"},author:"me"},{},OG).why,/could not be read \(the list changed shape\)/);
assert.match(go({author:"me"},{},OG).why,/could not be read/);
// A person-merged repository reports ready with its own words and is never merged.
const rp=go(own([{files:["a.md"],owners:["me"]}]),{},{...OG,merge:"person",readyText:"Ready: you merge it by hand"});
assert.equal(rp.do,"wait");assert.equal(rp.ready,true);assert.equal(rp.why,"Ready: you merge it by hand");
// The repository's own check runs once per head and base tip before a merge, and a failure holds the merge.
{
  let n=0;const pre=async()=>{n++;return {ok:false,why:"doccheck: 3 new findings"}};
  const st={};let rr=await run({...base,baseOid:"m1"},{precheck:pre,policy:async()=>({base:"main",precheck:true})},st);
  assert.deepEqual(rr.log,[]);assert.match(rr.report[0].why,/own check before the merge: doccheck/);
  await run({...base,baseOid:"m1"},{precheck:pre,policy:async()=>({base:"main",precheck:true})},st);assert.equal(n,1,"cached per head and base");
  await run({...base,baseOid:"m2"},{precheck:pre,policy:async()=>({base:"main",precheck:true})},st);assert.equal(n,2,"run again when the base moves");
  rr=await run({...base,baseOid:"m1"},{precheck:async()=>({ok:true}),policy:async()=>({base:"main",precheck:true})});
  assert.deepEqual(rr.log,["claim","merge","release"]);
  rr=await run({...base,baseOid:"m1"},{precheck:async()=>{throw Error("no clone")},policy:async()=>({base:"main",precheck:true})});
  assert.deepEqual(rr.log,[]);assert.match(rr.report[0].why,/no clone/);
  const st2={};let m=0;const busy=async()=>{m++;return {ok:false,retry:true,why:"the check waits: clone busy"}};
  await run({...base,baseOid:"m1"},{precheck:busy,policy:async()=>({base:"main",precheck:true})},st2);
  await run({...base,baseOid:"m1"},{precheck:busy,policy:async()=>({base:"main",precheck:true})},st2);
  assert.equal(m,2,"a check that could not run is not kept");
  rr=await run({...base},{precheck:pre,policy:async()=>({base:"main",precheck:true,merge:"person"})},{},"follow",{preview:true});
  assert.equal(rr.log.length,0);assert.match(rr.report[0].why,/own check/,"the dry run shows the check's answer too");
}
// The whole-PR check before reviewers are asked: never passed when it did not finish, never held for good.
{
  const H1 = "a".repeat(40), H2 = "b".repeat(40), pr1 = { head: H1, title: "t", labels: [], comments: [], reviews: [] }, ask = { do: "wait", why: "Answered", on: "person", request: ["rev"] };
  let clock = T, runs = 0, answer = { status: "running" };
  const stamp = () => new Date(clock).toISOString(), io = { reviewCheck: async () => { runs++; return answer; }, checkKey: async (r, p) => p.head === H2 || p.head === H1 ? "same content" : p.head };
  const s = {};
  let d = await checkFirst({}, pr1, s, ask, { io, policy: {}, stamp });
  assert.equal(d.request, undefined); assert.equal(s.check, undefined, "a running check is not kept");
  answer = { status: "error", why: "timed out" };
  d = await checkFirst({}, pr1, s, ask, { io, policy: {}, stamp });
  assert.equal(d.request, undefined); assert.match(d.why, /^Not checked yet/);
  clock += 2 * 3600000;
  d = await checkFirst({}, pr1, s, ask, { io, policy: {}, stamp });
  assert.deepEqual(d.request, ["rev"], "after the last try they are asked");
  assert.match(d.why, /not checked before review: timed out/); assert.equal(d.unchecked, true); assert.match(d.note.why, /WITHOUT/);
  assert.equal(runs, 3);
  const capped = await checkFirst({}, pr1, {}, ask, { io: { reviewCheck: async () => ({ status: "limit", why: "cost cap", final: true }) }, policy: {}, stamp });
  assert.deepEqual(capped.request, ["rev"]); assert.match(capped.why, /not checked/);
  const s2 = {}; answer = { status: "clean" }; runs = 0;
  await checkFirst({}, pr1, s2, ask, { io, policy: {}, stamp });
  await checkFirst({}, { ...pr1, head: H2 }, s2, ask, { io, policy: {}, stamp });
  assert.equal(runs, 1, "a new head with the same content is not checked again");
  answer = { status: "findings", findings: [{ severity: "must", owner: true, file: "a.md", line: 3, problem: "two answers" }] };
  d = await checkFirst({}, pr1, {}, ask, { io, policy: {}, stamp });
  assert.equal(d.request, undefined); assert.equal(d.on, "you"); assert.match(d.note.why, /a\.md:3 two answers/);

  let asked = 0;
  const lane = async (extra, policy = {}, opts = {}) => run({ ...base, reviews: [asks] }, { policy: async () => ({ base: "main", reviewCheck: true, ...policy }), reviewCheck: async () => { asked++; return { status: "clean" }; }, ...extra }, { prs: { "org/any#1": { handled: T } } }, "follow", opts);
  let x = await lane({}, {}, { preview: true });
  assert.equal(asked, 0); assert.match(x.report[0].why, /whole-PR check would run/);
  x = await lane({}, { checkIgnore: [1] });
  assert.equal(asked, 0); assert.ok(x.log.some((l) => l.startsWith("request")), "a skipped PR is asked as before");
  console.log("check before review ok");
}
console.log("Repository PR lane checks passed");

// A known verification-cap hold never spends another fix worker.
{
  const pr = {...base,reviews:[],comments:[{by:"ann",at:ago(0.1),body:"Please fix the typo"}]};
  const state = {};
  const r = await run(pr,{fixAdmission:async()=>({hold:true,why:"The pre-check budget is exhausted; saved work stays put."})},state);
  assert.deepEqual(r.log,[],"a blocked fix does not even claim a PR");
  assert.match(r.report[0].why,/pre-check budget is exhausted/);
  assert.equal(state.job,undefined);
  const allowed = await run(pr,{fixAdmission:async()=>({hold:false})},{});
  assert.ok(allowed.log.includes("fix"),"a fix with available budget still starts");
  const merged = await run(base,{fixAdmission:async()=>({hold:true,why:"cap"})},{});
  assert.ok(merged.log.includes("merge"),"unrelated deterministic merge is untouched");
}{
 const draft={...base,draft:true,requested:[],reviews:[]},pol={...o,autoReadyDrafts:[1],reviewCheck:true};
 assert.equal(decide(draft,{},pol).do,"prepareDraft");assert.equal(decide({...draft,labels:["Blocked"]},{},pol).do,"wait");assert.equal(decide({...draft,fork:true},{},pol).do,"wait");assert.equal(decide(draft,{decisions:["Need a decision"]},pol).do,"wait");assert.equal(decide(draft,{}, {...pol,checkIgnore:[1]}).do,"wait");
 for(const [answer,expect] of [[{status:"clean",verified:true},1],[{status:"clean",verified:false},0],[{status:"error",final:true},0]]){
  let ready=0;const state={prs:{}};const io={me:"me",policy:async()=>pol,list:async()=>[draft],read:async()=>draft,allowed:()=>true,holder:()=>null,claim:()=>true,release:()=>{},draftCheck:async()=>answer,draftMechanical:async()=>({ok:true}),readyDraft:async()=>{ready++},checkKey:async()=>"proof-key",tell:()=>{}};
  await pass({rows:[{repo:"org/docs",mode:"follow"}],state,io,now:()=>T});assert.equal(ready,expect,JSON.stringify(answer));
 }
 console.log("Strict draft readiness tests passed");
}
{
 const draft={...base,draft:true,mergeable:"CONFLICTING",state:"DIRTY",reviews:[]},pol={...o,autoReadyDrafts:[1],reviewCheck:true};
 assert.equal(decide(draft,{},pol).do,"update","auto-ready draft must try mechanical base update");
 assert.equal(decide(draft,{hard:H},pol).do,"fix","hard draft conflict gets a bounded merge-only job");
 assert.equal(decide(draft,{hard:H},pol).mergeOnly,true);
 assert.equal(decide(draft,{hard:H,baseTried:H},pol).do,"wait");
 assert.equal(decide(draft,{decisions:["Business decision pending"]},pol).do,"wait");
 assert.equal(decide(draft,{}, {...pol,autoReadyDrafts:[]}).do,"wait");
}

// A logical-policy PR must investigate evidence-backed owner flags once, without treating them as approved.
{
  const check = {status:"findings",why:"2 to fix or decide",findings:[
    {severity:"must",risk:true,owner:true,file:"billing.md",problem:"notification history can be lost",proof:{path:"billing.md",quote:"one goes when level_after differs from told_level"}},
    {severity:"optional",risk:true,owner:true,file:"confirmations.md",problem:"source quote not checked",proof:{path:"plan.md",quote:"Slack source link"}}
  ]};
  const pr={head:"current-head",title:"Dealer level",labels:[],comments:[],reviews:[],threads:[]},s={};
  const opts={io:{reviewCheck:async()=>check},policy:{points:"logical",checkRounds:3},stamp:()=>new Date("2026-12-30T00:00:00Z").toISOString(),me:"sample-owner"};
  const ask={do:"wait",request:["reviewer"],why:"last review passed"};
  const d=await checkFirst({},pr,s,ask,opts);
  assert.equal(d.do,"fix","logical lane must verify evidence before escalating owner flags");
  assert.equal(d.request,undefined,"never ask reviewers with unresolved findings");
  assert.equal(d.check.length,2);
  assert.equal(d.note,undefined,"do not tell the owner to decide while evidence verification is queued");
  s.check.fixTried=true;
  const retry=await checkFirst({},pr,s,ask,opts);
  assert.equal(retry.on,"you","a still unresolved owner point after the bounded attempt requires you");
  assert.equal(retry.request,undefined);
  const unknown={...check,findings:[{severity:"must",owner:true,problem:"new commercial rate with no source"}]};
  const held=await checkFirst({},pr,{},ask,{...opts,io:{reviewCheck:async()=>unknown}});
  assert.equal(held.on,"you","a genuinely undecided business rule is not automatically fixed");
  console.log("Evidence-backed owner review findings test passed");
}
{
 const head="current-head",pr={head,title:"Dealer level",comments:[],reviews:[],threads:[]};
 const s={head,note:"PR check budget full. Automatic retry after 2027-01-01T00:00:00Z",budgetWait:{head,until:"2027-01-01T00:00:00Z"},check:{head,status:"findings",fixTried:true,findings:[{severity:"must",owner:true,proof:{path:"p.md",quote:"proof"}}]}};
 const d=await checkFirst({},pr,s,{do:"wait",request:["reviewer"]},{io:{reviewCheck:async()=>{throw Error("must not spend")}},policy:{points:"logical"},stamp:()=>"2026-12-30T00:00:00Z"});
 assert.equal(d.on,"time");
 assert.match(d.why,/budget.*automatic retry/i);
 assert.doesNotMatch(d.why,/ask anyway/i);
 assert.equal(d.request,undefined);
}
