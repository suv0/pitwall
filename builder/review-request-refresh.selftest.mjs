import assert from "node:assert/strict";
import * as lane from "./repo-prs.mjs";
const head="a".repeat(40),old="b".repeat(40);
const pr={head,requested:["reviewer-a"],reviews:[{by:"reviewer-b",state:"APPROVED",commit:old,at:"2026-12-29T10:00:00Z"},{by:"reviewer-c",state:"APPROVED",commit:old,at:"2026-12-29T10:01:00Z"},{by:"reviewer-a",state:"CHANGES_REQUESTED",commit:old,at:"2026-12-29T10:02:00Z"}]};
assert.equal(typeof lane.pendingReviewRequests,"function");
assert.deepEqual(lane.pendingReviewRequests(pr,{requested:head},["reviewer-a","reviewer-b","reviewer-c"]),["reviewer-b","reviewer-c"]);
assert.deepEqual(lane.pendingReviewRequests(pr,{requested:head,requestedWho:["reviewer-b"]},["reviewer-a","reviewer-b","reviewer-c"]),["reviewer-c"]);
assert.deepEqual(lane.pendingReviewRequests(pr,{requested:old,requestedWho:["reviewer-b"]},["reviewer-b","reviewer-c"]),["reviewer-b","reviewer-c"]);
console.log("per-head review request ledger avoids duplicate requests, does not lose other reviewers");
