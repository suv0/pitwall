import test from "node:test";
import assert from "node:assert/strict";
import { prReadiness } from "./pr-readiness.mjs";

const now = Date.parse("2026-01-02T12:00:00Z");
const live = {
  n: 11, head: "a".repeat(40), base: "trunk", draft: false, ci: "green",
  decision: "APPROVED", approvedAtHead: ["Sam"], changesBy: [], staleApprovers: [],
};
const complete = {
  ...live, open: true, checkedAt: new Date(now).toISOString(), checkedHead: live.head,
  mergeable: "MERGEABLE", unresolvedThreads: 0, requiredApprovals: 1,
  requiredChecks: [{ name: "build", state: "pass" }], protectionsSatisfied: true,
};
let cases = 0;
function check(input, state, reason, options = {}) {
  const before = structuredClone(input);
  const result = prReadiness(input, { now, ...options });
  assert.equal(result.state, state, JSON.stringify(result));
  if (reason) assert.match([result.reason, ...result.blockers, ...result.unknowns].join(" "), reason);
  assert.deepEqual(input, before);
  cases++;
}

check(live, "unknown", /required checks/i); // The old dashboard rollup isn't evidence.
check({ ...live, wait: "merge: approved", ci: "none" }, "unknown");
check({}, "unknown");
check(null, "unknown");
check(complete, "ready");
check({ ...complete, requiredChecks: [], ci: "none", requiredApprovals: 0, decision: null, approvedAtHead: [] }, "ready");
for (const key of ["open", "head", "base", "draft", "checkedHead", "checkedAt", "mergeable", "changesBy",
  "approvedAtHead", "unresolvedThreads", "requiredApprovals", "requiredChecks", "protectionsSatisfied"]) {
  const input = { ...complete };
  delete input[key];
  check(input, "unknown");
}
for (const [delta, reason] of [
  [{ draft: true }, /draft/i], [{ open: false }, /open/i],
  [{ expectedBase: "release" }, /trunk.*release/i],
  [{ mergeable: "CONFLICTING" }, /conflict/i],
  [{ decision: "CHANGES_REQUESTED" }, /changes/i],
  [{ changesBy: ["Kai"] }, /Kai/],
  [{ decision: "REVIEW_REQUIRED" }, /review/i],
  [{ approvedAtHead: ["Sam", "sam"], requiredApprovals: 2 }, /1 of 2/i],
  [{ approvedAtHead: [], staleApprovers: ["Taylor"] }, /Taylor/],
  [{ unresolvedThreads: 2 }, /2 unresolved/i],
  [{ protectionsSatisfied: false }, /protection/i],
  [{ ci: "red" }, /fail/i], [{ ci: "waiting" }, /pending/i],
  [{ held: "owner review" }, /held/i],
]) check({ ...complete, ...delta }, "wait", reason);
for (const state of ["pending", "fail", "missing"]) {
  check({ ...complete, requiredChecks: [{ name: "linux", state }] }, "wait", /linux/);
}
for (const delta of [
  { mergeable: "UNKNOWN" }, { checkedHead: "b".repeat(40) }, { checkedBase: "other" },
  { checkedAt: now - 180001 }, { checkedAt: now + 1 }, { checkedAt: "not a date" }, { stale: true },
  { requiredChecks: [null] }, { requiredChecks: [{ name: "docs", state: "skipped" }] },
  { requiredChecks: [{ name: "", state: "pass" }] }, { requiredChecks: [{ name: "docs", state: "unknown" }] },
  { ci: "none" }, { requiredApprovals: -1 }, { approvedAtHead: [null] },
  { changesBy: Array(1) }, { approvedAtHead: Array(1) }, { stale: "true" }, { expectedBase: "" },
  { checkedAt: "2026-01-02T12:00:00" }, { unresolvedThreads: -1 }, { decision: "OTHER" }, { ci: "OTHER" }, { protectionsSatisfied: "true" },
]) check({ ...complete, ...delta }, "unknown");
check({ ...complete, checkedAt: now - 1001 }, "unknown", /stale/i, { maxAgeMs: 1000 });
check({ ...live, draft: true, ci: "red" }, "wait", /draft/i);
const mixed = prReadiness({ ...live, draft: true, ci: "red" }, { now });
assert.ok(mixed.blockers.length >= 2 && mixed.unknowns.length);
console.log(`PR readiness: ${cases} cases passed`);

import { feedback, followUpText, snapshot, prioritizeFollowUps } from "./pr-follow-up.mjs";
import { facts, verifyRows } from "./pr-evidence.mjs";

const reviewer = {login:"reviewer"};
const vote = {author:reviewer,submittedAt:"2026-12-13T15:43:42Z",state:"APPROVED",commit:{oid:"abc"}};
const comment = {author:reviewer,createdAt:"2026-12-13T15:43:35Z",body:"[minor] Adjust the divider.\n[nit] Check the screenshot."};
const change = {number:8,reviews:[vote],comments:[comment],headRefOid:"abc",baseRefName:"main",reviewDecision:"APPROVED",state:"OPEN",isDraft:false,mergeable:"MERGEABLE",statusCheckRollup:[{conclusion:"SUCCESS"}]};
const classify = (patch={},since=0) => feedback({...change,...patch},since,()=>true,()=>true);
test("later approval leaves suggestions queued on the same commit",()=>{
  assert.equal(classify().minor,true);
  assert.match(classify().reason,/fix applicable/);
  assert.equal(classify({},Date.parse(vote.submittedAt)).reason,"");
  assert.equal(classify({comments:[],reviews:[{...vote,body:"[nit] spacing"}]}).minor,true);
  assert.equal(classify({comments:[]}).reason,"");
});
test("an approval with a plain notes heading queues its suggestions",()=>{
  for (const body of ["Approving.\n\nNon-blocking nits:\n1. Move the batch size to config.","LGTM\n**Suggestions:**\n- rename x","Nits: spacing"]) {
    const r=classify({comments:[],reviews:[{...vote,body}]});
    assert.equal(r.minor,true,body);
    assert.match(r.reason,/fix applicable/);
  }
  for (const body of ["Approving. Looks good.","The nits from last time are fixed, thanks."])
    assert.equal(classify({comments:[],reviews:[{...vote,body}]}).reason,"",body);
});
test("newer, mixed, withdrawn, different-author and stale approvals never downgrade feedback",()=>{
  for (const patch of [
    {headRefOid:"def"}, {reviewDecision:"CHANGES_REQUESTED"},
    {comments:[{...comment,body:"[minor] Label\n[blocker] hold off"}]},
    {comments:[{...comment,author:{login:"other"}}]},
    {comments:[{...comment,createdAt:vote.submittedAt}]},
    {reviews:[vote,{...vote,state:"DISMISSED",submittedAt:"2026-12-13T15:44:00Z"}]},
    {comments:[{...comment,body:"Please change this"}]}
  ]) {
    assert.equal(classify(patch).minor,false);
    assert.ok(classify(patch).reason);
  }
});
const page = nodes => ({nodes,pageInfo:{hasNextPage:false}});
const observed = () => snapshot(change,"org/repo",()=>true,new Date().toISOString());
const proof = () => ({...change,mergeStateStatus:"CLEAN",baseRef:{branchProtectionRule:{requiresApprovingReviews:true,requiredApprovingReviewCount:1,requiresStatusChecks:true,requiredStatusCheckContexts:["CI"]}},
  reviewThreads:page([{isResolved:true}]),commits:{nodes:[{commit:{oid:"abc",statusCheckRollup:{contexts:page([{name:"CI",isRequired:true,status:"COMPLETED",conclusion:"SUCCESS"}])}}}]}});
test("verified facts combine classic protection and stricter ruleset requirements",()=>{
  const row=observed(), pr=proof();
  assert.equal(prReadiness({...row,...facts(row,pr,[])}).state,"ready");
  const rules=[{type:"pull_request",parameters:{required_approving_review_count:2}},{type:"required_status_checks",parameters:{required_status_checks:[{context:"test"}]}}];
  pr.reviewThreads.nodes.push({isResolved:false});
  const result=prReadiness({...row,...facts(row,pr,rules)});
  assert.equal(result.state,"wait");
  assert.match(result.blockers.join(" "),/1 of 2.*1 unresolved.*test: missing/);
});
test("uncertain evidence never means ready",()=>{
  const row=observed();
  for (const mutate of [
    p=>p.headRefOid="b",p=>p.baseRefName="other",p=>p.reviewThreads.pageInfo.hasNextPage=true,
    p=>p.mergeStateStatus="UNKNOWN",p=>p.commits.nodes[0].commit.statusCheckRollup.contexts.pageInfo.hasNextPage=true,
    p=>p.commits.nodes[0].commit.oid="other",p=>delete p.baseRef
  ]) {
    const pr=proof();mutate(pr);
    assert.notEqual(prReadiness({...row,...facts(row,pr,[])}).state,"ready");
  }
  assert.equal(prReadiness({...row,...facts(row,proof(),null)}).state,"unknown");
});
test("batch uses one rules read per base, handles inaccessible settings and data errors",()=>{
  let calls=0;
  const rows=[observed(),{...observed(),n:9}];
  const gh=args=>{calls++;return args[1]==="graphql"?{data:{repository:{p8:proof(),p9:proof()}}}:[]};
  verifyRows(rows,"org/repo",gh);
  assert.equal(calls,2);
  assert.equal(prReadiness(rows[1]).state,"ready");
  assert.equal(prReadiness(verifyRows([observed()],"org/repo",()=>{throw Error()})[0]).state,"unknown");
});
test("queue text follows current job and never attributes a previous commit's work",()=>{
  const state={prs:{8:{observedHead:"abc",pendingAction:"Queued."}},job:{target:"8",kind:"fix",head:"abc"}};
  assert.match(followUpText(8,state,"abc"),/Working/);
  assert.equal(followUpText(8,state,"def"),null);
  state.job.kind="build";
  assert.match(followUpText(8,state,"abc"),/Waiting/);
});

test("approved follow-ups are first and existing order is stable within a group",()=>{
  const jobs = [false,true,true,false].map((approvedFollowUp,id)=>({id,approvedFollowUp}));
  assert.deepEqual(prioritizeFollowUps(jobs).map(j=>j.id),[1,2,0,3]);
});
