import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync,readFileSync} from "node:fs";
import {join} from "node:path";
import vm from "node:vm";
import {tmpdir} from "node:os";
import {handlePick,wordsFor,readPicks} from "./docs-picks.mjs";
import {pickCards} from "./projects.mjs";
import {cardOf,hashText,okayed} from "../builder/repo-prs.mjs";

const dir=mkdtempSync(join(tmpdir(),"pw-picks-")),KEY="o/docs#7";
const card=cardOf({point:"S1: add the exception?",question:"Should the notes add the exception?",label:"S1, the Suspended exception",link:"https://github.com/o/docs/pull/7#discussion_r11",
  options:[{text:"Add the exception",why:"line 4076 already drops the row"},{text:"Leave it as it is"}],pick:0,evidence:[{path:"design/design.md",line:4076,quote:"Suspended keeps the row off"}],raisedBy:["aerfan","AquiburRKhan"]});
const lane=(on=true,status="open")=>writeFileSync(join(dir,"project-prs.json"),JSON.stringify({cardsOn:on,prs:{[KEY]:{n:7,head:"h1",cards:[{...card,status}]}}}));
const call=b=>handlePick(dir,{key:KEY,id:card.id,...b},{now:Date.parse("2026-12-21T12:00:00Z")});

// The words: everyone who raised it tagged, the decision, why, and the evidence of the marked pick. No dashes.
const w=wordsFor(card,{choice:0});
assert.match(w,/^@aerfan @AquiburRKhan on S1, the Suspended exception: I'll go with this: Add the exception\./);
assert.match(w,/Why: line 4076 already drops the row\./);assert.match(w,/`design\/design\.md` line 4076: "Suspended keeps the row off"/);
assert.doesNotMatch(wordsFor(card,{choice:1}),/Evidence/);
assert.match(wordsFor(card,{answer:"Add it, but only on the phone — not tablet",why:"Arfan's frame"}),/on S1, the Suspended exception: Add it, but only on the phone, not tablet\.\n\nWhy: Arfan's frame\./);

// Off switch: no lane flag, no picks.
lane(false);assert.equal(call({verb:"draft",choice:0}).code,409);
lane();
for(const b of [{verb:"draft",choice:7},{verb:"draft",answer:" "},{verb:"ok",hash:"x"},{verb:"nope"}])assert.notEqual(call(b).code,200,JSON.stringify(b));
assert.equal(handlePick(dir,{verb:"draft",key:"bad key",id:card.id,choice:0}).code,400);
// Draft, edit, okay: the okay needs the hash of the words shown, and a second okay is a no-op.
let r=call({verb:"draft",choice:0});assert.equal(r.code,200);assert.equal(r.body.pick.status,"draft");assert.equal(r.body.pick.answer,"Add the exception");
r=call({verb:"words",words:"@aerfan on S1: adding it.\r\n\r\nWhy: line 4076."});assert.equal(r.code,200);const hash=r.body.pick.hash;
assert.equal(call({verb:"words",words:"x <!-- hidden -->"}).code,400);
assert.equal(call({verb:"ok",hash:"00000000"}).code,409);
assert.equal(okayed({cards:[card]},readPicks(dir).picks[KEY]).length,0);
assert.match(call({verb:"ok",hash,words:"@aerfan on S1: an unsaved edit"}).body.output,/not saved/);
r=call({verb:"ok",hash,words:"@aerfan on S1: adding it.\r\n\r\nWhy: line 4076.\n"});assert.equal(r.code,200);assert.equal(r.body.already,undefined);
const saved=readPicks(dir).picks[KEY][card.id];assert.equal(saved.status,"okayed");assert.equal(saved.words,"@aerfan on S1: adding it.\n\nWhy: line 4076.");
assert.equal(okayed({cards:[card]},readPicks(dir).picks[KEY]).length,1);
r=call({verb:"ok",hash});assert.equal(r.body.already,true);
assert.equal(call({verb:"words",words:"other words"}).code,409);
assert.equal(readPicks(dir).picks[KEY][card.id].hash,hashText(saved.words));
// An okayed pick can still be changed while the card is open (a failed write must never trap the PR); the new words
// need their own okay.
r=call({verb:"draft",choice:1});assert.equal(r.code,200);assert.equal(r.body.pick.status,"draft");
assert.equal(okayed({cards:[card]},readPicks(dir).picks[KEY]).length,0);
call({verb:"ok",hash:r.body.pick.hash});assert.equal(call({verb:"cancel"}).code,200);assert.deepEqual(readPicks(dir).picks,{});
// A posted or GitHub-answered card takes no new pick.
lane(true,"posted");writeFileSync(join(dir,"docs-picks.json"),"{}");assert.match(call({verb:"draft",choice:0}).body.output,/Already answered from Pitwall/);
lane(true,"answered");assert.match(call({verb:"draft",choice:0}).body.output,/on GitHub/);
// Cancel removes a draft only.
lane();call({verb:"draft",choice:1});assert.equal(call({verb:"cancel"}).code,200);assert.deepEqual(readPicks(dir).picks,{});
// A refusing voice check keeps the words from the okay.
const bad=join(dir,"check.mjs");writeFileSync(bad,'console.log("REFUSED: tooling");process.exit(1)');
r=handlePick(dir,{verb:"draft",key:KEY,id:card.id,choice:0},{checker:bad});assert.match(r.body.output,/refuses/);
assert.equal(handlePick(dir,{verb:"ok",key:KEY,id:card.id,hash:r.body.pick.hash},{checker:bad}).code,409);
// The page gets open cards first, each with your pick.
const shown=pickCards({cards:[{...card,id:"aaaaaaaa",point:"Another point",status:"posted",posted:{at:new Date().toISOString()}},card,{...card,id:"bbbbbbbb",point:"A third point",status:"answered",judged:{at:"2020-01-01T00:00:00Z"}}]},{[card.id]:{status:"draft"}});
assert.deepEqual(shown.map(c=>c.status),["open","posted"]);assert.equal(shown[0].mine.status,"draft");
// Two cards for the same words (one with its thread link and options, one without) show once, with the options.
const twins=pickCards({cards:[{...card,id:"cccccccc",link:null,options:[],pick:null},card]},{});assert.equal(twins.length,1);assert.equal(twins[0].id,card.id);
// The page's buttons send what the server accepts (the redrawn card, 2026-12-21). Post reply sends only the hash: the
// box is read-only then, so sending its text would read as an unsaved edit. Try again is cancel, the same draft, the edit.
{
  const page=readFileSync(new URL("./index.html",import.meta.url),"utf8");
  const pkBody=vm.runInNewContext("("+page.slice(page.indexOf("function pkBody("),page.indexOf("const pkAt ="))+")",{pkVal:(k,d="")=>d});
  const PK=new Map(),val=(k,d="")=>PK.has(k)?PK.get(k):d,go=(act,a={},v=val)=>call(pkBody(act,KEY,card.id,a,v));
  call({verb:"cancel"});lane();
  let x=go("review",{sel:"0"});assert.equal(x.code,200,x.body.output);assert.equal(x.body.pick.choice,0);
  assert.equal(go("ok",{hash:x.body.pick.hash}).code,200,"Post reply from the read-only box goes through");
  assert.equal(pkBody("ok",KEY,card.id,{hash:"h"}).words,undefined);
  call({verb:"cancel"});
  PK.set("a-"+card.id,"Add it on the phone only");PK.set("w-"+card.id,"the frame");
  x=go("review",{sel:"own"});assert.equal(x.code,200);assert.equal(x.body.pick.answer,"Add it on the phone only");
  PK.set("t-"+card.id,"@aerfan adding it on the phone only.");x=go("save");assert.equal(x.code,200);assert.equal(x.body.pick.edited,true);
  assert.equal(go("ok",{hash:x.body.pick.hash}).code,200,"an edit saved with Save words posts");
  const was=readPicks(dir).picks[KEY][card.id];assert.equal(was.status,"okayed");
  assert.equal(go("cancel").code,200);x=go("redraft",was);assert.equal(x.code,200);
  x=go("save",{words:was.words},(_,d)=>d);assert.equal(x.body.pick.words,was.words);assert.equal(x.body.pick.status,"draft");
  call({verb:"cancel"});
}
console.log("Docs pick checks passed");
