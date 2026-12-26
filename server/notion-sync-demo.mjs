// Made-up Notion and GitHub for the sync's demo and tests: in memory, nothing here reaches the network.
export const ME = "11111111-2222-4333-8444-555555555555", MATE = "99999999-8888-4777-8666-555555555555", TABLE = "0".repeat(31) + "1";
export const REPO = "octo-org/storefront", DOCS = "octo-org/handbook";
export const pid = (n) => String(n).padStart(32, "a");
export const issueUrl = (n, repo = REPO) => `https://github.com/${repo}/issues/${n}`;
export const prUrl = (n, repo = REPO) => `https://github.com/${repo}/pull/${n}`;

export const syncConfig = (sync = {}) => ({ notion: { sync: {
  on: true, write: false, dataSource: `collection://${TABLE}`, owner: { notionUser: `user://${ME}`, github: "you" },
  repos: [REPO], docRepos: [DOCS], linkNames: { [REPO]: "Shop", [DOCS]: "Docs" }, leaveCalls: 0, ...sync } } });

const text = (content, url) => ({ type: "text", text: { content, ...(url ? { link: { url } } : {}) }, plain_text: content, href: url ?? null });
// owners: the people in a read-only "Owner" rollup, one list per row of the other table.
// requests: [{ n, title, status, assignees, owners: [[id]], issues: [url], prs: [url], sources: [url], mentions: [url] }]
export function fakeNotion(requests, names = {}) {
  const F = { status: "Status", assignee: "Assignee", ...names }, calls = [], pages = new Map(); let next = 500, tick = 0;
  const stamp = () => `2026-12-20T10:${String(Math.floor(tick / 60)).padStart(2, "0")}:${String(tick++ % 60).padStart(2, "0")}.000Z`;
  for (const r of requests) pages.set(pid(r.n), { status: "Untriaged", assignees: [], edited: stamp(), trashed: false, ...r, issues: (r.issues ?? []).map((u, i) => text(`#${i}`, u)), prs: (r.prs ?? []).map((u, i) => text(`#${i}`, u)) });
  const json = (id, p) => structuredClone({ object: "page", id, url: `https://www.notion.so/example/${id}`, in_trash: p.trashed, last_edited_time: p.edited, parent: { data_source_id: TABLE }, properties: {
    Topic: { type: "title", title: [text(p.title)] }, ID: { type: "unique_id", unique_id: { prefix: "REQ", number: p.n } },
    [F.status]: { type: "status", status: p.status ? { name: p.status } : null }, [F.assignee]: { type: "people", people: p.assignees.map((a) => ({ id: a, name: a === ME ? "You" : "Sam" })) },
    ...(p.owners ? { Owner: { type: "rollup", rollup: { type: "array", array: p.owners.map((l) => ({ type: "people", people: l.map((a) => ({ id: a, name: a === ME ? "You" : "Sam" })) })) } } } : {}),
    "GitHub issues": { type: "rich_text", rich_text: p.issues }, PRs: { type: "rich_text", rich_text: p.prs } } });
  const blocks = (p) => [...(p.mentions ?? []).map((u) => ({ id: pid(1), type: "paragraph", paragraph: { rich_text: [text("see", u)] } })),
    ...(p.sources?.length ? [{ id: pid(2), type: "heading_2", heading_2: { rich_text: [text("Sources")] } }, ...p.sources.map((u) => ({ id: pid(3), type: "paragraph", paragraph: { rich_text: [text("link", u)] } }))] : [])];
  const apply = (p, props) => {
    if (props[F.status]) p.status = props[F.status].status?.name ?? "";
    if (props[F.assignee]) p.assignees = props[F.assignee].people.map((x) => x.id);
    for (const [name, k] of [["GitHub issues", "issues"], ["PRs", "prs"]]) if (props[name]) p[k] = props[name].rich_text.map((x) => ({ ...x, plain_text: x.text?.content, href: x.text?.link?.url ?? null }));
    if (props.Topic) p.title = props.Topic.title[0].text.content;
    p.edited = stamp();
  };
  const fetch = async (url, o) => {
    const path = url.split("/v1/")[1].split("?")[0], body = o.body ? JSON.parse(o.body) : null, [kind, raw, sub] = path.split("/"), id = (raw ?? "").replace(/-/g, "");
    calls.push({ method: o.method, path, body });
    const ok = (j) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => j });
    if (kind === "data_sources" && !sub) return ok({ properties: { [F.status]: { status: { options: ["Untriaged", "Planned", "In progress", "In review", "Done"].map((name) => ({ name })) } }, Type: { select: { options: ["Existing issue", "Feature request", "Critical issue"].map((name) => ({ name })) } } } });
    if (kind === "data_sources" && sub === "query") return ok({ results: [...pages].filter(([, p]) => !p.trashed).map(([k, p]) => json(k, p)), has_more: false });
    if (kind === "blocks") return ok({ results: structuredClone(blocks(pages.get(id))), has_more: false });
    if (kind === "pages" && o.method === "POST") { const k = pid(next), p = { n: next++, title: "", status: "", assignees: [], issues: [], prs: [], trashed: false }; apply(p, body.properties); pages.set(k, p); return ok(json(k, p)); }
    const p = pages.get(id);
    if (o.method === "PATCH") { if (body.in_trash) { p.trashed = true; p.edited = stamp(); } else apply(p, body.properties); }
    return ok(json(id, p));
  };
  return { fetch, pages, calls, writes: () => calls.filter((c) => c.method !== "GET" && !c.path.endsWith("/query")) };
}

// issues: [{ n, repo, title, body, state, reason, labels, assignees }]; prs: [{ n, repo, issue, title, body, merged, state, draft, base, user, assignees, updated }]; live: [PR numbers in the live branch]
export function fakeGitHub({ issues = [], prs = [], live = [] }) {
  const calls = [];
  const issueJson = (i) => ({ number: i.n, title: i.title, body: i.body ?? "", state: i.state ?? "open", state_reason: i.reason ?? null, updated_at: "2026-12-20T00:00:00Z", closed_at: i.state === "closed" ? "2026-12-20T00:00:00Z" : null,
    html_url: issueUrl(i.n, i.repo ?? REPO), labels: (i.labels ?? []).map((name) => ({ name })), assignees: (i.assignees ?? ["you"]).map((login) => ({ login })) });
  const prJson = (p) => ({ number: p.n, title: p.title ?? `Work (#${p.issue})`, body: p.body ?? "", state: p.merged ? "closed" : p.state ?? "open", draft: !!p.draft, merged_at: p.merged ?? null, merge_commit_sha: String(p.n).padStart(40, "c"),
    html_url: prUrl(p.n, p.repo ?? REPO), user: { login: p.user ?? "you" }, assignees: (p.assignees ?? []).map((login) => ({ login })), base: { ref: p.base ?? "main" }, head: { ref: `b${p.n}` }, updated_at: p.updated ?? "2026-12-20T00:00:00Z" });
  const gh = async (args) => {
    const path = args[args.length - 1]; calls.push(path);
    if (path === "rate_limit") return JSON.stringify({ resources: { core: { remaining: 5000 } } });
    const [, owner, name, what, n, sub] = path.split("?")[0].split("/"), repo = `${owner}/${name}`, q = new URLSearchParams(path.split("?")[1] ?? "");
    const inRepo = (x) => (x.repo ?? REPO) === repo, out = (j) => JSON.stringify(j);
    if (!what) return out({ default_branch: "main" });
    if (what === "compare") return out({ status: live.some((k) => path.split("?")[0].endsWith(String(k).padStart(40, "c"))) ? "behind" : "diverged" });
    if (what === "issues" && !n && q.get("state") === "all") return out(issues.filter(inRepo).map(issueJson));
    if (what === "issues" && !n) return out(issues.filter((i) => inRepo(i) && (i.assignees ?? ["you"]).includes(q.get("assignee")) && (i.state ?? "open") === q.get("state")).map(issueJson));
    if (what === "issues" && sub === "timeline") return out(prs.filter((p) => (p.issue === +n || new RegExp(`#${n}(?!\\d)`).test(p.body ?? "")) && p.n !== +n && inRepo(p)).map((p) => ({ event: "cross-referenced", source: { issue: { ...prJson(p), pull_request: { merged_at: p.merged ?? null } } } })));
    if (what === "issues") { const i = issues.find((x) => x.n === +n && inRepo(x)); return out(i ? issueJson(i) : { ...prJson(prs.find((p) => p.n === +n && inRepo(p))), pull_request: {} }); }
    if (sub === "commits") return out([]);
    if (n) return out(prJson(prs.find((p) => p.n === +n && inRepo(p))));
    return out(prs.filter(inRepo).map(prJson));
  };
  return { gh, calls, issues, prs, live };
}

export function demoSync(names = {}) {
  const N = fakeNotion([
    { n: 1, title: "Save a search", sources: [issueUrl(11)] },
    { n: 2, title: "Faster image upload", status: "Done", assignees: [ME], issues: [issueUrl(12)] },
    { n: 4, title: "Search by colour", status: "In progress", assignees: [ME], issues: [issueUrl(15)] },
    { n: 3, title: "Checkout on a phone", assignees: [MATE], issues: [issueUrl(13)] },
  ], names);
  const G = fakeGitHub({
    issues: [{ n: 11, title: "Save a search" }, { n: 12, title: "Faster image upload" }, { n: 13, title: "Checkout on a phone" }, { n: 14, title: "A new thing to build", labels: ["enhancement"] }, { n: 15, title: "Search by colour", state: "closed", reason: "completed" }],
    prs: [{ n: 21, issue: 11, merged: "2026-12-19T00:00:00Z" }, { n: 22, issue: 12 }, { n: 23, issue: 15, merged: "2026-12-19T00:00:00Z" }],
  });
  return { fetch: N.fetch, gh: G.gh };
}
