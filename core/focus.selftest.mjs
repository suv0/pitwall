// node core/focus.selftest.mjs: review focus (2.27.0). The pure rules, the starter reviewer obeying it (fake gh, --plan,
// no model runs), persistence across processes, Do next during a focus, the pace brake, the demo and the server's refusals.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { activeFocus, focusDecision, focusLine, makeFocus, nextFocus, parseFocusArgs, readFocus, teamView, writeFocus, TIMERS } from "./focus.mjs";
import { fakeGh, rmDir, run, tempDir } from "./testkit.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const T0 = Date.parse("2026-12-14T10:00:00Z"), H = 3600_000;
let n = 0; const ok = (name, fn) => { fn(); n++; console.log(`ok ${n} ${name}`); };

// ---- the pure rules -----------------------------------------------------------------------------------------------------
ok("arguments: logins and a fixed timer only", () => {
  assert.deepEqual(parseFocusArgs("alice,bob", "4"), { people: ["alice", "bob"], hours: 4 });
  assert.deepEqual(parseFocusArgs("none", "0"), { people: [], hours: 0 });
  for (const [p, h] of [["alice;rm -rf", "0"], ["alice", "5"], ["alice", "-1"], ["", "0"], ["a--b", "0"], ["-alice", "0"], [Array(11).fill("a").map((x, i) => x + i).join(","), "0"], ["alice", "0x1"]])
    assert.throws(() => parseFocusArgs(p, h), `refuses ${p} ${h}`);
  assert.throws(() => parseFocusArgs("mallory", "0", ["alice", "bob"]), /Not on the team list: mallory/);
  assert.deepEqual(parseFocusArgs("Alice", "0", ["alice"]).people, ["Alice"], "team list match ignores case");
});
ok("a focus with a timer ends by itself; without one it lasts", () => {
  const f = makeFocus(["bob"], 2, T0);
  assert.equal(f.until, new Date(T0 + 2 * H).toISOString());
  assert.ok(activeFocus(f, T0 + H));
  assert.equal(activeFocus(f, T0 + 2 * H + 1), null);
  assert.ok(activeFocus(makeFocus(["bob"], 0, T0), T0 + 1000 * H));
  assert.equal(activeFocus({ people: [], since: "x", until: null }, T0), null);
});
ok("only focused authors start; others wait with the reason", () => {
  const f = makeFocus(["Bob"], 0, T0);
  assert.equal(focusDecision({ focus: f, author: "bob", nowMs: T0 }).ok, true, "case-insensitive");
  const d = focusDecision({ focus: f, author: "alice", nowMs: T0 });
  assert.equal(d.ok, false); assert.match(d.why, /Paused: focus on Bob/);
  assert.equal(focusDecision({ focus: null, author: "alice" }).ok, true, "no focus: everyone");
});
ok("Do next during the focus beats it; a pick from before it does not", () => {
  const f = makeFocus(["bob"], 0, T0);
  assert.equal(focusDecision({ focus: f, author: "alice", pickedAt: T0 + 60_000, nowMs: T0 + H }).ok, true);
  assert.equal(focusDecision({ focus: f, author: "alice", pickedAt: new Date(T0 + 60_000).toISOString(), nowMs: T0 + H }).ok, true, "ISO time too");
  assert.equal(focusDecision({ focus: f, author: "alice", pickedAt: T0 - 60_000, nowMs: T0 + H }).ok, false);
});
ok("adding or removing people keeps the start and the timer; a new timer restarts it", () => {
  const f = makeFocus(["bob"], 4, T0);
  const g = nextFocus(f, ["bob", "carol"], 4, T0 + H);
  assert.equal(g.since, f.since); assert.equal(g.until, f.until);
  const h = nextFocus(g, ["carol"], 1, T0 + 2 * H);
  assert.equal(h.since, f.since); assert.equal(h.until, new Date(T0 + 3 * H).toISOString());
  assert.equal(nextFocus(h, [], 0, T0), null);
  const fresh = nextFocus(f, ["dana"], 0, T0 + 5 * H); // the old one ran out: a new focus
  assert.equal(fresh.since, new Date(T0 + 5 * H).toISOString()); assert.equal(fresh.until, null);
  assert.deepEqual(TIMERS, [0, 1, 2, 4, 8, 24, 72]);
});
ok("the Team view groups by person, counts pending, puts the focus first, and keeps brake holds visible", () => {
  const rows = [
    { repo: "o/r", n: 1, author: "alice", state: "needs", title: "a" }, { repo: "o/r", n: 2, author: "alice", state: "approved" },
    { repo: "o/r", n: 3, author: "bob", state: "held", why: "pace" }, { repo: "o/r", n: 4, author: "Bob", state: "reviewing" },
    { repo: "o/r", n: 5, author: "carol", state: "paused" }, { repo: "o/r", n: 6, author: "carol", state: "bogus" },
  ];
  const t = teamView({ rows, focus: makeFocus(["bob"], 0, T0), extraPeople: ["dana"], nowMs: T0 });
  assert.deepEqual(t.people.map((p) => p.login), ["bob", "alice", "carol", "dana"]);
  const bob = t.people[0];
  assert.equal(bob.focused, true); assert.equal(bob.counts.pending, 2); assert.equal(bob.counts.held, 1);
  assert.deepEqual(bob.prs.map((p) => p.state), ["reviewing", "held"], "state order");
  assert.equal(t.people[1].counts.pending, 1); assert.equal(t.people[1].counts.approved, 1);
  assert.equal(t.people[2].prs.length, 1, "unknown states are dropped");
  assert.equal(focusLine(t), "Focus: bob · 2 PRs; everyone else paused");
  assert.equal(teamView({ rows, focus: makeFocus(["bob"], 1, T0), nowMs: T0 + 2 * H }).focus, null, "an ended focus shows as none");
});
ok("the focus file round-trips and survives a missing or broken file", () => {
  const d = tempDir("focus-file"), f = join(d, "sub", "focus.json");
  assert.equal(readFocus(f), null);
  writeFocus(f, makeFocus(["bob"], 0, T0));
  assert.deepEqual(readFocus(f).people, ["bob"]);
  writeFileSync(f, "{not json"); assert.equal(readFocus(f), null);
  writeFocus(f, null); assert.equal(activeFocus(readFocus(f)), null, "ending writes an empty focus");
  rmDir(d);
});

// ---- the starter reviewer obeys it (fake gh, --plan: reads GitHub, starts nothing) ----------------------------------------
{
  const root = tempDir("focus-tick"), data = join(root, "data"), cfgFile = join(root, "reviewer.json");
  mkdirSync(data, { recursive: true });
  writeFileSync(cfgFile, JSON.stringify({ repos: ["o/r"], trustedAuthors: ["alice", "bob"], dataDir: data }));
  const A = "a".repeat(40), B = "b".repeat(40);
  const prs = [{ number: 1, title: "alice's", author: { login: "alice" }, isDraft: false, headRefOid: A, updatedAt: "2026-01-01T00:00:00Z", labels: [], url: "u1" },
    { number: 2, title: "bob's", author: { login: "bob" }, isDraft: false, headRefOid: B, updatedAt: "2026-01-02T00:00:00Z", labels: [], url: "u2" }];
  const gh = fakeGh(root), env = gh.env({ PITWALL_DATA: join(root, "pitwall") });
  gh.setReply({ reply: { "pr list": prs, "pr view": { files: [{ path: "a.js", additions: 3, deletions: 1 }] }, "pr diff": "diff --git a/a.js b/a.js\n+x\n" } });
  const TICK = join(HERE, "..", "reviewer", "tick.mjs"), BRAIN = join(HERE, "..", "reviewer", "brain.mjs");
  const plan = () => { const r = run(TICK, ["--config", cfgFile, "--plan"], env); assert.equal(r.code, 0, r.err); return JSON.parse(r.out); };
  const brain = (...a) => run(BRAIN, ["--config", cfgFile, ...a], env);
  const started = (p) => p.wouldStart.map((r) => r.key).sort();

  ok("no focus: both PRs would start", () => assert.deepEqual(started(plan()), ["o/r#1", "o/r#2"]));
  ok("the brain refuses a stranger and a bad timer, and accepts the team", () => {
    assert.equal(brain("focus", "mallory", "0").code, 1);
    assert.equal(brain("focus", "bob", "3").code, 1);
    const r = brain("focus", "bob", "0");
    assert.equal(r.code, 0, r.out + r.err); assert.match(r.out, /Focus on bob until you end it/);
  });
  ok("a new process (a restart) reads the saved focus: only bob's PR starts; alice's waits, paused by focus", () => {
    const p = plan();
    assert.deepEqual(started(p), ["o/r#2"]);
    const row = p.report.find((r) => r.key === "o/r#1");
    assert.equal(row.ok, false); assert.match(row.why, /Paused: focus on bob/); assert.equal(row.paused, "focus");
  });
  ok("the brain shows the focus and each person's PRs", () => {
    writeFileSync(join(data, "state.json"), JSON.stringify({ lastReport: plan().report, paceHeld: { "o/r#2": { head: B, why: "pace brake: Codex would run out", until: new Date(Date.now() + H).toISOString() } } }));
    const s = JSON.parse(brain("--json").out);
    assert.deepEqual(s.team.focus.people, ["bob"]);
    const bob = s.team.people.find((p) => p.login === "bob"), alice = s.team.people.find((p) => p.login === "alice");
    assert.equal(bob.focused, true); assert.equal(bob.prs[0].state, "held", "focus changes order, not limits: the brake still holds bob's PR");
    assert.match(bob.prs[0].why, /builds go first/);
    assert.equal(alice.prs[0].state, "paused");
  });
  ok("Do next on alice's paused PR during the focus lets it start; the pick time is saved", () => {
    writeFileSync(join(data, "state.json"), JSON.stringify({ lastReport: plan().report }));
    const r = brain("review", `o/r#1@${A}`);
    assert.equal(r.code, 0, r.out + r.err);
    const c = JSON.parse(readFileSync(join(data, "control.json"), "utf8"));
    assert.ok(Date.parse(c.reviewFirstAt[`o/r#1@${A}`]) >= Date.parse(readFocus(join(data, "focus.json")).since));
    assert.deepEqual(started(plan()), ["o/r#1", "o/r#2"]);
  });
  ok("a pick from before the focus does not slip past it", () => {
    const c = JSON.parse(readFileSync(join(data, "control.json"), "utf8"));
    c.reviewFirstAt[`o/r#1@${A}`] = "2020-01-01T00:00:00Z";
    writeFileSync(join(data, "control.json"), JSON.stringify(c));
    assert.deepEqual(started(plan()), ["o/r#2"]);
  });
  ok("a focus whose timer ran out is ignored; ending it frees everyone", () => {
    writeFileSync(join(data, "focus.json"), JSON.stringify({ people: ["bob"], since: "2020-01-01T00:00:00Z", until: "2020-01-01T01:00:00Z" }));
    assert.deepEqual(started(plan()), ["o/r#1", "o/r#2"]);
    assert.equal(brain("focus", "bob", "0").code, 0);
    assert.equal(brain("focus", "none", "0").code, 0);
    assert.equal(activeFocus(readFocus(join(data, "focus.json"))), null);
    assert.deepEqual(started(plan()), ["o/r#1", "o/r#2"]);
  });
  rmDir(root);
}

// ---- the combined brain routes the verb; the demo and the server's gate --------------------------------------------------
const { route } = await import("../brains/merge.mjs");
ok("brains/both.mjs sends focus to the reviewer", () => assert.deepEqual(route("focus", ["bob", "0"]), [{ name: "reviewer", args: ["focus", "bob", "0"] }]));
const demo = await import("../server/demo.mjs");
ok("the demo focuses, pauses the others, and ends", () => {
  assert.equal(demo.act("focus", ["mallory", "0"]).ok, false);
  assert.equal(demo.act("focus", ["dana", "4"]).ok, true);
  const t = demo.state().team;
  assert.deepEqual(t.focus.people, ["dana"]); assert.equal(t.focus.hours, 4);
  assert.ok(t.people[0].focused && t.people[0].login === "dana");
  assert.ok(t.people.filter((p) => !p.focused).every((p) => p.prs.every((r) => !["needs", "next", "held"].includes(r.state))), "nobody else has a PR that would start");
  assert.equal(demo.act("focus", ["none", "0"]).ok, true);
  assert.equal(demo.state().team.focus, null);
});
const server = readFileSync(new URL("../server/server.mjs", import.meta.url), "utf8");
const gate = server.slice(server.indexOf("const SET_KEYS ="), server.indexOf("// ---- logs:"));
const argsFor = runInNewContext(`${gate}\nargsFor`, { CFG: {}, DEMO: true, demo, cache: { data: {} }, validateRoleSetting: () => {}, loadRouteConfig: () => ({}) });
ok("the server lets through logins and a fixed timer only", () => {
  assert.deepEqual(Array.from(argsFor("focus", ["bob,carol-x", "24"])), ["bob,carol-x", "24"]);
  assert.deepEqual(Array.from(argsFor("focus", ["none", "0"])), ["none", "0"]);
  for (const a of [["bob", "5"], ["none", "4"], ["bob;calc", "0"], ["--help", "0"], ["bob", ""], ["bob"], ["bob", "0", "x"], [Array(11).fill("a").join(","), "0"], ["../etc", "0"], ["https://x.y", "0"]])
    assert.equal(argsFor("focus", a), null, `refuses ${JSON.stringify(a)}`);
});
console.log(`focus selftest: ${n} checks passed`);
