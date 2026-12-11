// Local executable contract shared by routing and the runner. Never read panel settings here.
export const OTHER_DEFAULTS = {
  enabled: false, tool: "codex", command: [], kinds: ["build", "fix", "finish"], sizes: ["words", "light"],
  when: "claudeLow", input: "stdin", timeoutSeconds: 5400, caps: { fiveHour: 90, week: 95 },
};

export function otherConfig(raw = {}) {
  return { ...OTHER_DEFAULTS, ...raw, caps: { ...OTHER_DEFAULTS.caps, ...raw.caps } };
}

export function otherMatches(raw, { kind, size }) {
  const c = otherConfig(raw);
  return c.enabled === true && typeof c.tool === "string" && /^[\w.-]+$/.test(c.tool)
    && ["build", "fix", "finish"].includes(kind) && Array.isArray(c.kinds) && c.kinds.includes(kind)
    && typeof size === "string" && size !== "*" && Array.isArray(c.sizes) && c.sizes.includes(size)
    && ["always", "claudeLow"].includes(c.when) && ["stdin", "file"].includes(c.input)
    && Number.isFinite(c.timeoutSeconds) && c.timeoutSeconds >= 1 && c.timeoutSeconds <= 36000
    && [c.caps.fiveHour, c.caps.week].every((x) => Number.isFinite(x) && x > 0 && x <= 100)
    && Array.isArray(c.command) && c.command.length > 0 && c.command.every((x) => typeof x === "string" && !x.includes("\0"))
    && !!c.command[0].trim() && !/[{}]/.test(c.command[0]) && !/\.(cmd|bat)$/i.test(c.command[0])
    && (c.input !== "file" || c.command.includes("{promptFile}"));
}

export function otherHasRoom(raw, usage, now, staleMinutes) {
  const c = otherConfig(raw), a = usage?.tools?.[c.tool] ?? usage?.[c.tool];
  if (a == null) return true; // an optional meter, not an invented allowance
  const at = Date.parse(a.at ?? usage.at);
  if (!Number.isFinite(at) || now - at > staleMinutes * 60_000 || a.error) return false;
  let readable = false;
  for (const [field, reset, cap] of [["fiveHour", "fiveResets", c.caps.fiveHour], ["week", "weekResets", c.caps.week]]) {
    if (a[field] == null) continue;
    if (!Number.isFinite(a[field]) || a[field] < 0 || a[field] > 1) return false;
    readable = true;
    if (!(a[reset] && a[reset] <= now) && a[field] >= cap / 100) return false;
  }
  return readable;
}

export function otherInvocation(raw, job, { promptFile, runDir, cwd }) {
  if (!otherMatches(raw, job)) throw new Error("other builder is disabled or its kind, size or local command is invalid");
  const c = otherConfig(raw), values = { promptFile, runDir, cwd, kind: job.kind, size: job.size };
  const [file, ...args] = c.command.map((a) => Object.hasOwn(values, a.slice(1, -1)) && /^\{\w+\}$/.test(a) ? String(values[a.slice(1, -1)]) : a);
  return { file, args, stdin: c.input === "stdin", timeoutMs: c.timeoutSeconds * 1000 };
}

export const OTHER_PROMPT = "You are the other builder. Claude Code's named tools (Bash, Read, Write, Edit, Glob, Grep), its subagents, skills and configured MCP tools are not automatically available here. Use your own CLI and file tools; if a required tool is unavailable, write retry in result.json as instructed. Follow the same job, safety rules and result.json contract.";

// Unknown or ambiguous labels must never silently become a light job.
export function sizeFromLabels(labels, mapping) {
  const sizes = [...new Set((labels ?? []).map((l) => mapping?.[typeof l === "string" ? l : l.name]).filter((s) => typeof s === "string" && s && s !== "*"))];
  return sizes.length === 1 ? sizes[0] : undefined;
}
