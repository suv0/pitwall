import assert from "node:assert/strict";
import { LANE_KEYS, SWITCHES, STOPPABLE, prsOn, prsState, workAllowed } from "./lanes.mjs";

assert.deepEqual(LANE_KEYS, ["reviews", "builder", "prs"]);
assert.deepEqual(SWITCHES, ["reviews", "builder", "prs", "base", "docker"]);
assert.ok(!STOPPABLE.includes("docker"));

const c = (reviews, builder, prs) => ({ reviews: { state: reviews }, builder: { state: builder }, ...(prs ? { prs: { state: prs } } : {}) });
for (const reviews of ["on", "paused", "stopped"]) for (const builder of ["on", "paused", "stopped"]) {
  assert.equal(prsOn(c(reviews, builder, "on")), true, `on stays on with Review ${reviews} and Builder ${builder}`);
  assert.equal(prsOn(c(reviews, builder, "paused")), false);
  assert.equal(prsOn(c(reviews, builder, "stopped")), false);
}
assert.equal(prsState(c("on", "paused")), "paused", "an old control file follows the builder");
assert.equal(prsState(c("paused", "on")), "on");
assert.equal(prsState({ prs: { state: "odd" }, builder: { state: "on" } }), "paused");
assert.equal(prsState(null), "paused");

assert.deepEqual(workAllowed(c("stopped", "stopped", "on"), { builderMode: "off" }), { prs: true, builds: false, any: true });
assert.deepEqual(workAllowed(c("on", "on", "paused"), { builderMode: "normal" }), { prs: false, builds: true, any: true });
assert.equal(workAllowed(c("on", "stopped", "stopped"), { builderMode: "off" }).any, false);
console.log("lanes: ok");
