import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { addPick, clearPicks, isPicked, isSelective, markDone, mayStart, modeOf, modeView, openPicks, pickKey, removePick, setMode, MAX_PICKS, KEEP_DONE } from "./modes.mjs";

let n = 0; const ok = (name, fn) => { fn(); n++; console.log(`ok ${n} ${name}`); };
const T = "2026-12-21T10:00:00.000Z";

ok("keys: numbers for the builder, owner/repo#n for reviews, nothing else", () => {
  assert.equal(pickKey("builder", "3216"), "3216");
  assert.equal(pickKey("reviews", "acme/app#12@" + "a".repeat(40)), "acme/app#12");
  assert.equal(pickKey("reviews", "acme/app#12"), "acme/app#12");
  assert.equal(pickKey("reviews", "12", "acme/app"), "acme/app#12");
  for (const [part, v] of [["builder", "0"], ["builder", "12;rm"], ["builder", "acme/app#1"], ["reviews", "12"], ["reviews", "acme/app#0"], ["reviews", "../x#1"], ["other", "1"], ["reviews", "acme/app#1@xyz"]])
    assert.equal(pickKey(part, v), null, `${part} ${v}`);
});

ok("an old control file is Auto with no picks, and Auto lets everything start", () => {
  const c = { builder: { state: "on" } };
  assert.equal(modeOf(c, "builder"), "auto");
  assert.equal(isSelective(c, "reviews"), false);
  assert.equal(mayStart(c, "builder", "1"), true);
  assert.deepEqual(openPicks(c, "builder"), []);
  assert.equal(modeView(c, "builder").line.startsWith("Auto"), true);
});

ok("Selective with nothing picked starts nothing", () => {
  const c = {};
  setMode(c, "builder", "selective", { now: T });
  assert.equal(mayStart(c, "builder", ["1", "2"]), false);
  assert.equal(mayStart(c, "builder", []), false);
  assert.match(modeView(c, "builder").line, /nothing picked yet/);
  assert.equal(modeView(c, "builder").finished, true);
});

ok("seeding keeps the old Up next list as picks, once", () => {
  const c = {};
  assert.deepEqual(setMode(c, "builder", "selective", { seed: ["5", "6", "5", "bad"], now: T }), { changed: true, added: 2 });
  assert.deepEqual(openPicks(c, "builder").map((p) => p.key), ["5", "6"]);
  assert.deepEqual(setMode(c, "builder", "selective", { seed: ["7"] }), { changed: false, added: 0 });
});

ok("a pick lets only its own key (or a linked one) start", () => {
  const c = {};
  setMode(c, "builder", "selective", { now: T });
  addPick(c, "builder", "42", T);
  assert.equal(mayStart(c, "builder", "41"), false);
  assert.equal(mayStart(c, "builder", ["3300", "42"]), true);
  assert.equal(isPicked(c, "builder", 42), true);
  assert.equal(addPick(c, "builder", "42", T), false);
});

ok("done picks stop counting, the line says so, and done ones can be cleared", () => {
  const c = {};
  setMode(c, "reviews", "selective", { now: T });
  addPick(c, "reviews", "acme/app#1", T); addPick(c, "reviews", "acme/app#2", T);
  let v = modeView(c, "reviews", (p) => ({ state: p.key.endsWith("#1") ? "running" : "next", title: "t" }));
  assert.equal(v.left, 2); assert.match(v.line, /2 of 2 picks are still open/);
  markDone(c, "reviews", "acme/app#1", "Review posted.", "2026-12-21T11:00:00.000Z");
  assert.equal(mayStart(c, "reviews", "acme/app#1"), false);
  v = modeView(c, "reviews", () => ({ state: "next" }));
  assert.match(v.line, /1 of 2 picks are still open/);
  assert.equal(v.picks.at(-1).state, "done");
  assert.equal(v.picks.at(-1).why, "Review posted.");
  markDone(c, "reviews", "acme/app#2", "Review posted.");
  v = modeView(c, "reviews");
  assert.equal(v.finished, true); assert.equal(v.line, "Pitwall reviews only what you start here. Nothing starts by itself.");
  assert.equal(clearPicks(c, "reviews", "done"), 2);
  assert.throws(() => clearPicks(c, "reviews", "some"));
});

ok("what may start beside the picks is said and listed, only in Selective; a pick can carry its own label", () => {
  const c = {}, also = { title: "Your requests", line: "Your requests start too.", items: [{ ref: "REQ-1", state: "moving", why: "PR 7 is in review." }] };
  assert.equal(modeView(c, "builder", undefined, also).also, undefined);
  setMode(c, "builder", "selective", { now: T }); addPick(c, "builder", "9", T);
  const v = modeView(c, "builder", () => ({ state: "next", label: "Waits", why: "Waits for PR 5." }), also);
  assert.equal(v.also.items.length, 1); assert.match(v.line, /New builds start only from your picks\. Your open PRs still get fixes and merges\. 1 of 1 pick is still open\. Your requests start too\./);
  assert.equal(v.picks[0].label, "Waits"); assert.ok(!/nothing else starts/i.test(v.line));
  assert.equal(modeView(c, "builder").also, undefined);
});

ok("held picks: nothing else starts and the line says they can't start", () => {
  const c = {};
  setMode(c, "builder", "selective", { now: T });
  addPick(c, "builder", "9", T);
  const v = modeView(c, "builder", () => ({ state: "held", why: "Labelled Needs review." }));
  assert.equal(v.finished, true);
  assert.match(v.line, /1 pick can't start/);
});

ok("a done item can be picked again, and remove drops it", () => {
  const c = {};
  setMode(c, "builder", "selective", { now: T });
  addPick(c, "builder", "8", T); markDone(c, "builder", "8", "merged");
  assert.equal(addPick(c, "builder", "8", T), true);
  assert.equal(openPicks(c, "builder").length, 1);
  assert.equal(removePick(c, "builder", "8"), true);
  assert.equal(mayStart(c, "builder", "8"), false);
});

ok("limits: at most MAX_PICKS open, KEEP_DONE done kept, bad input refused", () => {
  const c = {};
  setMode(c, "builder", "selective", { now: T });
  for (let i = 1; i <= MAX_PICKS; i++) addPick(c, "builder", String(i), T);
  assert.throws(() => addPick(c, "builder", "999", T), /At most/);
  for (let i = 1; i <= MAX_PICKS; i++) markDone(c, "builder", String(i), "done");
  assert.equal(c.modes.builder.picks.length, KEEP_DONE);
  assert.throws(() => addPick(c, "builder", "x", T));
  assert.throws(() => setMode(c, "builder", "manual"));
  assert.throws(() => setMode(c, "base", "auto"));
});

ok("back to Auto keeps the picks list but lets everything start", () => {
  const c = {};
  setMode(c, "builder", "selective", { now: T });
  addPick(c, "builder", "3", T);
  setMode(c, "builder", "auto", { now: T });
  assert.equal(mayStart(c, "builder", "77"), true);
  assert.equal(openPicks(c, "builder").length, 1);
});

ok("a broken modes entry reads as Auto and is repaired on write", () => {
  const c = { modes: { builder: { mode: "weird", picks: [{ key: "x" }, null, { key: "4", at: T }] } } };
  assert.equal(modeOf(c, "builder"), "auto");
  addPick(c, "builder", "5", T);
  assert.deepEqual(c.modes.builder.picks.map((p) => p.key), ["4", "5"]);
});

const demo = await import("../server/demo.mjs");
const { validateRoleSetting } = await import("./provider-settings.mjs");
const server = readFileSync(new URL("../server/server.mjs", import.meta.url), "utf8");
const gate = server.slice(server.indexOf("const SET_KEYS ="), server.indexOf("// ---- logs:"));
const argsFor = runInNewContext(`${gate}\nargsFor`, { CFG: { setKeys: [] }, DEMO: true, demo, cache: { data: {} }, validateRoleSetting, loadRouteConfig: demo.routeConfig });

ok("the server lets through only well-formed mode and pick verbs", () => {
  for (const [verb, args] of [["mode", ["reviews", "selective", "keep"]], ["mode", ["builder", "auto", "empty"]], ["pick", ["builder", "1196"]], ["unpick", ["builder", "433"]], ["unpick", ["reviews", "octo-org/storefront#1219"]], ["picks-clear", ["builder", "done"]], ["picks-clear", ["reviews", "all"]]])
    assert.deepEqual(Array.from(argsFor(verb, args)), args, `${verb} ${args}`);
  for (const [verb, args] of [["mode", ["reviews", "selective"]], ["mode", ["base", "auto", "empty"]], ["mode", ["builder", "manual", "keep"]], ["mode", ["builder", "auto", "keep", "x"]],
    ["pick", ["reviews", "12"]], ["pick", ["builder", "0"]], ["pick", ["builder", "12; rm -rf /"]], ["pick", ["builder"]], ["unpick", ["reviews", "12"]], ["unpick", ["reviews", "../x#1"]], ["unpick", ["builder", "a#1"]],
    ["picks-clear", ["builder", "some"]], ["picks-clear", ["docker", "all"]]])
    assert.equal(argsFor(verb, args), null, `refuses ${verb} ${args}`);
});

ok("demo: Selective keeps Up next as picks, Pick and Remove work, Auto again", () => {
  assert.equal(demo.state().modes.reviews.mode, "auto");
  assert.equal(demo.act("mode", ["reviews", "selective", "keep"]).ok, true);
  let v = demo.state().modes.reviews;
  assert.equal(v.mode, "selective");
  assert.equal(v.picks.length, 2);
  assert.ok(v.picks.some((p) => p.state === "held"), "the docs PR can't start");
  assert.equal(demo.act("review", ["1222"]).ok, true);
  assert.ok(demo.state().modes.reviews.picks.some((p) => p.key === "octo-org/storefront#1222"));
  assert.equal(demo.act("unpick", ["reviews", "octo-org/storefront#1222"]).ok, true);
  assert.ok(!demo.state().modes.reviews.picks.some((p) => p.key === "octo-org/storefront#1222"));
  assert.equal(demo.act("mode", ["builder", "selective", "empty"]).ok, true);
  assert.match(demo.state().modes.builder.line, /nothing picked yet/);
  assert.equal(demo.act("pick", ["builder", "1196"]).ok, true);
  assert.equal(demo.state().modes.builder.picks[0].kind, "pr");
  assert.equal(demo.act("mode", ["builder", "auto", "empty"]).ok, true);
  assert.equal(demo.state().modes.builder.mode, "auto");
});

console.log(`${n} passed`);
