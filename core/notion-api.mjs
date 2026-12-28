// Plain HTTP to Notion for the sync: no agent, no connector, no package. It can read the requests table and a page's
// text; create a request in that table; set the status, assignee and two link properties on one; and trash a request it
// made itself, on Undo. It never writes page text, and any other table, property or person is refused here, before a
// request leaves the PC. The token comes from a file or an environment variable named in the local config; never logged.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { pageId, ids } from "./notion.mjs";
import { keysOf, fieldRefs } from "./notion-sync.mjs";
import { releaseDay } from "./work-source.mjs";

export const VERSION = "2025-09-03", HOST = "https://api.notion.com/v1/";
export function readToken(s, env = process.env, read = (f) => readFileSync(f, "utf8")) {
  const t = String(env[s.tokenEnv] ?? "").trim();
  if (t) return t;
  if (!s.tokenFile) return "";
  try { return read(s.tokenFile.replace(/^~(?=[\\/])/, homedir())).trim().split(/\r?\n/)[0].trim(); } catch { return ""; }
}
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const plain = (rt) => (Array.isArray(rt) ? rt.map((x) => x.plain_text ?? x.text?.content ?? "").join("") : "");

export function notionApi(s, { token, fetch: go = globalThis.fetch, sleep = wait } = {}) {
  async function call(method, path, body) {
    const reads = method === "GET" || path.endsWith("/query");
    for (let i = 0; ; i++) {
      let r;
      try {
        r = await go(HOST + path, { method, headers: { Authorization: `Bearer ${token}`, "Notion-Version": VERSION, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30_000) });
      } catch (e) {
        if (reads && i < 2) { await sleep(1000 * (i + 1)); continue; }
        throw Object.assign(new Error(`Notion did not answer (${e.name})`), { unsure: !reads });
      }
      // On a write, only "too many requests" is sent again: Notion did not take that one. Anything else could write twice.
      if (r.status === 429 && i < 3) { await sleep(Math.min(60, Number(r.headers.get("retry-after")) || 2) * 1000); continue; }
      const j = await r.json().catch(() => null);
      if (r.ok && j) return j;
      const why = r.status === 401 ? "Notion refused the token" : r.status === 403 ? "the Notion connection lacks the permission for this" : r.status === 404 ? "not found, or not shared with the Notion connection"
        : `Notion answered ${r.status}${j?.code ? ` (${String(j.code).slice(0, 60)})` : ""}`;
      throw Object.assign(new Error(why), { status: r.status, unsure: !reads && (r.ok || r.status >= 500) });
    }
  }
  const id = (x) => { const p = pageId(x); if (!p) throw new Error("not a Notion id"); return p; };
  // The people in the property the owner is read from: a person property, or a rollup of one. null when any part of it is
  // empty or is not people, or when it is so long that Notion may have cut it.
  const people = (v) => {
    const parts = v?.type === "people" ? [v] : v?.type === "rollup" && v.rollup?.type === "array" ? v.rollup.array : null;
    return parts?.length && parts.length < 25 && parts.every((x) => x.type === "people" && x.people?.length) ? parts.flatMap((x) => x.people) : null;
  };
  // Surely not in the other table: the rollup has no row at all, or the person property is empty. A row without a person is not that.
  const none = (v) => (v?.type === "people" ? v.people?.length === 0 : v?.type === "rollup" && v.rollup?.type === "array" && v.rollup.array?.length === 0);
  const row = (p) => {
    const v = p.properties ?? {}, F = s.fields, u = v[F.ref]?.unique_id;
    const rich = (name) => (v[name]?.type === "rich_text" ? v[name].rich_text : []), keys = (name) => keysOf(rich(name).map((x) => x.href ?? x.text?.link?.url));
    const own = F.owner ? people(v[F.owner]) : null;
    const said = fieldRefs([...rich(F.issues), { type: "text", text: { content: "\n" } }, ...rich(F.prs)], s);
    return { id: pageId(p.id), url: p.url ?? "", gone: !!(p.in_trash ?? p.archived), table: pageId(p.parent?.data_source_id), edited: p.last_edited_time ?? "",
      title: plain(v[F.topic]?.title).trim(), n: u?.number ?? null, prefix: u?.prefix ?? "", ref: u?.number ? `${u.prefix ? u.prefix + "-" : ""}${u.number}` : "",
      typed: v[F.status]?.type === "status" && v[F.assignee]?.type === "people" && v[F.issues]?.type === "rich_text" && v[F.prs]?.type === "rich_text",
      status: v[F.status]?.status?.name ?? "", assignees: ids((v[F.assignee]?.people ?? []).map((x) => x.id)), names: (v[F.assignee]?.people ?? []).map((x) => x.name).filter(Boolean).join(", "),
      ownerless: !!F.owner && none(v[F.owner]), owners: own && ids(own.map((x) => x.id)), ownerNames: [...new Set((own ?? []).map((x) => x.name).filter(Boolean))].join(", "),
      rich: { issues: rich(F.issues), prs: rich(F.prs) }, issueKeys: keys(F.issues), prKeys: keys(F.prs), release: F.release ? releaseDay(v[F.release]) : "", refs: said.refs, said: said.refs.map((x) => x.key), bare: said.bare };
  };
  const block = (b) => {
    const c = b[b.type] ?? {}, rt = [...(c.rich_text ?? []), ...(c.caption ?? []), ...(c.cells ?? []).flat()];
    return { id: pageId(b.id), type: b.type, text: plain(rt), links: [...rt.map((x) => x.href ?? x.text?.link?.url), c.url].filter(Boolean), kids: !!b.has_children && !/^child_/.test(b.type) };
  };
  async function rows() {
    const out = []; let cur = null;
    do {
      const j = await call("POST", `data_sources/${s.dataSource}/query`, { page_size: 100, ...(cur ? { start_cursor: cur } : {}) });
      out.push(...j.results.filter((x) => x.object === "page").map(row)); cur = j.has_more ? j.next_cursor : null;
    } while (cur);
    return out;
  }
  async function blocks(pid, depth = 0) {
    const out = []; let cur = null;
    do {
      const j = await call("GET", `blocks/${id(pid)}/children?page_size=100${cur ? `&start_cursor=${encodeURIComponent(cur)}` : ""}`);
      for (const b of j.results) { const x = block(b); out.push(x); if (x.kids && depth < 3) out.push(...await blocks(x.id, depth + 1)); }
      cur = j.has_more ? j.next_cursor : null;
    } while (cur);
    return out;
  }
  const page = async (pid) => row(await call("GET", `pages/${id(pid)}`));

  // Every write is for the requests table, with writing on in the local config.
  const on = () => { if (!s.on || !s.write) throw new Error("Writing to Notion is off in the local config."); };
  const guard = (r) => { on(); if (!r?.id || r.gone || !s.dataSource || r.table !== s.dataSource) throw new Error("This page is not a row of the requests table."); };
  const props = ({ status, assignees, issues, prs }) => {
    const out = {}, F = s.fields;
    if (status !== undefined) out[F.status] = { status: status ? { name: status } : null };
    if (assignees !== undefined) {
      if (s.merge && assignees.length) throw new Error("Merge updates never set a name.");
      if (assignees.some((a) => a !== s.me.notion)) throw new Error("Pitwall sets nobody's name but yours.");
      out[F.assignee] = { people: assignees.map((a) => ({ object: "user", id: a })) };
    }
    if (issues !== undefined) out[F.issues] = { rich_text: issues };
    if (prs !== undefined) out[F.prs] = { rich_text: prs };
    return out;
  };
  async function setProps(r, values) { guard(r); return row(await call("PATCH", `pages/${r.id}`, { properties: props(values) })); }
  async function create({ topic, type, status, assignees, issues, prs }) {
    on(); if (s.merge) throw new Error("Merge updates never create a request."); if (!s.dataSource) throw new Error("No requests table is set.");
    const has = (await call("GET", `data_sources/${s.dataSource}`)).properties ?? {};
    for (const [name, kind, value] of [[s.fields.status, "status", status], [s.fields.type, "select", type]]) if (!has[name]?.[kind]?.options?.some((o) => o.name === value)) throw new Error(`"${name}" has no option "${value}"`);
    const properties = { ...props({ status, assignees, issues, prs }), [s.fields.topic]: { title: [{ type: "text", text: { content: topic.slice(0, 2000) } }] }, [s.fields.type]: { select: { name: type } } };
    return row(await call("POST", "pages", { parent: { type: "data_source_id", data_source_id: s.dataSource }, properties }));
  }
  async function trash(r) { guard(r); return row(await call("PATCH", `pages/${r.id}`, { in_trash: true })); }
  return { rows, page, blocks, setProps, create, trash };
}

// A link property's text with more links after it. What is there stays as it is, item by item; null when the text holds
// something that cannot be sent back unchanged, or would grow past Notion's 100 items.
export function appendLinks(rich, add) {
  const kept = [];
  for (const x of rich ?? []) {
    const notes = x.annotations ? { annotations: x.annotations } : {};
    if (x.type === "text") kept.push({ type: "text", text: { content: x.text?.content ?? x.plain_text ?? "", ...(x.text?.link ? { link: x.text.link } : {}) }, ...notes });
    else if (x.type === "equation") kept.push({ type: "equation", equation: x.equation, ...notes });
    else if (x.type === "mention" && ["user", "page", "database", "date"].includes(x.mention?.type)) kept.push({ type: "mention", mention: { type: x.mention.type, [x.mention.type]: x.mention[x.mention.type] }, ...notes });
    else return null;
  }
  for (const l of add) { if (kept.length) kept.push({ type: "text", text: { content: " \u00b7 " } }); kept.push({ type: "text", text: { content: l.name, link: { url: l.url } } }); }
  return kept.length > 100 || kept.filter((x) => x.type === "mention").length >= 25 ? null : kept;
}
