// Provider-neutral routing. Tier is a property of a model; capacity is a property of a provider.
import { providersFor, roleFor, rolePick, ROLES } from './providers.mjs';
import { pacePlan, SLOWNESS } from './pace.mjs';

const build = { words: { tier: 3, floor: 3 }, light: { tier: 3, floor: 3 }, screens: { tier: 4, floor: 3, needs: ['pen'] }, critical: { tier: 4, floor: 4 }, '*': { tier: 4, floor: 4 } };
export const REQUIREMENTS = { build, fix: build, finish: build, review: { ...build, screens: { tier: 4, floor: 4, needs: ['pen'] } }, live: { '*': { tier: 4, floor: 4 } }, quick: { '*': { tier: 1, floor: 1 } } };
const pc = (n) => `${Math.round(n * 100)}%`;
const iso = (n) => new Date(n).toISOString();

export function requirementFor(job, config) {
  const role = roleFor(job), size = job.size ?? job.lane ?? '*';
  const table = config.requirements?.[job.kind] ?? config.requirements?.[role] ?? config.requirements?.['*'];
  const defaults = REQUIREMENTS[job.kind] ?? REQUIREMENTS[role] ?? REQUIREMENTS.quick;
  const rule = table?.[size] ?? table?.['*'] ?? defaults[size] ?? defaults['*'];
  const { tier, floor = tier, needs = [] } = rule;
  if (!Number.isInteger(tier) || tier < 1 || tier > 4 || !Number.isInteger(floor) || floor < 1 || floor > tier || !Array.isArray(needs) || !needs.every((x) => typeof x === 'string') || (job.needs !== undefined && !Array.isArray(job.needs))) throw new Error('invalid tier, floor or tools in route requirements');
  return { tier, floor, needs: [...new Set([...needs, ...(job.needs ?? [])])] };
}

export function providerRooms(config, usage, now, history = []) {
  const providers = providersFor(config), readings = {};
  for (const p of providers) {
    const a = usage?.providers?.[p.id] ?? usage?.accounts?.[p.id] ?? usage?.tools?.[p.id];
    if (a) readings[p.id] = a;
  }
  const plan = pacePlan({ at: usage?.at, accounts: readings }, { history, now, pace: config.pace,
    caps: Object.fromEntries(providers.map((p) => [p.id, config.reserve?.account === p.id ? config.reserve.week / 100 : (p.caps?.week ?? 100) / 100])) });
  return providers.map((p) => {
    const a = readings[p.id];
    const unknown = !a && p.meter === 'unknown';
    const at = Date.parse(a?.at ?? a?.readAt ?? usage?.at);
    const valid = a && !a.error && Number.isFinite(at) && at <= now + 60000 && now - at <= (config.staleMinutes ?? 70) * 60000
      && [a.fiveHour, a.week].some((v) => Number.isFinite(v)) && [a.fiveHour, a.week].every((v) => v == null || (Number.isFinite(v) && v >= 0 && v <= 1));
    const five = valid && a.fiveHour != null ? a.fiveResets > 0 && a.fiveResets <= now ? 0 : a.fiveHour : null;
    const week = valid && a.week != null ? a.weekResets > 0 && a.weekResets <= now ? 0 : a.week : null;
    const pace = valid ? plan?.[p.id] : null;
    const summary = unknown ? 'room unknown (no meter)' : !valid ? 'meter unavailable or stale' : [five != null ? `${pc(five)} of 5 h used` : '', week != null ? `${pc(week)} of week used` : '', pace ? pace.state === 'out' ? 'at its goal' : `${pace.state} pace` : ''].filter(Boolean).join(', ');
    return { p, a, unknown, valid, five, week, pace, summary };
  });
}

function availability(row, model, config, now) {
  if (row.unknown) return { fits: true, until: null, room: 0 };
  if (!row.valid) return { fits: false, until: null, room: 0 };
  const caps = { fiveHour: 90, week: 95, ...config.caps, ...row.p.caps, ...config.caps?.byModel?.[model.id], ...row.p.caps?.byModel?.[model.id] };
  const reserve = config.reserve?.account === row.p.id ? config.reserve : null;
  const fiveCap = (reserve?.fiveHour ?? caps.fiveHour) / 100;
  const weekCap = reserve ? reserve.week / 100 : row.pace ? row.pace.goal ?? caps.week / 100 : caps.week / 100;
  if (![fiveCap, weekCap].every((v) => Number.isFinite(v) && v > 0 && v <= 1)) throw new Error('invalid provider caps');
  const blocked = [];
  if (row.five != null && row.five >= fiveCap) blocked.push(row.a.fiveResets);
  if (row.week != null && row.week >= weekCap) blocked.push(row.a.weekResets);
  const until = blocked.length && blocked.every((v) => Number.isFinite(v) && v > now) ? Math.max(...blocked) : null;
  return { fits: !blocked.length, until, room: Math.min(row.five == null ? 1 : fiveCap - row.five, row.week == null ? 1 : weekCap - row.week) };
}

export function peerRoute(job, { config, usage, now, history = [], running = 0 }) {
  const role = roleFor(job), needed = requirementFor(job, config), rows = providerRooms(config, usage, now, history);
  const pick = rolePick(config, role);
  if (pick !== 'auto' && (!pick || typeof pick !== 'object' || typeof pick.provider !== 'string' || typeof pick.model !== 'string' || (pick.fallbackToAuto !== undefined && typeof pick.fallbackToAuto !== 'boolean') || Object.keys(pick).some((k) => !['provider', 'model', 'fallbackToAuto'].includes(k)))) throw new Error('invalid fixed role config');
  const base = { kind: job.kind, size: job.size ?? job.lane ?? null, role, model: null, provider: null, account: null, builder: 'claude', rung: 5, hold: true, waitUntil: null };
  const pairs = rows.flatMap((row) => row.p.models.map((m) => ({ row, m, ...availability(row, m, config, now) })));
  const incompatible = ({ row, m }) => {
    const missing = needed.needs.filter((t) => !row.p.tools.includes(t));
    if (missing.length) return `missing required tools: ${missing.join(', ')}`;
    if (role === 'reviewer' && config.providers && row.p.kind === 'claude' && needed.needs.some((t) => !['read', 'edit', 'shell'].includes(t)) && !row.p.reviewAllowedTools?.length) return 'required reviewer tools need local reviewAllowedTools';
    if (m.kinds && !m.kinds.includes(job.kind)) return `model is not configured for ${job.kind}`;
    if (m.sizes && !m.sizes.includes(job.size)) return 'model is not configured for this size';
    return '';
  };
  const fields = ({ row, m }) => ({ model: m.id, provider: row.p.id, account: row.p.id, accountLabel: row.p.label, builder: row.p.kind, configDir: row.p.configDir, tokenEnv: row.p.tokenEnv,
    ...(row.p.kind === 'cli' ? { tool: row.p.id } : {}), ...(row.pace ? { pace: row.pace.state } : {}) });
  const go = (x, why, rung = 1) => ({ ...base, ...fields(x), hold: false, rung: x.row.unknown && rung !== 3 ? 0 : rung, waitUntil: null,
    why: `${x.m.id} on ${x.row.p.label}: ${why}; ${x.row.p.label} ${x.row.summary}`,
    ...(running > 0 && Math.max(x.row.five ?? 0, x.row.week ?? 0) > .8 ? { advice: 'Close to its limits; run fewer jobs at once.' } : {}) });
  const hold = (list, why, x) => {
    const times = list.filter((x) => !incompatible(x)).map((x) => x.until).filter((v) => Number.isFinite(v) && v > now);
    const until = times.length ? Math.min(...times) : null;
    return { ...base, ...(x ? fields(x) : {}), why: `${why}${until ? `; waits for the limit to reset at ${iso(until)}` : '; waits for a compatible provider or a fresh meter reading'}`, waitUntil: until ? iso(until) : null };
  };
  let fallback = '';
  if (pick !== 'auto') {
    const x = pairs.find(({ row, m }) => row.p.id === pick.provider && m.id === pick.model);
    if (x && !incompatible(x) && x.fits) return go(x, 'fixed role pick');
    const why = `Fixed ${pick.model} on ${pick.provider}: ${!x ? 'provider/model no longer configured' : incompatible(x) || x.row.summary}`;
    if (pick.fallbackToAuto !== true) return { ...hold(x ? [x] : [], why, x), ...(!x ? { provider: pick.provider, model: pick.model, account: pick.provider } : {}) };
    fallback = `${why}; fallback to Auto enabled. `;
  }
  const eligible = pairs.filter((x) => !incompatible(x));
  const order = (a, b) => Number(a.row.unknown) - Number(b.row.unknown)
    || (SLOWNESS[a.row.pace?.state] ?? 1) - (SLOWNESS[b.row.pace?.state] ?? 1)
    || (a.row.pace?.state === 'behind' && b.row.pace?.state === 'behind' ? (b.row.pace.expires ?? 0) - (a.row.pace.expires ?? 0) : 0)
    || b.room - a.room;
  const fits = eligible.filter((x) => x.fits);
  let candidates = fits.filter((x) => x.m.tier >= needed.tier), tier;
  if (candidates.length) { tier = Math.min(...candidates.map((x) => x.m.tier)); candidates = candidates.filter((x) => x.m.tier === tier); }
  else for (tier = needed.tier - 1; tier >= needed.floor; tier--) { candidates = fits.filter((x) => x.m.tier === tier); if (candidates.length) break; }
  if (candidates.length) {
    const x = candidates.sort(order)[0];
    const excluded = rows.filter((r) => r !== x.row && r.valid && r.pace?.state === 'out').map((r) => `${r.p.label} at its goal`).join(', ');
    return go(x, `${fallback}tier ${needed.tier} needed${tier < needed.tier ? `, stepped down to tier ${tier} (floor ${needed.floor})` : ''}${excluded ? `; ${excluded}` : ''}`, tier < needed.tier ? 3 : 1);
  }
  const waiting = eligible.filter((x) => x.m.tier >= needed.floor);
  const exclusions = [...new Set(pairs.map((x) => incompatible(x) ? `${x.row.p.label}: ${incompatible(x)}` : '').filter(Boolean))];
  return hold(waiting, `${fallback}No provider fits tier ${needed.tier} (floor ${needed.floor})${needed.needs.length ? ` with ${needed.needs.join(', ')}` : ''}; ${[...rows.map((r) => `${r.p.label}: ${r.summary}`), ...exclusions].join('; ')}`);
}

export const ROLE_JOBS = { builder: { kind: 'build', size: 'light' }, reviewer: { kind: 'review', size: 'screens' }, quick: { kind: 'merge' }, live: { kind: 'live' } };
export function peerState(config, usage, now, history, route) {
  const rows = providerRooms(config, usage, now, history);
  return { providers: rows.map(({ p, summary }) => ({ id: p.id, label: p.label, kind: p.kind, models: p.models.map(({ id, tier }) => ({ id, tier })), tools: p.tools, room: summary })),
    roles: Object.fromEntries(ROLES.map((role) => {
      const pick = rolePick(config, role), auto = route({ ...ROLE_JOBS[role], role }, { config: { ...config, roles: { ...config.roles, [role]: 'auto' } }, usage, now, history });
      const { provider, model, builder, account, role: autoRole, kind, size, rung, hold, why, waitUntil, pace } = auto;
      return [role, { pick: pick === 'auto' ? 'auto' : `${pick.provider}/${pick.model}`, fallbackToAuto: pick?.fallbackToAuto === true,
        auto: { provider, model, builder, account, role: autoRole, kind, size, rung, hold, why, waitUntil, ...(pace ? { pace } : {}) } }];
    })) };
}
