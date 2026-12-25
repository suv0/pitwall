// Keeps the owner's Notion requests in step with GitHub. Rules: core/notion-sync.mjs. Notion by plain HTTP:
// core/notion-api.mjs. GitHub, read only: core/notion-sync-github.mjs. No agent run anywhere on this path.
// It runs in the panel server on its own timer. Nothing in the builder or the reviewer waits for it or reads it, so it
// can never hold up a PR. What it knows is in notion-sync.json in the data folder, and only this module writes that file.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { settings, pageRefs, planSync, matchMerges, planMerges, onlyMerge, cardHash, mayAuto, wrote, undone, line } from "../core/notion-sync.mjs";
import { notionApi, readToken, appendLinks } from "../core/notion-api.mjs";
import { githubFacts } from "../core/notion-sync-github.mjs";
import { activeLimit } from "../core/ghlimit.mjs";
import { realGh } from "./notion.mjs";

export const FILE = "notion-sync.json", VERSION = 2, KEEP = 300, CARDS = 10, SHOWN = 200;
const NO_TOKEN = "Notion needs a token: make a connection in Notion, share the requests page with it, and name the token's file in notion.sync.tokenFile.";
const same = (a, b) => [...a].sort().join() === [...b].sort().join();
// Everything a property's text holds, to tell whether anyone has touched it.
const sig = (rich) => JSON.stringify((rich ?? []).map((x) => [x.type, x.text?.content ?? x.plain_text ?? "", x.text?.link?.url ?? x.href ?? "", x.mention ?? null]));
const seen = (r) => JSON.stringify([r.title, r.status, [...r.assignees].sort(), sig(r.rich.issues), sig(r.rich.prs)]);
// The same text and links, however Notion cuts them into pieces.
const shape = (rich) => { const out = []; for (const x of rich ?? []) { const c = [x.type, x.text?.content ?? x.plain_text ?? "", x.text?.link?.url ?? x.href ?? "", x.type === "mention" ? JSON.stringify(x.mention) : x.equation?.expression ?? ""], p = out.at(-1); if (p && p[0] === "text" && c[0] === "text" && p[2] === c[2]) p[1] += c[1]; else out.push(c); } return JSON.stringify(out); };
// One queue for every write to Notion: one at a time, in the order they were asked for; a failed one never blocks the next.
export function makeQueue() { let last = Promise.resolve(); return (job) => { const p = last.then(job); last = p.catch(() => {}); return p; }; }

export function makeNotionSync({ cfg: CFG, dataDir, demo = null, gh = demo?.gh ?? realGh, fetch = demo?.fetch, sleep, env = process.env, queue = makeQueue(), paused = () => !demo && !!activeLimit(), getState = () => ({}), log = () => {}, now = () => Date.now() }) {
  let s = settings(CFG);
  const reload = () => { s = settings(CFG); };
  const file = join(dataDir, FILE), iso = () => new Date(now()).toISOString();
  let store = { v: VERSION, items: [], led: { rows: {}, made: {} }, cards: {}, pages: {}, log: [], broken: false, cache: { issues: {}, compare: {}, seen: {}, open: {}, prs: {} } }, busy = false, writes = 0;
  if (!demo) try { const kept = JSON.parse(readFileSync(file, "utf8")); if (kept.v !== VERSION) store.broken = true; else store = { ...store, ...kept }; } catch (e) { if (e.code !== "ENOENT") store.broken = true; } // the undo log is in there: never start over it in silence
  // A write that was running when the server stopped: nobody knows whether it landed. Undo looks before it touches it.
  for (const e of store.log) if (e.state === "writing") { e.state = "unsure"; e.note = "Pitwall stopped during this write."; }
  const save = () => { if (demo) return true; if (store.broken) return false; try { writeFileSync(file + ".tmp", JSON.stringify(store)); renameSync(file + ".tmp", file); return true; } catch (e) { log(`notion sync: save failed: ${e.message}`); return false; } };
  const token = () => (demo ? "demo" : readToken(s, env));
  const api = () => notionApi(s, { token: token(), fetch, ...(sleep ? { sleep } : {}) });
  const stopped = () => (!s.on ? "Notion sync is off. Turn it on in Settings, Notion." : store.broken ? `${FILE} could not be read, so Pitwall does not know what it wrote before. Repair or move that file, then restart the panel.` : s.missing.length ? `Notion sync is missing ${s.missing.map((k) => `notion.sync.${k}`).join(", ")} in the local config.` : !token() ? NO_TOKEN : null);
  // The builder's own work: an issue it is building or finishing right now.
  const working = (repo, n) => { const st = getState() ?? {}, b = st.builderDetail ?? {}, jobs = Array.isArray(b.jobs) && b.jobs.length ? b.jobs : [b.job]; return jobs.some((j) => j && ["build", "finish"].includes(j.kind) && +j.target === +n && String(j.repo ?? st.issuePriority?.repo ?? s.repos[0]).toLowerCase() === repo); };
  const facts = (cache = null) => githubFacts(s, gh, { working, cache, paused, now });
  const table = async (A) => {
    const all = (await A.rows()).filter((r) => !r.gone);
    if (all.length && !all.some((r) => r.typed)) throw new Error(`the requests table does not have "${s.fields.status}" as a status, "${s.fields.assignee}" as a person, and "${s.fields.issues}" and "${s.fields.prs}" as text`);
    return all.filter((r) => r.typed);
  };
  // Page text is read again only when the page changed, or was read so close to its last edit that a second edit could
  // carry the same time; at most `max` pages this time. A page that cannot be read stays unread and is named.
  const fresh = (r) => { const p = store.pages[r.id]; return !!p && p.edited === r.edited && p.read - Date.parse(r.edited) > 120_000; };
  async function readPages(A, rows, max) {
    const stale = rows.filter((r) => !fresh(r)), bad = [];
    for (const r of stale.slice(0, max)) try { store.pages[r.id] = { edited: r.edited, read: now(), refs: pageRefs(await A.blocks(r.id), s.sources) }; } catch (e) { delete store.pages[r.id]; bad.push(`${r.ref || r.title} (${e.message})`); }
    return { left: Math.max(0, stale.length - max), bad };
  }
  const withPages = (rows) => rows.map((r) => ({ ...r, page: store.pages[r.id]?.edited === r.edited ? store.pages[r.id].refs : null }));
  // Issues a request names that are not the owner's and still open. One that cannot be read counts as open.
  async function openOnes(G, rows, mine) {
    const own = new Set(mine), out = new Set();
    for (const r of rows) {
      const keys = [...new Set([...r.issueKeys, ...(r.page?.sources ?? [])])];
      if (!keys.some((k) => own.has(k))) continue;
      for (const k of keys) if (!own.has(k)) try { if (await G.isOpen(k)) out.add(k); } catch { out.add(k); }
    }
    return out;
  }
  // A link property that cannot be sent back as it is does not get links; the request's other changes still go.
  const plan = (rows, issues, open) => fit(rows, planSync({ issues, rows, open, led: store.led, prefix: rows.find((r) => r.prefix)?.prefix }, s));
  function fit(rows, entries) {
    const by = new Map(rows.map((r) => [r.id, r]));
    return entries.map((e) => {
      const r = by.get(e.id); if (!r) return e;
      const stuck = e.changes.filter((c) => (c.field === "issues" || c.field === "prs") && !appendLinks(r.rich[c.field], c.to));
      if (!stuck.length) return e;
      const changes = e.changes.filter((c) => !stuck.includes(c));
      return { ...e, changes, kind: changes.length ? "update" : "same", diffs: [...e.diffs, ...stuck.map((c) => ({ field: c.field, has: "text Pitwall cannot keep as it is, or too much of it", says: c.to.map((l) => l.name).join(", "), why: "Add these by hand", byHand: true }))] };
    });
  }
  // Merge updates only: ties the merged PRs, reads the work of each request they touch, and plans it.
  async function mergePlan(G, rows, prs) {
    const match = matchMerges(prs, rows, s), work = new Map(), bad = { later: 0, failed: 0, why: "" }, done = s.values.done.toLowerCase();
    const one = async (r) => {
      const h = match.hits.get(r.id);
      if (r.status.toLowerCase() === done) { work.set(r.id, { issues: [], prs: [] }); return; } // nothing after Done, so its work is not read
      try { work.set(r.id, await G.work([...r.refs, ...h.issues.map((i) => ({ key: i.key, kind: "issue" })), ...h.prs.map((p) => ({ key: p.key, kind: "pr" }))].filter((x, i, l) => l.findIndex((y) => y.key === x.key) === i))); }
      catch (e) { if (e.later) bad.later++; else { bad.failed++; bad.why = e.message; } }
    };
    const tied = rows.filter((r) => match.hits.has(r.id)); for (let k = 0; k < tied.length; k += 4) await Promise.all(tied.slice(k, k + 4).map(one)); // a few at a time
    return { entries: fit(rows, planMerges({ match, rows, work, led: store.led }, s)), ...bad };
  }
  // One entry joins the store with its card. A skipped card stays skipped while its changes are the same.
  function keep(entry, id = entry?.id) {
    store.items = store.items.filter((x) => x.id !== id);
    if (entry) store.items.push(entry);
    const h = entry?.changes.length ? cardHash(entry.id, entry.changes) : null, was = store.cards[id];
    if (!h) delete store.cards[id];
    else if (was?.hash !== h) store.cards[id] = { hash: h, changes: entry.changes, status: "open", at: iso() };
    else was.changes = entry.changes;
    return h;
  }
  // Reads the table and this entry's GitHub facts again, now, and plans it.
  async function look(id, A) {
    const old = store.items.find((x) => x.id === id); if (!old) return { entry: null, rows: [] };
    if (s.merge) {
      const rows = await table(A), G = facts(), prs = (await Promise.all((old.via ?? []).map((k) => G.mergedPr(k)))).filter(Boolean), p = await mergePlan(G, rows, prs);
      if (p.failed) throw new Error(p.why);
      return { entry: p.entries.find((x) => x.id === id) ?? null, rows };
    }
    const now_ = await table(A); await readPages(A, now_, Infinity);
    const rows = withPages(now_), G = facts(), issues = [];
    for (const k of old.issues) { const i = await G.issue(k); if (i?.mine) issues.push(i); }
    const found = plan(rows, issues, await openOnes(G, rows, old.issues)).find((x) => x.id === id);
    return { entry: found ?? null, rows };
  }

  // The plan becomes the list and its cards; gives the ones that may go without a card.
  function accept(entries) {
    const ids = new Set(entries.map((e) => e.id)), auto = []; for (const id of Object.keys(store.cards)) if (!ids.has(id)) delete store.cards[id];
    store.items = [];
    for (const e of entries) { const was = store.led.rows[e.id]; if (e.agreed && was?.status) was.status = e.agreed; const h = keep(e); if (h && s.write && mayAuto(e, store.led.rows[e.id], s) && store.cards[e.id].status === "open") auto.push([e.id, h]); }
    return auto;
  }
  async function mergePass(G, before) {
    const prs = await G.merged(), ready = []; let later = 0, failed = 0, why = "";
    for (let k = 0; k < prs.length; k += 4) ready.push(...(await Promise.all(prs.slice(k, k + 4).map(async (p) => { try { return await G.withIssues(p); } catch (e) { if (e.later) later++; else { failed++; why = e.message; } return null; } }))).filter(Boolean));
    const p = await mergePlan(G, await table(api()), ready);
    if (writes !== before) { store.error = null; return []; }
    later += p.later; failed += p.failed;
    const auto = accept(p.entries);
    store.at = iso(); store.unread = 0; store.later = later; store.total = prs.length; store.error = failed ? `${failed} pull request${failed > 1 ? "s" : ""} or request${failed > 1 ? "s" : ""} could not be read this time: ${p.why || why}.` : null;
    return auto;
  }

  // One background pass: GitHub, the table, the pages that changed (a few per pass), then the cards. It writes nothing,
  // unless the owner turned asking off.
  async function refresh() {
    if (!s.on || busy || store.paused) return;
    store.triedAt = iso(); const no = stopped(); if (no) { store.error = no; return; }
    if (paused()) { store.error = "GitHub's limit is used up; the sync waits, like the builder."; return; }
    busy = true; const before = writes; let auto = [];
    try {
      const G = facts(store.cache), since = s.issuesSince || new Date(now() - s.lookbackDays * 86400_000).toISOString().slice(0, 10);
      const room = await G.left(); if (room !== null && room < s.leaveCalls) { store.error = `Only ${room} GitHub requests are left this hour; they are kept for the builder and the reviewer.`; return; }
      if (s.merge) auto = await mergePass(G, before); else {
      await G.changed(); const { list: mine, failed: dark } = await G.mine(since), issues = [];
      let later = 0, failed = 0, why = "";
      for (let k = 0; k < mine.length; k += 4) issues.push(...(await Promise.all(mine.slice(k, k + 4).map(async (m) => { // a few at a time
        try { return await G.issue(m.key); }
        catch (e) { if (e.later) later++; else { failed++; why = e.message; } return { key: m.key, title: m.title, url: "", unread: true, prs: [] }; }
      }))).filter(Boolean));
      const A = api(), all = await table(A);
      const known = new Set(all.map((r) => r.id)); for (const id of Object.keys(store.pages)) if (!known.has(id)) delete store.pages[id];
      const { left: unread, bad } = await readPages(A, all, s.maxPages), rows = withPages(all);
      const entries = plan(rows, issues, await openOnes(G, rows, mine.map((m) => m.key)));
      if (writes !== before || dark.length) { store.error = dark.length ? `${dark.join(", ")} did not answer, so nothing was planned this time.` : null; return; } // read before a write, or half the issues
      auto = accept(entries);
      store.at = iso(); store.unread = unread; store.later = later; store.total = mine.length; store.error = failed ? `${failed} issue${failed > 1 ? "s" : ""} could not be read this time: ${why}.` : bad.length ? `${bad.length} request page${bad.length > 1 ? "s" : ""} could not be read, so nothing new is created: ${bad.slice(0, 3).join(", ")}.` : null;
      }
    } catch (e) { store.error = `The Notion sync stopped: ${e.message}.`; }
    finally { busy = false; save(); }
    for (const [id, h] of auto) if (!store.halted) log(`notion sync: ${(await write(id, h, true)).output}`);
  }

  const gate = () => stopped() ?? (store.paused ? "Notion sync is stopped. Start it again first." : !s.write ? "Writing to Notion is off in the local config." : null);
  const no = (output) => ({ ok: false, output });
  // The one road to a write. The card must be open and carry the words the owner saw; then the table and GitHub are read
  // again, and it is written only when that fresh look gives exactly the same changes.
  const write = (id, h, auto = false) => queue(async () => {
    const g = gate() ?? store.halted?.why; if (g) return no(g);
    const c = store.cards[id]; if (!c || c.status !== "open") return no(c ? `This card is ${c.status}.` : "This card is no longer there. Refresh the page.");
    if (c.hash !== h) return no("The words changed. Look at the card again before you confirm.");
    if (auto && (s.merge ? !s.unattended : s.ask)) return no("Nothing goes to Notion without your yes.");
    let e = null, key = null; const A = api();
    try {
      writes++;
      const { entry, rows } = await look(id, A), h2 = keep(entry, id);
      if (h2 !== h) return no(`Not written: Notion or GitHub changed since this card was made. ${h2 ? "The card shows the new words." : "Nothing is left to write."}`);
      if (s.merge && !onlyMerge(entry.changes)) return no("Merge updates write only links and the status.");
      if (auto && !mayAuto(entry, store.led.rows[id], s)) return no("This one needs your yes.");
      const ops = structuredClone(entry.changes), of = (f) => ops.find((o) => o.field === f)?.to, create = of("create"), row = rows.find((r) => r.id === id), values = {}, before = {};
      if (create) key = entry.issues[0];
      else {
        if (of("status")) values.status = of("status");
        if (of("assignee")) values.assignees = [of("assignee")];
        for (const f of ["issues", "prs"]) if (of(f)) {
          before[f] = appendLinks(row.rich[f], []); values[f] = appendLinks(row.rich[f], of(f));
          if (!values[f] || !before[f]) throw new Error(`"${s.fields[f]}" holds something Pitwall cannot keep as it is, or is full`);
        }
      }
      e = { n: (store.log.at(-1)?.n ?? 0) + 1, id, page: create ? null : id, title: entry.title, url: entry.url, at: iso(), by: auto ? "auto" : "you", ops, before, state: "writing" };
      store.log = [...store.log, e].slice(-KEEP);
      const late = async () => { if (row && seen(await A.page(id)) !== seen(row)) return "the request changed in Notion while Pitwall was checking"; return gate(); };
      if (create) store.led.made[key] = ""; // remembered before the request leaves, so there is never a second one
      if (!save()) { store.log.pop(); if (create) delete store.led.made[key]; e = null; return no("Not written: the undo log could not be saved first."); }
      const stop = await late();
      if (stop) { store.log.pop(); if (create) delete store.led.made[key]; e = null; return no(`Not written: ${stop}.`); }
      if (create) {
        const made = await A.create({ ...create, assignees: [create.assignee], issues: appendLinks([], create.issues), prs: appendLinks([], create.prs) });
        store.led.made[key] = made.id; Object.assign(e, { page: made.id, url: made.url, edited: made.edited, after: seen(made) });
        store.led.rows[made.id] = wrote({}, [{ field: "status", to: create.status }, { field: "assignee" }, { field: "issues", to: create.issues }, { field: "prs", to: create.prs }]);
        keep(null, id);
      } else {
        const back = s.merge ? await writeAndRead(A, row, values) : await A.setProps(row, values);
        const landed = s.merge || (!values.status || back.status === values.status) && (!values.assignees || back.assignees.includes(s.me.notion)) && ["issues", "prs"].every((f) => !values[f] || of(f).every((l) => back[f === "issues" ? "issueKeys" : "prKeys"].includes(l.key)));
        if (!landed) throw Object.assign(new Error("Notion did not show the new value when read back"), { unsure: true });
        e.after = { issues: sig(back.rich.issues), prs: sig(back.rich.prs) };
        store.led.rows[id] = wrote(store.led.rows[id], ops);
        delete store.cards[id]; delete store.pages[id];
      }
      e.state = "written";
      return { ok: true, output: `Written to Notion: ${ops.map((o) => line(o, s)).join("; ")}.` };
    } catch (x) {
      if (x.halt) store.halted = { at: iso(), title: e.title, url: e.url, why: `Merge updates stopped: after a write, "${e.title}" in Notion does not show what Pitwall wrote.` };
      if (e) { e.state = x.unsure ? "unsure" : "failed"; e.note = x.message; if (key && !x.unsure) delete store.led.made[key]; }
      return no(`${x.unsure ? "It is not clear whether this was written" : "Not written"}: ${x.message}. The next check reads Notion again.`);
    } finally { save(); }
  });

  // Merge updates: write, then read the request again and compare everything Pitwall can see. A mismatch stops the mode.
  async function writeAndRead(A, row, values) {
    let lost = null;
    try { await A.setProps(row, values); } catch (x) { if (!x.unsure) throw x; lost = x; }
    let back; try { back = await A.page(row.id); } catch (x) { throw Object.assign(new Error(`it could not be read back (${x.message})`), { unsure: true }); }
    if (lost && seen(back) === seen(row)) throw lost;
    const as = (r, v = {}) => JSON.stringify([r.gone, r.title, v.status ?? r.status, [...r.assignees].sort(), shape(v.issues ?? r.rich.issues), shape(v.prs ?? r.rich.prs)]);
    if (as(back) !== as(row, values)) throw Object.assign(new Error("Notion does not show what was written"), { unsure: true, halt: true });
    return back;
  }

  // Puts the old values back, each only where Notion still has what Pitwall wrote. A request Pitwall created is moved to
  // Notion's trash, only while nobody has changed it.
  const canUndo = (e) => ["written", "unsure"].includes(e.state) && !!e.page;
  const undo = (n) => queue(async () => {
    const g = gate(); if (g) return no(g);
    const e = store.log.find((x) => x.n === n); if (!e || !canUndo(e)) return no("There is nothing to undo here.");
    try {
      writes++;
      const A = api(), r = await A.page(e.page), back = [], left = [], values = {};
      const create = e.ops.find((o) => o.field === "create")?.to;
      if (create) {
        const untouched = !r.gone && r.edited === e.edited && seen(r) === e.after && !(await A.blocks(e.page)).length;
        if (!untouched) return no("Not undone: somebody changed this request since Pitwall made it. Delete it in Notion if it should go.");
        await A.trash(r); e.state = "undone"; e.note = "The request is in Notion's trash. Pitwall will not make it again.";
        return { ok: true, output: e.note };
      }
      for (const o of e.ops) {
        if (o.field === "status") { if (r.status === o.to) { values.status = o.from; back.push(o); } else left.push(o); }
        else if (o.field === "assignee") { if (r.assignees.join() === o.to) { values.assignees = []; back.push(o); } else left.push(o); }
        else if (e.after && sig(r.rich[o.field]) === e.after[o.field]) { values[o.field] = e.before[o.field]; back.push(o); }
        else left.push(o);
      }
      if (back.length) await A.setProps(r, values);
      e.state = "undone"; e.note = left.length ? `Left as it is, because it changed since: ${left.map((o) => s.fields[o.field]).join(", ")}.` : "";
      if (back.length) { store.led.rows[e.page] = undone(store.led.rows[e.page], back); store.cards[e.id] = { hash: cardHash(e.id, e.ops), changes: e.ops, status: "skipped", at: iso() }; delete store.pages[e.page]; } // not offered again as it was
      return { ok: true, output: `${back.length ? "Undone in Notion." : "Nothing was put back."} ${e.note}`.trim() };
    } catch (x) { return no(`Not undone: ${x.message}.`); }
    finally { save(); }
  });

  // "Use GitHub's value" on a difference: the owner gives the request back to Pitwall. It still becomes a card first.
  const take = (id) => queue(async () => {
    const g = stopped(); if (g) return no(g); if (!store.items.find((x) => x.id === id)?.diffs.some((d) => !d.byHand)) return no("There is nothing here Pitwall can take over.");
    try {
      writes++;
      store.led.rows[id] = { ...store.led.rows[id], take: true, ask: true };
      const { entry } = await look(id, api()), h = keep(entry, id);
      return { ok: true, output: h ? (s.write ? "It is a card in Needs you now. Nothing is written before your yes." : "It is in the planned list now. Writing is off.") : "Notion and GitHub agree now." };
    } catch (x) { return no(`Not changed: ${x.message}.`); } finally { save(); }
  });

  async function act(verb, args) {
    const [a, h] = (args ?? []).flatMap((x) => String(x).split(",")).slice(0, 2), r = (o) => ({ code: o.ok ? 200 : 409, body: o }), bad = { code: 400, body: no("not allowed") };
    if (!s.on) return { code: 400, body: no("Notion sync is off. Turn it on in Settings, Notion.") };
    // Stopping always works at once. Starting again only lifts that stop: the local config still decides what is on.
    if (verb === "notion-sync-stop") { store.paused = iso(); save(); return r({ ok: true, output: "Notion sync is stopped. It reads and writes nothing until you start it." }); }
    if (verb === "notion-sync-start") { delete store.paused; delete store.halted; save(); return r({ ok: true, output: "Notion sync is started. The next check is within a minute.", start: true }); }
    if (verb === "notion-sync-undo") return /^\d{1,9}$/.test(a ?? "") ? r(await undo(+a)) : bad;
    if (!/^[0-9a-f]{32}$/.test(a ?? "")) return bad;
    if (verb === "notion-sync-take") return r(await take(a));
    if (!/^[0-9a-f]{12}$/.test(h ?? "")) return bad;
    if (verb === "notion-sync-confirm") return r(await write(a, h));
    if (verb === "notion-sync-skip") { const c = store.cards[a]; if (c?.hash !== h || c.status !== "open") return r(no("This card is no longer there.")); c.status = "skipped"; save(); return r({ ok: true, output: "Skipped. Nothing was written. It stays skipped while its words are the same." }); }
    return bad;
  }
  const open = () => store.items.filter((x) => store.cards[x.id]?.status === "open");
  // Needs you: one card per request, with every old and new value. A few at a time; the rest wait on the card.
  const needs = () => (gate() ? [] : store.halted ? [{ key: "notion-sync-halted", owner: "you", severity: "medium", noHandoff: true, text: store.halted.why, link: store.halted.url,
    status: "Nothing more is written. Look at the request in Notion; Undo is under Last writes on the Notion in step card.", actions: [{ label: "Start again", verb: "notion-sync-start", args: [], primary: true, help: "Reads Notion and GitHub again and goes on" }] }] : open().slice(0, CARDS).map((x) => ({ key: "notion-sync-" + x.id, owner: "you", severity: "low", noHandoff: true, text: `Notion: ${x.kind === "create" ? "new request" : "update request"} ${[x.ref, `"${x.title}"`].filter(Boolean).join(" ")}`,
    status: `${x.why}.`, will: x.changes.map((c) => line(c, s)), link: x.url,
    actions: [{ label: "Confirm", verb: "notion-sync-confirm", args: [x.id, store.cards[x.id].hash], primary: true, help: "Reads Notion and GitHub again, then writes exactly the lines above" }, { label: "Skip", verb: "notion-sync-skip", args: [x.id, store.cards[x.id].hash], help: "Writes nothing" }] })));
  // The "notionSync" part of the state. Never the token, and no page text.
  function view() {
    if (!s.on) return null;
    const head = (x) => ({ id: x.id, title: x.title, ref: x.ref, url: x.url }), plans = open(), of = (k) => store.items.filter((x) => x.kind === k), diffs = store.items.filter((x) => x.diffs.length);
    const part = (l, f) => ({ n: l.length, list: l.slice(0, SHOWN).map(f) }), why = (x) => ({ ...head(x), why: x.why });
    return { on: true, write: s.write, ask: s.merge ? !s.unattended : s.ask, merge: s.merge ? { since: new Date(s.since).toISOString(), halted: store.halted?.at ?? null } : null, stopped: store.paused ?? null, at: store.at ?? null, error: store.paused ? null : stopped() ?? store.halted?.why ?? store.error ?? null, unread: (store.unread ?? 0) + (store.later ?? 0), issues: store.total ?? 0, same: of("same").length,
      plans: part(plans, (x) => ({ ...head(x), kind: x.kind, why: x.why, lines: x.changes.map((c) => line(c, s)) })),
      diffs: part(diffs, (x) => ({ ...head(x), byHand: x.diffs.every((d) => d.byHand), items: x.diffs.map((d) => ({ field: s.fields[d.field], has: d.has, says: d.says, why: d.why })) })),
      unsure: part(of("unsure"), why), conflicts: part(of("conflict"), why),
      log: store.log.slice(-20).reverse().map((e) => ({ n: e.n, title: e.title, url: e.url, at: e.at, by: e.by, state: e.state, note: e.note ?? "", lines: e.ops.map((o) => line(o, s)), undo: canUndo(e) && !gate() })) };
  }
  return { get settings() { return s; }, reload, refresh, view, needs, act, store: () => store };
}
