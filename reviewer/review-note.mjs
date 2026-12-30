// One comment on someone else's PR that says where the review of it is. It is posted when the review starts, edited in
// place as the review moves on, and deleted once the real review is on GitHub. The next round starts a new one. The words
// are the fixed ones below, so no command, path, model name or log text can reach GitHub. It works beside the reviews: a
// failure here is a log line.
import { execFile } from "node:child_process";

export const MARK = "<!-- pitwall-review-note -->";
// The steps are those of the Review log window (server/review-steps.mjs), here in the words of a person: [done, running].
export const OPENING = "Going through this PR now, I'll leave my comments once I'm done.";
export const WORDS = {
  setup: ["Got the code ready on my side", "Getting the code ready on my side"],
  pr: ["Read the PR, the threads and the linked issue", "Reading the PR, the threads and the linked issue"],
  facts: ["Looked at what this PR touches", "Looking at what this PR touches"],
  docs: ["Checked it against the docs and the design", "Checking it against the docs and the design"],
  reading: ["Went through the code", "Going through the code"],
  models: ["Drafted my comments", "Drafting my comments"],
  agents: ["Double checked what I found", "Double checking what I found"],
  tests: ["Ran the tests and the typecheck", "Running the tests and the typecheck"],
  app: ["Got the app up for this PR", "Getting the app up for this PR"],
  screens: ["Compared the screens with the design", "Comparing the screens with the design"],
  draft: ["Wrote up my comments", "Writing up my comments"],
  post: ["Posted my comments", "Posting my comments"],
};
export const PAUSED = "I had to stop partway through this PR, so my review isn't done yet.";
export const CLOSED = "This one got closed before I finished, so I stopped here.";
export const isNote = (body) => String(body ?? "").includes(MARK);

const same = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();
const first = (e) => String(e?.stderr || e?.message || e).split(/\r?\n/)[0].slice(0, 200);
const ghRun = (args) => new Promise((ok, no) => execFile("gh", args, { encoding: "utf8", timeout: 30_000, windowsHide: true, maxBuffer: 8 << 20 }, (e, out, err) => (e ? no(Object.assign(e, { stderr: err })) : ok(String(out ?? "").trim()))));

// One line of a stream-json run log, cut down to what the step reader needs: which tool, when, and how it ended. All the
// text a model wrote is dropped here. Its own "step:" lines become a nameless one, which compose() leaves out, so their
// minutes are not counted on a fixed step. null = nothing to keep.
export function slim(line) {
  let e; try { e = JSON.parse(line); } catch { return null; }
  const own = (c) => c?.type === "text" && /^[ \t]*(?:»[ \t]*)?step:[ \t]*\S/m.test(String(c.text ?? ""));
  const base = { type: e?.type, timestamp: e?.timestamp ?? e?.written_at };
  if (e?.type === "result") return JSON.stringify({ ...base, subtype: e.subtype, is_error: e.is_error });
  if (e?.type === "system" && e.tool_use_id) return JSON.stringify({ ...base, subtype: e.subtype, tool_use_id: e.tool_use_id, status: e.status });
  if (!["assistant", "user"].includes(e?.type) || !Array.isArray(e.message?.content)) return null;
  const content = e.message.content.flatMap((c) => c?.type === "tool_use"
    ? [{ type: c.type, id: c.id, name: c.name, input: { command: c.input?.command, file_path: c.input?.file_path, path: c.input?.path, run_in_background: c.input?.run_in_background } }]
    : own(c) ? [{ type: "text", text: "step: own" }]
    : c?.type === "tool_result" ? [{ type: c.type, tool_use_id: c.tool_use_id, is_error: c.is_error }] : []);
  return content.length ? JSON.stringify({ ...base, message: { content } }) : null;
}

const mins = (sec) => (Number.isFinite(sec) ? ` (${Math.max(1, Math.round(sec / 60))} min)` : "");
// The comment for the steps so far ({ key, state, sec, lastSec } from reviewSteps), or "" when no known step is there yet.
export function compose(steps) {
  const known = (steps ?? []).filter((s) => Object.hasOwn(WORDS, s.key));
  if (!known.length) return "";
  const busy = known.filter((s) => s.state === "running" || s.state === "background");
  const now = busy.length ? busy : [[...known].sort((a, b) => (b.lastSec ?? 0) - (a.lastSec ?? 0))[0]].flat();
  return [OPENING, "", ...known.filter((s) => !now.includes(s)).map((s) => `- ${WORDS[s.key][0]}${mins(s.sec)}`), ...now.map((s) => `- Now: ${WORDS[s.key][1][0].toLowerCase()}${WORDS[s.key][1].slice(1)}`)].join("\n");
}

// Bring every comment in line with its review. Called every little while; only one call at a time.
//   store   { "owner/name#7": note }, kept on disk by save()
//   live    reviews running now: { repo, number, head, author, run, text }; text() gives the words, "" = no step yet
//   posted  (note) => true when the review of note.head is on GitHub
export async function syncNotes({ store, live, me, posted, save = () => {}, gh = ghRun, log = () => {}, now = Date.now, gapMs = 60_000, goneMs = 90_000, retryMs = 120_000 }) {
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
    if (n && n.run === r.run && n.at && now() - n.at < gapMs) { n.seenAt = now(); continue; }
    const words = r.text();
    if (!n && !words) continue;
    if (!n) n = store[key] = { repo: r.repo, number: r.number };
    if (n.run !== r.run && n.open && n.id && !n.deleted && n.head !== r.head) {
      let done = false; try { done = await posted(n); } catch {}
      if (done) { await remove(key, n); if (store[key] || !words) continue; n = store[key] = { repo: r.repo, number: r.number }; }
    }
    if (n.run !== r.run) { if (!words) { n.seenAt = now(); continue; } if (n.deleted) { delete n.deleted; delete n.id; delete n.text; delete n.at; } Object.assign(n, { run: r.run, head: r.head, open: true }); }
    n.seenAt = now();
    if (words) await put(key, n, words);
  }
  // A review that is no longer running never stays on a step: its comment is deleted, or says closed or paused.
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
