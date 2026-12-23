// Needs you holds only what needs the owner (2.33). One pass over the finished card list, run by the brain after it
// builds its cards and by the server after it adds its own, so every kind of card follows the same three rules:
//
//  1. Whose it is. A card about an item someone else holds (assignees or waitingOn that are not the owner) is
//     "waiting": it moves to the quiet fold with "Waiting on <name>", never counted as needing you.
//  2. One card per item. Cards about the same PR or issue (its link, a button's link, or a "pr:"/"issue:" subject)
//     with the same owner become one card: the newest leads, the others' words go into its notes, and their buttons
//     follow its own (a button with the same label once).
//  3. Heads-ups are not cards. A note that asks nothing (owner "info", e.g. the usage run-out warning) leaves the list
//     and comes back in `headsUp`, where the page shows it as a status line. A note about someone else's issue stays,
//     as "waiting".
//
// Pure and idempotent: settle(settle(x).cards) gives the same cards. No I/O.

const NUM = /github\.com\/([^/\s]+\/[^/\s]+)\/(?:pull|issues)\/(\d+)/;
const lower = (x) => String(x ?? "").trim().toLowerCase();

// "owner/repo#12" for a card about one PR or issue, else null.
export function subjectOf(card) {
  if (typeof card?.subject === "string" && card.subject) return card.subject;
  for (const u of [card?.link, ...(card?.actions ?? []).map((a) => a?.url)]) {
    const m = NUM.exec(String(u ?? ""));
    if (m) return `${m[1].toLowerCase()}#${m[2]}`;
  }
  const k = /^(?:issue-due|issue):([^#\s]+\/[^#\s]+)#(\d+)$/i.exec(String(card?.key ?? ""));
  return k ? `${k[1].toLowerCase()}#${k[2]}` : null;
}

// The newest time a card names: its own `at`, the server's `since`, or an ISO time inside its key.
export function timeOf(card) {
  for (const v of [card?.at, card?.since, /\d{4}-\d\d-\d\dT[\d:.]+Z/.exec(String(card?.key ?? ""))?.[0]]) {
    const t = Date.parse(v ?? "");
    if (Number.isFinite(t)) return t;
  }
  return 0;
}

const RANK = { high: 0, medium: 1, low: 2 };

export function settle(list, { me = null } = {}) {
  const mine = (who) => !!me && lower(who) === lower(me);
  const headsUp = [];
  const cards = [];
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw || typeof raw !== "object") continue;
    const c = { ...raw };
    const others = (Array.isArray(c.assignees) ? c.assignees : []).filter((a) => a && !mine(a));
    const holder = c.waitingOn ?? (others.length && !(c.assignees ?? []).some(mine) ? others.join(" and ") : null);
    if (holder && c.owner !== "auto") {
      c.owner = "waiting";
      const line = `Waiting on ${holder}.`;
      if (!String(c.status ?? "").startsWith(line)) c.status = [line, c.status].filter(Boolean).join(" ");
    }
    if (c.owner === "info") {
      if (subjectOf(c) && /^issue/i.test(String(c.key ?? ""))) c.owner = "waiting";
      else { headsUp.push(c); continue; }
    }
    cards.push(c);
  }
  // Rule 2: one card per item and owner.
  const groups = new Map(), order = [];
  for (const c of cards) {
    const s = subjectOf(c), g = s ? `${s}|${c.owner ?? "you"}` : null;
    if (!g) { order.push([c]); continue; }
    if (!groups.has(g)) { const arr = []; groups.set(g, arr); order.push(arr); }
    groups.get(g).push(c);
  }
  const out = order.map((grp) => {
    if (grp.length === 1) return grp[0];
    const sorted = [...grp].sort((a, b) => timeOf(b) - timeOf(a) || (b.actions?.length ?? 0) - (a.actions?.length ?? 0));
    const lead = { ...sorted[0] }, rest = sorted.slice(1);
    const seen = new Set((lead.actions ?? []).map((a) => lower(a?.label)));
    lead.actions = [...(lead.actions ?? [])];
    for (const r of rest) for (const a of r.actions ?? []) { const k = lower(a?.label); if (!seen.has(k)) { seen.add(k); lead.actions.push(a); } }
    lead.notes = [...(Array.isArray(lead.notes) ? lead.notes : []), ...rest.map((r) => `Also on this item: ${r.text}`)];
    lead.severity = rest.reduce((s, r) => (RANK[r.severity] ?? 1) < (RANK[s] ?? 1) ? r.severity : s, lead.severity);
    lead.merged = [...(lead.merged ?? []), ...rest.map((r) => r.key ?? r.text)];
    return lead;
  });
  // Most serious first, then newest first; cards with no time after those with one, in their own order.
  const idx = new Map(out.map((c, i) => [c, i]));
  out.sort((a, b) => (RANK[a.severity] ?? 1) - (RANK[b.severity] ?? 1) || timeOf(b) - timeOf(a) || idx.get(a) - idx.get(b));
  return { cards: out, headsUp };
}
