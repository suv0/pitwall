import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import * as c from "./pr-check.mjs";
const hash=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const old={base:"a",references:[],kind:"docs",authority:["decisions.md"],context:"exact"};
const current={...old,base:"b"};
const receipt={scope:hash(old),coverageComplete:true,status:"clean",head:"h"};
assert.equal(typeof c.baseDriftScopeMatch,"function");
assert.equal(c.baseDriftScopeMatch(receipt,current,"a"),true);
for(const x of [{...current,context:"changed"},{...current,references:[{head:"new"}]},{...current,authority:["other.md"]},{...current,kind:"code"}])assert.equal(c.baseDriftScopeMatch(receipt,x,"a"),false);
assert.equal(c.baseDriftScopeMatch({...receipt,coverageComplete:false},current,"a"),false);
assert.equal(c.baseDriftScopeMatch({...receipt,status:"findings"},current,"a"),false);
assert.equal(c.baseDriftScopeMatch(receipt,current,"wrong"),false);
console.log("base drift only with exact old scope, complete clean proof and unchanged context");

assert.equal(typeof c.mayBoundedBaseDelta,"function");
const x={scopeVerified:true,ancestor:true,sinceLines:28,sinceFiles:2,compactChars:26931};
assert.equal(c.mayBoundedBaseDelta(x),true);
for(const v of [{scopeVerified:false},{ancestor:false},{sinceLines:101},{sinceFiles:11},{compactChars:96001}])assert.equal(c.mayBoundedBaseDelta({...x,...v}),false);

assert.equal(c.mayBoundedBaseDelta({...x,sinceLines:67,sinceFiles:7,compactChars:86301}),true);
