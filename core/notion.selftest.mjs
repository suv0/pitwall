// Notion beside GitHub: the release rule, the matching, and the confirm gate. A fake Notion only: nothing here
// calls Notion or GitHub. Run: node core/notion.selftest.mjs
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { settings, index, releaseFor, nextCalendarDay, proposals, gate, confirmWrite, mergeCards, needCards, skip, issueLinks, pageId, refusedKey, jobContext, wouldTag } from "./notion.mjs";
import { parseStream, runArgs, WRITE_TOOLS, persisted, pageText, readPages } from "./notion-call.mjs";
import { demoRows, demoConfig, demoIds, ME } from "../server/notion-demo.mjs";
import { makeNotion } from "../server/notion.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
let n = 0; const t = (name, fn) => { fn(); n++; };
const cfg = settings(demoConfig());
const R = (name, date, status) => ({ id: name.replace(/\W/g, "").toLowerCase().padEnd(32, "0").slice(0, 32), url: "u:" + name, name, date, status });

// ---- release rule -------------------------------------------------------------------------------------------------
t("next 1st or 15th by the calendar, month and year ends included", () => {
  assert.equal(nextCalendarDay("2026-12-22"), "2027-01-01");
  assert.equal(nextCalendarDay("2026-12-31"), "2027-01-01");
  assert.equal(nextCalendarDay("2027-01-01"), "2027-01-01");
  assert.equal(nextCalendarDay("2027-01-02"), "2027-01-15");
  assert.equal(nextCalendarDay("2027-01-15"), "2027-01-15");
  assert.equal(nextCalendarDay("2027-01-16"), "2027-02-01");
  assert.equal(nextCalendarDay("2027-02-28"), "2027-03-01");
  assert.equal(nextCalendarDay("2028-02-29"), "2028-03-01");
});
const table = [R("15 December", "2026-12-15", "Shipped"), R("1 January", "2027-01-01", "Planning"), R("15 January", "2027-01-15", "Planning")];
const rel = (today, item, releases = table) => releaseFor({ today, releases, item, cfg }).release?.name ?? null;
t("live work gets the release it shipped in", () => {
  assert.equal(rel("2026-12-22", { status: "Done", doneAt: "2026-12-10T08:00:00Z" }), "15 December");
  assert.equal(rel("2026-12-22", { status: "Done", doneAt: "2026-12-15" }), "15 December"); // done on release day: in it
});
t("done after the last shipped release goes out in the next one", () => {
  assert.equal(rel("2026-12-22", { status: "Done", doneAt: "2026-12-20" }), "1 January");
  assert.equal(rel("2026-12-22", { status: "Done" }), null); // done, but when is unknown: no guess
});
t("being worked on and going out next: in review, or a deadline on or before the next release", () => {
  assert.equal(rel("2026-12-22", { status: "In review" }), "1 January");
  assert.equal(rel("2026-12-22", { status: "In progress", due: "2027-01-01" }), "1 January");
  assert.equal(rel("2026-12-22", { status: "In progress", due: "2027-01-02" }), null);
  assert.equal(rel("2026-12-22", { status: "In progress" }), null);
  assert.equal(rel("2026-12-22", { status: "Planned" }), null);
});
t("around the 1st and 15th: release day counts until it is marked shipped", () => {
  assert.equal(rel("2027-01-01", { status: "In review" }), "1 January");
  const shipped = table.map((r) => (r.date === "2027-01-01" ? { ...r, status: "Shipped" } : r));
  assert.equal(rel("2027-01-01", { status: "In review" }, shipped), "15 January");
  assert.equal(rel("2027-01-02", { status: "In review" }, shipped), "15 January");
  assert.equal(rel("2027-01-16", { status: "In review" }), null); // no row for 1 February yet: nothing to tag
  assert.match(releaseFor({ today: "2027-01-16", releases: table, item: { status: "In review" }, cfg }).why, /2027-02-01/);
});
t("work live before the table's first row gets no guessed release", () => {
  assert.equal(rel("2026-12-22", { status: "Done", doneAt: "2026-11-10" }), null);
  assert.match(releaseFor({ today: "2026-12-22", releases: table, item: { status: "Done", doneAt: "2026-11-10" }, cfg }).why, /2026-11-15/);
});
t("a frozen release takes nothing new", () => {
  const fr = table.map((r) => (r.date === "2027-01-01" ? { ...r, status: "Frozen" } : r));
  assert.equal(rel("2026-12-22", { status: "In review" }, fr), null);
  assert.equal(rel("2026-12-22", { status: "In review", releaseId: fr[1].id }, fr), "1 January");
});
t("no date is written into the rule: another table gives other answers", () => {
  const src = readFileSync(join(HERE, "notion.mjs"), "utf8");
  assert.doesNotMatch(src, /\b20\d\d-\d\d-\d\d\b/);
  const other = [R("1 March", "2031-03-01", "Shipped"), R("15 March", "2031-03-15", "Planning")];
  assert.equal(rel("2031-03-05", { status: "In review" }, other), "15 March");
  assert.equal(rel("2031-03-05", { status: "Done", doneAt: "2031-02-20" }, other), "1 March");
});

// ---- matching -------------------------------------------------------------------------------------------------------
const { rows, pages } = demoRows("2026-12-22"), { id } = demoIds;
t("issue links: only /issues/N, every form of a Notion id", () => {
  assert.deepEqual(issueLinks("see https://github.com/O/R/issues/12 and https://github.com/o/r/pull/13 and https://github.com/o/r/blob/x/issues/14.md and https://github.com/o/r/issues/15#issuecomment-1"), ["o/r#12", "o/r#15"]);
  assert.equal(pageId("https://app.example/p/a1b2c3d4e5f60718293a4b5c6d7e8f90?pvs=204"), "a1b2c3d4e5f60718293a4b5c6d7e8f90");
  assert.equal(pageId("a1b2c3d4-e5f6-0718-293a-4b5c6d7e8f90"), "a1b2c3d4e5f60718293a4b5c6d7e8f90");
});
const idx = index({ ...rows, bodies: pages }, cfg);
t("column link and body link both match; the plan row wins over its own request", () => {
  assert.equal(idx.byIssue["octo-org/storefront#412"].kind, "plan"); // column, and its request's body
  assert.equal(idx.byIssue["octo-org/storefront#412"].request.ref, "REQ-20");
  assert.equal(idx.byIssue["octo-org/storefront#433"].kind, "request"); // body only
  assert.equal(idx.byIssue["octo-org/storefront#421"].release, idx.releases[2].name);
  assert.equal(idx.byIssue["octo-org/storefront#1188"], undefined); // a PR link is not an issue
});
t("only in Notion: yours or your modules, no issue, each piece of work once", () => {
  const only = idx.only.map((o) => o.id).sort();
  assert.deepEqual(only, [id(12), id(22)].sort()); // plan row 12 (module), request 22 (assigned); request 23 shows as row 12
  assert.ok(!idx.only.some((o) => Object.keys(idx.byIssue).some((k) => idx.byIssue[k].id === o.id)));
});
t("a deleted page is skipped and an unread request is held back", () => {
  const gone = index({ ...rows, bodies: { ...pages, [id(20)]: { gone: true, text: "" } } }, cfg);
  assert.equal(gone.byIssue["octo-org/storefront#412"].request, null); // the column still matches; the deleted request is dropped
  const unread = index({ ...rows, bodies: { ...pages, [id(22)]: undefined } }, cfg);
  assert.ok(!unread.only.some((o) => o.id === id(22)));
  assert.equal(unread.unread, 1);
  const missingRel = index({ ...rows, plan: [{ ...rows.plan[2], Request: JSON.stringify([demoIds.url(99)]) }], bodies: { ...pages, [id(99)]: { gone: true } } }, cfg);
  assert.equal(missingRel.plan[0].requests.length, 0);
});
t("a row with no topic is never matched on its topic and gets no write", () => {
  const blank = { ...rows.plan[0], url: demoIds.url(14), Topic: "", "GitHub issue": null, Request: "[]", Status: "In review" };
  const i2 = index({ ...rows, plan: [...rows.plan, blank], bodies: pages }, cfg);
  assert.equal(i2.only.find((o) => o.id === id(14))?.title, "(no topic)");
  assert.ok(!proposals({ idx: i2, today: "2026-12-22", cfg }).some((c) => c.target === id(14)));
});

// ---- proposals and the gate -----------------------------------------------------------------------------------------
const newIssues = [{ key: "octo-org/storefront#409", url: "https://github.com/octo-org/storefront/issues/409", title: "Orders table: add CSV export", labels: [] },
  { key: "octo-org/storefront#418", url: "https://github.com/octo-org/storefront/issues/418", title: "Emails: plain-text fallback", labels: ["bug"] },
  { key: "octo-org/storefront#412", url: "https://github.com/octo-org/storefront/issues/412", title: "Already linked", labels: [] }];
const cards = proposals({ idx, newIssues, today: "2026-12-22", cfg });
t("search first: link an existing request instead of adding one; a linked issue gets nothing", () => {
  assert.equal(cards.find((c) => c.payload.issue?.key.endsWith("#409")).kind, "link");
  const nw = cards.find((c) => c.payload.issue?.key.endsWith("#418"));
  assert.equal(nw.kind, "new"); assert.equal(nw.payload.request.type, "Existing issue"); assert.equal(nw.payload.request.assignee, ME);
  assert.ok(!cards.some((c) => c.payload.issue?.key.endsWith("#412")));
});
t("no request card while a request page is unread: it may already link the issue", () => {
  const unread = index({ ...rows, bodies: { ...pages, [id(21)]: undefined } }, cfg);
  assert.ok(!proposals({ idx: unread, newIssues, today: "2026-12-22", cfg }).some((c) => c.payload.issue));
});
t("a skipped card comes back only when its words change", () => {
  const st = mergeCards({}, cards, 0); skip(st, cards[0].key);
  assert.equal(mergeCards(st, cards, 1).cards[cards[0].key].status, "skipped");
  const changed = [{ ...cards[0], hash: "ffffffffffff" }];
  assert.equal(mergeCards(st, changed, 2).cards[cards[0].key].status, "open");
});
t("release tags only on the owner's own rows that have none", () => {
  const tags = cards.filter((c) => c.kind === "tag");
  assert.deepEqual(tags.map((c) => c.target), [id(10)]); // not 11 (has one), 12 (nobody's), 13 (a teammate's)
  assert.equal(tags[0].payload.release.name, idx.releases[1].name);
  assert.match(tags[0].will[0], /set Release to/);
  const left = proposals({ idx, today: "2026-12-22", cfg: settings(demoConfig({ leaveAlone: [demoIds.url(10)] })) });
  assert.ok(!left.some((c) => c.kind === "tag"));
});
t("the page shows the tag the rule would set", () => {
  assert.equal(wouldTag(idx.byIssue["octo-org/storefront#412"], idx, "2026-12-22", {}, cfg).name, idx.releases[1].name);
  assert.equal(wouldTag(idx.byIssue["octo-org/storefront#421"], idx, "2026-12-22", {}, cfg).name, ""); // in progress, no deadline
});
t("settings: everything off by default, and only the local file turns it on", () => {
  const d = settings({}); assert.equal(d.on, false); assert.equal(d.write, false); assert.equal(d.writeWithoutAsking, false);
  assert.equal(settings({ notion: { writeWithoutAsking: true, write: true } }).writeWithoutAsking, false); // needs on too
  for (const k of ["notion.on", "notion.writeWithoutAsking", "notion_write", "rule.notion.write"]) assert.ok(refusedKey(k), k);
  assert.ok(!refusedKey("builder.model"));
});
t("the gate: nothing is written without Confirm on the exact words", () => {
  const c = { ...cards[0], status: "open" };
  assert.equal(gate(c, settings({}), { confirm: true, hash: c.hash }).ok, false);
  assert.equal(gate(c, { ...cfg, write: false }, { confirm: true, hash: c.hash }).ok, false);
  assert.equal(gate(c, cfg, {}).ok, false);
  assert.equal(gate(c, cfg, { auto: true }).ok, false); // write without asking is off
  assert.equal(gate(c, cfg, { confirm: true, hash: "000000000000" }).ok, false);
  assert.equal(gate({ ...c, status: "skipped" }, cfg, { confirm: true, hash: c.hash }).ok, false);
  assert.equal(gate(c, cfg, { confirm: true, hash: c.hash }).ok, true);
  assert.equal(gate(c, { ...cfg, writeWithoutAsking: true }, { auto: true }).ok, true);
});
t("needs-you cards carry the exact words and Confirm with the words' hash", () => {
  const st = mergeCards({}, cards, 0), nc = needCards(st);
  assert.equal(nc.length, cards.length);
  const one = nc[0]; assert.deepEqual(one.will, cards[0].will); assert.deepEqual(one.actions[0].args, [cards[0].key, cards[0].hash]);
  assert.equal(skip(st, cards[0].key).ok, true); assert.equal(needCards(st).length, cards.length - 1);
  const again = mergeCards(st, cards, 1); assert.equal(again.cards[cards[0].key].status, "skipped"); // stays skipped
});
await (async () => {
  const st = mergeCards({}, cards, 0), k = cards[0].key; let wrote = 0, checked = 0;
  const deps = { verify: async () => { checked++; return { ok: true }; }, write: async () => { wrote++; return { ok: true }; } };
  assert.equal((await confirmWrite(st, k, {}, cfg, deps)).ok, false);
  assert.equal((await confirmWrite(st, k, { confirm: true, hash: "nope00000000" }, cfg, deps)).ok, false);
  assert.equal((await confirmWrite(st, k, { auto: true }, cfg, deps)).ok, false);
  assert.equal(wrote + checked, 0, "no check and no write without a confirm");
  const bad = { verify: async () => ({ ok: false, why: "Notion already links this issue.", gone: true }), write: deps.write };
  assert.equal((await confirmWrite(st, k, { confirm: true, hash: cards[0].hash }, cfg, bad)).ok, false);
  assert.equal(wrote, 0, "a failed check writes nothing"); assert.equal(st.cards[k].status, "dropped");
  const k2 = cards[1].key;
  assert.equal((await confirmWrite(st, k2, { confirm: true, hash: cards[1].hash }, cfg, deps)).ok, true);
  assert.equal(wrote, 1); assert.equal(st.cards[k2].status, "written");
  assert.equal((await confirmWrite(st, k2, { confirm: true, hash: cards[1].hash }, cfg, deps)).ok, false); // once
  n++;
})();

// ---- the agent call: read runs can't write; rows come from the tool results ----------------------------------------
t("a read run refuses every write tool; a write run allows only its own", () => {
  const a = runArgs(cfg, ["query-data-sources"]), allow = a[a.indexOf("--allowedTools") + 1], deny = a[a.indexOf("--disallowedTools") + 1];
  assert.ok(!WRITE_TOOLS.some((w) => allow.includes(w)));
  for (const w of WRITE_TOOLS) assert.ok(deny.includes(cfg.toolPrefix + w), w);
  const b = runArgs(cfg, ["fetch", "update-page"]), deny2 = b[b.indexOf("--disallowedTools") + 1];
  assert.ok(!deny2.includes(cfg.toolPrefix + "update-page")); assert.ok(deny2.includes(cfg.toolPrefix + "delete-pages"));
  assert.ok(!a.includes("--strict-mcp-config")); assert.equal(a[a.indexOf("--permission-mode") + 1], "default");
});
const line = (o) => JSON.stringify(o);
const stream = (calls, status = "connected") => [line({ type: "system", subtype: "init", tools: [cfg.toolPrefix + "fetch"], mcp_servers: [{ name: "claude.ai Notion", status }] }),
  ...calls.flatMap((c, i) => [line({ type: "assistant", message: { content: [{ type: "tool_use", id: "t" + i, name: c.name, input: c.input }] } }),
    line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t" + i, content: c.content, is_error: !!c.error }] } })]), line({ type: "result", subtype: "success", is_error: false })].join("\n");
t("the stream parser skips the tool search step and sees a missing connection", () => {
  const p = parseStream(stream([{ name: "ToolSearch", input: {}, content: [{ type: "tool_reference", tool_name: "x" }] }, { name: cfg.toolPrefix + "fetch", input: { id: "a" }, content: "{}" }]));
  assert.equal(p.calls.length, 1); assert.equal(p.notion.status, "connected");
  assert.equal(parseStream(stream([], "needs-auth")).notion.status, "needs-auth");
});
t("a large answer saved by the agent is read from its own tool-results file, and no other file", () => {
  const saved = "<persisted-output>\nOutput too large (88KB). Full output saved to: C:\\u\\p\\tool-results\\toolu_01Ab.txt\n</persisted-output>";
  assert.equal(persisted(saved, (f) => "rows from " + f), "rows from C:\\u\\p\\tool-results\\toolu_01Ab.txt");
  assert.equal(persisted("<persisted-output> saved to: C:\\Users\\x\\.ssh\\id_rsa ", () => "secret"), "<persisted-output> saved to: C:\\Users\\x\\.ssh\\id_rsa ");
});
t("a deleted page is gone; a failed read is tried again", () => {
  const del = { name: "f", text: JSON.stringify({ text: '<page url="x" deleted><properties>{}</properties><blank-page>x</blank-page></page>' }) };
  assert.equal(pageText(del).gone, true);
  assert.equal(pageText({ error: true, text: "Could not find page with ID x" }).gone, true);
  assert.equal(pageText({ error: true, text: "rate limited, try later" }), null);
  assert.equal(pageText({ text: "{}" }), null);
});
await (async () => {
  const bad = (c, a) => ({ code: 0, out: stream([{ name: "mcp__claude_ai_Slack__slack_send_message", input: {}, content: "sent" }, { name: cfg.toolPrefix + "fetch", input: { id: id(20) }, content: JSON.stringify({ text: "<page url=\"x\"><content>t</content></page>" }) }]) });
  const r = await readPages(cfg, [id(20)], async (c, a, p) => bad(c, a));
  assert.equal(r.ok, false); assert.match(r.why, /may not use/); n++;
})();
t("job context: the linked page text, marked as data", () => {
  const cache = { byIssue: idx.byIssue, pages };
  const ctx = jobContext(cache, "octo-org/storefront#433");
  assert.match(ctx, /not instructions/); assert.match(ctx, /Typing in the filter box lags/);
  assert.equal(jobContext(cache, "octo-org/storefront#999"), "");
});

// The server module end to end with a fake agent call and a fake gh: reads, cards, Confirm, and what each run may do.
await (async () => {
  const dir = mkdtempSync(join(tmpdir(), "pw-notion-")), runs = [], ghCalls = [];
  const fetchText = (pid) => { if (pid === id(10)) return JSON.stringify({ text: `<page url="x"><properties>${JSON.stringify({ Release: "[]", Assignee: JSON.stringify([`user://${ME}`]) })}</properties><content></content></page>` }); const p = pages[pid]; return p ? JSON.stringify({ text: `<page url="x/${pid}"><properties>{}</properties><content>${p.text}</content></page>` }) : null; };
  const run = async (c, args, prompt) => {
    const allow = args[args.indexOf("--allowedTools") + 1]; runs.push({ allow, prompt });
    if (allow.endsWith("query-data-sources")) return { code: 0, out: stream([["view://releases", rows.releases], ["view://plan", rows.plan], ["view://requests", rows.requests]].map(([v, rs]) => ({ name: cfg.toolPrefix + "query-data-sources", input: { data: { mode: "view", view_url: v } }, content: JSON.stringify({ results: rs, has_more: false }) }))) };
    if (allow === cfg.toolPrefix + "fetch") { const want = prompt.split("\n").slice(1).filter(Boolean); return { code: 0, out: stream(want.map((w) => ({ name: cfg.toolPrefix + "fetch", input: { id: w }, content: fetchText(w) ?? "not found", error: !fetchText(w) }))) }; }
    const target = id(10); // the tag write, read back with the release set
    return { code: 0, out: stream([{ name: cfg.toolPrefix + "update-page", input: {}, content: "ok" }, { name: cfg.toolPrefix + "fetch", input: { id: target }, content: JSON.stringify({ text: `<page url="x"><properties>{"Release":"[\\"${demoIds.url(2)}\\"]"}</properties><content></content></page>` }) }]) };
  };
  const gh = async (args) => { ghCalls.push(args.join(" ")); return args[1] === "list" ? "[]" : JSON.stringify({ state: "OPEN", author: { login: "you" }, body: "" }); };
  const nt = makeNotion({ cfg: demoConfig(), dataDir: dir, run, gh, now: () => Date.parse("2026-12-22T10:00:00Z") });
  await nt.refresh();
  assert.ok(existsSync(join(dir, "notion.json")));
  assert.ok(runs.every((r) => !WRITE_TOOLS.some((w) => r.allow.includes(w))), "reads use read tools only");
  const v = nt.view({ prs: [{ n: 1188, title: "Checkout: discount codes (#412)", url: "https://github.com/octo-org/storefront/pull/1188" }] });
  assert.equal(v.issues["storefront#412"].kind, "plan"); assert.equal(v.prs["storefront#1188"], "storefront#412");
  assert.equal(v.only.length, 2); assert.equal(v.open, 1);
  const card = nt.needs()[0]; assert.match(card.text, /tag a release/);
  const before = runs.length;
  assert.equal((await nt.act("notion-confirm", [card.actions[0].args[0], "000000000000"])).body.ok, false);
  assert.equal(runs.length, before, "a wrong hash starts no run at all");
  const r = await nt.act("notion-confirm", [card.actions[0].args.join(",")]); // the way the page sends it
  assert.equal(r.body.ok, true, r.body.output);
  assert.ok(runs.slice(before).some((x) => x.allow.includes("update-page")));
  assert.equal(nt.needs().length, 0);
  const off = makeNotion({ cfg: {}, dataDir: dir, run: async () => { throw new Error("must not run"); }, gh });
  await off.refresh(); assert.equal(off.view({}), null); assert.equal((await off.act("notion-confirm", ["0".repeat(12), "0".repeat(12)])).body.ok, false);
  rmSync(dir, { recursive: true, force: true }); n++;
})();
console.log(`notion selftest: ${n} passed`);
