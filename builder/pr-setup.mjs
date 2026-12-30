// PR setup: the assignee, labels and reviewers every PR of yours should carry, added when they are missing.
// Used by draft delivery (right after it opens a draft) and by the builder's tick (every open PR of yours, once while it
// is a draft and once when it is ready). Additive only: it never removes an assignee, label or reviewer, and it never
// re-requests someone who already reviewed (that would ping them again).
//
// Settings (all optional; empty means "don't add that part"):
//   on                 false turns the whole step off
//   assignee           login to assign, e.g. "your-login"
//   reviewers          logins separated by "/" or ",", e.g. "alice/bob"
//   reviewersOnDrafts  false: drafts get the assignee and labels only; reviewers are asked when the PR turns ready
//   skipHeads          head branches never touched, separated by "/" (release PRs such as "development/staging/main")
//   areaLabels         "path=Label; path=Label,Label": a changed file under "path/" adds the labels; a key without a
//                      trailing "/" also matches that exact file name anywhere (and name.ext, e.g. Dockerfile.dev)
//   moduleLabels       "word=Label; ...": the word is a folder under .../modules/<word>/ or a word of the title's area ("[BE] Payments: ...")
//   kindLabels         "branch-prefix=Label; ...": e.g. "fix=bug; feat=enhancement"; skipped when the PR already has one of them
// Only labels that already exist in the repository are added; the others are named in the result's notes.

const list = (v) => (Array.isArray(v) ? v : String(v ?? "").split(/[\/,\s]+/)).map((x) => String(x).trim()).filter(Boolean);
const norm = (w) => String(w).toLowerCase().replace(/[^a-z0-9]/g, "").replace(/s$/, "");
const lc = (x) => String(x ?? "").toLowerCase();

// "key=Label,Label; key=Label" (";" or new lines between items) -> [[key, [labels]]]
export function parseMap(text) {
  return String(text ?? "").split(/[;\r\n]+/).map((item) => {
    const i = item.indexOf("=");
    if (i < 1) return null;
    const key = item.slice(0, i).trim(), labels = item.slice(i + 1).split(",").map((l) => l.trim()).filter(Boolean);
    return key && labels.length ? [key, labels] : null;
  }).filter(Boolean);
}

export const SETTING_KEYS = ["on", "assignee", "reviewers", "reviewersOnDrafts", "skipHeads", "areaLabels", "moduleLabels", "kindLabels"];
// values and defaults are plain { key: value } maps (Pitwall's rules.json values, or a builder config's prSetup block).
export function settingsFrom(values = {}, defaults = {}) {
  const get = (k) => (values[k] !== undefined && values[k] !== null ? values[k] : defaults[k]);
  return {
    on: get("on") !== false,
    assignee: String(get("assignee") ?? "").trim(),
    reviewers: list(get("reviewers")),
    reviewersOnDrafts: get("reviewersOnDrafts") === true,
    skipHeads: list(get("skipHeads")),
    areaMap: parseMap(get("areaLabels")),
    moduleMap: parseMap(get("moduleLabels")),
    kindMap: parseMap(get("kindLabels")),
  };
}

const logins = (xs) => (xs ?? []).map((x) => x?.login ?? x?.author?.login ?? x?.slug ?? x?.name).filter(Boolean);
const paths = (pr) => (pr.files ?? []).map((f) => (typeof f === "string" ? f : f?.path)).filter(Boolean);

export function wantedLabels(pr, s) {
  const files = paths(pr), out = [];
  const add = (labels) => { for (const l of labels) if (!out.some((o) => lc(o) === lc(l))) out.push(l); };
  for (const [key, labels] of s.areaMap) {
    const hit = files.some((p) => { const base = p.split("/").pop();
      return key.endsWith("/") ? p.startsWith(key) : p === key || p.startsWith(key + "/") || base === key || base.startsWith(key + "."); });
    if (hit) add(labels);
  }
  const words = new Set();
  for (const p of files) { const m = /(?:^|\/)modules\/([^/]+)\//.exec(p); if (m) words.add(norm(m[1])); }
  const area = /^(?:\s*\[[^\]]*\])*\s*([^:]{1,60}):/.exec(String(pr.title ?? ""));
  if (area) { words.add(norm(area[1])); for (const w of area[1].split(/[\s,&+]+/)) if (w) words.add(norm(w)); }
  for (const [key, labels] of s.moduleMap) if (words.has(norm(key))) add(labels);
  // A PR has one kind: when it already carries any kind label (e.g. enhancement on a fix/ branch), none is added.
  const prefix = String(pr.headRefName ?? "").split("/")[0];
  const kinds = new Set(s.kindMap.flatMap(([, labels]) => labels.map(lc)));
  const hasKind = (pr.labels ?? []).some((l) => kinds.has(lc(l?.name ?? l)));
  if (!hasKind) for (const [key, labels] of s.kindMap) if (prefix && lc(key) === lc(prefix)) add(labels);
  return out;
}

// pr: { number, author, isDraft, title, headRefName, files, assignees, labels, reviewRequests, latestReviews }
// existingLabels: the repository's label names. Returns what is missing; an empty plan means nothing to do.
export function planSetup(pr, s, existingLabels = []) {
  const plan = { number: pr.number, phase: pr.isDraft ? "draft" : "ready", assignees: [], labels: [], reviewers: [], notes: [] };
  if (!s.on) return { ...plan, skip: "PR setup is off" };
  if (s.skipHeads.some((h) => lc(h) === lc(pr.headRefName))) return { ...plan, skip: `head ${pr.headRefName} is on the skip list` };
  const author = lc(pr.author?.login);
  if (s.assignee && !logins(pr.assignees).some((a) => lc(a) === lc(s.assignee))) plan.assignees.push(s.assignee);
  const have = new Set((pr.labels ?? []).map((l) => lc(l?.name ?? l)));
  const exists = new Map(existingLabels.map((n) => [lc(n), n]));
  for (const l of wantedLabels(pr, s)) {
    if (have.has(lc(l))) continue;
    if (!exists.has(lc(l))) { plan.notes.push(`label "${l}" does not exist in the repository`); continue; }
    plan.labels.push(exists.get(lc(l)));
  }
  const held = !pr.isDraft && s.holdReviewers ? s.holdReviewers(pr) : null;
  if (pr.isDraft && !s.reviewersOnDrafts) { if (s.reviewers.length) plan.notes.push("reviewers wait until the PR is ready"); }
  else if (held) { plan.held = held; plan.notes.push("reviewers wait: " + held); }
  else {
    const asked = new Set([...logins(pr.reviewRequests), ...logins(pr.latestReviews), ...logins(pr.reviews)].map(lc));
    for (const r of s.reviewers) if (lc(r) !== author && !asked.has(lc(r)) && !plan.reviewers.some((x) => lc(x) === lc(r))) plan.reviewers.push(r);
  }
  return plan;
}
export const emptyPlan = (p) => !p.skip && !p.assignees.length && !p.labels.length && !p.reviewers.length;

// Adds what the plan names through the transport, then reads the PR back and checks every item landed.
// transport: { addAssignees(list), addLabels(list), addReviewers(list), read() -> pr }; each add throws on failure.
export function applySetup(plan, t) {
  const failed = [];
  const tryAdd = (what, items, fn) => { if (!items.length) return; try { fn(items); } catch (e) { failed.push(`${what}: ${short(e)}`); } };
  tryAdd("assignee", plan.assignees, (x) => t.addAssignees(x));
  tryAdd("labels", plan.labels, (x) => t.addLabels(x));
  if (plan.reviewers.length) {
    // One unknown login makes GitHub refuse the whole request, so on a refusal each reviewer is asked alone.
    try { t.addReviewers(plan.reviewers); }
    catch { for (const r of plan.reviewers) try { t.addReviewers([r]); } catch (e) { failed.push(`reviewer ${r}: ${short(e)}`); } }
  }
  const after = t.read();
  const has = (xs, x) => xs.some((y) => lc(y) === lc(x));
  const missing = [
    ...plan.assignees.filter((a) => !has(logins(after.assignees), a)).map((a) => `assignee ${a}`),
    ...plan.labels.filter((l) => !has((after.labels ?? []).map((x) => x?.name ?? x), l)).map((l) => `label ${l}`),
    ...plan.reviewers.filter((r) => !has([...logins(after.reviewRequests), ...logins(after.latestReviews)], r)).map((r) => `reviewer ${r}`),
  ];
  return { ok: !missing.length, added: { assignees: plan.assignees, labels: plan.labels, reviewers: plan.reviewers }, failed, missing, notes: plan.notes, after };
}
const short = (e) => String(e?.stderr || e?.message || e).split(/\r?\n/).find((l) => l.trim())?.slice(0, 160) ?? "failed";

export const PR_FIELDS = "number,title,author,isDraft,headRefName,headRefOid,baseRefName,url,files,assignees,labels,reviewRequests,latestReviews";
// gh(args) -> stdout. REST calls are additive (POST adds, never replaces).
export function ghSetupTransport({ repo, number, gh }) {
  const many = (name, xs) => xs.flatMap((x) => ["-f", `${name}[]=${x}`]);
  return {
    addAssignees: (xs) => gh(["api", "-X", "POST", `repos/${repo}/issues/${number}/assignees`, ...many("assignees", xs)]),
    addLabels: (xs) => gh(["api", "-X", "POST", `repos/${repo}/issues/${number}/labels`, ...many("labels", xs)]),
    addReviewers: (xs) => gh(["api", "-X", "POST", `repos/${repo}/pulls/${number}/requested_reviewers`, ...many("reviewers", xs)]),
    read: () => JSON.parse(gh(["pr", "view", String(number), "--repo", repo, "--json", PR_FIELDS])),
  };
}
export const repoLabels = (repo, gh) => JSON.parse(gh(["label", "list", "-R", repo, "--limit", "500", "--json", "name"])).map((l) => l.name);

// One call for one PR: read it, plan, and (unless dry) apply. Returns { plan, result? }.
// An installation may provide a verified, repository-specific collaborator roster.
export function settingsForRepo(settings,repo){
  return typeof settings.reviewersForRepo==="function"?{...settings,reviewers:[...new Set(settings.reviewersForRepo(repo)??[])]}:settings;
}
export function ensurePrSetup({ repo, number, settings, gh, labels, dry = false }) {
  const t = ghSetupTransport({ repo, number, gh });
  const pr = t.read();
  const plan = planSetup(pr, settingsForRepo(settings,repo), labels ?? repoLabels(repo, gh));
  if (dry || plan.skip || emptyPlan(plan)) return { plan, pr };
  return { plan, pr, result: applySetup(plan, t) };
}
// When the tick should look at a PR again. rec is what the tick saved for it: { draft?: at, ready?: at, nextTry?: at }.
export function setupDue(rec, pr, nowMs = Date.now()) {
  if (rec?.nextTry && Date.parse(rec.nextTry) > nowMs) return false;
  return pr.isDraft ? !rec?.draft && !rec?.ready : !rec?.ready;
}
export const describePlan = (p) => p.skip ? `skipped (${p.skip})` : emptyPlan(p) ? "nothing missing"
  : [p.assignees.length && `assignee ${p.assignees.join(", ")}`, p.labels.length && `labels ${p.labels.join(", ")}`, p.reviewers.length && `reviewers ${p.reviewers.join(", ")}`].filter(Boolean).join("; ");

// The tick's step: every open PR of yours (prs: number, isDraft, headRefName) that is due gets read, planned and fixed.
// store is a { [number]: rec } map the tick saves; at most `max` PRs a tick, so a first run over many PRs spreads out.
// A failure waits an hour and, after three, raises one alert. rethrow(e) true lets e.g. a used-up GitHub limit through.
export function setupOpenPrs({ prs, store, repo, settings, gh, dry = false, log = () => {}, alert = () => {}, rethrow = () => false, max = 5 }) {
  if (!settings.on) return [];
  const open = new Set(prs.map((p) => String(p.number)));
  for (const k of Object.keys(store)) if (!open.has(k)) delete store[k];
  const roster=settingsForRepo(settings,repo), fingerprint=JSON.stringify(roster.reviewers.map(lc).sort());
  const due = prs.filter(pr=>setupDue(store[pr.number],pr)||(!pr.isDraft&&typeof settings.reviewersForRepo==="function"&&store[pr.number]?.roster!==fingerprint&&!(Date.parse(store[pr.number]?.nextTry??"")>Date.now()))).slice(0,max);
  if (!due.length) return [];
  let labels;
  try { labels = repoLabels(repo, gh); } catch (e) { if (rethrow(e)) throw e; log(`PR setup: could not read the repository's labels: ${short(e)}`); return []; }
  const done = [];
  for (const pr of due) {
    const rec = (store[pr.number] ??= {});
    try {
      const { plan, result } = ensurePrSetup({ repo, number: pr.number, settings:roster, gh, labels, dry });
      const notes = plan.notes.length ? ` (${plan.notes.join("; ")})` : "";
      if (dry) { log(`PR ${pr.number}: setup would add ${describePlan(plan)}${notes}`); done.push({ number: pr.number, plan }); continue; }
      if (result && !result.ok) throw new Error([...result.failed, ...result.missing.map((m) => `${m} did not stick`)].join("; ") || "read-back did not match");
      // Held reviewers: this PR stays due, and is looked at again in a few minutes.
      if (!plan.held) rec.roster=fingerprint;
      if (plan.held) rec.nextTry = new Date(Date.now() + 5 * 60_000).toISOString(); else { rec[plan.phase] = new Date().toISOString(); delete rec.nextTry; }
      delete rec.fails; delete rec.lastError;
      if (result) log(`PR ${pr.number}: setup added ${describePlan(plan)}${notes}`);
      done.push({ number: pr.number, plan, result });
    } catch (e) {
      if (rethrow(e)) throw e;
      rec.fails = (rec.fails ?? 0) + 1; rec.nextTry = new Date(Date.now() + 3600_000).toISOString(); rec.lastError = short(e);
      log(`PR ${pr.number}: setup failed (try ${rec.fails}), next try in an hour: ${rec.lastError}`);
      if (rec.fails >= 3) alert(`pr-setup-${pr.number}`, `PR ${pr.number}: its assignee, labels or reviewers could not be added after ${rec.fails} tries. Last: ${rec.lastError}`);
    }
  }
  return done;
}
