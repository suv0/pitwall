export const PARTS = ["reviews", "builder"];
export const MODES = ["auto", "selective"];
export const MAX_PICKS = 50;
export const KEEP_DONE = 20;

const SEG = "[A-Za-z0-9][\\w.-]{0,99}";
const REVIEW_KEY = new RegExp(`^${SEG}/${SEG}#[1-9]\\d{0,8}$`);
const BUILD_KEY = /^[1-9]\d{0,8}$/;

export function pickKey(part, value, defaultRepo = null) {
  const v = String(value ?? "").trim();
  if (part === "builder") return BUILD_KEY.test(v) ? v : null;
  if (part !== "reviews") return null;
  const target = new RegExp(`^(${SEG}/${SEG})#([1-9]\\d{0,8})(?:@[a-f0-9]{40})?$`).exec(v);
  if (target) return `${target[1]}#${target[2]}`;
  if (BUILD_KEY.test(v) && defaultRepo && new RegExp(`^${SEG}/${SEG}$`).test(defaultRepo)) return `${defaultRepo}#${v}`;
  return null;
}

export const validKey = (part, key) => (part === "builder" ? BUILD_KEY : REVIEW_KEY).test(String(key ?? ""));
export const numberOf = (key) => Number(String(key).split("#").pop());

function slot(control, part) {
  if (!PARTS.includes(part)) throw new Error(`The part is ${PARTS.join(" or ")}.`);
  control.modes ??= {};
  const s = control.modes[part];
  const clean = s && typeof s === "object" ? s : {};
  const mode = MODES.includes(clean.mode) ? clean.mode : "auto";
  const picks = (Array.isArray(clean.picks) ? clean.picks : []).filter((p) => p && validKey(part, p.key));
  control.modes[part] = { mode, since: clean.since ?? null, picks };
  return control.modes[part];
}

export function modeOf(control, part) {
  const s = control?.modes?.[part];
  return s && MODES.includes(s.mode) ? s.mode : "auto";
}

export const isSelective = (control, part) => modeOf(control, part) === "selective";

export function picksOf(control, part) {
  const s = control?.modes?.[part];
  return (Array.isArray(s?.picks) ? s.picks : []).filter((p) => p && validKey(part, p.key));
}

export const openPicks = (control, part) => picksOf(control, part).filter((p) => !p.doneAt);

export function isPicked(control, part, key) {
  const k = String(key);
  return openPicks(control, part).some((p) => p.key === k);
}

export function mayStart(control, part, keys) {
  if (!isSelective(control, part)) return true;
  const open = new Set(openPicks(control, part).map((p) => p.key));
  return [].concat(keys).filter((k) => k != null).some((k) => open.has(String(k)));
}

export function setMode(control, part, mode, { seed = [], now = new Date().toISOString() } = {}) {
  if (!MODES.includes(mode)) throw new Error(`The mode is ${MODES.join(" or ")}.`);
  const s = slot(control, part);
  if (s.mode === mode) return { changed: false, added: 0 };
  s.mode = mode;
  s.since = now;
  let added = 0;
  if (mode === "selective") {
    s.picks = s.picks.filter((p) => p.doneAt).slice(-KEEP_DONE);
    for (const key of seed) if (validKey(part, key) && !s.picks.some((p) => p.key === String(key) && !p.doneAt)) { s.picks.push({ key: String(key), at: now }); added++; }
    s.picks = s.picks.slice(-MAX_PICKS);
  }
  return { changed: true, added };
}

export function addPick(control, part, key, now = new Date().toISOString()) {
  if (!validKey(part, key)) throw new Error("That is not a pull request or issue this part can pick.");
  const s = slot(control, part);
  const k = String(key);
  if (s.picks.some((p) => p.key === k && !p.doneAt)) return false;
  if (s.picks.filter((p) => !p.doneAt).length >= MAX_PICKS) throw new Error(`At most ${MAX_PICKS} picks at once. Remove some first.`);
  s.picks = s.picks.filter((p) => p.key !== k);
  s.picks.push({ key: k, at: now });
  return true;
}

export function removePick(control, part, key) {
  const s = slot(control, part);
  const before = s.picks.length;
  s.picks = s.picks.filter((p) => p.key !== String(key));
  return s.picks.length !== before;
}

export function clearPicks(control, part, which = "done") {
  if (!["done", "all"].includes(which)) throw new Error("Clear takes done or all.");
  const s = slot(control, part);
  const before = s.picks.length;
  s.picks = which === "all" ? [] : s.picks.filter((p) => !p.doneAt);
  return before - s.picks.length;
}

export function markDone(control, part, key, why, now = new Date().toISOString()) {
  const s = slot(control, part);
  const p = s.picks.find((x) => x.key === String(key) && !x.doneAt);
  if (!p) return false;
  p.doneAt = now;
  p.doneWhy = String(why ?? "done").slice(0, 200);
  const done = s.picks.filter((x) => x.doneAt);
  if (done.length > KEEP_DONE) {
    const drop = new Set(done.slice(0, done.length - KEEP_DONE));
    s.picks = s.picks.filter((x) => !drop.has(x));
  }
  return true;
}

const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

// also (optional): what the brain lets start beside the picks, { title, line, items: [{ ref, title, url, state, why }] }.
export function modeView(control, part, describe = () => ({}), also = null) {
  if (!PARTS.includes(part)) return null;
  const mode = modeOf(control, part);
  const picks = picksOf(control, part).map((p) => {
    const d = p.doneAt ? {} : describe(p) ?? {};
    const state = p.doneAt ? "done" : ["running", "next", "held"].includes(d.state) ? d.state : "next";
    return { key: p.key, n: numberOf(p.key), repo: part === "reviews" ? p.key.split("#")[0] : undefined, title: d.title ?? "", url: d.url ?? undefined, kind: ["pr", "issue"].includes(d.kind) ? d.kind : undefined,
      state, ...(d.label && !p.doneAt ? { label: String(d.label) } : {}), why: p.doneAt ? p.doneWhy ?? "Done." : d.why ?? "", at: p.at, doneAt: p.doneAt ?? null };
  });
  const order = { running: 0, next: 1, held: 2, done: 3 };
  picks.sort((a, b) => order[a.state] - order[b.state] || (a.state === "done" ? Date.parse(b.doneAt) - Date.parse(a.doneAt) : Date.parse(a.at) - Date.parse(b.at)));
  const count = (s) => picks.filter((p) => p.state === s).length;
  const running = count("running"), next = count("next"), held = count("held"), done = count("done");
  const left = running + next + held;
  let line;
  const lead = part === "reviews" ? "Pitwall reviews only what you start here. Nothing starts by itself." : "New builds start only from your picks. Your open PRs still get fixes and merges.";
  if (mode === "auto") line = "Auto: starts work on its own whenever there is room.";
  else if (!left && !done) line = part === "reviews" ? lead : `${lead} There is nothing picked yet: pick items below.`;
  else if (!running && !next && held) line = `${lead} ${plural(held, "pick")} can't start (see why on each).`;
  else if (!left) line = part === "reviews" ? lead : `${lead} Your ${plural(done, "pick")} ${done === 1 ? "is" : "are"} done. Pick more, or switch to Auto.`;
  else line = `${lead} ${left} of ${left + done} ${left + done === 1 ? "pick is" : "picks are"} still open${held ? `, ${held} can't start` : ""}.`;
  if (mode === "selective" && also?.line) line += ` ${also.line}`;
  return { mode, since: control?.modes?.[part]?.since ?? null, picks, left, running, next, held, done, finished: mode === "selective" && !running && !next, line,
    ...(mode === "selective" && also?.items?.length ? { also: { title: also.title ?? "", line: also.line ?? "", items: also.items } } : {}) };
}
