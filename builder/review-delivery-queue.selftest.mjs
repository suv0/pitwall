import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {runReviewDelivery} from "./review-delivery-queue.mjs";
const repo="example/private", head="b".repeat(40);
function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),"pitwall-ready-queue-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  for(const s of ["policies","verified","worktrees","results"]){mkdirSync(join(root,s));}
  const put=(s,o)=>writeFileSync(join(root,s),JSON.stringify(o),"utf8");
  put("config.json",{enabled:true,repo});
  put("policies/123.json",{publication:"review",issue:123,repo,owner:"owner"});
  put("verified/123.json",{repo,issue:123,head,verifiedAt:new Date(1000000000000).toISOString(),checks:{head,passed:true},review:{head,verdict:"pass"}});
  mkdirSync(join(root,"worktrees","123-"+head.slice(0,12)));
  const calls=[];
  const args={root,expectedRepo:repo,operatorEnabled:true,mode:"local",at:1000000000000,publish:(policy,request,cwd)=>{
    calls.push({policy,request,cwd});
    return {url:"https://github.com/example/private/pull/42",headRefOid:head,isDraft:false};
  }};
  return {root,put,calls,args};
}
test("normal Windows tick publishes a checked queued PR and records it",t=>{
  const f=fixture(t);
  const out=runReviewDelivery(f.args);
  assert.equal(out.status,"opened-for-review");
  assert.equal(f.calls.length,1);
  assert.equal(JSON.parse(readFileSync(join(f.root,"results/123.json"),"utf8")).head,head);
  assert.equal(runReviewDelivery(f.args).status,"empty");
  assert.equal(f.calls.length,1);
});
test("operator pause, dry runs and wrong repository never call GitHub",t=>{
  const f=fixture(t);
  for(const o of [{operatorEnabled:false},{mode:"off"},{dryRun:true},{expectedRepo:"wrong/repo"}]){
    assert.notEqual(runReviewDelivery({...f.args,...o}).status,"opened-for-review");
  }
  assert.equal(f.calls.length,0);
});
test("do not launch publisher for stale/mismatched proof",t=>{
  const f=fixture(t);
  f.put("verified/123.json",{repo,issue:123,head,verifiedAt:new Date(1000000000000).toISOString(),checks:{head:"a".repeat(40),passed:true},review:{head,verdict:"pass"}});
  assert.equal(runReviewDelivery(f.args).status,"held");
  assert.equal(f.calls.length,0);
});
test("routing falls through a refused item and can publish the next",t=>{
  const f=fixture(t);
  f.put("verified/122.json",{repo,issue:122,head,verifiedAt:new Date(1000000000000).toISOString(),checks:{head,passed:true},review:{head,verdict:"pass"}});
  assert.equal(runReviewDelivery(f.args).status,"opened-for-review");
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].request.issue,123);
});
