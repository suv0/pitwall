// Plain HTTP to Notion for the sync: no agent, no connector, no package. It can read the requests table and a page's
// text; create a request in that table; set the status, assignee and two link properties on one; and trash a request it
// made itself, on Undo. It never writes page text, and any other table, property or person is refused here, before a
// request leaves the PC. The token comes from a file or an environment variable named in the local config; never logged.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import { pageId, ids } from "./notion.mjs";
import { keysOf, fieldRefs, withinWriteScope } from "./notion-sync.mjs";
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

// Notion returns URL-safe IDs that remain stable when display names change.
// A configured binding is all-or-nothing: never silently switch to another property with the same name.
const FIELD_TYPES={status:["status"],assignee:["people"],owner:["people","rollup"],release:["date","formula","rollup"],topic:["title"],ref:["unique_id"],type:["select"],issues:["rich_text"],prs:["rich_text"]};
export function fieldBindingFingerprint(source,bindings){
 const canonical=Object.keys(bindings??{}).sort().map(k=>[k,bindings[k]?.id,bindings[k]?.type]);
 return createHash("sha256").update(JSON.stringify([pageId(source),canonical])).digest("hex");
}
export function resolveFieldBindings(s,schema){
 const b=s.fieldBindings;
 if(!b||typeof b!=="object"||Array.isArray(b)||!schema?.properties)throw Error("Notion field binding or schema missing");
 if(s.fieldBindingFingerprint!==fieldBindingFingerprint(s.dataSource,b))throw Error("Notion field binding fingerprint mismatch");
 const names=Object.entries(schema.properties);
 if(schema.id&&pageId(schema.id)!==s.dataSource)throw Error("Notion field binding data source mismatch");
 const active=Object.keys(s.fields).filter(k=>s.fields[k]),used=new Set(),out={};
 if(Object.keys(b).some(k=>!active.includes(k)))throw Error("Notion field binding contains an unknown field");
 for(const k of active){
  const x=b[k];
  if(!x||typeof x.id!=="string"||!x.id.trim()||used.has(x.id)||!FIELD_TYPES[k]?.includes(x.type))throw Error("Notion field binding id/type invalid: "+k);
  used.add(x.id);
  const matches=names.filter(([,p])=>p?.id===x.id);
  if(matches.length!==1||matches[0][1].type!==x.type)throw Error("Notion property id or type changed: "+k);
  // If the remembered name now points at some other property, stop for a real schema decision.
  const byName=schema.properties[s.fields[k]];
  if(byName&&byName.id!==x.id)throw Error("Notion field binding name/id conflict: "+k);
  out[k]={id:x.id,type:x.type,name:matches[0][0],schema:matches[0][1]};
 }
 return out;
}
const writeSnapshot=r=>JSON.stringify([r.id,r.gone,r.table,r.title,r.status,r.release,r.assignees,r.owners,r.ownerless,r.rich]);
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
  // Legacy unbound configurations retain their original name-based behavior. Once IDs are configured,
  // even an unavailable/malformed schema stops the pass; a stale display name never authorizes a write.
  const bound=s.requireStableFields===true||s.fieldBindings!==null&&s.fieldBindings!==undefined||!!s.fieldBindingFingerprint;
  let binding=null;
  async function schema(fresh=false){
    if(!bound)return null;
    if(!binding||fresh)binding=resolveFieldBindings(s,await call("GET",`data_sources/${s.dataSource}`));
    return binding;
  }
  const property=(v,k)=>{
    if(!bound)return v[s.fields[k]];
    const b=binding?.[k]; if(!b)return undefined;
    const matches=Object.values(v).filter(p=>p?.id===b.id);
    if(matches.length>1||matches.length===1&&matches[0].type!==b.type)throw Error("Notion row property id/type conflict: "+k);
    return matches[0]; // omitted/unknown properties never fall back to a name
  };
  const writeKey=k=>bound?binding?.[k]?.id:s.fields[k];
  // The people in the property the owner is read from: a person property, or a rollup of one. null when any part of it is
  // empty or is not people, or when it is so long that Notion may have cut it.
  const people = (v) => {
    const parts = v?.type === "people" ? [v] : v?.type === "rollup" && v.rollup?.type === "array" ? v.rollup.array : null;
    return parts?.length && parts.length < 25 && parts.every((x) => x.type === "people" && x.people?.length) ? parts.flatMap((x) => x.people) : null;
  };
  // Surely not in the other table: the rollup has no row at all. A row without a person is not that.
  const none = (v) => v?.type === "rollup" && v.rollup?.type === "array" && v.rollup.array?.length === 0;
  const row = (p) => {
    const v = p.properties ?? {}, F = s.fields, at=k=>property(v,k), u = at("ref")?.unique_id;
    const rich = k => at(k)?.type==="rich_text"?at(k).rich_text:[], keys=k=>keysOf(rich(k).map(x=>x.href??x.text?.link?.url));
    const own = F.owner ? people(at("owner")) : null;
    const said = fieldRefs([...rich("issues"),{type:"text",text:{content:"\n"}},...rich("prs")],s);
    return { id:pageId(p.id),url:p.url??"",gone:!!(p.in_trash??p.archived),table:pageId(p.parent?.data_source_id),edited:p.last_edited_time??"",
      title:plain(at("topic")?.title).trim(),n:u?.number??null,prefix:u?.prefix??"",ref:u?.number?`${u.prefix?u.prefix+"-":""}${u.number}`:"",
      typed: at("status")?.type==="status"&&at("assignee")?.type==="people"&&at("issues")?.type==="rich_text"&&at("prs")?.type==="rich_text",
      status:at("status")?.status?.name??"",assignees:ids((at("assignee")?.people??[]).map(x=>x.id)),names:(at("assignee")?.people??[]).map(x=>x.name).filter(Boolean).join(", "),
      ownerless:!!F.owner&&none(at("owner")),owners:own&&ids(own.map(x=>x.id)),ownerNames:[...new Set((own??[]).map(x=>x.name).filter(Boolean))].join(", "),
      rich:{issues:rich("issues"),prs:rich("prs")},issueKeys:keys("issues"),prKeys:keys("prs"),release:F.release?releaseDay(at("release")):"",refs:said.refs,said:said.refs.map(x=>x.key),bare:said.bare };
  };
  const block = (b) => {
    const c = b[b.type] ?? {}, rt = [...(c.rich_text ?? []), ...(c.caption ?? []), ...(c.cells ?? []).flat()];
    return { id: pageId(b.id), type: b.type, text: plain(rt), links: [...rt.map((x) => x.href ?? x.text?.link?.url), c.url].filter(Boolean), kids: !!b.has_children && !/^child_/.test(b.type) };
  };
  async function rows({owner=null}={}) {
    await schema();
    // Release reader uses exactly the same stable property binding as the writer.
    // The ordinary sync still reads the full table. No owner other than the configured one is permitted.
    let filter; if(owner!==null){
      const id_=ids(owner)[0]; if(!s.fields.owner||id_!==s.me.notion||!/^[0-9a-f]{32}$/.test(id_??""))throw Error("Notion release owner is not the configured owner");
      const person=id_.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,"$1-$2-$3-$4-$5"), property=bound?binding.owner.id:s.fields.owner;
      filter={property,...(binding?.owner?.type==="people"?{people:{contains:person}}:{rollup:{any:{people:{contains:person}}}})};
    }
    const out = []; let cur = null;
    do {
      const j = await call("POST", `data_sources/${s.dataSource}/query`, { page_size: 100, ...(filter ? {filter} : {}), ...(cur ? { start_cursor: cur } : {}) });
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
  const page = async (pid) => {await schema();return row(await call("GET", `pages/${id(pid)}`));};

  // Every write is for the requests table, with writing on in the local config.
  const on = () => { if (!s.on || !s.write) throw new Error("Writing to Notion is off in the local config."); };
  const guard = (r) => { on(); if (!r?.id || r.gone || !s.dataSource || r.table !== s.dataSource) throw new Error("This page is not a row of the requests table."); if(!withinWriteScope(r,s))throw new Error("Request is outside the selected release or no longer solely assigned to you."); };
  const props = ({ status, assignees, issues, prs }) => {
    const out = {}, F = s.fields;
    if (status !== undefined) out[writeKey("status")] = { status: status ? { name: status } : null };
    if (assignees !== undefined) {
      if (s.merge && (assignees.length||s.writeReleaseDate)) throw new Error("Merge updates never set a name.");
      if (assignees.some((a) => a !== s.me.notion)) throw new Error("Pitwall sets nobody's name but yours.");
      out[writeKey("assignee")] = { people: assignees.map((a) => ({ object: "user", id: a })) };
    }
    if (issues !== undefined) out[writeKey("issues")] = { rich_text: issues };
    if (prs !== undefined) out[writeKey("prs")] = { rich_text: prs };
    return out;
  };
  async function setProps(r,values){
    guard(r);
    if(bound){
      await schema(true);
      const fresh=await page(r.id);guard(fresh);
      if(!fresh.typed||writeSnapshot(fresh)!==writeSnapshot(r))throw Error("The request changed in Notion just before writing; read it again");
      if(values.status&&!binding.status.schema.status?.options?.some(x=>x.name===values.status))throw Error("Notion status option changed");
    }
    return row(await call("PATCH",`pages/${r.id}`,{properties:props(values)}));
  }
  async function create({ topic, type, status, assignees, issues, prs }) {
    on(); if (s.merge) throw new Error("Merge updates never create a request."); if (!s.dataSource) throw new Error("No requests table is set.");
    const has = (await call("GET", `data_sources/${s.dataSource}`)).properties ?? {};
    if(bound)await schema(true);
    for (const [name, kind, value] of [[s.fields.status, "status", status], [s.fields.type, "select", type]]) if (!(bound?binding[name===s.fields.status?"status":"type"]?.schema:has[name])?.[kind]?.options?.some((o) => o.name === value)) throw new Error(`"${name}" has no option "${value}"`);
    const properties = { ...props({ status, assignees, issues, prs }), [writeKey("topic")]: { title: [{ type: "text", text: { content: topic.slice(0, 2000) } }] }, [writeKey("type")]: { select: { name: type } } };
    return row(await call("POST", "pages", { parent: { type: "data_source_id", data_source_id: s.dataSource }, properties }));
  }
  async function trash(r) { guard(r); if(s.writeReleaseDate)throw new Error("Scoped release sync never deletes a request."); return row(await call("PATCH", `pages/${r.id}`, { in_trash: true })); }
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
