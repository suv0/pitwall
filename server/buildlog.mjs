// Reads one builder.log line into a finished-job row, and says which outcomes count as failed.
// Kept apart from server.mjs (which starts a server when imported) so server/buildlog.selftest.mjs can test it.

// Outcomes seen in builder logs: fixed, pr, merged (also "merged <sha>"), nothing to do, held, failed, timed out, skipped, answered.
// "timed out" and "nothing to do" are two words, so they are matched whole and saved as "timed" and "nothing",
// the names the page already has labels for.
const ENDED = /^(\S+Z) (build|fix|merge|finish|held) (\d+) ended: (timed out|nothing to do|\S+?)(?::|\b)(.*?)(?: after (\d+) min)?$/;
const WORDS = { "timed out": "timed", "nothing to do": "nothing" };

export function parseBuildLine(l) {
  const m = ENDED.exec(l);
  if (!m) return null;
  return { t: m[1], kind: m[2], target: Number(m[3]), outcome: WORDS[m[4]] ?? m[4], note: m[5].replace(/^[:\s]+/, "").slice(0, 300), minutes: m[6] == null ? null : Number(m[6]) };
}

export const FAILED = new Set(["failed", "error", "timeout", "timed"]);
export const NOT_RESULT = new Set(["held", "stopped", "retry", "skipped", "cancelled"]);

// An activity line is cut to n characters, but the marker that says what happens next ("[retryable: reason, retry in
// 15 min]", "[final: needs a person]") is kept at the end, shortened, so the page can still tell a retry from a failure.
export function cutLine(text, n = 260) {
  const t = String(text ?? "");
  if (t.length <= n) return t;
  const m = /\s*\[(retryable|final)(?::\s*([^\]]*))?\]/.exec(t);
  if (!m || m.index < n - 40) return t.slice(0, n);
  const why = (m[2] ?? "").trim(), tail = /,\s*(no try used.*|retry in .*)$/i.exec(why)?.[1] ?? "";
  const head = why.replace(/,\s*(no try used.*|retry in .*)$/i, "").slice(0, 120);
  const marker = ` [${m[1]}${why ? `: ${head}${head.length < why.length - tail.length - 2 ? " ..." : ""}${tail ? ", " + tail : ""}` : ""}]`;
  return t.slice(0, Math.max(40, n - marker.length - 4)) + " ..." + marker;
}
