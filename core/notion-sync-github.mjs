// What GitHub says about the issues and PRs a request names (23 Dec 2026). GET requests through `gh` only: nothing here
// can comment, edit, label or merge. A read that fails throws, so a request is left as it is instead of being judged on
// half the facts.
import { prNames, isPart, prReverts, ghRef, namedIssues, partOf, requestLine, prRequestBinding } from "./notion-sync.mjs";

export const getArgs = (path) => ["api", "--method", "GET", path];
// cache: kept between passes by the caller ({ issues, compare, seen }). Without it every fact is read fresh, which is what
// happens before a write.
export function githubFacts(s, gh, { working = () => false, cache = null, paused = () => false, now = () => Date.now() } = {}) {
  const ALL = [...s.repos, ...s.docRepos], OLD = 24 * 3600_000;
  let calls = 0;
  const memo = new Map(), sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)); // one pass reads each address once
  const get = (path) => {
    if (!memo.has(path)) memo.set(path, (async () => {
      if (paused()) throw new Error("GitHub's limit is used up, so it waits");
      if (cache && ++calls > s.maxCalls) throw Object.assign(new Error("this pass has used its share of GitHub requests; the next one goes on"), { later: true });
      let o = await gh(getArgs(path)); if (o == null) { await sleep(500); o = await gh(getArgs(path)); }
      if (o == null) throw new Error("GitHub could not be read"); return JSON.parse(o);
    })());
    return memo.get(path);
  };
  const pages = async (path, max) => {
    const out = [];
    for (let p = 1; p <= max; p++) { const j = await get(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${p}`); out.push(...j); if (j.length < 100) return out; }
    throw new Error("a list on GitHub is too long to read safely");
  };
  const lc = (x) => String(x ?? "").toLowerCase(), isMe = (u) => lc(u?.login) === s.me.github, split = (k) => { const [repo, n] = k.split("#"); return [repo, +n]; };
  const trunk = async (repo) => (s.trunk.length ? s.trunk : [(await get(`repos/${repo}`)).default_branch]);

  // The commit that brought a merged PR to the trunk, or null while it only sits in another PR's branch.
  async function landing(repo, p, depth = 0) {
    if ((await trunk(repo)).includes(p.base.ref)) return p.merge_commit_sha;
    if (depth > 4) return null;
    const up = await get(`repos/${repo}/pulls?state=all&per_page=100&head=${encodeURIComponent(`${repo.split("/")[0]}:${p.base.ref}`)}`);
    for (const x of up) if (x.merged_at && x.head?.ref === p.base.ref && Date.parse(x.merged_at) >= Date.parse(p.merged_at)) { const at = await landing(repo, x, depth + 1); if (at) return at; }
    return null;
  }
  async function pr(repo, n) {
    const p = await get(`repos/${repo}/pulls/${n}`), who = p.assignees ?? [];
    const out = { key: `${repo}#${n}`, url: p.html_url, draft: !!p.draft, state: p.merged_at ? "merged" : p.state, mergedAt: p.merged_at, ...(isPart(p) ? { side: true, part: true } : {}), mine: who.length ? who.some(isMe) : isMe(p.user) };
    if (p.merged_at) { out.at = await landing(repo, p); out.parked = !out.at; }
    return out;
  }
  async function issue(repo, n) {
    const k = `${repo}#${n}`, kept = cache?.issues[k];
    let i = kept && Date.now() - kept.read < OLD ? kept : null;
    if (!i) { i = await readIssue(repo, n); if (i && cache) cache.issues[k] = { ...i, read: Date.now() }; }
    return i && { ...i, working: working(repo, n) };
  }
  async function readIssue(repo, n) {
    const i = await get(`repos/${repo}/issues/${n}`); if (i.pull_request) return null;
    const updated = i.updated_at;
    const t = await pages(`repos/${repo}/issues/${n}/timeline`, 5), prs = new Set(); let revertedBy = null;
    for (const e of t) {
      const x = e.event === "cross-referenced" ? e.source?.issue : null, r = x?.pull_request ? ghRef(x.html_url) : null; if (!r) continue;
      const from = r.key.split("#")[0]; if (x.pull_request.merged_at && prReverts({ repo: from, title: x.title, body: x.body }, repo, n)) revertedBy = r.key;
      if (ALL.includes(from) && (prNames({ repo: from, title: x.title, body: x.body }, repo, n)||partOf({repo:from,body:x.body},ALL).includes(`${repo}#${n}`))) prs.add(r.key);
    }
    const back = t.filter((e) => e.event === "reopened").map((e) => e.created_at).sort().pop() ?? null, who = i.assignees ?? [];
    return { key: `${repo}#${n}`, kind: "issue", revertedBy, updated, state: i.state, reason: i.state_reason, reopenedAt: i.state === "open" ? back : null, mine: who.some(isMe), assigned: who.length > 0, assignees: who.map((u) => lc(u.login)), labels: (i.labels ?? []).map((l) => l.name ?? l),
      title: i.title, url: i.html_url ?? `https://github.com/${repo}/issues/${n}`, body: String(i.body ?? "").slice(0, 4000), asks: requestLine(i.body, s.requestLine), doc: s.docRepos.includes(repo), prs: (await Promise.all([...prs].map((k) => pr(...split(k))))).map((p) => (!s.docRepos.includes(repo) && s.docRepos.includes(p.key.split("#")[0]) ? { ...p, side: true, part: false } : p)) };
  }
  // Is this issue, of anybody's, still open? Kept with the other facts for a day.
  async function isOpen(k) {
    const kept = cache?.open?.[k]; if (kept && Date.now() - kept.read < OLD) return kept.open;
    const [repo, n] = split(k), x = await get(`repos/${repo}/issues/${n}`), open = x.state === "open" && !x.pull_request;
    if (cache) (cache.open ??= {})[k] = { open, read: Date.now() };
    return open;
  }
  // Every issue of the owner's: all the open ones, and the ones closed since that day. One repository that cannot be read
  // does not hide the others: it is named in `failed`.
  async function mine(since) {
    const out = [], failed = [], me = encodeURIComponent(s.me.github);
    for (const repo of ALL) try {
      const l = [...await pages(`repos/${repo}/issues?assignee=${me}&state=open`, 10), ...(await pages(`repos/${repo}/issues?assignee=${me}&state=closed&since=${since}T00:00:00Z`, 20)).filter((i) => i.closed_at >= since)];
      for (const i of l) if (!i.pull_request) { const key = `${repo}#${i.number}`; out.push({ key, kind: "issue", title: i.title, body: i.body, state: i.state }); const k = cache?.issues[key]; if (k && k.updated !== i.updated_at) delete cache.issues[key];}
    } catch { failed.push(repo); }
    return { list: [...new Map(out.map((i) => [i.key, i])).values()], failed };
  }
  // PRs changed since the last pass: what is kept about the issues they name is read again.
  async function changed() {
    if (!cache) return;
    for (const repo of ALL) {
      const since = cache.seen[repo], start = new Date().toISOString(); let done = false;
      for (let p = 1; p <= 5 && since && !done; p++) {
        const l = await get(`repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=100&page=${p}`); done = l.length < 100;
        for (const x of l) {
          if (x.updated_at < since) { done = true; break; }
          for (const [k, i] of Object.entries(cache.issues)) { const [r, n] = split(k); if (i.prs.some((y) => y.key === `${repo}#${x.number}` || y.parked) || prNames({ repo, title: x.title, body: x.body }, r, n)) delete cache.issues[k]; }
        }
      }
      if (since && !done) for (const k of Object.keys(cache.issues)) delete cache.issues[k]; // too much changed to follow: read all of it again
      cache.seen[repo] = new Date(Date.parse(start) - 120_000).toISOString();
    }
  }
  // ---- merge updates only: the owner's PRs merged since the start time, and how far a request's work is.
  const isMine = (p) => ((p.assignees ?? []).length ? p.assignees.some(isMe) : isMe(p.user));
  const mergedOne = (repo, x) => (x.merged_at && isMine(x) && Date.parse(x.merged_at) >= s.since ? { key: `${repo}#${x.number}`, url: x.html_url, title: x.title, mine: true, asks:prRequestBinding(x,s), mergedAt: x.merged_at, names: namedIssues({ repo, title: x.title, body: x.body }, ALL) } : null);
  // "(#3498)" in a documents PR often means an issue of another repository. A number higher than the newest one of its own
  // repository is no issue there, so it is left out instead of failing the whole PR.
  const newest = async (repo) => Math.max(0, ...(await get(`repos/${repo}/issues?state=all&sort=created&direction=desc&per_page=1`)).map((i) => i.number));
  const named = async (p, known = new Map()) => ({ ...p, issues: (await Promise.all(p.names.map(async (k) => { const [repo, n] = split(k); return known.get(k) ?? (n > await newest(repo) ? null : issue(repo, n)); }))).filter(Boolean) });
  const withIssues = (p) => named(p);
  // The list grows by what changed since the last pass; a new start time begins it again. What changed is read again.
  async function merged() {
    const M = cache.merge?.since === s.since ? cache.merge : (Object.assign(cache, { issues: {}, prs: {}, open: {}, reverts: {} }), cache.merge = { since: s.since, seen: {}, prs: {} });
    for (const repo of ALL) {
      const start = Date.now(), from = M.seen[repo] ?? s.since; let done = false;
      for (let p = 1; p <= 20 && !done; p++) {
        const l = await get(`repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=100&page=${p}`); done = l.length < 100;
        for (const x of l) {
          if (Date.parse(x.updated_at) < from) { done = true; break; }
          const k = `${repo}#${x.number}`, m = mergedOne(repo, x); delete cache.prs[k]; if (/\brevert/i.test(`${x.title}\n${x.body ?? ""}`)) cache.reverts = {}; if (m) M.prs[k] = m; else delete M.prs[k];
          for (const [id, i] of Object.entries(cache.issues)) { const [r, n] = split(id); if (i.prs.some((y) => y.key === k || y.parked) || prNames({ repo, title: x.title, body: x.body }, r, n) || prReverts({ repo, title: x.title, body: x.body }, r, n)) delete cache.issues[id]; }
        }
      }
      if (!done) throw new Error(`${repo} has too many pull requests since the start time to read safely`);
      for (const i of await pages(`repos/${repo}/issues?state=all&since=${new Date(from).toISOString()}`, 20)) delete cache.issues[`${repo}#${i.number}`];
      M.seen[repo] = start - 120_000;
    }
    for (const [k, p] of Object.entries(M.prs)) if (now() - Date.parse(p.mergedAt) > s.lookbackDays * OLD) delete M.prs[k];
    return Object.values(M.prs);
  }
  // Work that goes on: the owner's open PRs, and open issues. Lists only, so it costs a few requests a pass.
  // "Part of" counts only when the PR closes or names no issue: beside one it is the larger issue above it.
  const openOne = (repo, x) => {
    if (!s.starts || x.state !== "open" || !isMine(x)) return null;
    const names = namedIssues({ repo, title: x.title, body: x.body }, ALL), part = !names.length;
    return { key: `${repo}#${x.number}`, url: x.html_url, title: x.title, mine: true, asks:prRequestBinding(x,s), open: true, part, names: part ? partOf({ repo, body: x.body }, ALL) : names };
  };
  const begunOne = (repo, i) => (i.state === "open" && !i.pull_request && (i.assignees ?? []).some(isMe) ? { key: `${repo}#${i.number}`, url: i.html_url, title: i.title, mine: true, asks: requestLine(i.body, s.requestLine), working: working(repo, i.number) } : null);
  async function going() {
    const prs = [], begun = [];
    for (const repo of ALL) {
      for (const x of await pages(`repos/${repo}/pulls?state=open`, 30)) prs.push(openOne(repo, x));
      for (const i of await pages(`repos/${repo}/issues?assignee=${encodeURIComponent(s.me.github)}&state=open`, 10)) begun.push(begunOne(repo, i));
    }
    const mine = begun.filter(Boolean), by = new Map(mine.map((i) => [i.key, i]));
    return { begun: mine, prs: prs.filter(Boolean), withIssues: (p) => named(p, by) };
  }
  const begunIssue = async (k) => { const [repo, n] = split(k); return begunOne(repo, await get(`repos/${repo}/issues/${n}`)); };
  async function mergedPr(k) { const [repo, n] = split(k), x = await get(`repos/${repo}/pulls/${n}`), p = mergedOne(repo, x) ?? openOne(repo, x); return p && withIssues(p); }
  async function prFact(k) {
    const [repo, n] = split(k), kept = cache?.prs?.[k]; if (kept && Date.now() - kept.read < OLD) return kept;
    const p = await pr(repo, n); if (cache && ALL.includes(repo) && !p.parked) (cache.prs ??= {})[k] = { ...p, read: Date.now() };
    return p;
  }
  // A merged PR that takes this one back, or null. The PR's own page on GitHub lists every PR that names it.
  async function revertedBy(p) {
    const kept = cache?.reverts?.[p.key]; if (kept && Date.now() - kept.read < OLD) return kept.by;
    const [repo, n] = split(p.key); let by = null;
    for (const e of await pages(`repos/${repo}/issues/${n}/timeline`, 30)) {
      const x = e.event === "cross-referenced" ? e.source?.issue : null, r = x?.pull_request?.merged_at ? ghRef(x.html_url) : null;
      if (r && prReverts({ repo: r.key.split("#")[0], title: x.title, body: x.body }, repo, n)) by = r.key;
    }
    if (cache) (cache.reverts ??= {})[p.key] = { by, read: Date.now() };
    return by;
  }
  // Live: the commit that brought the PR to the main branch is in the branch the config names for its repository.
  async function isLive(p) {
    const repo = p.key.split("#")[0], branch = s.live[repo]; if (!branch) return null;
    if (!p.at) return false;
    const k = `${repo}@${branch}:${p.at}`; if (cache?.compare[k]) return true;
    const j = await get(`repos/${repo}/compare/${encodeURIComponent(branch)}...${p.at}?per_page=1`), live = ["behind", "identical"].includes(j.status);
    if (live && cache) cache.compare[k] = true; // only a yes is kept
    return live;
  }
  async function work(keys) {
    const issues = [], prs = new Map(), rest = [];
    for (const { key, kind } of keys) { const i = kind === "pr" ? null : await issue(...split(key)); if (i) { issues.push(i); for (const p of i.prs) prs.set(p.key, p); } else rest.push(key); }
    for (const k of rest) if (!prs.has(k)) prs.set(k, await prFact(k));
    return { issues, prs: await Promise.all([...prs.values()].map(async (p) => (p.state === "merged" ? { ...p, live: await isLive(p), revertedBy: await revertedBy(p) } : p))) };
  }
  // What is left of GitHub's hourly limit; asking costs nothing. null when GitHub does not say.
  const left = async () => { try { return JSON.parse(await gh(getArgs("rate_limit"))).resources.core.remaining; } catch { return null; } };
  return { issue: (k) => issue(...split(k)), isOpen, mine, changed, left, merged, mergedPr, going, begunIssue, withIssues, work };
}
