// What GitHub says about the issues and PRs a request names (23 Dec 2026). GET requests through `gh` only: nothing here
// can comment, edit, label or merge. A read that fails throws, so a request is left as it is instead of being judged on
// half the facts.
import { prNames, ghRef } from "./notion-sync.mjs";

export const getArgs = (path) => ["api", "--method", "GET", path];
// cache: kept between passes by the caller ({ issues, compare, seen }). Without it every fact is read fresh, which is what
// happens before a write.
export function githubFacts(s, gh, { working = () => false, cache = null, paused = () => false } = {}) {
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

  // The commit production runs, from the file the local config names; null when it cannot be read.
  let live;
  const liveSha = () => (live ??= (async () => {
    const l = s.live; if (!l.repo || !l.path || !l.pattern) return null;
    try {
      const f = await get(`repos/${l.repo}/contents/${l.path}${l.ref ? `?ref=${encodeURIComponent(l.ref)}` : ""}`);
      const m = new RegExp(l.pattern, "m").exec(Buffer.from(f.content, "base64").toString("utf8"));
      return /^[0-9a-f]{40}$/.test(m?.[1] ?? "") ? m[1] : null;
    } catch { return null; }
  })());
  const inLive = async (repo, sha) => {
    const l = await liveSha(), k = `${sha}...${l}`; if (!l || !sha) return null;
    if (cache && k in cache.compare) return cache.compare[k]; // two commits never change
    try { const r = ["ahead", "identical"].includes((await get(`repos/${repo}/compare/${k}?per_page=1`)).status); if (cache) cache.compare[k] = r; return r; } catch { return null; }
  };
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
    const coders = (await pages(`repos/${repo}/pulls/${n}/commits`, 3)).map((c) => lc(c.author?.login)).filter((x) => x && !/\[bot\]$/.test(x));
    const out = { key: `${repo}#${n}`, url: p.html_url, author: lc(p.user?.login), coders: [...new Set(coders)], draft: !!p.draft, state: p.merged_at ? "merged" : p.state, mergedAt: p.merged_at, mine: who.length ? who.some(isMe) : isMe(p.user) };
    if (p.merged_at) { out.at = await landing(repo, p); out.parked = !out.at; }
    return out;
  }
  const lived = async (p, repo) => (p.state === "merged" ? { ...p, live: p.at ? (s.repos.includes(repo) ? await inLive(repo, p.at) : false) : false } : p);
  async function issue(repo, n) {
    const k = `${repo}#${n}`, kept = cache?.issues[k];
    let i = kept && Date.now() - kept.read < OLD ? kept : null;
    if (!i) { i = await readIssue(repo, n); if (i && cache) cache.issues[k] = { ...i, read: Date.now() }; }
    return i && { ...i, working: working(repo, n), prs: await Promise.all(i.prs.map((p) => lived(p, p.key.split("#")[0]))) };
  }
  async function readIssue(repo, n) {
    const i = await get(`repos/${repo}/issues/${n}`); if (i.pull_request) return null;
    const updated = i.updated_at;
    const t = await pages(`repos/${repo}/issues/${n}/timeline`, 5), prs = new Set();
    for (const e of t) {
      const x = e.event === "cross-referenced" ? e.source?.issue : null, r = x?.pull_request ? ghRef(x.html_url) : null; if (!r) continue;
      const from = r.key.split("#")[0]; if (ALL.includes(from) && prNames({ repo: from, title: x.title, body: x.body }, repo, n)) prs.add(r.key);
    }
    const back = t.filter((e) => e.event === "reopened").map((e) => e.created_at).sort().pop() ?? null, who = i.assignees ?? [];
    return { key: `${repo}#${n}`, kind: "issue", updated, state: i.state, reason: i.state_reason, reopenedAt: i.state === "open" ? back : null, mine: who.some(isMe), assigned: who.length > 0, assignees: who.map((u) => lc(u.login)), labels: (i.labels ?? []).map((l) => l.name ?? l),
      title: i.title, url: i.html_url ?? `https://github.com/${repo}/issues/${n}`, doc: s.docRepos.includes(repo), prs: await Promise.all([...prs].map((k) => pr(...split(k)))) };
  }
  // refs: what the request names ([{ key, kind }]). Gives its code items, and the open issues it names elsewhere.
  async function gather(refs) {
    const items = [], sides = [], direct = [];
    for (const r of refs) {
      const [repo, n] = split(r.key);
      if (!ALL.includes(repo)) { if (r.kind === "issue") { const x = await get(`repos/${repo}/issues/${n}`); if (x.state === "open" && !x.pull_request) sides.push(r.key); } continue; }
      const i = r.kind === "issue" ? await issue(repo, n) : null;
      if (i) items.push(i); else if (s.repos.includes(repo)) direct.push(await lived(await pr(repo, n), repo));
    }
    const known = new Set(items.flatMap((i) => i.prs.map((p) => p.key))); // a named PR of a named issue counts once
    for (const p of direct) if (!known.has(p.key)) items.push({ key: p.key, kind: "pr", state: p.state === "open" ? "open" : "closed", mine: p.mine, assigned: true, assignees: [], labels: [], prs: [p] });
    return { items, sides };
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
  // What is left of GitHub's hourly limit; asking costs nothing. null when GitHub does not say.
  const left = async () => { try { return JSON.parse(await gh(getArgs("rate_limit"))).resources.core.remaining; } catch { return null; } };
  return { gather, mine, changed, liveSha, left };
}
