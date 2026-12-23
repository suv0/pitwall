// Plain HTTP to Notion for the sync (23 Dec 2026): no agent, no connector, no package. It can read the requests table, a
// page and a page's text; set the two mapped properties on a request; add Pitwall's one line to a page; and take that
// line off again. Any other table, property or person is refused here, before a request leaves the PC.
// The token comes from a file or an environment variable named in the local config; it is never logged or shown.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { pageId, ids } from "./notion.mjs";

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
  const row = (p) => {
    const v = p.properties ?? {}, F = s.fields, u = v[F.ref]?.unique_id;
    return { id: pageId(p.id), url: p.url ?? "", gone: !!(p.in_trash ?? p.archived), table: pageId(p.parent?.data_source_id), edited: p.last_edited_time ?? "",
      title: plain(v[F.topic]?.title).trim(), n: u?.number ?? null, prefix: u?.prefix ?? "", ref: u?.number ? `${u.prefix ? u.prefix + "-" : ""}${u.number}` : "",
      typed: v[F.status]?.type === "status" && v[F.assignee]?.type === "people", status: v[F.status]?.status?.name ?? "", assignees: ids((v[F.assignee]?.people ?? []).map((x) => x.id)), names: (v[F.assignee]?.people ?? []).map((x) => x.name).filter(Boolean).join(", ") };
  };
  const block = (b) => {
    const c = b[b.type] ?? {}, rt = [...(c.rich_text ?? []), ...(c.caption ?? [])];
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

  // Every write is for a row of the requests table that was read a moment ago, with writing on in the local config.
  const guard = (r) => {
    if (!s.on || !s.write) throw new Error("Writing to Notion is off in the local config.");
    if (!r?.id || r.gone || !s.dataSource || r.table !== s.dataSource) throw new Error("This page is not a row of the requests table.");
  };
  async function setProps(r, { status, assignees }) {
    guard(r); const properties = {};
    if (status !== undefined) properties[s.fields.status] = { status: status ? { name: status } : null };
    if (assignees !== undefined) {
      if (assignees.some((a) => a !== s.me.notion)) throw new Error("Pitwall sets nobody's name but yours.");
      properties[s.fields.assignee] = { people: assignees.map((a) => ({ object: "user", id: a })) };
    }
    return row(await call("PATCH", `pages/${r.id}`, { properties }));
  }
  // prs: [{ name, url }]. Gives the new line's block id, which the undo log keeps.
  async function addLine(r, mark, prs) {
    guard(r); const t = (content, url) => ({ type: "text", text: { content, ...(url ? { link: { url } } : {}) } });
    const rich_text = [t(mark + " "), ...prs.flatMap((p, i) => [...(i ? [t(", ")] : []), t(p.name, p.url)])];
    const j = await call("PATCH", `blocks/${r.id}/children`, { children: [{ type: "paragraph", paragraph: { rich_text } }] });
    return pageId(j.results?.[0]?.id);
  }
  // Takes back only a line that is on this page and is still, word for word, the one Pitwall added.
  async function dropLine(r, blockId, words) {
    guard(r); const b = (await blocks(r.id)).find((x) => x.id === blockId || (!blockId && x.text === words));
    if (!b) return "gone";
    if (b.text !== words) return "changed";
    await call("DELETE", `blocks/${b.id}`); return "removed";
  }
  return { rows, page, blocks, setProps, addLine, dropLine };
}
