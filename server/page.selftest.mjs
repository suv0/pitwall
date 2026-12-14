// Page text rules that a regression would silently break (Truth pass, 14 Dec).
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const page = readFileSync(new URL("./index.html", import.meta.url), "utf8");
// One time formatter: times go through when()/hm() in the panel's zone, never the browser's locale or zone.
assert.equal(/toLocale(Time|Date)String\(|toLocaleString\(\s*(undefined|\[\])\s*,\s*\{[^}]*(hour|month)/.test(page), false, "a time is formatted with the browser locale; use when() or hm()");
// A paused builder must say what it does to merges, and Codex must not claim a fixed "available".
assert.ok(page.includes("Merges stop too."), "the paused builder help says merges stop");
assert.equal(page.includes("Available for eligible tasks."), false, "Codex status comes from its meter");
assert.equal(page.includes("reached its weekly target"), false, "100% reads as used up, not a target");
console.log("page selftest ok");
