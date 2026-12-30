import assert from "node:assert/strict";
import * as lane from "./repo-prs.mjs";
assert.equal(typeof lane.checkoutRefspecs,"function");
assert.deepEqual(lane.checkoutRefspecs("master","docs/658-price-sale-commission-rate"),["+refs/heads/master:refs/remotes/origin/master","+refs/heads/docs/658-price-sale-commission-rate:refs/remotes/origin/docs/658-price-sale-commission-rate"]);
assert.equal(lane.checkoutRefspecs("master","master").length,1);
assert.throws(()=>lane.checkoutRefspecs("master","*"));
assert.throws(()=>lane.checkoutRefspecs("master","bad:name"));
console.log("bounded checkout fetch tests pass");
