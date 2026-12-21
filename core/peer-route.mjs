// Provider-neutral routing. Tier is a property of a model; capacity is a property of a provider.
import { preferPeer } from "./build-work-selection.mjs";
import { providersFor, roleFor, rolePick, ROLES, quickPrompt } from './providers.mjs';
import { pacePlan, SLOWNESS, brakeOf, priorityOf, allowanceSettings, jobWeekCost } from './pace.mjs';
import { judge as steerJudge, STEER_DEFAULTS, steerPlan } from './steer.mjs';

// Steering (core/steer.mjs, on unless config.steer is false): among the providers that can do the job well and have room,
// the one that has to take the most jobs per hour to use its week by its reset goes first; a close call goes to the better
// model. config.steer may be { closeBand, minHours, chatMargin, reserveHours, chatHardHours, rateHours, optionalBelow, ownUse: { <provider id>: share per hour } }.
// config.steer: false (off), true or missing (defaults), or an object of numbers. Anything else is refused, like other route config errors.
const STEER_RANGES = { closeBand: [0, 10], minHours: [0, 168], chatMargin: [0, 10], reserveHours: [0, 10000], chatHardHours: [0, 10000], rateHours: [0, 10000], optionalBelow: [0, 2], minCap: [0, 10] };
export function steerSettings(config) {
  const v = config.steer;
  if (v === undefined || v === true || v === false) return {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('invalid steer config');
  for (const [k, x] of Object.entries(v)) {
    if (k === 'ownUse') { if (!x || typeof x !== 'object' || Array.isArray(x) || !Object.values(x).every((y) => Number.isFinite(y) && y >= 0 && y <= 1)) throw new Error('invalid steer config: ownUse'); continue; }
    const r = STEER_RANGES[k];
    if (!r || !Number.isFinite(x) || x < r[0] || x > r[1]) throw new Error(`invalid steer config: ${k}`);
  }
  return v;
}
// The limits that count for this account and model: your reserve, else its own caps and its goal for the week.
function capsOf(row, model, config) {
  const caps = { fiveHour: 90, week: 95, ...config.caps, ...row.p.caps, ...config.caps?.byModel?.[model?.id], ...row.p.caps?.byModel?.[model?.id] };
  const reserve = config.reserve?.account === row.p.id ? config.reserve : null;
  return { fiveCap: (reserve?.fiveHour ?? caps.fiveHour) / 100, weekCap: reserve ? reserve.week / 100 : row.pace ? row.pace.goal ?? caps.week / 100 : caps.week / 100 };
}
export function steerNeed(row, job, config, now, model = null) {
  if (!row.valid || row.unknown || row.week == null) return null;
  const st = steerSettings(config);
  const a = { id: row.p.id, label: row.p.label, week: { used: row.week, cap: capsOf(row, model, config).weekCap, resetsAt: Number.isFinite(row.a?.weekResets) && row.a.weekResets > now ? row.a.weekResets : now + 7 * 864e5 },
    cost: { [job.kind]: row.p.jobCost?.[job.kind] ?? jobWeekCost(job.kind, job.size ?? job.lane, config.allowance?.costs) }, rate: row.pace?.perHour ?? null, ownUse: st.ownUse?.[row.p.id] ?? 0,
    // narrow: a provider without tools or a seat can take only some kinds of work, so it goes first while behind its pace
    narrow: row.p.kind === 'cli' || !(row.p.tools ?? []).length || Boolean(row.p.seat) };
  return steerJudge(a, { kind: job.kind, category: job.size ?? job.lane ?? 'light' }, [], now, { ...STEER_DEFAULTS, ...st });
}
const needText = (n) => (n < 0 ? 'no more jobs (it is already on course to use its room)' : n >= 10 ? `${Math.round(n)} jobs an hour` : n >= 0.95 ? `${n.toFixed(1)} jobs an hour` : n * 24 >= 1 ? `${Math.round(n * 24)} jobs a day` : 'under 1 job a day');
// One plain sentence: why the first provider got the job over the next one.
export function steerReason(ordered, job, config, now) {
  const [a, b] = ordered.map((x) => ({ x, j: steerNeed(x.row, job, config, now, x.m) }));
  if (!a?.j || a.j.no) return null;
  if (a.j.behindNarrow) return `${a.x.row.p.label} can take only some kinds of work and is behind its pace, so it goes first`;
  const lead = `${a.x.row.p.label} needs about ${needText(a.j.need)} to use its week by its reset`;
  return b?.j && !b.j.no ? (a.j.need >= b.j.need ? `${lead}, more than ${b.x.row.p.label} (${needText(b.j.need)})` : `${lead}; close to ${b.x.row.p.label}, and its model is better at this work`) : lead;
}
export const steerOn = (config) => config.steer !== false;
// The steer account for one provider row (core/steer.mjs shape), for the plan the panel shows.
function steerAccount(row, config, now) {
  const st = steerSettings(config);
  return { id: row.p.id, label: row.p.label, off: Boolean(row.paused) || !row.valid,
    week: row.week != null ? { used: row.week, cap: row.valid ? capsOf(row, null, config).weekCap : 1, resetsAt: Number.isFinite(row.a?.weekResets) && row.a.weekResets > now ? row.a.weekResets : null } : null,
    five: row.five != null ? { used: row.five, resetsAt: row.a?.fiveResets ?? null } : null,
    cost: row.p.jobCost, rate: row.pace?.perHour ?? null, ownUse: st.ownUse?.[row.p.id] ?? 0, tools: row.p.tools, narrow: row.p.kind === 'cli' || !(row.p.tools ?? []).length || Boolean(row.p.seat) };
}
// Per provider: used, resetsAt, landsAt (where the week ends at the recent pace), leaves, runsOutAt, keptForChats, rank, and
// "next", one plain sentence on what it does next and why. Providers with no meter are left out (nothing to plan).
export function steerPlanState(config, usage, now, history = []) {
  if (!steerOn(config)) return null;
  const rows = providerRooms(config, usage, now, history).filter((r) => !r.unknown && r.week != null);
  if (!rows.length) return null;
  const st = steerSettings(config);
  return { rule: 'New work goes first to the account with the most unused limit for the time left before its reset, if it can do the job well.',
    accounts: steerPlan(rows.map((r) => steerAccount(r, config, now)), { now, settings: { ...STEER_DEFAULTS, ...st }, timeZone: config.allowance?.timeZone }) };
}
// Orders a list of candidates { row, ... } by need; within closeBand of the top, a higher quality (cmp < 0) goes first.
export function steerSort(list, job, config, now, quality = () => 0) {
  const band = steerSettings(config).closeBand ?? STEER_DEFAULTS.closeBand;
  const j = new Map(list.map((x) => [x, steerNeed(x.row, job, config, now, x.m)]));
  const need = new Map(list.map((x) => [x, j.get(x) && !j.get(x).no ? j.get(x).need : -Infinity]));
  const byNeed = [...list].sort((a, b) => need.get(b) - need.get(a));
  if (!byNeed.length) return byNeed;
  const behind = byNeed.filter((x) => j.get(x)?.behindNarrow), pool = behind.length ? behind : byNeed;
  const top = need.get(pool[0]), near = pool.filter((x) => top - need.get(x) <= band * Math.abs(top));
  const first = [...near].sort((a, b) => quality(a, b) || need.get(b) - need.get(a))[0];
  return [first, ...byNeed.filter((x) => x !== first)];
}

const build = { words: { tier: 3, floor: 3 }, light: { tier: 3, floor: 3 }, screens: { tier: 4, floor: 3, needs: ['pen'] }, critical: { tier: 4, floor: 4 }, '*': { tier: 4, floor: 4 } };
export const REQUIREMENTS = { build, fix: build, finish: build, check: build, held: build, later: build, review: { ...build, screens: { tier: 4, floor: 4, needs: ['pen'] } }, live: { '*': { tier: 4, floor: 4 } }, quick: { '*': { tier: 1, floor: 1 } } };
const pc = (n) => `${Math.round(n * 100)}%`;
const iso = (n) => new Date(n).toISOString();

export function requirementFor(job, config) {
  const role = roleFor(job), size = job.size ?? job.lane ?? '*';
  const table = config.requirements?.[job.kind] ?? config.requirements?.[role] ?? config.requirements?.['*'];
  const defaults = REQUIREMENTS[job.kind] ?? REQUIREMENTS[role] ?? REQUIREMENTS.quick;
  const rule = table?.[size] ?? table?.['*'] ?? defaults[size] ?? defaults['*'];
  const { tier, floor = tier, needs = [] } = rule;
  if (!Number.isInteger(tier) || tier < 1 || tier > 4 || !Number.isInteger(floor) || floor < 1 || floor > tier || !Array.isArray(needs) || !needs.every((x) => typeof x === 'string') || (job.needs !== undefined && !Array.isArray(job.needs)) || (job.exclude !== undefined && !(Array.isArray(job.exclude) && job.exclude.every((x) => typeof x === 'string')))) throw new Error('invalid tier, floor or tools in route requirements');
  return { tier, floor, needs: [...new Set([...needs, ...(job.needs ?? [])])] };
}

// persist: write the allowance baseline file (real routing only, never tests or previews).
export function providerRooms(config, usage, now, history = [], { persist = false } = {}) {
  const providers = providersFor(config), readings = {};
  for (const p of providers) {
    const a = usage?.providers?.[p.id] ?? usage?.accounts?.[p.id] ?? usage?.tools?.[p.id];
    if (a) readings[p.id] = a;
  }
  const al = allowanceSettings(config, Object.fromEntries(Object.entries(readings).map(([k, v]) => [k, v?.week])), { now, firstKey: providers.find((p) => p.kind === 'claude')?.id ?? providers[0]?.id, persist });
  const plan = pacePlan({ at: usage?.at, accounts: readings }, { history, now, pace: config.pace, allowance: al,
    caps: Object.fromEntries(providers.map((p) => [p.id, config.reserve?.account === p.id ? config.reserve.week / 100 : (p.caps?.week ?? 100) / 100])) });
  return providers.map((p) => {
    const a = readings[p.id];
    const paused = Date.parse(usage?.providerPauses?.[p.id]);
    if (paused > now) return { p, paused, summary: `usage limit until ${iso(paused)}` };
    const unknown = !a && p.meter === 'unknown';
    const at = Date.parse(a?.at ?? a?.readAt ?? usage?.at);
    const valid = a && !a.error && Number.isFinite(at) && at <= now + 60000 && now - at <= (config.staleMinutes ?? 70) * 60000
      && [a.fiveHour, a.week].some((v) => Number.isFinite(v)) && [a.fiveHour, a.week].every((v) => v == null || (Number.isFinite(v) && v >= 0 && v <= 1));
    const five = valid && a.fiveHour != null ? a.fiveResets > 0 && a.fiveResets <= now ? 0 : a.fiveHour : null;
    const week = valid && a.week != null ? a.weekResets > 0 && a.weekResets <= now ? 0 : a.week : null;
    const pace = valid ? plan?.[p.id] : null;
    const summary = unknown ? 'room unknown (no meter)' : !valid ? 'meter unavailable or stale' : [five != null ? `${pc(five)} of 5 h used` : '', week != null ? `${pc(week)} of week used` : '', pace ? pace.state === 'out' ? 'at its goal' : `${pace.state} pace` : ''].filter(Boolean).join(', ');
    return { p, a, unknown, valid, five, week, pace, summary, al };
  });
}

function availability(row, model, config, now) {
  if (row.paused) return { fits: false, until: row.paused, room: 0 };
  if (row.unknown) return { fits: true, until: null, room: 0 };
  if (!row.valid) return { fits: false, until: null, room: 0 };
  const { fiveCap, weekCap } = capsOf(row, model, config);
  if (![fiveCap, weekCap].every((v) => Number.isFinite(v) && v > 0 && v <= 1)) throw new Error('invalid provider caps');
  const blocked = [];
  if (row.five != null && row.five >= fiveCap) blocked.push(row.a.fiveResets);
  if (row.week != null && row.week >= weekCap) blocked.push(row.a.weekResets);
  const until = blocked.length && blocked.every((v) => Number.isFinite(v) && v > now) ? Math.max(...blocked) : null;
  return { fits: !blocked.length, until, room: Math.min(row.five == null ? 1 : fiveCap - row.five, row.week == null ? 1 : weekCap - row.week) };
}

// ---- Optional provider engine (config.engine). Absent: routing is exactly as before. -----------------------------------
// With it, each model may carry `capability` (0-10 per work category). Models below `minCapability` for the job's
// category are skipped, heavy work takes each provider's top model, a job needs room for its size (`jobCost` x `sizeRoom`),
// and providers are ranked by capability x pace weight instead of the lowest suitable tier.
export const ENGINE_DEFAULTS = {
  qualityFirst: false, guidance: false, minCapability: 0, defaultCategory: 'light', heavyTakesTop: true,
  paceWeight: { behind: 1.25, on: 1, fast: 0.6, out: 0 },
  sizeRoom: { small: 1, medium: 2, large: 4 },
  jobScale: { build: 'large', fix: 'medium', finish: 'medium', check: 'medium', review: 'medium', '*': 'small' },
};
const SCALES = ['small', 'medium', 'large'];
export function engineFor(config) {
  const e = config.engine;
  if (e === undefined || e === null || e === false) return null;
  if (typeof e !== 'object' || Array.isArray(e)) throw new Error('invalid engine config');
  const out = { ...ENGINE_DEFAULTS, ...e, paceWeight: { ...ENGINE_DEFAULTS.paceWeight, ...e.paceWeight }, sizeRoom: { ...ENGINE_DEFAULTS.sizeRoom, ...e.sizeRoom }, jobScale: { ...ENGINE_DEFAULTS.jobScale, ...e.jobScale } };
  const num = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;
  if (typeof out.qualityFirst !== 'boolean' || typeof out.guidance !== 'boolean' || !num(out.minCapability, 0, 10) || typeof out.heavyTakesTop !== 'boolean' || typeof out.defaultCategory !== 'string' || !out.defaultCategory
    || !Object.values(out.paceWeight).every((v) => num(v, 0, 10)) || !SCALES.every((s) => num(out.sizeRoom[s], 0, 100))
    || !Object.values(out.jobScale).every((s) => SCALES.includes(s))) throw new Error('invalid engine config');
  return out;
}
// A job's work category (its lane), scale (small, medium, large) and whether it is heavy. A job may set any of them.
export function classifyJob(job, engine = ENGINE_DEFAULTS) {
  const lane = job.size && job.size !== '*' ? job.size : job.lane;
  const category = typeof job.category === 'string' && job.category ? job.category : lane || engine.defaultCategory;
  const scale = SCALES.includes(job.scale) ? job.scale : category === 'words' ? 'small' : engine.jobScale[job.kind] ?? engine.jobScale['*'] ?? 'medium';
  return { category, scale, heavy: typeof job.heavy === 'boolean' ? job.heavy : category === 'critical' || scale === 'large' };
}

export function peerRoute(job, { config, usage, now, history = [], running = 0, persist = false }) {
  const role = roleFor(job), needed = requirementFor(job, config), pin = typeof job.runAnyway === 'string' ? job.runAnyway : null;
  // Run anyway on one provider: only that provider is considered.
  const rows = providerRooms(config, usage, now, history, { persist }).filter((r) => !pin || r.p.id === pin);
  const pick = rolePick(config, role);
  if (pick !== 'auto' && (!pick || typeof pick !== 'object' || typeof pick.provider !== 'string' || typeof pick.model !== 'string' || (pick.fallbackToAuto !== undefined && typeof pick.fallbackToAuto !== 'boolean') || Object.keys(pick).some((k) => !['provider', 'model', 'fallbackToAuto'].includes(k)))) throw new Error('invalid fixed role config');
  const eng = engineFor(config), cls = eng ? classifyJob(job, eng) : null;
  const capOf = (m) => !eng ? null : m.capability ? m.capability[cls.category] ?? 0 : eng.qualityFirst ? m.tier * 2 : Math.max(eng.minCapability, 1); // no map: neutral
  const topOf = (p) => [...p.models].sort((a, b) => b.tier - a.tier || (capOf(b) ?? 0) - (capOf(a) ?? 0))[0];
  const base = { kind: job.kind, size: job.size ?? job.lane ?? null, role, model: null, provider: null, account: null, builder: 'claude', rung: 5, hold: true, waitUntil: null, ...(cls ?? {}) };
  // The daily allowance per provider (core/pace.mjs brakeOf). A provider whose allowance for today is used takes no new
  // job of this kind (another provider with allowance left gets it); its room still
  // counts for checking another provider's work (roomFits), because a check is never held.
  const critical = (job.size ?? job.lane) === 'critical' || cls?.category === 'critical';
  for (const row of rows) row.brake = brakeOf(row.valid ? row.pace : null, job.kind, { allowance: row.al, size: job.size ?? job.lane, buildsFirst: config.buildsFirst !== false, buildFirst: !!job.buildFirst, check: !!job.check, runAnyway: !!job.runAnyway, now, name: row.p.label });
  const pairs = rows.flatMap((row) => row.p.models.map((m) => {
    const x = { row, m, ...availability(row, m, config, now) };
    x.roomFits = x.fits;
    if (x.fits && row.brake.hold) Object.assign(x, { fits: false, small: row.brake.why, until: row.brake.waitUntil, braked: true });
    // Room for the job's size: jobCost (per kind) x sizeRoom (per scale). No jobCost: no extra room needed.
    const need = eng && !row.unknown ? (row.p.jobCost?.[job.kind] ?? 0) * eng.sizeRoom[cls.scale] : 0;
    if (x.fits && need > 0 && x.room < need) {
      const resets = [row.a?.fiveResets, row.a?.weekResets].filter((v) => Number.isFinite(v) && v > now);
      Object.assign(x, { fits: false, small: `too little room for a ${cls.scale} job`, until: resets.length ? Math.min(...resets) : null });
    }
    return x;
  }));
  const incompatible = ({ row, m }) => {
    if (row.p.legworkOnly && !quickPrompt(job)) return 'only public or synthetic check counts are allowed';
    if (job.exclude?.includes(row.p.id)) return 'already tried for this job';
    const missing = needed.needs.filter((t) => !row.p.tools.includes(t) && !(t === 'read' && row.p.kind === 'claude'));
    if (missing.length) return `missing required tools: ${missing.join(', ')}`;
    if (role === 'reviewer' && config.providers && row.p.kind === 'claude' && needed.needs.some((t) => !['read', 'edit', 'shell'].includes(t)) && !row.p.reviewAllowedTools?.length) return 'required reviewer tools need local reviewAllowedTools';
    if (m.kinds && !m.kinds.includes(job.kind)) return `model is not configured for ${job.kind}`;
    if (m.sizes && !m.sizes.includes(job.size)) return 'model is not configured for this size';
    return '';
  };
  // Engine filters apply to Auto only: a fixed role pick keeps the model you chose.
  const skipped = ({ row, m }) => !eng ? '' : capOf(m) < eng.minCapability ? `not strong enough for ${cls.category} work` : !eng.qualityFirst && cls.heavy && eng.heavyTakesTop && topOf(row.p) !== m ? 'heavy work takes its top model' : '';
  // Spending too fast (not held): this provider takes the job one model lower when it has one at or above the floor.
  const stepped = (x) => {
    if (!x.row.brake.stepDown || critical || pick !== 'auto' || x.m.tier < needed.tier) return '';
    const lower = x.row.p.models.some((m) => m.tier < needed.tier && m.tier >= needed.floor && !incompatible({ row: x.row, m }) && !skipped({ row: x.row, m }));
    return lower ? `${x.row.brake.why}, so not ${x.m.id}` : '';
  };
  const unfit = (x) => incompatible(x) || skipped(x) || stepped(x);
  // checkedBy: another provider checks this provider's work before it is pushed. It must have room now, at the floor tier
  // or above; its strongest fitting model does the check. Providers without checkedBy need no checker.
  const checkerFor = (row) => {
    if (!row.p.checkedBy) return null;
    return pairs.filter((y) => row.p.checkedBy.includes(y.row.p.id) && !y.row.p.legworkOnly && !incompatible(y) && y.roomFits && y.m.tier >= needed.floor)
      .sort((a, b) => Number(a.row.unknown) - Number(b.row.unknown) || b.m.tier - a.m.tier || (capOf(b.m) ?? 0) - (capOf(a.m) ?? 0) || b.room - a.room)[0] ?? null;
  };
  const unchecked = (x) => x.row.p.checkedBy && !checkerFor(x.row);
  const fields = ({ row, m }) => ({ model: m.id, provider: row.p.id, account: row.p.id, accountLabel: row.p.label, builder: row.p.kind, configDir: row.p.configDir, tokenEnv: row.p.tokenEnv,
    ...(row.p.kind === 'cli' ? { tool: row.p.id } : {}), ...(row.pace ? { pace: row.pace.state } : {}) });
  const quality = (a, b) => capOf(b.m) - capOf(a.m) || b.m.tier - a.m.tier;
  const go = (x, why, rung = 1, extra = {}) => {
    const ck = checkerFor(x.row);
    // Advice never replaces a mandatory check or spends a second call on unknown capacity.
    const peer = config.autoDir && eng?.guidance && pick === 'auto' && !ck && ['build','fix','finish','review'].includes(job.kind)
      ? pairs.filter(y => y.row !== x.row && y.row.p.adapter !== x.row.p.adapter && !unfit(y) &&
          y.fits && y.row.valid && y.room >= .10 && y.m.tier >= needed.floor && !y.row.p.checkedBy &&
          (eng.paceWeight[y.row.pace?.state ?? 'on'] ?? 1) > 0)
        .sort((a,b) => quality(a,b) || b.room - a.room)[0] : null;
    if (peer) why += ', requested guidance from ' + peer.row.p.label + ' ' + peer.m.id;
    return { ...base, ...fields(x), ...(peer ? { advisor: { provider: peer.row.p.id, model: peer.m.id } } : {}), hold: false, rung: x.row.unknown && rung !== 3 ? 0 : rung, waitUntil: null,
      why: `${x.m.id} on ${x.row.p.label}: ${why}; ${x.row.p.label} ${x.row.summary}${ck ? `; ${ck.row.p.label} ${ck.m.id} checks it before it is pushed` : ''}`,
      ...(ck ? { checkBy: { provider: ck.row.p.id, model: ck.m.id, builder: ck.row.p.kind, account: ck.row.p.id, accountLabel: ck.row.p.label, configDir: ck.row.p.configDir, tokenEnv: ck.row.p.tokenEnv } } : {}),
      ...(running > 0 && Math.max(x.row.five ?? 0, x.row.week ?? 0) > .8 ? { advice: 'Close to its limits; run fewer jobs at once.' } : {}), ...extra };
  };
  const hold = (list, why, x, extra = {}) => {
    const times = list.filter((x) => !incompatible(x)).map((x) => x.until).filter((v) => Number.isFinite(v) && v > now);
    const until = times.length ? Math.min(...times) : null;
    return { ...base, ...(x ? fields(x) : {}), why: `${why}${until ? `; waits for the limit to reset at ${iso(until)}` : '; waits for a compatible provider or a fresh meter reading'}`, waitUntil: until ? iso(until) : null, ...extra };
  };
  let fallback = '';
  if (pick !== 'auto') {
    const x = pairs.find(({ row, m }) => row.p.id === pick.provider && m.id === pick.model);
    if (x && !incompatible(x) && x.fits && !unchecked(x)) return go(x, 'fixed role pick');
    const why = `Fixed ${pick.model} on ${pick.provider}: ${!x ? 'provider/model no longer configured' : incompatible(x) || (x.fits && unchecked(x) ? 'no provider that checks its work has room' : x.small ?? x.row.summary)}`;
    if (pick.fallbackToAuto !== true) return { ...hold(x ? [x] : [], why, x), ...(!x ? { provider: pick.provider, model: pick.model, account: pick.provider } : {}) };
    fallback = `${why}; fallback to Auto enabled. `;
  }
  const eligible = pairs.filter(x => !unfit(x) &&
    !(config.autoDir && x.row.p.adapter === 'codex' && x.m.id === 'default' && x.row.p.models.length > 1));
  // A provider the brake steps down ranks like one that spends too fast.
  const paceKey = (row) => row.brake.stepDown && !critical && row.pace?.state !== 'out' ? 'fast' : row.pace?.state;
  const order = (a, b) => Number(a.row.unknown) - Number(b.row.unknown)
    || (SLOWNESS[paceKey(a.row)] ?? 1) - (SLOWNESS[paceKey(b.row)] ?? 1)
    || (a.row.pace?.state === 'behind' && b.row.pace?.state === 'behind' ? (b.row.pace.expires ?? 0) - (a.row.pace.expires ?? 0) : 0)
    || b.room - a.room;
  const fits = eligible.filter((x) => x.fits && !unchecked(x));
  const weight = (x) => eng.paceWeight[paceKey(x.row) ?? 'on'] ?? 1;
  const score = (x) => +(capOf(x.m) * weight(x)).toFixed(2);
  // Engine: one model per provider (heavy work already kept only the top one; otherwise the lowest tier that meets the
  // need, the most capable on a tie), then the best capability x pace weight. A zero weight (out) takes nothing.
  const perProvider = (list) => Object.values(list.reduce((acc, x) => { const b = acc[x.row.p.id]; if (!b || x.m.tier < b.m.tier || (x.m.tier === b.m.tier && capOf(x.m) > capOf(b.m))) acc[x.row.p.id] = x; return acc; }, {}));
  const band = (list) => !eng ? list : (eng.qualityFirst ? list : perProvider(list)).filter((x) => score(x) > 0);
  let candidates = band(fits.filter((x) => x.m.tier >= needed.tier)), tier;
  if (candidates.length) { tier = Math.min(...candidates.map((x) => x.m.tier)); if (!eng) candidates = candidates.filter((x) => x.m.tier === tier); }
  else for (tier = needed.tier - 1; tier >= needed.floor; tier--) { candidates = band(fits.filter((x) => x.m.tier === tier)); if (candidates.length) break; }
  const sorted = candidates.sort(eng?.qualityFirst ? (a,b) =>
    Number(a.row.valid && a.room < .10) - Number(b.row.valid && b.room < .10) ||
    quality(a,b) ||
    (config.autoDir && (role === 'reviewer' || cls.category === 'words') ? Number(b.row.p.kind === 'claude') - Number(a.row.p.kind === 'claude') : 0) ||
    order(a,b) : eng ? (a, b) => Number(a.row.unknown) - Number(b.row.unknown) || score(b) - score(a) || order(a, b) : order);
  let steerWhy = null;
  // Steering decides the order among the providers left (never against quality first, a hold or a fixed pick).
  if (steerOn(config) && !eng?.qualityFirst && sorted.length > 1) {
    const known = sorted.filter((x) => !x.row.unknown), unknownRows = sorted.filter((x) => x.row.unknown);
    const ordered = steerSort(known, job, config, now, eng ? (a, b) => capOf(b.m) - capOf(a.m) : () => 0);
    sorted.splice(0, sorted.length, ...ordered, ...unknownRows);
    steerWhy = steerReason(ordered, job, config, now);
  }
  // Preserve short-window capacity only among known, already eligible peers.
  if (sorted[0]?.row.valid && preferPeer(job.kind, job.size ?? job.lane, sorted[0].row.five, 0)) {
    const other = sorted.find(x => x.row.valid && x.row.five != null && x.row.five < .6 && x.m.tier >= sorted[0].m.tier && x.room > sorted[0].room);
    if (other) sorted.unshift(...sorted.splice(sorted.indexOf(other),1));
  }
  // Engine: one plain line per provider, with its score or why it can't take the job (the panel shows them).
  const lines = !eng ? null : rows.map((row) => {
    const mine = pairs.filter((y) => y.row === row), compat = mine.filter((y) => !unfit(y)), fit = compat.filter((y) => y.fits);
    const c = sorted.find((y) => y.row === row);
    if (c && eng.qualityFirst) return [row.p.label, c.m.id, 'tier', c.m.tier, cls.category, row.summary].join(' ');
    if (c) return `${row.p.label} ${c.m.id}: ${capOf(c.m)} of 10 at ${cls.category} work, score ${score(c)} (${row.summary})`;
    if (!compat.length) return `${row.p.label}: ${mine.map(unfit).find(Boolean) ?? 'no model'}`;
    if (!fit.length) return `${row.p.label}: ${compat.find((y) => y.small)?.small ?? `no room (${row.summary})`}`;
    if (fit.every(unchecked)) return `${row.p.label}: no provider that checks its work has room`;
    if (row.pace?.state && !(eng.paceWeight[row.pace.state] > 0)) return `${row.p.label}: ${row.summary}`;
    return `${row.p.label}: not needed (a stronger tier has room)`;
  });
  const extra = eng ? { candidates: lines } : {};
  const brakeNote = (x) => x.row.brake.stepDown && !critical ? `; ${x.row.brake.why}${x.m.tier < needed.tier ? '' : ' (no lower model, keeps its model)'}` : '';
  if (sorted.length) {
    const x = sorted[0];
    const excluded = rows.filter((r) => r !== x.row && r.valid && r.pace?.state === 'out').map((r) => `${r.p.label} at its goal`).join(', ');
    const lead = eng?.qualityFirst ? 'quality first for ' + cls.category + ', selected tier ' + x.m.tier + '; ' : eng ? `${cls.heavy ? 'a big or critical job, so its strongest model; ' : ''}best fit with room (${capOf(x.m)} of 10 at ${cls.category} work, score ${score(x)}); ` : '';
    return go(x, `${fallback}${lead}tier ${needed.tier} needed${tier < needed.tier ? `, stepped down to tier ${tier} (floor ${needed.floor})` : ''}${excluded ? `; ${excluded}` : ''}${brakeNote(x)}`, tier < needed.tier ? 3 : 1, { ...extra, ...(steerWhy && sorted[0] === x ? { steerWhy } : {}), ...(x.row.brake.stepDown && !critical ? { brake: 'stepDown' } : {}) });
  }
  const waiting = eligible.filter((x) => x.m.tier >= needed.floor);
  // Every provider that could take it has used today's allowance: it waits in its queue, with the reason first.
  const paceHeld = waiting.length > 0 && waiting.some((x) => x.braked) && waiting.every((x) => x.braked || !x.roomFits);
  if (paceHeld) {
    const whys = [...new Set(waiting.filter((x) => x.braked).map((x) => x.row.brake.why))];
    const until = Math.min(...waiting.filter((x) => x.braked).map((x) => x.until));
    const roomy = [...new Map(waiting.filter((x) => x.braked && x.roomFits).map((x) => [x.row.p.id, { id: x.row.p.id, label: x.row.p.label }])).values()];
    const brakes = [...new Map(waiting.filter((x) => x.braked && x.row.brake.brake).map((x) => [x.row.p.id, x.row.brake.brake])).values()];
    return { ...base, why: `${whys.join('; ')}; checks again by ${iso(until)}`, waitUntil: iso(until), paceHold: true, priority: priorityOf(job.kind, job.size ?? job.lane), brakes, roomFor: roomy, ...extra };
  }
  const exclusions = [...new Set(pairs.map((x) => unfit(x) ? `${x.row.p.label}: ${unfit(x)}` : x.fits && unchecked(x) ? `${x.row.p.label}: no provider that checks its work has room` : '').filter(Boolean))];
  return hold(waiting, `${fallback}No provider fits tier ${needed.tier} (floor ${needed.floor})${needed.needs.length ? ` with ${needed.needs.join(', ')}` : ''}; ${[...rows.map((r) => `${r.p.label}: ${r.summary}`), ...exclusions].join('; ')}`, null, extra);
}

export const ROLE_JOBS = { builder: { kind: 'build', size: 'light' }, reviewer: { kind: 'review', size: 'screens' }, quick: { kind: 'quick', task: 'summarize-counts', source: 'synthetic', counts: { passed: 4, failed: 1, pending: 0 } }, live: { kind: 'live' } };
export function peerState(config, usage, now, history, route) {
  const rows = providerRooms(config, usage, now, history);
  return { providers: rows.map(({ p, summary }) => ({ id: p.id, label: p.label, kind: p.kind, models: p.models.map(({ id, tier }) => ({ id, tier })), tools: p.tools, room: summary })),
    roles: Object.fromEntries(ROLES.map((role) => {
      const pick = rolePick(config, role), auto = route(ROLE_JOBS[role], { config: { ...config, roles: { ...config.roles, [role]: 'auto' } }, usage, now, history });
      const { provider, model, builder, account, role: autoRole, kind, size, rung, hold, why, waitUntil, pace } = auto;
      return [role, { pick: pick === 'auto' ? 'auto' : `${pick.provider}/${pick.model}`, fallbackToAuto: pick?.fallbackToAuto === true,
        auto: { provider, model, builder, account, role: autoRole, kind, size, rung, hold, why, waitUntil, ...(pace ? { pace } : {}) } }];
    })) };
}
