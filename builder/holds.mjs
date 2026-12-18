// An owner's own answer lifts a hold (holds.liftOnAnswer). A label in that list stops a build like any blocked label,
// until the newest comment by a person is the owner's own, written after the label was put on. Then the label comes
// off and the issue can build. Comments that carry the builder's mark (its own posts, and the questions sent from the
// decision page) and CI phrases are not answers. Empty list, the default: nothing is ever lifted. Pure; tick.mjs calls it.
const low = (s) => String(s ?? "").toLowerCase();

export const liftLabelsOf = (labels, lift) => (labels ?? []).map((l) => l.name ?? l).filter((n) => (lift ?? []).some((x) => low(x) === low(n)));

// labels: the issue's labels; comments: [{ author: { login }, body, createdAt }] oldest first; events: the issue timeline.
// Returns the labels to take off, or null.
export function answerLifts({ labels, comments, events, owner, lift, blocked = [], mark, isBot = () => false, isCiPhrase = () => false }) {
  const names = (labels ?? []).map((l) => l.name ?? l), take = liftLabelsOf(labels, lift);
  if (!take.length || !owner) return null;
  if (names.some((n) => (blocked ?? []).some((b) => low(b) === low(n)) && !take.some((t) => low(t) === low(n)))) return null;
  const put = Math.max(...take.map((t) => Math.max(0, ...(events ?? []).filter((e) => e?.event === "labeled" && low(e.label?.name) === low(t)).map((e) => Date.parse(e.created_at) || 0))));
  if (!(put > 0)) return null;
  const said = (comments ?? []).filter((c) => !isBot(c.author?.login) && !(mark && String(c.body ?? "").includes(mark)) && !isCiPhrase(c.body));
  const last = said.at(-1);
  return last && low(last.author?.login) === low(owner) && Date.parse(last.createdAt) > put ? take : null;
}
