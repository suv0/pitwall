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
