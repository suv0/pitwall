// Keeps the owner's Notion requests in step with GitHub (23 Dec 2026). Rules: core/notion-sync.mjs. Notion by plain HTTP:
// core/notion-api.mjs. GitHub, read only: core/notion-sync-github.mjs. No agent run anywhere on this path.
// It runs in the panel server on its own timer. Nothing in the builder or the reviewer waits for it or reads it, so it
// can never hold up a PR. What it knows is in notion-sync.json in the data folder, and only this module writes that file.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { settings, sources, pageLinks, requestRefs, planRow, cardHash, mayAuto, whose, ownersFrom, stageOf, wrote, undone, line, linkLine, prName, MARK } from "../core/notion-sync.mjs";
import { notionApi, readToken } from "../core/notion-api.mjs";
import { githubFacts } from "../core/notion-sync-github.mjs";
import { activeLimit } from "../core/ghlimit.mjs";
import { realGh } from "./notion.mjs";

export const FILE = "notion-sync.json", KEEP = 300;
const NO_TOKEN = "Notion needs a token: make a connection in Notion, share the requests page with it, and name the token's file in notion.sync.tokenFile.";
// One queue for every write to Notion: one at a time, in the order they were asked for; a failed one never blocks the next.
export function makeQueue() { let last = Promise.resolve(); return (job) => { const p = last.then(job); last = p.catch(() => {}); return p; }; }

export function makeNotionSync({ cfg: CFG, dataDir, demo = null, gh = demo?.gh ?? realGh, fetch = demo?.fetch, sleep, env = process.env, queue = makeQueue(), paused = () => !demo && !!activeLimit(), getState = () => ({}), log = () => {}, now = () => Date.now() }) {
  const s = settings(CFG), file = join(dataDir, FILE), iso = () => new Date(now()).toISOString();
  let store = { rows: {}, led: {}, cards: {}, pages: {}, log: [], broken: false, issues: null, cache: { issues: {}, compare: {}, seen: {} } }, busy = false;
  if (!demo) try { store = { ...store, ...JSON.parse(readFileSync(file, "utf8")) }; } catch (e) { if (e.code !== "ENOENT") store.broken = true; } // the undo log is in there: never start over it in silence
  // A write that was running when the server stopped: nobody knows whether it landed. Undo looks before it touches it.
  for (const e of store.log) if (e.state === "writing") { e.state = "unsure"; e.note = "Pitwall stopped during this write."; }
  const save = () => { if (demo) return true; if (store.broken) return false; try { writeFileSync(file + ".tmp", JSON.stringify(store)); renameSync(file + ".tmp", file); return true; } catch (e) { log(`notion sync: save failed: ${e.message}`); return false; } };
  const touched = new Map(); // rows written during a pass: that pass read them before the write, so it leaves them alone
  const token = () => (demo ? "demo" : readToken(s, env));
  const api = () => notionApi(s, { token: token(), fetch, ...(sleep ? { sleep } : {}) });
  const stopped = () => (!s.on ? "Notion sync is off in the local config." : store.broken ? `${FILE} could not be read, so Pitwall does not know what it wrote before. Repair or move that file, then restart the panel.` : s.missing.length ? `Notion sync is missing ${s.missing.map((k) => `notion.sync.${k}`).join(", ")} in the local config.` : !token() ? NO_TOKEN : null);
  // The builder's own work: an issue it is building or finishing right now.
  const working = (repo, n) => { const st = getState() ?? {}, b = st.builderDetail ?? {}, jobs = Array.isArray(b.jobs) && b.jobs.length ? b.jobs : [b.job]; return jobs.some((j) => j && ["build", "finish"].includes(j.kind) && +j.target === +n && String(j.repo ?? st.issuePriority?.repo ?? s.repos[0]).toLowerCase() === repo); };
  const facts = (cache = null) => githubFacts(s, gh, { working, cache, paused });
  // Who owns which module, from the document on this PC the local config names; read again every time.
  const owners = () => { if (demo?.owners) return ownersFrom(demo.owners, s.owners); if (!s.owners.file) return null; try { return ownersFrom(readFileSync(s.owners.file, "utf8"), s.owners); } catch { return null; } };
  const named = (refs, extra) => [...new Map([...refs, ...extra].map((r) => [r.key, r])).values()];

  // One plan joins the store: its ledger, its differences, and its card. A skipped card stays skipped while its changes are the same.
  function keep(row, plan, extra) {
    store.led[row.id] = plan.led;
    const skip = plan.skip ?? null, h = plan.changes.length && !skip ? cardHash(row.id, plan.changes) : null, was = store.cards[row.id];
    store.rows[row.id] = { title: row.title || "(no topic)", url: row.url, ref: row.ref, status: row.status, own: row.assignees.includes(s.me.notion), extra, stage: plan.stage ?? null, skip, conflict: !!plan.conflict, names: row.assignees.includes(s.me.notion) ? "you" : row.names || (row.assignees.length ? "someone else" : "nobody"), whose: plan.whose ?? null, issues: (extra.items ?? []).map((i) => i.key), diffs: skip ? [] : plan.diffs, at: iso() };
    if (!h) delete store.cards[row.id];
    else if (was?.hash !== h) store.cards[row.id] = { hash: h, changes: plan.changes, status: "open", at: iso() };
    else was.changes = plan.changes;
    return h;
  }
  // Reads one request and its GitHub facts again, now, and plans it.
  async function look(id, A) {
    const row = await A.page(id); if (row.gone || row.table !== s.dataSource) return { row, gone: true };
    const bl = await A.blocks(id), extra = store.rows[id]?.extra ?? [];
    const { items, sides } = await facts().gather(named(sources(bl, s.sources), extra));
    return { row, plan: planRow({ ...row, links: pageLinks(bl) }, items, sides, store.led[id], s, whose(items, owners(), s)), extra: Object.assign([...extra], { items }) };
  }

  // One background pass: the table, the pages that changed (a few per pass), GitHub, then the cards. It writes nothing,
  // unless the owner turned asking off.
  async function refresh() {
    if (!s.on || busy || store.paused) return;
    store.triedAt = iso(); const no = stopped(); if (no && no !== NO_TOKEN) { store.error = no; return; }
    if (paused()) { store.error = "GitHub's limit is used up; the sync waits, like the builder."; return; }
    busy = true; touched.clear(); let failed = 0, later = 0, why = "";
    try {
      const G = facts(store.cache), own = owners(), since = s.issuesSince || new Date(now() - s.lookbackDays * 86400_000).toISOString().slice(0, 10);
      const room = await G.left(); if (room !== null && room < s.leaveCalls) { store.error = `Only ${room} GitHub requests are left this hour; they are kept for the builder and the reviewer.`; return; }
      await G.changed(); const { list: mine, failed: dark } = await G.mine(since), seen = [];
      for (let k = 0; k < mine.length; k += 4) seen.push(...await Promise.all(mine.slice(k, k + 4).map(async (m) => { // a few at a time
        try { const { items: [i] } = await G.gather([m]), w = whose([i], own, s), st = i.doc ? { stage: i.state === "open" ? "open" : "closed", why: "a document issue, in no build" } : stageOf(i); return { key: m.key, title: i.title, url: i.url, state: i.state, stage: st.stage, why: st.why, whose: w, prs: i.prs.map((p) => ({ key: p.key, url: p.url, state: p.draft && p.state === "open" ? "draft" : p.state })) }; }
        catch (e) { return { key: m.key, title: m.title, url: `https://github.com/${m.key.replace("#", "/issues/")}`, state: m.state, stage: "unread", why: e.message, whose: null, prs: [] }; }
      })));
      store.live = s.live.repo ? (await G.liveSha()) ?? "" : null;
      store.issues = { at: iso(), since, dark, docs: !!own, list: seen, notion: false };
      if (no) { store.at = iso(); store.error = no; return; }
      const A = api(), all = (await A.rows()).filter((r) => !r.gone), me = s.me.notion;
      if (all.length && !all.some((r) => r.typed)) throw new Error(`the requests table has no status column "${s.fields.status}" or no person column "${s.fields.assignee}"`);
      const rows = all.filter((r) => r.typed).sort((a, b) => b.assignees.includes(me) - a.assignees.includes(me) || b.edited.localeCompare(a.edited));
      const known = new Set(rows.map((r) => r.id));
      for (const part of [store.rows, store.cards, store.pages]) for (const id of Object.keys(part)) if (!known.has(id)) delete part[id]; // deleted, or someone else's now
      const byNo = new Map(); // request number -> the owner's issues that name it
      const prefix = all.find((r) => r.prefix)?.prefix;
      if (prefix) for (const i of mine) for (const n of requestRefs(i, prefix)) byNo.set(n, [...(byNo.get(n) ?? []), { key: i.key, kind: i.kind }]);
      const stale = rows.filter((r) => store.pages[r.id]?.edited !== r.edited);
      for (const r of stale.slice(0, s.maxPages)) { const bl = await A.blocks(r.id); store.pages[r.id] = { edited: r.edited, refs: sources(bl, s.sources), links: [...pageLinks(bl)] }; }
      store.unread = Math.max(0, stale.length - s.maxPages);
      const auto = [];
      for (const r of rows) {
        const p = store.pages[r.id], extra = byNo.get(r.n) ?? []; if (!p || p.edited !== r.edited) continue;
        const refs = named(p.refs, extra);
        try {
          const { items, sides } = refs.some((x) => [...s.repos, ...s.docRepos].includes(x.key.split("#")[0])) ? await G.gather(refs) : { items: [], sides: [] };
          if (touched.has(r.id)) continue;
          const w = whose(items, own, s);
          if (!items.some((i) => i.mine) && w.who !== s.me.github && !r.assignees.includes(me)) { delete store.rows[r.id]; delete store.cards[r.id]; continue; } // nothing to do with the owner
          const plan = planRow({ ...r, links: new Set(p.links) }, items, sides, store.led[r.id], s, w), h = keep(r, plan, Object.assign([...extra], { items }));
          if (h && s.write && mayAuto(plan, s) && store.cards[r.id]?.status === "open") auto.push([r.id, h]);
        } catch (e) { if (e.later) later++; else { failed++; why = e.message; } } // this request stays as it was; the next pass tries again
      }
      // Every issue of the owner's and its requests: named under Sources or by number, or only mentioned elsewhere on a page.
      const byIssue = {}, ment = {};
      for (const r of rows) { const p = store.pages[r.id]; if (!p) continue; for (const x of named(p.refs, byNo.get(r.n) ?? [])) (byIssue[x.key] ??= []).push(r.id); for (const l of p.links) (ment[l] ??= []).push(r.ref); }
      for (const i of store.issues.list) { i.requests = byIssue[i.key] ?? []; i.mentioned = i.requests.length ? [] : ment[i.key] ?? []; }
      store.issues.notion = true;
      if (dark.length) { failed += dark.length; why = `${dark.join(", ")} did not answer`; }
      store.at = iso(); store.later = later; store.error = failed ? `${failed} thing${failed > 1 ? "s" : ""} could not be checked this time: ${why}.` : null;
      for (const [id, h] of auto) log(`notion sync: ${(await write(id, h, true)).output}`);
    } catch (e) { store.error = `The Notion sync stopped: ${e.message}.`; }
    finally { busy = false; save(); }
  }

  const gate = () => stopped() ?? (store.paused ? "Notion sync is stopped. Start it again first." : !s.write ? "Writing to Notion is off in the local config." : null);
  const no = (output) => ({ ok: false, output });
  // The one road to a write. The card must be open and carry the words the owner saw; then the page and GitHub are read
  // again, and it is written only when that fresh look gives exactly the same changes.
  const write = (id, h, auto = false) => queue(async () => {
    const g = gate(); if (g) return no(g);
    const c = store.cards[id]; if (!c || c.status !== "open") return no(c ? `This card is ${c.status}.` : "This card is no longer there. Refresh the page.");
    if (c.hash !== h) return no("The words changed. Look at the card again before you confirm.");
    if (auto && s.ask) return no("Nothing goes to Notion without your yes.");
    let e = null; const A = api(), done = [];
    try {
      const n = await look(id, A); touched.set(id, 1);
      if (n.gone) { delete store.cards[id]; delete store.rows[id]; return no("Not written: the request is gone from Notion."); }
      const h2 = keep(n.row, n.plan, n.extra);
      if (h2 !== h) return no(`Not written: Notion or GitHub changed since this card was made. ${n.plan.diffs[0] ? `${n.plan.diffs[0].why.split(". ")[0]}: it stays "${n.plan.diffs[0].has}".` : h2 ? "The card shows the new words." : "Nothing is left to write."}`);
      if (auto && !mayAuto(n.plan, s)) return no("This one needs your yes.");
      const ops = structuredClone(n.plan.changes), of = (f) => ops.find((o) => o.field === f), st = of("status"), as = of("assignee"), li = of("links");
      e = { n: (store.log.at(-1)?.n ?? 0) + 1, id, title: store.rows[id].title, url: n.row.url, at: iso(), by: auto ? "auto" : "you", ops, state: "writing" };
      store.log = [...store.log, e].slice(-KEEP);
      if (!save()) { store.log.pop(); return no("Not written: the undo log could not be saved first."); }
      if (st || as) {
        const back = await A.setProps(n.row, { ...(st ? { status: st.to } : {}), ...(as ? { assignees: [as.to] } : {}) });
        if ((st && back.status !== st.to) || (as && !back.assignees.includes(as.to))) throw Object.assign(new Error("Notion did not show the new value when read back"), { unsure: true });
        if (st) done.push(st); if (as) done.push(as);
      }
      if (li) { li.block = await A.addLine(n.row, MARK, li.to.map((p) => ({ name: prName(p), url: p.url }))); done.push(li); }
      e.state = "written"; delete store.cards[id]; delete store.pages[id];
      return { ok: true, output: `Written to Notion: ${ops.map((o) => line(o, s)).join("; ")}.` };
    } catch (x) {
      if (e) { e.state = x.unsure ? "unsure" : done.length ? "part" : "failed"; e.note = x.message; for (const o of e.ops) if (!done.includes(o)) o.open = true; }
      delete store.pages[id];
      return no(`${done.length ? "Only partly written" : x.unsure ? "It is not clear whether this was written" : "Not written"}: ${x.message}. The next check reads Notion again.`);
    } finally { if (done.length) store.led[id] = wrote(store.led[id], done); save(); }
  });

  // Puts the old values back, each only where Notion still has what Pitwall wrote.
  const canUndo = (e) => ["written", "part", "unsure"].includes(e.state);
  const undo = (n) => queue(async () => {
    const g = gate(); if (g) return no(g);
    const e = store.log.find((x) => x.n === n); if (!e || !canUndo(e)) return no("There is nothing to undo here.");
    const back = [], left = [];
    try {
      const A = api(), r = await A.page(e.id); touched.set(e.id, 1);
      for (const o of [...e.ops].reverse()) {
        if (o.undone || (o.open && e.state !== "unsure")) continue;
        let ok = false;
        if (o.field === "status" && r.status === o.to) { await A.setProps(r, { status: o.from }); ok = true; }
        if (o.field === "assignee" && r.assignees.join() === o.to) { await A.setProps(r, { assignees: [] }); ok = true; }
        if (o.field === "links") ok = (await A.dropLine(r, o.block, linkLine(o.to))) === "removed";
        if (ok) { o.undone = true; back.push(o); save(); } else left.push(o);
      }
      e.state = "undone"; e.note = left.length ? `Left as it is, because it changed since: ${left.map((o) => (o.field === "links" ? "the PR line" : s.fields[o.field])).join(", ")}.` : "";
      if (back.length) store.cards[e.id] = { hash: cardHash(e.id, e.ops), changes: e.ops, status: "skipped", at: iso() }; // not offered again as it was
      return { ok: true, output: `${back.length ? "Undone in Notion." : "Nothing was put back."} ${e.note}`.trim() };
    } catch (x) { return no(`${back.length ? "Partly undone" : "Not undone"}: ${x.message}.`); }
    finally { if (back.length) store.led[e.id] = undone(store.led[e.id], back); delete store.pages[e.id]; save(); }
  });

  // "Use GitHub's value" on a difference: the owner gives the field back to Pitwall. It still becomes a card first.
  const take = (id) => queue(async () => {
    const g = stopped(); if (g) return no(g); const d = store.rows[id]?.diffs ?? []; if (!d.length) return no("There is no difference here any more.");
    try {
      const A = api(), r = await A.page(id), l = structuredClone(store.led[id] ?? {}); touched.set(id, 1);
      for (const x of d) { if (x.field === "status") l.status = { v: r.status, ours: true }; if (x.field === "assignee") delete l.assignee; if (x.field === "links") l.links = []; }
      l.ask = true; store.led[id] = l; const n = await look(id, A); if (n.gone) return no("The request is gone from Notion.");
      const h = keep(n.row, n.plan, n.extra); return { ok: true, output: h ? (s.write ? "It is a card in Needs you now. Nothing is written before your yes." : "It is in the planned list now. Writing is off.") : "Notion and GitHub agree now." };
    } catch (x) { return no(`Not changed: ${x.message}.`); } finally { save(); }
  });

  async function act(verb, args) {
    const [a, h] = (args ?? []).flatMap((x) => String(x).split(",")).slice(0, 2), r = (o) => ({ code: o.ok ? 200 : 409, body: o }), bad = { code: 400, body: no("not allowed") };
    if (!s.on) return { code: 400, body: no("Notion sync is off in the local config.") };
    // Stopping always works at once. Starting again only lifts that stop: the local config still decides what is on.
    if (verb === "notion-sync-stop") { store.paused = iso(); save(); return r({ ok: true, output: "Notion sync is stopped. It reads and writes nothing until you start it." }); }
    if (verb === "notion-sync-start") { delete store.paused; save(); return r({ ok: true, output: "Notion sync is started. The next check is within a minute.", start: true }); }
    if (verb === "notion-sync-undo") return /^\d{1,9}$/.test(a ?? "") ? r(await undo(+a)) : bad;
    if (!/^[0-9a-f]{32}$/.test(a ?? "")) return bad;
    if (verb === "notion-sync-take") return r(await take(a));
    if (!/^[0-9a-f]{12}$/.test(h ?? "")) return bad;
    if (verb === "notion-sync-confirm") return r(await write(a, h));
    if (verb === "notion-sync-skip") { const c = store.cards[a]; if (c?.hash !== h || c.status !== "open") return r(no("This card is no longer there.")); c.status = "skipped"; save(); return r({ ok: true, output: "Skipped. Nothing was written. It stays skipped while its words are the same." }); }
    return bad;
  }
  const cards = () => Object.entries(store.cards).filter(([id, c]) => c.status === "open" && store.rows[id]);
  // Needs you: one card per request, with every old and new value.
  const needs = () => (gate() ? [] : cards().map(([id, c]) => ({ key: "notion-sync-" + id, owner: "you", severity: "low", noHandoff: true, text: `Notion: update request ${[store.rows[id].ref, `"${store.rows[id].title}"`].filter(Boolean).join(" ")}`,
    status: `${store.rows[id].stage?.why ?? ""}.`, will: c.changes.map((x) => line(x, s)), link: store.rows[id].url,
    actions: [{ label: "Confirm", verb: "notion-sync-confirm", args: [id, c.hash], primary: true, help: "Reads Notion and GitHub again, then writes exactly the lines above" }, { label: "Skip", verb: "notion-sync-skip", args: [id, c.hash], help: "Writes nothing" }] })));
  // The "notionSync" part of the state. Never the token, and no page text.
  function view() {
    if (!s.on) return null;
    const head = (id) => ({ id, title: store.rows[id].title, ref: store.rows[id].ref, url: store.rows[id].url }), ids = Object.keys(store.rows);
    return { on: true, write: s.write, ask: s.ask, stopped: store.paused ?? null, at: store.at ?? null, error: store.paused ? null : stopped() ?? store.error ?? null, unread: (store.unread ?? 0) + (store.later ?? 0), live: store.live ?? null,
      plans: cards().map(([id, c]) => ({ ...head(id), why: store.rows[id].stage?.why ?? "", lines: c.changes.map((x) => line(x, s)) })),
      diffs: ids.filter((id) => store.rows[id].diffs.length).map((id) => ({ ...head(id), items: store.rows[id].diffs.map((d) => ({ field: d.field === "links" ? "PR link" : s.fields[d.field], has: d.has, says: d.says, why: d.why })) })),
      conflicts: ids.filter((id) => store.rows[id].conflict).map((id) => ({ ...head(id), names: store.rows[id].names, why: store.rows[id].skip, sure: store.rows[id].whose?.sure ?? 0, evidence: store.rows[id].whose?.why ?? [], gaps: store.rows[id].whose?.gaps ?? [] })),
      issues: store.issues && { ...store.issues, list: undefined, total: store.issues.list.length, matched: store.issues.list.filter((i) => i.requests?.length).length,
        none: store.issues.list.filter((i) => !i.requests?.length) },
      left: ids.filter((id) => store.rows[id].skip && !store.rows[id].conflict).map((id) => ({ ...head(id), why: store.rows[id].skip })),
      same: ids.filter((id) => !store.rows[id].skip && !store.rows[id].diffs.length && !store.cards[id]).length,
      log: store.log.slice(-20).reverse().map((e) => ({ n: e.n, title: e.title, url: e.url, at: e.at, by: e.by, state: e.state, note: e.note ?? "", lines: e.ops.map((o) => line(o, s)), undo: canUndo(e) && !gate() })) };
  }
  return { settings: s, refresh, view, needs, act, store: () => store };
}
