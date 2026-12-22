import assert from "node:assert/strict";
import {classifyMissing,pickChecker,sameFindings,decide,holdsPick} from "./prepared-flow.mjs";

const pool=[{tool:"codex",model:"gpt-6.3-astra"},{tool:"codex",model:"gpt-6.2-astra"},{tool:"codex",model:"gpt-6.1-sol"},{tool:"codex",model:"gpt-6-sol"}];
// The rechecker is never the writer and prefers another family.
assert.equal(pickChecker(pool,"codex gpt-6.3-astra").model,"gpt-6.1-sol");
assert.equal(pickChecker(pool,"codex gpt-6.3-astra",["codex gpt-6.1-sol"]).model,"gpt-6-sol");
assert.equal(pickChecker([{tool:"codex",model:"a-x"}],"codex a-x"),null);

const m=classifyMissing(["Neither changed PostgreSQL integration suite has a recorded run.","No unit spec for the empty list"]);
assert.equal(m.full.length,1);assert.equal(m.codex.length,1);

assert.ok(sameFindings(["A b.","c"],["c","a  b"]));
assert.ok(!sameFindings([],[]));

const rev=(i)=>({patch:"p"+i,sha256:"s"+i,by:"codex gpt-6.3-astra"});
const f=(revs,checks)=>({n:"1",revisions:revs,checks});
assert.equal(decide(f([rev(0)],[])).state,"check");
// Findings go back to be fixed.
assert.equal(decide(f([rev(0)],[{rev:0,verdict:"changes",findings:["x"],missing:[]}])).state,"repair");
// Only full-run checks left: ready, they pass forward.
const r=decide(f([rev(0)],[{rev:0,verdict:"hold",findings:[],missing:["needs Docker integration run"]}]));
assert.equal(r.state,"ready");assert.equal(r.full.length,1);
// A repair that changed nothing stops with a card.
assert.equal(decide(f([rev(0),rev(1)],[{rev:0,verdict:"changes",findings:["x"],missing:[]},{rev:1,verdict:"changes",findings:["x"],missing:[]}])).state,"card");
// The round cap stops with a card.
assert.equal(decide(f([rev(0),rev(1),rev(2)],[{rev:0,verdict:"changes",findings:["x"],missing:[]},{rev:1,verdict:"changes",findings:["y"],missing:[]},{rev:2,verdict:"changes",findings:["z"],missing:[]}]),2).state,"card");
assert.equal(decide(f([rev(0),rev(1)],[{rev:1,verdict:"pass",findings:[],missing:[]}])).state,"ready");
assert.ok(holdsPick({state:"repair"}));assert.ok(!holdsPick({state:"ready"}));assert.ok(!holdsPick(null));
assert.equal(classifyMissing(["a spec for the framework adapter","the stack trace test"]).full.length,0);
assert.equal(classifyMissing(["a Redis run","checked manually"]).codex.length,0);
// A pass that still lists findings is not ready.
assert.equal(decide(f([rev(0)],[{rev:0,verdict:"pass",findings:["x"],missing:[]}])).state,"repair");
console.log("prepared-flow selftest ok");
