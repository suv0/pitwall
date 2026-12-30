import { createHash } from "node:crypto";
import { join } from "node:path";
// The check of a whole pull request before anyone is asked to review it. Pure rules only: what to look at, what counts
// as a finding, what still needs the owner, when to stop. scripts/pr-check.mjs does the reading and runs the models.
// Off unless a repository turns it on. It never says a PR will be approved: a reviewer decides that.

export const DEFAULTS = {
  enabled: false,
  kind: "code",              // "code" or "docs"
  authority: [],             // files that record decisions (a file or a folder ending in "/"), best first
  references: [],            // [{repo, ref, paths, as}]: documents kept elsewhere, read only, shown under _ref/<as>/
  brief: [],                 // lines added to what the reader is told: what your own reviewers look for
  landing: [],               // [{when, needs, what}]: a change in a file matching `when` needs a look at `needs`
  rules: [],                 // your own instruction files for the reader, as paths inside the repository
  openWords: ["open", "undecided", "not decided", "not yet decided", "not settled", "tbd", "pending", "unanswered"],
  version: null,             // {line, noteLine, noteNumber} regex sources; see versionProblems
  finders: 2,                // how many readers, each a different model
  incremental: true,         // true: one full read per pull request, then only what changed since and what it touches
  parts: false,              // true: five readers share the check, one job each (PARTS), so none has to hold everything at once
  readersAtOnce: 3,          // how many of those run together
  lowPriority: false,        // true: runs below other programs, so builds and your own work go first
  reader: null,              // {provider: "codex", command: ["codex"], model, effort, clears}: who reads the parts, and who takes over when no Claude account has room (clears: true = its reading alone may clear a change); null = the first of your models
  maxRounds: 3,
  maxUsd: null,              // no cost cap: a check reads everything. A number stops the readers at that cost, and such a check never counts as clean
  writer: null,              // the model that wrote the PR: it never checks its own work
};
export const settings = (raw = {}) => ({ ...DEFAULTS, ...Object.fromEntries(Object.entries(raw ?? {}).filter(([, v]) => v !== undefined && v !== null)) });

// The five jobs of a check in parts. Each reader sees the whole change and does one job to its end.
export const PARTS = {
  sweep: "step 1, the family sweep, without its point about values: old facts that still stand, new facts with several homes, new exceptions, twin homes. In code: every caller, copy and twin of what changed",
  values: "step 1's point 'What leans on a changed value without naming it', alone: every example, story, sample row, test case, fake and default in the whole repository that only works with the old value or shape. Work each one out",
  decide: "steps 2, 3, 6 and 7: recorded decisions and written requirements, open and undecided lines, the issue, earlier reviewer points, and every quote, count, date, name and claim the change adds, each opened at its source",
  land: "step 4, landing: every row, route, table, version note, decision line, term, type, label, translation and test that must carry the change",
  walk: "step 5: every branch of each new or changed rule or code path, with real numbers, before, during and after, in every ended state, and the tests that would or would not fail",
};
// The second and later checks of the same pull request: one reader looks at the earlier points and at what changed since.
const AGAIN = "The whole pull request was read before, at an older commit, to the end. These files say what is new since then:\n\n"
  + "- `_check/earlier.json`: the points that read left, and the ones somebody kept with a proof (`kept`).\n"
  + "- `_check/since.patch`: what the author changed since, without what a merge of the base brought in.\n"
  + "- `_check/base-since.patch`: what the base brought into the files of this pull request and into the files that record decisions, and the names of the other files it changed. Open those that are about this pull request's subject.\n"
  + "- `_check/context-since.md`: new or changed words in the title, the issue, the description and the comments.\n"
  + "- `_check/ref-<name>-since.patch`, when there are reference documents: what changed in them. It can be long: search it for this pull request's subject.\n\n"
  + "Do four jobs, each to its end. First: is each earlier point really fixed, in every place where the same mistake stands? One that is not is reported again; one that is kept is reported only when its proof is wrong. "
  + "Second: do all steps above for the lines in `_check/since.patch`, and for everything in the repository that leans on them or says the same thing, changed or not: what did the fixes break, contradict, leave out or leave untested? "
  + "Third: does anything in `_check/base-since.patch` or in the changed reference documents clash with this pull request, or ask for something it does not do? "
  + "Fourth: is every new request, reviewer point or changed requirement in `_check/context-since.md` handled in the whole pull request, not only in the new lines? "
  + "Do not start over on the parts that nothing new touches. In the JSON block add `\"earlier\": [{\"i\": 0, \"state\": \"fixed|open\", \"why\": \"the line that shows it\"}]`, one entry for every point of earlier.json without `kept`, by its number `i`.";
// What the readers are told to look for, as one key. The version of a document is no part of it, which documents is.
export function rulesOf(raw) {
  const c = settings(raw);
  return createHash("sha256").update(JSON.stringify({ kind: c.kind, authority: c.authority, rules: c.rules, brief: c.brief, landing: c.landing, permissionGrant: c.permissionGrant ?? null, version: c.version, openWords: c.openWords, references: c.references.map((r) => ({ as: r.as, paths: r.paths })) })).digest("hex");
}
// May this read be a short one? One full read per pull request is enough while the author changed little since that FULL
// read (ownLines counts from there, so many small rounds add up). A moved base, a new comment or a newer reference
// document is no reason to start over: the short read is given what changed in each. Other rules for the reader are.
// An unfinished read never counts.
export function mayBeShort(earlier, { ownLines, wholeLines, rules }) {
  return !!earlier && earlier.coverageComplete === true && !earlier.partial && ["clean", "findings"].includes(earlier.status)
    && !!rules && earlier.rules === rules && Number.isFinite(ownLines) && ownLines <= Math.max(150, wholeLines * 0.3);
}
// A caller that may only pay for a very small read (--bounded-base-delta) gets that or nothing.
export function mayBoundedBaseDelta({ short, sinceLines, sinceFiles, compactChars }) {
  return short === true && Number.isFinite(sinceLines) && sinceLines <= 100 && sinceFiles <= 10 && compactChars <= 96000;
}
export function reviewPartMark({ patch,context,earlier,scope,find,header,short }) { return createHash("sha256").update(JSON.stringify({patch,context,earlier,scope,find,header,short})).digest("hex").slice(0,16); }
// A new full read still answers for what an earlier read left open.
export const EARLIER = "`_check/earlier.json` holds points an earlier read left open, and some that somebody kept with a proof (`kept`). For each one without `kept`: is it really fixed, in every place where the same mistake stands? Answer all of them in the JSON block: `\"earlier\": [{\"i\": 0, \"state\": \"fixed|open\", \"why\": \"the line that shows it\"}]`. One that is kept is reported only when its proof is wrong.";
export const partPrompt = (part) => part === "again" ? `\n\n## Your part\n\n${AGAIN}\n` : `\n\n## Your part\n\nFive readers share this check and each does one job to its end. Yours is ${PARTS[part]}. Read the whole diff first. Then do only this job, for every changed rule in the diff, not a sample. Before the JSON write one line per changed rule or place you handled, so that a gap shows. "complete" is about your job only.\n`;
// The answer of a reader outside the script. It counts only when it says it read everything, names every file it had to
// read, and answers every earlier point. Nothing here is a second opinion, so each point stands until it is fixed or kept.
export function handRead(text, run) {
  const p = parseJson(text), list = findingsOf(p);
  if (!p || Array.isArray(p) || !list) return { why: "the answer has no JSON block with findings" };
  if ((p.findings ?? []).length !== list.length) return { why: "a finding has no problem written down" };
  if (p.complete !== true) return { why: "the reader says it did not read everything" };
  const read = new Set((Array.isArray(p.files) ? p.files : []).map((f) => String(f).replaceAll("\\", "/").replace(/^\.\//, ""))), left = (run.mustRead ?? run.changed).filter((f) => !read.has(f));
  if (left.length) return { why: `not named as read: ${left.slice(0, 5).join(", ")}${left.length > 5 ? ` and ${left.length - 5} more` : ""}` };
  const said = new Set((Array.isArray(p.earlier) ? p.earlier : []).filter((a) => ["fixed", "open"].includes(a?.state) && String(a.why ?? "").trim().length >= 10).map((a) => a.i)), silent = (run.earlier ?? []).map((f, i) => (f.kept || said.has(i) ? null : i)).filter((i) => i != null);
  if (silent.length) return { why: `no answer, or no line that shows it, for earlier point ${silent.join(", ")}` };
  return { real: mergeFindings([...list, ...stillOpen(run.earlier ?? [], p.earlier)]) };
}
// Runs jobs a few at a time and keeps their order.
export async function inTurn(list, width, run) {
  const out = Array(list.length); let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(width, list.length)) }, async () => { for (let i; (i = next++) < list.length;) out[i] = await run(list[i], i); }));
  return out;
}
// One part, start to end: the saved answer of an earlier try of the same check, else a read, a second read when the first
// failed or says it is not full, and the other model when that fails too (a used-up plan, for example). "Nothing found"
// counts only when two full reads say so. What a half read found is kept, also over a stop.
// io: { saved(part), first(part), other(part) }, each { findings, full, failed, usd }.
export async function readPart(part, io) {
  const whole = (r) => !!(r && !r.failed && r.findings && r.full);
  const kept = io.saved?.(part); if (whole(kept)) return { ...kept, usd: 0 };
  let usd = 0; const reads = kept?.findings?.length ? [{ ...kept, full: false }] : [];
  const found = () => reads.flatMap((t) => t.findings ?? []), full = () => reads.filter(whole).length, done = () => full() > (found().length ? 0 : 1);
  for (const who of (io.bounded ? ["first", ...(io.other ? ["other"] : [])] : ["first", "first", ...(io.other ? ["other", "other"] : [])])) {
    if (done()) break;
    // An empty full read is confirmed by the other model, not by the same one.
    if (who === "first" && io.other && full()) continue;
    const r = await io[who](part); usd += r.usd ?? 0; reads.push(r);
  }
  const last = reads.at(-1);
  return { findings: found(), earlier: reads.flatMap((t) => t.earlier ?? []), full: done(), failed: reads.some((t) => t.findings) ? null : last?.failed ?? "no answer in the asked form", usd };
}
// A short check never loses an earlier point: each one that nobody kept with a proof goes to the second read again. One the
// reader called fixed is marked, so it stays only when the second read says it is still real.
export function carryOver(earlier, answers) {
  // Two readers can answer: one "open" is enough to keep it, "fixed" needs all who answered.
  const said = new Map(); for (const a of answers ?? []) if (a && Number.isInteger(a.i)) said.set(a.i, said.has(a.i) && said.get(a.i) !== a.state ? "open" : a.state);
  return earlier.map((p, i) => ({ p, i })).filter(({ p }) => !p.kept).map(({ p: { kept, ...p }, i }) => ({ ...p, kind: p.kind ?? "other", quote: p.quote ?? "", ...(said.get(i) === "fixed" ? { saidFixed: true } : { stillOpen: true }) }));
}
export const stillOpen = (earlier, answers) => carryOver(earlier, answers).filter((p) => !p.saidFixed);
// The reader says fixed and the second read says it does not stand: it is done, also when that second no came without a
// quote. A point the second read calls real, doubts or leaves out stays.
export function dropFixed(got) {
  const done = got.unsure.filter((f) => f.bothSay === "fixed");
  return { ...got, unsure: got.unsure.filter((f) => f.bothSay !== "fixed"), dropped: [...got.dropped, ...done.map((f) => ({ ...f, why: "fixed since the read before" }))] };
}

const squash = (t) => String(t ?? "").replace(/\s+/g, " ").trim();
export const around = (line, at, len = 200) => {
  const from = Math.max(0, at - Math.floor(len / 3));
  return (from ? "..." : "") + String(line).slice(from, from + len) + (String(line).length > from + len ? "..." : "");
};

// Added and removed lines of a unified diff, per file, with the new file's line numbers.
export function diffLines(patch) {
  const files = new Map();
  let file = null, n = 0, body = false;
  for (const line of String(patch ?? "").split("\n")) {
    if (line.startsWith("diff --git ")) { file = line.split(" b/").at(-1).trim(); files.set(file, { added: [], removed: [] }); body = false; continue; }
    const h = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
    if (h) { n = Number(h[1]); body = true; continue; }
    if (!body || !file) continue;
    if (line.startsWith("+")) files.get(file).added.push({ n: n++, text: line.slice(1) });
    else if (line.startsWith("-")) files.get(file).removed.push({ n, text: line.slice(1) });
    else if (!line.startsWith("\\")) n++;
  }
  return files;
}

// A word diff that stays readable when a line is thousands of characters long: long lines keep only the parts
// around what changed ([-removed-] and {+added+}), cut into short pieces.
export function compactDiff(wordDiff, { long = 600, pad = 160 } = {}) {
  const out = [];
  for (const line of String(wordDiff ?? "").split("\n")) {
    if (line.length <= long) { out.push(line); continue; }
    const spans = [];
    for (const m of line.matchAll(/\[-[\s\S]*?-\]|\{\+[\s\S]*?\+\}/g)) {
      const from = Math.max(0, m.index - pad), to = m.index + m[0].length + pad, last = spans.at(-1);
      if (last && from <= last[1]) last[1] = Math.max(last[1], to); else spans.push([from, to]);
    }
    if (!spans.length) { out.push(line.slice(0, long) + " ... (long unchanged line)"); continue; }
    for (const [from, to] of spans)
      for (let i = from; i < Math.min(to, line.length); i += long) out.push("... " + line.slice(i, Math.min(i + long, to)) + " ...");
  }
  return out.join("\n");
}

// Words that were there before and are gone now, as short phrases, and the names the change talks about. Each is
// something the rest of the repository may still say the old way.
export function changedFacts(patch, { max = 60 } = {}) {
  const phrases = new Set(), names = new Set();
  for (const [, f] of diffLines(patch)) {
    const now = squash(f.added.map((l) => l.text).join(" ")).toLowerCase();
    for (const { text } of f.removed) {
      for (const part of squash(text).split(/(?<=[.;:!?])\s+|\s*\|\s*/)) {
        const words = part.split(" ").filter(Boolean);
        for (let i = 0; i + 5 <= words.length; i += 3) {
          const gram = words.slice(i, i + 5).join(" ");
          if (gram.length >= 24 && !now.includes(gram.toLowerCase())) { phrases.add(gram); break; }
        }
      }
    }
    for (const { text } of [...f.added, ...f.removed])
      for (const m of text.matchAll(/`([A-Za-z_$][\w$./:-]{5,60})`/g)) names.add(m[1]);
  }
  return { phrases: [...phrases].slice(0, max), names: [...names].slice(0, max) };
}

// Where else those words stand. read(path) gives a file's text or null. A phrase said in many places is too common to
// help and is reported as a count only.
export function familyHits(facts, paths, read, { perTerm = 8, max = 120, changed = null } = {}) {
  const terms = [...facts.phrases, ...facts.names], found = new Map(terms.map((t) => [t, []]));
  for (const path of paths) {
    const text = read(path);
    if (text == null) continue;
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const low = squash(lines[i]).toLowerCase();
      for (const t of terms) {
        const at = low.indexOf(t.toLowerCase());
        // A changed line already says the new thing; the diff shows it.
        if (at >= 0 && !changed?.get(path)?.added.some((a) => a.n === i + 1)) found.get(t).push({ path, line: i + 1, text: around(squash(lines[i]), at) });
      }
    }
  }
  const out = [];
  for (const [term, hits] of found) if (hits.length) out.push({ term, count: hits.length, hits: hits.length > 3 * perTerm ? [] : hits.slice(0, perTerm) });
  let left = max;
  return out.sort((a, b) => a.count - b.count).map((x) => { const hits = x.hits.slice(0, Math.max(0, left)); left -= hits.length; return { ...x, hits }; });
}

// Every line in the changed files that says something is open. The whole list is checked, not only the item a
// reviewer once named. Lines in the parts the PR touched come first.
export function openLines(files, read, words = DEFAULTS.openWords, { max = 80 } = {}) {
  const re = new RegExp("\\b(" + words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")\\b", "i");
  const out = [];
  for (const [path, f] of files) {
    const text = read(path);
    if (text == null) continue;
    text.split("\n").forEach((line, i) => {
      const m = line.match(re);
      if (!m) return;
      const near = f.added.length ? Math.min(...f.added.map((a) => Math.abs(a.n - i - 1))) : 1e9;
      out.push({ path, line: i + 1, text: around(line, m.index), near });
    });
  }
  return out.sort((a, b) => a.near - b.near).slice(0, max).map(({ near, ...x }) => x);
}

export function landingList(changed, landing = []) {
  const out = [];
  for (const l of landing) {
    const when = new RegExp(l.when), hit = changed.filter((p) => when.test(p));
    if (hit.length) out.push({ needs: l.needs, what: l.what, because: hit.slice(0, 5), changedToo: changed.includes(l.needs) });
  }
  return out;
}

// A version note that opens with an old number. cfg.line captures the file's version, cfg.noteLine picks the line that
// holds the newest note, cfg.noteNumber captures the number that note opens with (its first match on that line).
export function versionProblems(changed, read, cfg) {
  if (!cfg?.line || !cfg.noteLine || !cfg.noteNumber) return [];
  const out = [];
  for (const path of changed) {
    const lines = read(path)?.split("\n");
    if (!lines) continue;
    const version = lines.map((l) => l.match(new RegExp(cfg.line))?.[1]).find(Boolean);
    const at = lines.findIndex((l) => new RegExp(cfg.noteLine).test(l));
    const m = at >= 0 ? lines[at].match(new RegExp(cfg.noteNumber)) : null, note = (m?.[1] ?? m?.[0])?.replace(/\.$/, "");
    if (version && note && note !== version)
      out.push({ kind: "version", severity: "must", file: path, line: at + 1, quote: lines[at].match(new RegExp(cfg.noteNumber))[0],
        problem: `The note opens with ${note} but the version line reads ${version}.`, fix: `Make the note open with ${version}.`, sure: true });
  }
  return out;
}

// Configured repository-specific document schema. A matching seed row is only a candidate;
// the regular reviewer still checks grants, routes, inheritance and tests end to end.
export function permissionGrantProblems(changed, read, baseText, cfg) {
  if (cfg == null) return [];
  if (!["documentPattern","migrationFile","migrationHeading"].every(k=>typeof cfg[k]==="string"&&cfg[k].trim())) throw new Error("Permission grant policy is incomplete");
  const pathPattern=new RegExp(cfg.documentPattern), clean=s=>s.trim().replace(/^`|`$/g,"");
  const rows=text=>{
    const out=[]; let holder=-1, permission=-1;
    for(const [i,line] of String(text??"").split(/\r?\n/).entries()){
      if(!/^\s*\|/.test(line)){holder=permission=-1;continue;}
      const cells=line.trim().split("|").slice(1,-1).map(clean);
      if(cells.some(c=>/^permission$/i.test(c))&&cells.some(c=>/^its starting holders?$/i.test(c))){
        permission=cells.findIndex(c=>/^permission$/i.test(c)); holder=cells.findIndex(c=>/^its starting holders?$/i.test(c));continue;
      }
      if(holder<0||permission<0)continue;
      const name=cells[permission], roles=(cells[holder]??"").match(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g)??[];
      if(/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*){1,}$/.test(name??"")&&roles.length)out.push({name,roles,line:i+1,quote:line.trim()});
    }
    return out;
  };
  const lines=String(read(cfg.migrationFile)??"").split(/\r?\n/), start=lines.findIndex(l=>l.trim().startsWith(cfg.migrationHeading));
  const rank=cfg.migrationHeading.match(/^#+/)?.[0].length??4;
  const rest=start<0?[]:lines.slice(start+1), end=rest.findIndex(l=>{const h=l.match(/^#{1,6}\s/);return h&&h[0].trim().length<=rank;}); const section=end<0?rest:rest.slice(0,end);
  const seeds=section.filter(l=>/^\s*\|\s*\d+\s*\|\s*`?seed[-_]/i.test(l));
  const token=(s,x)=>new RegExp("(?<![\\w.])"+x.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"(?![\\w.])").test(s);
  const out=[];
  for(const file of changed.filter(p=>pathPattern.test(p))){
    const prior=new Map(rows(baseText(file)).map(r=>[r.name,new Set(r.roles)]));
    for(const row of rows(read(file))){
      const added=row.roles.filter(r=>!prior.get(row.name)?.has(r));
      if(!added.length)continue;
      const missing=added.filter(role=>!seeds.some(s=>token(s,row.name)&&token(s,role)));
      if(missing.length)out.push({kind:"landing",severity:"must",risk:true,sure:true,file,line:row.line,quote:row.quote,
        problem:`No forward seed migration row in ${cfg.migrationFile} (${cfg.migrationHeading}) names new permission ${row.name} and its starting holder(s) ${missing.join(", ")}. A declared permission alone does not give deployed accounts the grant.`,
        fix:`Add the forward seed migration for ${row.name} and the intended role(s), reference it from the implementation plan, and test the existing production role on each new route (including a denied role).`,
        proof:{path:file,quote:row.quote}});
    }
  }
  return out;
}

// The JSON a model ends with: the last fenced block, or the last object or list in the text. null = it gave none.
export function parseJson(text) {
  const t = String(text ?? "");
  const fences = [...t.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]).reverse();
  for (const c of [...fences, t.slice(t.indexOf("{")), t.slice(t.indexOf("["))]) {
    try { return JSON.parse(c.trim()); } catch {}
  }
  return null;
}
const str = (v, n) => squash(v).slice(0, n);
export function findingsOf(parsed) {
  const list = Array.isArray(parsed) ? parsed : parsed?.findings;
  if (!Array.isArray(list)) return null;
  return list.filter((f) => f && typeof f === "object" && str(f.problem, 10)).map((f) => ({
    kind: str(f.kind, 30) || "other", severity: f.severity === "optional" ? "optional" : "must",
    file: str(f.file, 300).replace(/^\.\//, "") || null, line: Number.isInteger(f.line) ? f.line : null, quote: str(f.quote, 300),
    problem: str(f.problem, 600), fix: str(f.fix, 600),
  }));
}

// The model's family, so "opus" and a full model id of the same family count as one.
export const family = (m) => String(m ?? "").toLowerCase().match(/opus|sonnet|fable|haiku|astra|codex|gpt|qwen/)?.[0] ?? String(m ?? "").toLowerCase();

// Is the quoted text really in that file? A finding or an answer that quotes words that are not there is dropped.
export function quoted(read, path, quote) {
  const q = squash(quote).replace(/^\.\.\.|\.\.\.$/g, "").toLowerCase();
  if (!path || q.length < 4) return false;
  const text = read(path);
  return text != null && squash(text).toLowerCase().includes(q);
}

const words = (t) => new Set(String(t).toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length > 2));
export function alike(a, b) {
  const x = words(a), y = words(b);
  if (!x.size || !y.size) return 0;
  const both = [...x].filter((w) => y.has(w)).length;
  return both / (x.size + y.size - both);
}
// Two readers often say the same thing. Same file and near the same line or near the same words: one finding.
export function mergeFindings(list, { near = 3, same = 0.45 } = {}) {
  const out = [];
  for (const f of list) {
    const twin = out.find((o) => o.file === f.file && (f.line != null && o.line != null && Math.abs(o.line - f.line) <= near && alike(o.problem, f.problem) >= same / 2
      || alike(o.problem, f.problem) >= same));
    if (!twin) { out.push({ ...f }); continue; }
    if (f.severity === "must") twin.severity = "must";
    if (f.risk) twin.risk = true;
    if (f.owner) twin.owner = true;
    if (!f.saidFixed) delete twin.saidFixed;
  }
  return out;
}

// What a pull request says, without what moves on its own: a merge of the base, a new version number or the note
// number. The same key means the same content was already checked.
export function patchKey(patch) {
  const out = [];
  let index = "";
  let path = "", before = "", run = null;
  const own = (t) => /(^|\/)INDEX\.md$/.test(path) || t.startsWith("**Status:**") ? t.replace(/\d+\.\d+/g, "N") : t;
  let head = "";
  const close = (after = "") => {
    if (!run) return;
    const { added, removed } = run;
    // Within one block, a line that differs from the old one only by its number is no change.
    for (let i = added.length - 1; i >= 0; i--) { const at = removed.findIndex((r) => r.same === added[i].same && r.raw !== added[i].raw); if (at >= 0) { removed.splice(at, 1); added.splice(i, 1); } }
    // An index file gathers everyone's notes and rows, so a base merge rewrites its lines: it is not part of the key.
    if (/(^|\/)INDEX\.md$/.test(path)) { run = null; return; }
    if (added.length || removed.length) out.push([path, head, run.before, after, added.map((l) => l.same), removed.map((l) => l.same)]);
    run = null;
  };
  let body = false;
  for (const line of String(patch ?? "").split("\n").map((l) => l.replace(/\r$/, ""))) {
    if (line.startsWith("diff --git ")) { close(); path = line.split(" b/").at(-1).trim(); before = ""; body = false; continue; }
    // A binary file shows no lines: its blob ids are its content.
    if (!body && line.startsWith("Binary files ")) { out.push([path, "binary", index]); continue; }
    if (!body && line.startsWith("index ")) { index = line; continue; }
    if (line.startsWith("@@")) { close(); body = true; before = ""; head = own(line.replace(/^@@[^@]*@@/, "")).trim(); continue; }
    if (!body) continue;
    if (line[0] === "+" || line[0] === "-") {
      const raw = line.slice(1);
      if (/^\*\*Version:\*\*/.test(raw)) continue;
      run ??= { before, added: [], removed: [] };
      run[line[0] === "+" ? "added" : "removed"].push({ raw, same: own(raw) });
    } else if (line[0] === " ") { close(own(line.slice(1)).trim()); before = own(line.slice(1)).trim(); }
  }
  close();
  return createHash("sha256").update(JSON.stringify(out.sort((a, b) => a[0].localeCompare(b[0])))).digest("hex").slice(0, 24);
}

// The second read's answers, by index. Real findings only; a finding it did not answer is kept as unsure.
export function applyVerify(findings, parsed, read, readBase = read, kind = "docs") {
  const list = Array.isArray(parsed) ? parsed : parsed?.verdicts;
  const by = new Map((Array.isArray(list) ? list : []).map((v) => [Number(v?.id), v]));
  const real = [], unsure = [], dropped = [], extra = [];
  findings.forEach((f, i) => {
    const v = by.get(i);
    // The check's own files prove nothing.
    const at = String(v?.proof?.path ?? "").replaceAll("\\", "/").replace(/^(\.\/)+/, "");
    const proof = v?.proof && !/(^|\/)_check(\/|$)/i.test(at) && quoted(read, at, v.proof.quote) ? { path: at, quote: str(v.proof.quote, 300) } : null;
    const out = { ...f, ...(proof ? { proof } : {}), ...(f.saidFixed && v?.verdict === "not" ? { bothSay: "fixed" } : {}), why: str(v?.why, 400) };
    if (v?.verdict === "not" && proof) return void dropped.push(out);
    const found = v?.verdict === "real" && proof, risk = v?.risk === true;
    // Scope is judged only after the finding was checked. Extra scope is left out, with its reason, unless it is a
    // risk (money, login, data loss, security, a break in production): that is never waved off.
    // Left out only when the second read also said plainly that it is no risk.
    if (v?.scope === "extra" && v.risk === false) return void extra.push({ ...out, leftOut: str(v.scopeWhy, 300) || "beyond what the pull request set out to do" });
    // Settled only with a line that already stood on the base: what the PR itself added cannot settle its own point.
    // In code a plain bug is proven by the code itself, the pull request's own lines included.
    const bug = kind === "code" && proof && v?.proof?.source === "code";
    const onBase = proof && (bug || quoted(readBase, proof.path, proof.quote));
    (found ? real : unsure).push({ ...out, ...(risk ? { risk } : {}), owner: found ? ownerCall(v, proof, kind) || !onBase || (risk && v?.scope === "extra") : true });
  });
  return { real, unsure, dropped, extra };
}

// Settled or a decision: the general rule. It is also in builder/prompts/sorting.md for the jobs that fix points.
// Who decides how it is fixed. The owner's rule stays: anything with two possible answers, or touching business,
// money, law or a named decider, goes to the owner. It is not a decision only when the second reader found exactly
// one answer, quoted it from a recorded rule or the owning document, and says none of those topics is touched.
// Any doubt, or anything missing, means the owner.
export function ownerCall(v, proof, kind = "docs") {
  const sources = ["decision", "owning-document", "standing-rule", ...(kind === "code" ? ["code"] : [])];
  return !(v?.answers === 1 && v.ownerTopic === false && proof && typeof v.proof?.source === "string" && sources.includes(v.proof.source));
}

export function canRun(state, cfg) {
  if (state.rounds >= cfg.maxRounds) return { ok: false, why: `the limit of ${cfg.maxRounds} rounds is reached` };
  if (cfg.maxUsd != null && state.usd >= cfg.maxUsd) return { ok: false, why: `the limit of $${cfg.maxUsd} is reached` };
  return { ok: true };
}

// Rounds of read, check, fix until a round finds nothing real. io.find(round) -> {findings, usd};
// io.verify(findings) -> {real, unsure, dropped, usd}; io.fix(real) -> {changed, usd} (optional: without it one round).
export async function runCheck({ cfg, io }) {
  const state = { rounds: 0, usd: 0 }, log = [];
  const done = (status, why, extra = {}) => ({ status, partial: state.partial ?? null, why: state.partial && !why.includes(state.partial) ? `${why} Not a full check: ${state.partial}.` : why, rounds: state.rounds, usd: Math.round(state.usd * 100) / 100, log, ...extra });
  let last = { real: [], unsure: [], dropped: [], extra: [] };
  for (;;) {
    const may = canRun(state, cfg);
    if (!may.ok) return done("limit", `Stopped before the PR was clean: ${may.why}.`, last);
    state.rounds++;
    const found = await io.find(state.rounds);
    state.usd += found.usd ?? 0;
    if (found.failed) return done(found.broke ? "limit" : "error", `The check could not run: ${found.failed}`, last);
    const checked = found.findings.length ? await io.verify(found.findings) : { real: [], unsure: [], dropped: [], extra: [] };
    state.usd += checked.usd ?? 0;
    if (checked.failed) return done(checked.broke ? "limit" : "error", `The second read could not run: ${checked.failed}`, { ...last, unsure: found.findings });
    // Left-out items collect over the rounds and never decide whether another round runs.
    if (found.partial) { state.partial = found.partial; state.capped ||= !!found.capped; }
    last = { real: checked.real, unsure: checked.unsure, dropped: checked.dropped, extra: mergeFindings([...last.extra, ...(checked.extra ?? [])]) };
    log.push({ round: state.rounds, found: found.findings.length, real: last.real.length, unsure: last.unsure.length });
    // A risk counts however small a reader called it.
    const must = [...last.real, ...last.unsure].filter((f) => f.severity === "must" || f.risk);
    if (!must.length && found.partial) return done(found.capped ? "limit" : "error", `Not a full check: ${found.partial}.`, last);
    if (!must.length) return done("clean", "No real finding left that must be fixed. A reviewer still decides.", last);
    const mine = last.real.filter((f) => !f.owner);
    if (!io.fix || !mine.length) return done("findings", `${must.length} to fix or decide.`, last);
    const spent = canRun(state, cfg);
    if (!spent.ok) return done("limit", `Stopped before the PR was clean: ${spent.why}.`, last);
    const fixed = await io.fix(mine);
    state.usd += fixed.usd ?? 0;
    if (!fixed.changed && fixed.failed) return done("error", `The fix could not run: ${fixed.failed}.`, last);
    if (!fixed.changed) return fixed.broke ? done("limit", "Stopped before the PR was clean: the cost limit is reached.", last) : done("findings", "The fix step changed nothing.", last);
  }
}

// Once enough valid approvals stand, a push only makes them stale. Push when GitHub asks for it (a conflict, a base
// that must be up to date, a red check, a change request or a real finding), never just to refresh numbers.
export function pushNeeded({ approved, conflict = false, mustBeCurrent = false, redCheck = false, changesAsked = false, realFinding = false }) {
  if (!approved) return true;
  return !!(conflict || mustBeCurrent || redCheck || changesAsked || realFinding);
}

// What a build or fix job is told when the builder has the check turned on.
export function preCheckSection(pre, { script, base, runDir, writer, remember = null }) {
  const cmd = `node "${script}" --repo . --base origin/${base ?? "HEAD"} --head HEAD${pre.config ? ` --config "${pre.config}"` : ""}${writer ? ` --writer ${writer}` : ""} --out "${join(runDir, "pr-check")}"${remember ? ` --remember "${remember}"` : ""}`;
  return `\n## Check the whole PR before asking for review\n\nAfter your last commit, and again after you handle review points, run:\n\n    ${cmd}\n\n`
    + "Read `report.md` in that folder. Check each real point at its source, fix it everywhere it stands, commit, and run it again. Points marked \"your call\" go to the owner, extra scope stays out. "
    + `A later run reads only your fixes and what they touch, so run it as often as the limit allows. Stop after ${pre.maxRounds ?? DEFAULTS.maxRounds} runs: if points are left, say so plainly in your result and do not ask for review. A clean result is not an approval.\n`;
}

export function report(result, { title = "Pre-review check", showDropped = false } = {}) {
  const line = (f) => `- [${f.severity}${f.owner ? ", your call" : ""}] ${f.file ?? "?"}${f.line ? ":" + f.line : ""} ${f.problem}${f.fix ? "\n  Fix: " + f.fix : ""}`
    + (f.proof ? `\n  Source: ${f.proof.path}: "${f.proof.quote}"` : "") + (f.risk ? "\n  Risk: money, login, data, security or production." : "");
  const part = (head, list) => list?.length ? `\n## ${head}\n\n${list.map(line).join("\n")}\n` : "";
  const out = [...(result.real ?? []), ...(result.unsure ?? [])].sort((a, b) => !!b.risk - !!a.risk);
  const left = result.extra?.length ? `\n## Left out as extra scope (${result.extra.length})\n\n${result.extra.map((f) => `- ${f.file ?? "?"} ${f.problem} (${f.leftOut})`).join("\n")}\n` : "";
  // A point the second read turned down stays visible with its proof: that read is wrong now and then.
  const not = showDropped && result.dropped?.length ? `\n## Checked and not kept (${result.dropped.length})\n\n${result.dropped.map((f) => `- ${f.file ?? "?"}${f.line ? ":" + f.line : ""} ${f.problem}\n  Why not: ${f.why || "-"}${f.proof ? ` (${f.proof.path}: "${f.proof.quote}")` : ""}`).join("\n")}\n` : "";
  return `# ${title}\n\n${result.why}\nRounds ${result.rounds}, cost $${result.usd}. Left out as extra scope: ${result.extra?.length ?? 0}.\n` + (result.notes?.length ? result.notes.join("\n") + "\n" : "")
    + part("Real", out.filter((f) => result.real?.includes(f))) + part("Not proven either way", out.filter((f) => result.unsure?.includes(f))) + left + not;
}

// ---- an account at its usage limit
// "resets 5am (Asia/Dhaka)" or "resets Jan 3, 10am (Asia/Dhaka)" -> the time in ms; null when it cannot be read.
export function resetTime(text, now = Date.now()) {
  const m = /resets\s+(?:([a-z]{3})[a-z]*\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d\d))?\s*(am|pm)(?:\s*\(([\w/+-]+)\))?/i.exec(String(text ?? ""));
  if (!m || Number(m[3]) > 12 || Number(m[4] ?? 0) > 59) return null;
  const hour = Number(m[3]) % 12 + (/pm/i.test(m[5]) ? 12 : 0), minute = Number(m[4] ?? 0);
  let clock; try { clock = new Intl.DateTimeFormat("en-US", { timeZone: m[6], hourCycle: "h23", month: "short", day: "numeric", hour: "numeric", minute: "numeric" }); } catch { return null; }
  const step = 60_000, first = Math.floor(now / step) * step;
  const at = (t) => Object.fromEntries(clock.formatToParts(t).map((x) => [x.type, x.value]));
  // The next moment that clock shows this time: to the minute first, then hour by hour.
  let t = first; while (Number(at(t).minute) !== minute) t += step;
  for (let i = 0; i < 24 * 32; i++, t += 60 * step) {
    const c = at(t);
    if (t > now && Number(c.hour) === hour && (!m[1] || c.month.toLowerCase() === m[1].toLowerCase() && Number(c.day) === Number(m[2]))) return t;
  }
  return null;
}
// The provider itself refused the run because its limit is reached: { until, modelOnly } or null. Only a failed run counts:
// an answer that talks about limits (a pull request can hold those very words) is an answer.
export function refusal(r, now = Date.now()) {
  if (r?.is_error !== true) return null;
  const said = String(r.result ?? "");
  const limit = r.api_error === "usage_limit_reached" || /^You've hit your .{0,30}limit\b/i.test(said);
  if (!limit && r.api_error_status !== 429) return null;
  // A time the provider gives as a number comes first (seconds or ms), then the clock in its sentence.
  const n = Number(r.resets_at ?? r.resetsAt), given = n < 1e10 ? n * 1000 : n;
  return { until: (given > now && given < now + 32 * 86400_000 ? given : null) ?? resetTime(said, now) ?? now + (limit ? 30 : 10) * 60_000, modelOnly: /hit your (fable|opus|sonnet|haiku) limit/i.test(said) };
}
