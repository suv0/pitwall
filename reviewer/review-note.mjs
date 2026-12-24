// One comment on someone else's PR that says where the review of it is. It is posted when the review starts, edited in
// place as the review moves on, and deleted once the real review is on GitHub. The next round starts a new one. The words
// are the fixed ones below, so no command, path, model name or log text can reach GitHub. It works beside the reviews: a
// failure here is a log line.
import { execFile } from "node:child_process";

export const MARK = "<!-- pitwall-review-note -->";
// In order. A review jumps back and forth between steps, so the comment only moves forward: a few edits, not dozens.
export const STEPS = [
  "I'm reviewing this PR. Now: reading the code.",
  "I'm reviewing this PR. Now: testing.",
  "I'm reviewing this PR. Now: checking the screens against the design.",
  "I'm reviewing this PR. Now: getting a second opinion.",
  "I'm reviewing this PR. Now: writing the review.",
];
export const PAUSED = "My review of this PR is paused. It isn't finished yet.";
export const CLOSED = "This PR closed before my review was finished.";
export const isNote = (body) => String(body ?? "").includes(MARK);

const same = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();
const first = (e) => String(e?.stderr || e?.message || e).split(/\r?\n/)[0].slice(0, 200);
const ghRun = (args) => new Promise((ok, no) => execFile("gh", args, { encoding: "utf8", timeout: 30_000, windowsHide: true, maxBuffer: 8 << 20 }, (e, out, err) => (e ? no(Object.assign(e, { stderr: err })) : ok(String(out ?? "").trim()))));

// The step one line of a stream-json run log shows, as an index into STEPS, or -1.
export function stepOf(line) {
  if (!String(line).includes('"tool_use"')) return -1;
  let e; try { e = JSON.parse(line); } catch { return -1; }
  if (e?.type !== "assistant" || !Array.isArray(e.message?.content)) return -1;
  let best = -1;
  for (const t of e.message.content) {
    if (t?.type !== "tool_use") continue;
    const cmd = ["Bash", "PowerShell"].includes(t.name) ? String(t.input?.command ?? "") : "";
    const at = /\bpost\.mjs\b/.test(cmd) ? 4
      : t.name === "Agent" || /\bask\.mjs\b/.test(cmd) ? 3
      : /^mcp__pencil/.test(t.name) || /\b(shoot|compare)\.mjs\b/.test(cmd) ? 2
      : /\b(vitest|jest|tsc|typecheck)\b|\b(pnpm|npm|yarn|bun)\b[^|;&\n]*\btest\b|\bnode --test\b/.test(cmd) ? 1 : 0;
    if (at > best) best = at;
  }
  return best;
}
export const furthest = (lines) => lines.reduce((n, l) => Math.max(n, stepOf(l)), -1);

// Bring every comment in line with its review. Called every little while; only one call at a time.
//   store   { "owner/name#7": note }, kept on disk by save()
//   live    reviews running now: { repo, number, head, author, run, step }; step -1 = no real step seen yet
//   posted  (note) => true when the review of note.head is on GitHub
export async function syncNotes({ store, live, me, posted, save = () => {}, gh = ghRun, log = () => {}, now = Date.now, gapMs = 45_000, goneMs = 90_000, retryMs = 120_000 }) {
  const put = async (key, n, text) => {
    if (n.text === text || n.deleted || now() < (n.waitUntil ?? 0)) return false;
    const body = `body=${text}\n\n${MARK}`;
    try {
      n.id ??= Number(String(await gh(["api", "--paginate", `repos/${n.repo}/issues/${n.number}/comments?per_page=100`, "--jq", `.[] | select((.user.login | ascii_downcase) == "${String(me).toLowerCase()}" and (.body | contains("${MARK}"))) | .id`])).split(/\s+/)[0]) || null;
      if (n.id) await gh(["api", "--method", "PATCH", `repos/${n.repo}/issues/comments/${n.id}`, "-f", body, "--silent"]);
      else n.id = Number(await gh(["api", "--method", "POST", `repos/${n.repo}/issues/${n.number}/comments`, "-f", body, "--jq", ".id"])) || null;
      n.text = text; n.at = now(); delete n.waitUntil;
      save(); return true;
    } catch (e) {
      if (n.id && /HTTP 404|Not Found/i.test(`${e?.stderr ?? ""} ${e?.message ?? ""}`)) { n.deleted = true; n.open = false; log(`${key}: the review comment was deleted on GitHub, so this review goes on without it`); }
      else { n.waitUntil = now() + retryMs; log(`${key}: the review comment was not updated: ${first(e)}`); }
      save(); return false;
    }
  };
  // Only our own comment: the saved id, by our account, with our mark. Anything else is left alone.
  const remove = async (key, n) => {
    if (n.id && !n.deleted) {
      try {
        const [by, ...body] = (await gh(["api", `repos/${n.repo}/issues/comments/${n.id}`, "--jq", '.user.login + "\\n" + .body'])).split("\n");
        if (same(by.trim(), me) && isNote(body.join("\n"))) await gh(["api", "--method", "DELETE", `repos/${n.repo}/issues/comments/${n.id}`, "--silent"]);
        else log(`${key}: comment ${n.id} is not our review comment, so it was left alone`);
      } catch (e) {
        if (!/HTTP 404|Not Found/i.test(`${e?.stderr ?? ""} ${e?.message ?? ""}`)) { n.waitUntil = now() + retryMs; log(`${key}: the review comment was not deleted: ${first(e)}`); save(); return; }
      }
    }
    delete store[key]; save();
  };
  const seen = new Set();
  for (const r of live) {
    const key = `${r.repo}#${r.number}`; seen.add(key);
    if (!r.author && !store[key]) continue;
    if (same(r.author, me)) continue;
    let n = store[key];
    if (!n && r.step < 0) continue;
    if (!n) n = store[key] = { repo: r.repo, number: r.number };
    if (n.run !== r.run && n.open && n.id && !n.deleted && n.head !== r.head) {
      let done = false; try { done = await posted(n); } catch {}
      if (done) { await remove(key, n); if (store[key] || r.step < 0) continue; n = store[key] = { repo: r.repo, number: r.number }; }
    }
    if (n.run !== r.run) { if (r.step < 0) { n.seenAt = now(); continue; } if (n.deleted) { delete n.deleted; delete n.id; delete n.text; delete n.at; } Object.assign(n, { run: r.run, head: r.head, step: -1, open: true }); }
    n.seenAt = now();
    n.step = Math.max(n.step ?? 0, r.step, 0);
    if (n.at && now() - n.at < gapMs) continue;
    await put(key, n, STEPS[Math.min(n.step, STEPS.length - 1)]);
  }
  // A review that is no longer running never stays on "testing": its comment is deleted, or says closed or paused.
  for (const [key, n] of Object.entries(store)) {
    if (!n.open || seen.has(key) || now() - (n.seenAt ?? 0) < goneMs || now() < (n.waitUntil ?? 0)) continue;
    let text = null;
    try {
      if (await posted(n)) { await remove(key, n); continue; }
      else if (!n.id) { n.open = false; save(); continue; }
      else text = (await gh(["api", `repos/${n.repo}/pulls/${n.number}`, "--jq", ".state"])) === "closed" ? CLOSED : PAUSED;
    } catch (e) { n.waitUntil = now() + retryMs; log(`${key}: the review comment was not closed: ${first(e)}`); save(); continue; }
    if (n.text === text || await put(key, n, text)) { n.open = false; save(); }
  }
}
