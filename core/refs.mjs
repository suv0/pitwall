// Which repository a written PR or issue number belongs to. "Docs PR 12" is PR 12 of the docs repository, never PR 12 of
// the code repository, which may have merged long ago. A number whose repository can't be told gets repo null, and
// whoever waits on it keeps waiting. Pure functions.
//
// where = { code: "acme/app", names: { docs: "acme/docs", infra: "acme/infra" } }
//   code:  the repository a plain "PR 12" or "issue 12" means
//   names: the words people put before a number for the other repositories

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NUM = "(\\d{1,7})(?![\\d]|\\.\\d)";
const KIND = "(PRs?|pull requests?|issues?)";
const NOT_A_REF = "(?!\\s*(?:min|minutes?|hours?|days?|tests?|checks?|threads?|points?|files?|lines?|of)\\b)";
const kindOf = (w) => !w ? null : /^i/i.test(w) ? "issue" : "pr";

function repoNamed(owner, name, where) {
  const known = [where.code, ...Object.values(where.names ?? {})].filter(Boolean);
  if (owner) return known.find((r) => r.toLowerCase() === `${owner}/${name}`.toLowerCase()) ?? `${owner}/${name}`;
  return known.find((r) => r.split("/")[1].toLowerCase() === name.toLowerCase()) ?? null;
}

// A link to a PR or issue is read by its address, so the number in its text goes; its other words stay. Bold, code and
// bracket marks say nothing about a number, and an address on another host is no GitHub reference. Every pattern here
// has a length limit, so a very long text stays fast.
export function plain(text, where) {
  const names = Object.keys(where.names ?? {}).map(esc).join("|") || "(?!)";
  const said = new RegExp(`(?:\\b(?:${names})(?:\\s{1,5}|-))?(?:\\b${KIND}\\s{0,5}#?\\d+|\\b(?:${names})\\s{1,5}#?\\d+|(?:[\\w.-]{1,100}/)?[\\w.-]{0,100}#\\d+)`, "gi");
  return String(text ?? "").replace(/\*\*|`/g, "")
    .replace(/\[([^\]\[\n]{0,300})\]\(([^)(\s]{1,300})(?:\s{1,5}(?:"[^"\n]{0,200}"|'[^'\n]{0,200}'))?\)/g, (all, t, url) => /\/(?:pull|issues)\/\d+/.test(url) ? `${t.replace(said, "")}${/\w$/.test(t.replace(said, "")) ? " " : ""}${url}` : all)
    .replace(/https?:\/\/(?!(?:www\.)?github\.com\/)[^\s)\],;]+/gi, "(link)").replace(/[[\]]/g, "");
}

// Every reference in the text, in order: [{ repo, kind: "pr"|"issue"|null, n, at, end }].
function scan(text, where) {
  const names = Object.keys(where.names ?? {}).map(esc).join("|") || "(?!)", low = Object.fromEntries(Object.entries(where.names ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const slugs = Object.values(where.names ?? {}).map((r) => esc(r.split("/")[1])).join("|") || "(?!)";
  const re = new RegExp([
    `(?:https?://(?:www\\.)?github\\.com/)?(?<![\\w.-])(?:([\\w.-]{1,100})/)?([\\w.-]{1,100})/(pull|issues)/${NUM}(?:[/?#][^\\s),;]{0,300})?`,
    `(?<![\\w.-])(?:([\\w.-]{1,100})/)?([\\w-][\\w.-]{0,99})#${NUM}`,
    `(?:\\b(${names})(?:\\s{1,5}|-))?\\b${KIND}\\s{0,5}#?${NUM}`,
    `\\b(${names})\\s{1,5}#?${NUM}`,
  ].join("|"), "gi");
  const more = new RegExp(`\\s*(?:\\([^()]{0,200}\\)\\s*)?(?:,\\s*(?:and\\s+)?|and\\s+|&\\s*)#?${NUM}\\b${NOT_A_REF}`, "iy");
  const word = `\\b(?:${names}|${slugs})\\b`;
  const before = new RegExp(`${word}(?:['’]s?)?(?:\\s+(?:repo|repository|side|change|fix|update|answer|question|line)(?:['’]s)?)?(?:\\s+(?:in|on|at|of|is|from))?\\s*[:(]?\\s*(?:(?:the|its|open)\\s+)*$`, "i");
  const after = new RegExp(`^\\s*[(,]?\\s*(?:(?:in|of|on|from|at)\\s+)?(?:the\\s+)?(?:[\\w.-]+/)?${word}(?![\\s-]*(?:${KIND}\\s*)?#?\\d|[/#])`, "i");
  const elsewhere = /^\s*(?:\(\s*|[(,]?\s*(?:in|of|from|at|on)\s+(?:the\s+)?)(?:([\w.-]{1,100}\/[\w.-]{1,100})|([\w.-]{1,100})\s+(?:repo|repository))\b/i;
  const away = (rest) => { const x = elsewhere.exec(rest); return !!x && (x[1] ? x[1].toLowerCase() !== where.code?.toLowerCase() : !/^(?:this|same|code|our)$/i.test(x[2])); };
  const out = [];
  for (const m of text.matchAll(re)) {
    let repo, kind, n;
    if (m[4]) { repo = repoNamed(m[1], m[2], where); kind = m[3].toLowerCase() === "pull" ? "pr" : "issue"; n = m[4]; }
    else if (m[7]) { repo = repoNamed(m[5], m[6], where); kind = null; n = m[7]; }
    else if (m[10]) {
      kind = kindOf(m[9]); n = m[10];
      // "PR 12 in the docs repo", "docs: PR 12": another repository is meant or it is not, so nobody guesses.
      const near = before.test(text.slice(Math.max(out.at(-1)?.end ?? 0, m.index - 80), m.index)) || [after.test.bind(after), away].some((f) => f(text.slice(m.index + m[0].length, m.index + m[0].length + 200)));
      repo = m[8] ? low[m[8].toLowerCase()] : near ? null : where.code ?? null;
    } else { repo = low[m[11].toLowerCase()]; kind = null; n = m[12]; }
    let end = m.index + m[0].length;
    out.push({ repo, kind, n: Number(n), at: m.index, end });
    // "Docs PRs 12, 13 and 14": the later numbers are the same kind in the same repository.
    if (!m[4]) for (;;) { more.lastIndex = end; const x = more.exec(text); if (!x) break; out.push({ repo, kind, n: Number(x[1]), at: end + x[0].length - x[1].length, end: more.lastIndex }); end = more.lastIndex; }
  }
  return out;
}
const same = (r) => `${r.repo ?? "?"}#${r.n}`;
// The same number twice is one reference; the one that says PR or issue wins over one that doesn't.
function once(list, key = same) {
  const out = new Map();
  for (const r of list) { const k = key(r); if (!out.has(k) || !out.get(k).kind && r.kind) out.set(k, r); }
  return [...out.values()];
}
const bare = ({ repo, kind, n }) => ({ repo, kind, n });

export const refsIn = (text, where) => once(scan(plain(text, where), where)).map(bare);

const LEAD = /\b(?:blocked (?:by|on|until)|waits? (?:on|for)|waiting (?:on|for)|hold(?:ing)? until|keep(?:ing)? (?:it )?blocked until|depends on)\b/gi;
// The words between two joined ones: "PR 10 (the route), Docs PR 20", "PR 10's merge and PR 11", "PR 10; Docs PR 20".
const JOIN = /^(?:['’]s?(?: \w{1,20}){0,2})?\s*(?:\((?:[^()]|\([^()]*\))*\)\s*)?(?:,|;|&|\+|\/|\band\b|\bor\b)(?:\s*(?:and|or|also|on|for|by|until|the)\b)*\s*$/i;
const joined = (gap) => gap === "" || gap.length <= 400 && (JOIN.test(gap) || /^\s*(?:,\s*(?:and\s+)?|and\s+|&\s*)#?$/i.test(gap));

// What a text says it waits on: the first reference or @person after each "blocked on", "waits for" and so on, and the
// ones joined to it ("PR 10 and Docs PR 20"). A person comes back as { person }. only: count just these references.
export function blockersIn(text, where, { lead = LEAD, reach = 90, only = null } = {}) {
  const out = [];
  let list = false; // a line named blockers, so "- PR 2" right below it is one more
  for (const line of plain(text, where).split("\n")) {
    const refs = scan(line, where).filter((r) => !only || only(r));
    let done = 0, named = false;
    const take = (first) => { let last = refs[first]; out.push(bare(last));
      for (let i = first + 1; i < refs.length && refs[i].at - last.end <= 400; i++) if (joined(line.slice(last.end, refs[i].at))) { last = refs[i]; out.push(bare(last)); }
      done = last.end; named = true; };
    for (const m of line.matchAll(lead)) {
      if (m.index < done) continue;
      const from = m.index + m[0].length, first = refs.findIndex((r) => r.at >= from && r.at - from <= reach);
      const who = /@([A-Za-z0-9-]+)/.exec(line.slice(from, from + reach + 1));
      if (!only && who && (first < 0 || from + who.index < refs[first].at)) { out.push({ person: who[1] }); done = from + who.index + who[0].length; continue; }
      if (first < 0) continue;
      take(first);
    }
    const bullet = /^\s*(?:[-*+]|\d{1,2}[.)])\s+(?:x\s+)?(?:the\s+)?/i.exec(line);
    if (list && !named && bullet && refs[0]?.at === bullet[0].length) take(0);
    // A heading ("Blocked on:") may have an empty line under it; after "Blocked on PR 1" an empty line ends the list.
    const heading = /(?:blocked (?:by|on|until)|waits? (?:on|for)|depends on)\s*:?\s*$/i.test(line);
    list = heading ? "heading" : named && !bullet ? "line" : !line.trim() ? list === "heading" && list : (list || named) && bullet ? list || "line" : false;
  }
  return once(out, (r) => r.person ? "@" + r.person : same(r));
}
