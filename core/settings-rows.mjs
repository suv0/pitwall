// Settings rows: the checks the panel server and the starter brains share (contract: docs/state-schema.md, Settings).
// No row accepts a command, a path, a login folder or a token: such a value stays in the local config file and is only
// named here, in `needs`, when a switch cannot work without it.
export const REPO_RE = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][\w.-]{0,99}(?<!\.)$/;
const TEXT_OK = { url: /^https?:\/\/[^\s"'<>`]{1,400}$/, phrase: /^[^\r\n"<>`]{1,80}$/, repo: REPO_RE };
const TEXT_SAYS = { url: "a web address starting with http:// or https://", phrase: "one line of up to 80 characters", repo: "a repository written as owner/name, or none" };

// The value a row accepts from the text the page sent, or an Error that says what it takes.
export function checkValue(row, raw, { whole = true } = {}) {
  const k = row.key, text = String(raw ?? "");
  if (row.type === "bool") { if (!/^(true|false)$/.test(text)) throw Error(`${k} is On or Off`); return text === "true"; }
  if (row.type === "choice") { if (!row.choices.includes(text)) throw Error(`${k} is one of ${row.choices.join(", ")}`); return text; }
  if (row.type === "text") {
    const v = text === "none" ? "" : text, kind = TEXT_OK[row.textKind] ? row.textKind : "phrase";
    if (v && !TEXT_OK[kind].test(v)) throw Error(`${k} is ${TEXT_SAYS[kind]}`);
    return v;
  }
  const v = Number(text);
  if (!text.trim() || !(whole ? Number.isInteger(v) : Number.isFinite(v)) || v < row.min || v > row.max) throw Error(`${k} is a ${whole ? "whole " : ""}number from ${row.min} to ${row.max}`);
  return v;
}
export const needsOf = (row, cfg) => (typeof row.needs === "function" ? row.needs(cfg) : row.needs) || null;
// While something is missing only Off is accepted.
export function checkNeeds(row, value, cfg) {
  const n = needsOf(row, cfg);
  if (n && value !== false) throw Error(`${row.label} needs ${n}`);
}
// A row as the page gets it: no functions, and `needs` only while something is missing.
export function publicRow({ needs, read, ...row }, cfg) {
  const n = needsOf({ needs }, cfg);
  return n ? { ...row, needs: n } : row;
}
