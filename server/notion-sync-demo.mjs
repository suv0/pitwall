// A made-up Notion and a made-up GitHub for the sync's demo and selftests. Both live in memory: `fetch` answers the few
// Notion addresses core/notion-api.mjs uses, `gh` answers the GET addresses core/notion-sync-github.mjs uses. Neither
// ever reaches the network, and every name, id and number is invented.
export const REPO = "octo-org/storefront", DOCS = "octo-org/handbook", OPS = "octo-org/deploy";
export const TABLE = "aaaaaaaabbbb4ccc8dddeeeeeeeeeeee", ME = "111111112222433384445555555555aa", MATE = "999999998888477786665555555555bb";
const hex = (n) => `0000000000004000900${String(n).padStart(13, "0")}`, sha = (n) => String(n).padStart(40, "a");
export const pid = hex;
export const syncConfig = (extra = {}) => ({ notion: { sync: {
  on: true, write: true, dataSource: `collection://${TABLE}`, owner: { notionUser: `user://${ME}`, github: "you" }, repos: [REPO], docRepos: [DOCS], issuesSince: "2026-12-15", owners: { file: "", start: "Owners:", end: "End of owners" },
  live: { repo: OPS, ref: "production", path: "production/images.yaml", pattern: "buildVersion: \"([0-9a-f]{40})\"" },
  fields: { status: "Stage", assignee: "Owner" }, ...extra } } });
const issueUrl = (n, repo = REPO) => `https://github.com/${repo}/issues/${n}`, prUrl = (n) => `https://github.com/${REPO}/pull/${n}`;

export function fakeNotion(requests = [], F = { status: "Stage", assignee: "Owner" }) {
  const pages = new Map(), calls = []; let clock = Date.parse("2026-12-20T10:00:00Z"), next = 5000;
  const N = {
    calls, fail: null, beforeWrite: null,
    add({ n, title, status = "Untriaged", owner = [], sources = [], table = TABLE, head = "Sources" }) {
      const link = (u) => ({ type: "text", plain_text: u.split("/").slice(-2).join(" "), href: u });
      pages.set(hex(n), { n, title, status, owner, table, edited: (clock += 60_000), blocks: [{ id: hex(next++), type: "paragraph", rt: [{ plain_text: "What it is about." }] }, { id: hex(next++), type: "heading_2", rt: [{ plain_text: head }] }, { id: hex(next++), type: "paragraph", rt: sources.map(link) }] });
      return N;
    },
    page: (n) => pages.get(hex(n)),
    hand(n, change) { Object.assign(pages.get(hex(n)), change, { edited: (clock += 60_000) }); }, // a person edits the page
    writes: () => calls.filter((c) => c.method === "PATCH" || c.method === "DELETE"),
    text: (n) => pages.get(hex(n)).blocks.map((b) => b.rt.map((r) => r.plain_text).join("")).join("\n"),
  };
  const row = (id, p) => ({ object: "page", id, url: `https://www.notion.so/example/${id}`, in_trash: !!p.gone, parent: { type: "data_source_id", data_source_id: p.table }, last_edited_time: new Date(p.edited).toISOString(), properties: {
    Topic: { type: "title", title: [{ plain_text: p.title }] }, ID: { type: "unique_id", unique_id: { prefix: "REQ", number: p.n } }, [F.status]: { type: "status", status: { name: p.status } }, [F.assignee]: { type: "people", people: p.owner.map((id) => ({ object: "user", id })) } } });
  const answer = (status, body) => ({ ok: status < 300, status, headers: new Map(), json: async () => body });
  N.fetch = async (url, { method, body }) => {
    const path = url.replace("https://api.notion.com/v1/", ""), b = body ? JSON.parse(body) : null; calls.push({ method, path, body: b });
    if (N.fail) { const f = N.fail(method, path); if (f) return f === "timeout" ? Promise.reject(Object.assign(new Error("t"), { name: "TimeoutError" })) : answer(f, { code: "made_up" }); }
    let m;
    if (method === "POST" && path === `data_sources/${TABLE}/query`) return answer(200, { results: [...pages].filter(([, p]) => p.table === TABLE && !p.gone).map(([id, p]) => row(id, p)), has_more: false });
    if ((m = /^pages\/(\w{32})$/.exec(path)) && pages.has(m[1])) {
      const p = pages.get(m[1]);
      if (method === "PATCH") { N.beforeWrite?.(m[1]); for (const [k, v] of Object.entries(b.properties)) { if (k === F.status) p.status = v.status?.name ?? "Untriaged"; else if (k === F.assignee) p.owner = v.people.map((x) => x.id); else throw new Error("the fake has no property " + k); } p.edited = (clock += 60_000); }
      return answer(200, row(m[1], p));
    }
    if ((m = /^blocks\/(\w{32})\/children/.exec(path)) && pages.has(m[1])) {
      const p = pages.get(m[1]), out = (x) => ({ id: x.id, type: x.type, has_children: false, [x.type]: { rich_text: x.rt } });
      if (method === "PATCH") { const add = b.children.map((c) => ({ id: hex(next++), type: c.type, rt: c[c.type].rich_text.map((r) => ({ plain_text: r.text.content, href: r.text.link?.url ?? null })) })); p.blocks.push(...add); p.edited = (clock += 60_000); return answer(200, { results: add.map(out) }); }
      return answer(200, { results: p.blocks.map(out), has_more: false });
    }
    if ((m = /^blocks\/(\w{32})$/.exec(path)) && method === "DELETE") { for (const p of pages.values()) { const i = p.blocks.findIndex((x) => x.id === m[1]); if (i >= 0) { p.blocks.splice(i, 1); p.edited = (clock += 60_000); return answer(200, {}); } } }
    return answer(404, { code: "object_not_found" });
  };
  for (const r of requests) N.add(r);
  return N;
}

// issues: { n: { owner, state, reason, reopened, title, body, repo } }; prs: { n: { for: issue number, base, head, state,
// draft, merged: ISO time, sha: number, owner } }. live: the highest commit number production's build holds.
export function fakeGitHub({ issues = {}, prs = {}, live = 0 } = {}) {
  const G = { issues, prs, live, calls: [], down: null }, none = [];
  const was = new Map(), stamp = (k, o) => { const j = JSON.stringify(o), w = was.get(k); if (w?.j !== j) was.set(k, { j, at: w ? new Date().toISOString() : "2026-12-20T00:00:00Z" }); return was.get(k).at; };
  const people = (o) => (o === undefined ? [{ login: "you" }] : o ? none.concat(o).map((login) => ({ login })) : []);
  const issue = (n, i) => ({ number: +n, state: i.state ?? "open", state_reason: i.reason ?? (i.state === "closed" ? "completed" : null), title: i.title ?? "", body: i.body ?? "", assignees: people(i.owner), labels: (i.labels ?? []).map((name) => ({ name })), closed_at: i.state === "closed" ? i.closed ?? "2026-12-20T00:00:00Z" : null, updated_at: stamp("i" + n, i), html_url: issueUrl(n, i.repo) });
  const pr = (n, p) => ({ number: +n, html_url: prUrl(n), title: p.title ?? `Made-up work (#${p.for})`, body: p.for ? `Closes #${p.for}` : "", draft: !!p.draft, state: p.merged ? "closed" : p.state ?? "open", merged_at: p.merged ?? null, merge_commit_sha: p.sha ? sha(p.sha) : null, base: { ref: p.base ?? "main" }, head: { ref: p.head ?? `pr-${n}` }, assignees: people(p.owner), user: { login: p.by ?? "you" }, updated_at: stamp("p" + n, p) });
  G.gh = async (args) => {
    G.calls.push(args);
    if (args[0] !== "api" || args[1] !== "--method" || args[2] !== "GET" || args.length !== 4) throw new Error("the sync may only read GitHub");
    const u = new URL("https://x/" + args[3]), path = u.pathname.slice(1), q = u.searchParams, J = JSON.stringify; if (G.down?.(path)) return null;
    let m;
    if (path === "rate_limit") return J({ resources: { core: { remaining: G.left ?? 5000 } } });
    if (path === `repos/${REPO}`) return J({ default_branch: "main" });
    if (path === `repos/${OPS}/contents/production/images.yaml`) return J({ content: Buffer.from(`# made up\nbuildVersion: "${sha(G.live)}"\n`).toString("base64") });
    if ((m = new RegExp(`^repos/${REPO}/compare/a*(\\d+)\\.\\.\\.`).exec(path))) return J({ status: +m[1] === G.live ? "identical" : +m[1] < G.live ? "ahead" : "behind" });
    if ((m = /^repos\/([\w-]+\/[\w-]+)\/issues$/.exec(path))) return J(q.get("page") === "1" ? Object.entries(G.issues).filter(([, i]) => (i.repo ?? REPO) === m[1] && (i.state ?? "open") === q.get("state") && people(i.owner).some((p) => p.login === "you")).map(([n, i]) => issue(n, i)) : []);
    if ((m = /^repos\/([\w-]+\/[\w-]+)\/issues\/(\d+)(\/timeline)?$/.exec(path))) {
      const [, repo, n, t] = m;
      if (t) return J([...Object.entries(G.prs).filter(([, p]) => p.for === +n).map(([k, p]) => ({ event: "cross-referenced", source: { issue: { ...pr(k, p), pull_request: {} } } })), { event: "cross-referenced", source: { issue: { html_url: issueUrl(1), title: "just a mention" } } }, ...(G.issues[n]?.reopened ? [{ event: "reopened", created_at: G.issues[n].reopened }] : [])]);
      if (G.issues[n] && (G.issues[n].repo ?? REPO) === repo) return J(issue(n, G.issues[n]));
      return G.prs[n] ? J({ number: +n, pull_request: {}, state: "open" }) : null;
    }
    if (/^repos\/[\w-]+\/[\w-]+\/pulls$/.test(path) && q.get("sort") === "updated") return J(path.includes(REPO) ? Object.entries(G.prs).map(([n, p]) => pr(n, p)).sort((a, b) => b.updated_at.localeCompare(a.updated_at)) : []);
    if ((m = new RegExp(`^repos/${REPO}/pulls/(\\d+)/commits$`).exec(path))) return J([{ author: { login: G.prs[m[1]]?.coder ?? G.prs[m[1]]?.by ?? "you" } }]);
    if (path === `repos/${REPO}/pulls`) { const b = q.get("head").split(":")[1]; return J(Object.entries(G.prs).filter(([n, p]) => (p.head ?? `pr-${n}`) === b).map(([n, p]) => pr(n, p))); }
    if ((m = new RegExp(`^repos/${REPO}/pulls/(\\d+)$`).exec(path)) && G.prs[m[1]]) return J(pr(m[1], G.prs[m[1]]));
    return null;
  };
  return G;
}

// The demo: one request to confirm, one a person changed, one that is someone else's, one already in step.
export function demoSync(fields) {
  const N = fakeNotion([
    { n: 31, title: "Buyers can save a search", owner: [ME], status: "In progress", sources: [issueUrl(402)] },
    { n: 32, title: "Show the tax line per country", sources: [issueUrl(409)] },
    { n: 33, title: "Receipts in plain text", owner: [ME], status: "Done", sources: [issueUrl(418)] },
    { n: 34, title: "Track the fees rollout", owner: [ME], status: "In progress", sources: [issueUrl(425)] },
    { n: 35, title: "Faster product photos", owner: [ME], status: "In review", sources: [issueUrl(421), prUrl(1190)] },
  ], fields);
  const G = fakeGitHub({ issues: { 402: { state: "closed" }, 409: {}, 418: {}, 425: { owner: "sam", labels: ["Fees Module"] }, 421: { labels: ["Search Module"] }, 433: { title: "Typing in the filter box lags", labels: ["Search Module"] }, 77: { repo: DOCS, title: "Say when a receipt is sent" } }, live: 5,
    prs: { 1180: { for: 402, merged: "2026-12-20T09:00:00Z", sha: 4 }, 1188: { for: 409 }, 1189: { for: 418, draft: true }, 1190: { for: 421 } } });
  return { fetch: N.fetch, gh: G.gh, notion: N, github: G, owners: "Owners: you owns Checkout (a file) and Search; sam owns Fees. End of owners" };
}
export const demoLinks = { issueUrl, prUrl, docUrl: (n) => issueUrl(n, DOCS) };
