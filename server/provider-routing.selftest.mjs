// Provider choices stay local-config-only. Exercise the demo, server gate and page rendering without a live brain.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as demo from "./demo.mjs";

const initial = demo.state().providerRouting;
assert.ok(initial, "demo exposes provider routing");
assert.equal(initial.roles.reviewer.auto.hold, false, 'demo has working tool bindings for screen reviews');
assert.equal(initial.providers.length >= 2, true, "demo offers peer providers");
const roles = ["builder", "reviewer", "quick", "live"];
for (const role of roles) {
  assert.equal(initial.roles[role].pick, "auto");
  assert.equal(initial.roles[role].fallbackToAuto, false);
  assert.ok(initial.roles[role].auto, `${role} has an Auto preview`);
  assert.equal(Object.hasOwn(initial.roles[role].auto, "configDir"), false, "preview omits local paths");
  assert.equal(Object.hasOwn(initial.roles[role].auto, "tokenEnv"), false, "preview omits credential environment names");
}
const peer = initial.providers.find((p) => p.kind !== "claude");
assert.ok(peer);
const pick = `${peer.id}/${peer.models[0].id}`;
assert.equal(demo.act("set", ["route.roles.builder.pick", pick]).ok, true);
assert.equal(demo.state().providerRouting.roles.builder.pick, pick);
assert.equal(demo.act("set", ["route.roles.builder.fallbackToAuto", "on"]).ok, true);
assert.equal(demo.state().providerRouting.roles.builder.fallbackToAuto, true);
assert.equal(demo.act("set", ["route.roles.builder.pick", "missing/model"]).ok, false);
assert.equal(demo.act("set", ["route.providers.command", "node"]).ok, false);
for (const key of ["route.engine.minCapability", "route.providers.codex.checkedBy", "route.capability", "route.jobCost"]) assert.equal(demo.act("set", [key, "0"]).ok, false, `demo refuses ${key}`);
assert.equal(demo.state().providerRouting.roles.builder.pick, pick, "refusal keeps the saved selection");

const { validateRoleSetting } = await import("../core/provider-settings.mjs");
const server = readFileSync(new URL("./server.mjs", import.meta.url), "utf8");
const gate = server.slice(server.indexOf("const SET_KEYS ="), server.indexOf("// ---- logs:"));
const argsFor = runInNewContext(`${gate}\nargsFor`, {
  CFG: { setKeys: ["route.providers.command", "route.roles.builder.command", "providers.shell", "route.roles.builder.pick", "route.reviewMcpConfig"] },
  DEMO: true, demo, cache: { data: {} }, validateRoleSetting, loadRouteConfig: demo.routeConfig,
});
for (const role of roles) {
  assert.deepEqual(Array.from(argsFor("set", [`route.roles.${role}.pick`, pick])), [`route.roles.${role}.pick`, pick]);
  assert.ok(argsFor("set", [`route.roles.${role}.pick`, "auto"]));
  assert.ok(argsFor("set", [`route.roles.${role}.fallbackToAuto`, "off"]));
}
for (const [key, value] of [
  ["route.roles.builder.pick", "missing/model"], ["route.roles.builder.pick", `${peer.id}/missing`],
  ["route.roles.builder.fallbackToAuto", "maybe"], ["route.roles.merge.pick", "auto"],
  ["route.roles.builder.command", "node"], ["route.providers.command", "node"], ["providers.shell", "node"],
  ["rule.route.providers.command", "node"], ["route.roles", "auto"], ["route.roles.builder", "auto"],
  ["route.roles.builder.pick", "../../program"], ["route.otherBuilder.command", "node"],
  ["route.engine.minCapability", "0"], ["rule.route.providers.checkedBy", "x"], ["route.capability", "9"], ["route.jobCost", "1"], ["engine", "{}"],
  ["rule.reviewMcpConfig", "/tmp/server.json"], ["rule.reviewAllowedTools", "Bash"], ["rule.timeoutSeconds", "30"], ["route.reviewMcpConfig", "server.json"],
]) assert.equal(argsFor("set", [key, value]), null, `server refuses ${key}=${value}`);

const page = readFileSync(new URL("./index.html", import.meta.url), "utf8");
const fragment = page.slice(page.indexOf("// Provider routing:"), page.indexOf("function settings()"));
assert.ok(fragment.startsWith("// Provider routing:"), "page has provider routing renderer");
const nodes = new Map();
const element = (id) => { if (!nodes.has(id)) nodes.set(id, { html: "", hidden: false }); return nodes.get(id); };
const state = structuredClone(demo.state());
const ctx = {
  S: state, $: element, V: element, document: { activeElement: null },
  esc: (s) => String(s ?? "").replace(/[&<>\"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])),
  when: (v) => String(v),
};
const [render, peerControl, hidesLimits] = runInNewContext(`${fragment}\n[providerRoutingView, peerControl, hidesLimits]`, ctx);
render();
assert.match(element("providerSettings").html, /Who does what/);
assert.equal((element("providerSettings").html.match(/<select /g) ?? []).length, 4);
assert.equal((element("providerSettings").html.match(/role="switch"/g) ?? []).length, 1, "fallback switch appears only for fixed picks");
assert.match(element("providerSettings").html, /Auto would choose/);
assert.match(element("providerSettings").html, /Tier [1-4]/);
assert.match(element("providerSummary").html, /Builder:/);
assert.equal(element("providerSummary").hidden, false);
state.providerRouting.providers[0].label = '<script>alert("provider")</script>';
render();
assert.ok(!element("providerSettings").html.includes('<script>alert("provider")</script>'), "provider labels are escaped");
state.providerRouting.roles.builder.pick = "removed/missing";
render();
assert.match(element("providerSettings").html, /Unavailable: removed · missing/);
state.providerRouting.roles.builder.pick = "auto";
render();
assert.equal((element("providerSettings").html.match(/role="switch"/g) ?? []).length, 0);
// Provider engine: why each job goes where, recent decisions, every provider compared; all escaped.
assert.match(element("providerSummary").html, /Right now a new job would go to/);
assert.match(element("providerSummary").html, /Light fix/);
assert.match(element("providerSettings").html, /Why each job goes where/);
assert.match(element("providerSettings").html, /Recent decisions \(4\)/);
assert.match(element("providerSettings").html, /checks it before it is pushed/);
assert.match(element("providerSettings").html, /<ul class="pcands"/);
state.providerRouting.decisions.recent[0].candidates = ['<img src=x onerror=alert(1)>'];
state.providerRouting.decisions.now[0].why = '<b onclick=x>why</b>';
render();
assert.ok(!element("providerSettings").html.includes("<img src=x") && !element("providerSummary").html.includes("<b onclick"), "decision text is escaped");
assert.equal(peerControl(), true, "a brain that offers roles hands control to the panel");
// A brain that routes by itself: readOnly shows its picks and reasons, offers no pickers, keeps the older controls.
const ro = structuredClone(demo.state().providerRouting); ro.readOnly = true; delete ro.roles.live;
state.providerRouting = ro; element("ladderCard").hidden = false;
render();
assert.equal((element("providerSettings").html.match(/<select /g) ?? []).length, 0, "read-only offers no role pickers");
assert.equal((element("providerSettings").html.match(/role="switch"/g) ?? []).length, 0);
assert.match(element("providerSettings").html, /chosen by your brain/);
assert.ok(!/Live:/.test(element("providerSummary").html) && /Builder:/.test(element("providerSummary").html), "only the roles the brain sent");
assert.equal(element("ladderCard").hidden, false, "read-only keeps the fallback ladder");
assert.equal(peerControl(), false, "read-only keeps the account and Codex controls");
// keepLimits: the pickers are offered and obeyed, and the brain's own limit controls stay on the page.
const kl = structuredClone(demo.state().providerRouting); kl.keepLimits = true;
state.providerRouting = kl; element("ladderCard").hidden = false; element("limitLine").hidden = false;
render();
assert.ok((element("providerSettings").html.match(/<select /g) ?? []).length > 0, "keepLimits still offers role pickers");
assert.equal(peerControl(), true);
assert.equal(hidesLimits(), false, "keepLimits keeps the account and Codex controls");
assert.equal(element("ladderCard").hidden, false, "keepLimits keeps the fallback ladder");
assert.equal(element("limitLine").hidden, false, "keepLimits keeps the limits line");
state.providerRouting = structuredClone(demo.state().providerRouting);
assert.equal(hidesLimits(), true, "without keepLimits the pickers replace the limit controls");
state.providerRouting = { readOnly: true, decisions: ro.decisions };
render();
assert.equal(element("providerSummary").hidden, false, "decisions alone show");
delete state.providerRouting;
render();
assert.equal(element("providerSettings").hidden, true, "old brains hide provider controls");
assert.equal(element("providerSummary").hidden, true);
demo.act("set", ["route.roles.builder.fallbackToAuto", "off"]);
demo.act("set", ["route.roles.builder.pick", "auto"]);
assert.equal(demo.act("set", ["route.roles.builder.fallbackToAuto", "on"]).ok, false, "fallback requires a fixed choice");
console.log("provider routing selftest: ok (demo choices, server refusal, conditional controls and escaping)");
