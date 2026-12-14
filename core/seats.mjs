// Seats: providers you pay for by time, not by usage (a monthly token plan, a team seat, any Anthropic- or
// OpenAI-compatible endpoint with a fixed price). They report no usage, so Pitwall draws no meter for them (a meter would
// show a false 0%), unless the seat has a credit allowance ("credits", see core/seat-credits.mjs): then the panel shows
// the estimate from Pitwall's own logged tokens, labelled as one. What it can say honestly comes from the local config:
//   "seat": { "endsAt": "2027-01-13", "restFile": "/path/to/rest.json", "remindDays": 7 }
// endsAt: when the paid time ends (optional). restFile: a JSON file the brain writes when the provider fails and must
// rest, { "until": ISO, "why": "..." } (optional; a missing file means it is not resting). remindDays: how many days
// before endsAt a Needs-you card appears (default 7).
import { readFileSync } from 'node:fs';
import { validCredits, seatCredits } from './seat-credits.mjs';

const DAY = 864e5;
const readRest = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
const endOf = (s) => { const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T23:59:59Z` : s); return Number.isFinite(t) ? t : null; };

export function validSeat(seat) {
  if (seat === undefined) return true;
  if (!seat || typeof seat !== 'object' || Array.isArray(seat)) return false;
  if (Object.keys(seat).some((k) => !['endsAt', 'restFile', 'remindDays', 'credits'].includes(k))) return false;
  if (seat.endsAt !== undefined && (typeof seat.endsAt !== 'string' || endOf(seat.endsAt) == null)) return false;
  if (seat.restFile !== undefined && (typeof seat.restFile !== 'string' || !seat.restFile.trim() || seat.restFile.includes('\0'))) return false;
  if (seat.remindDays !== undefined && (!Number.isInteger(seat.remindDays) || seat.remindDays < 0 || seat.remindDays > 60)) return false;
  if (!validCredits(seat.credits)) return false;
  return true;
}

// One row per seat provider, for the Accounts page: no usage numbers unless the seat has a credit allowance (credits),
// then the estimate from core/seat-credits.mjs, never a made-up meter.
export function seatList(providers, { now = Date.now(), read = readRest, credits = seatCredits } = {}) {
  return (providers ?? []).filter((p) => p?.seat).map((p) => {
    const s = p.seat, end = s.endsAt ? endOf(s.endsAt) : null, remindDays = s.remindDays ?? 7;
    const r = s.restFile ? read(s.restFile) : null;
    const until = r?.until && Date.parse(r.until) > now ? r.until : null;
    const daysLeft = end == null ? null : Math.max(0, Math.floor((end - now) / DAY)); // whole days left; 0 = it ends today
    let cr = null;
    if (s.credits) try { cr = credits(s.credits, { now, configDir: p.configDir, kind: p.kind, models: (p.models ?? []).map((m) => m.id) }); } catch { cr = null; }
    return { id: p.id, label: p.label ?? p.id, models: (p.models ?? []).map((m) => m.id), meter: cr ? 'credits' : 'none', credits: cr,
      resting: until ? { until, why: typeof r.why === 'string' ? r.why.slice(0, 300) : null } : null,
      endsAt: s.endsAt ?? null, daysLeft, ended: end != null && end <= now, remindDays, remind: end != null && end > now && daysLeft <= remindDays };
  });
}

// The reminder cards: one per seat inside its reminder window, and one per seat that has ended.
export function seatCards(seats, { picks = [] } = {}) {
  return (seats ?? []).filter((s) => s.remind || s.ended).map((s) => {
    const uses = picks.filter((x) => x.provider === s.id).map((x) => x.role);
    const role = uses.length ? ` It is your ${uses.join(' and ')} pick.` : '';
    return s.ended
      ? { key: `seat-ended-${s.id}`, severity: 'high', owner: 'you', noHandoff: true, text: `${s.label}: the paid seat ended on ${s.endsAt}.`,
        status: `Jobs it was picked for fall back to Auto only where "Fall back to Auto" is on; the rest wait.${role} Renew it, or choose another provider in Who does what.`, actions: [{ label: 'Who does what', go: 'settings' }] }
      : { key: `seat-ends-${s.id}`, severity: 'medium', owner: 'you', noHandoff: true, text: `${s.label}: the paid seat ends ${s.daysLeft === 0 ? 'today' : s.daysLeft === 1 ? 'tomorrow' : `in ${s.daysLeft} days`} (${s.endsAt}).`,
        status: `Renew it before then, or choose another provider in Who does what.${role}`, actions: [{ label: 'Who does what', go: 'settings' }] };
  });
}
