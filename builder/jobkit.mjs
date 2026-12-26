// Small pure helpers of the issue builder: how an unsuccessful end is
// classified, the retry back-off, how the prompt is put together (stable parts first, for prompt-cache hits)
// and the context receipt. No side effects, so a scratch test can import it. Jobs never resume a Claude
// session (runner.mjs has no --resume/--continue), so every retry already starts fresh.
import { rulesText } from "../core/standing-rules.mjs";

export const BACKOFF_MIN = [15, 30, 60];
export const MAX_RETRYABLE_IN_ROW = 4; // then the end counts as final (burns a try), so nothing loops forever
export const backoffMin = (n) => BACKOFF_MIN[Math.min(Math.max(n, 1), BACKOFF_MIN.length) - 1];

const SUCCESS = new Set(["pr", "answered", "skipped", "fixed", "nothing to do", "nothing-to-do", "merged", "committed"]);

// A provider with checkedBy commits only. Git reads these through the job's own environment: every push URL (any remote,
// any URL typed on the command line) is rewritten to a helper that does not exist, so the push fails; fetch is unchanged.
// It adds to any GIT_CONFIG_COUNT entries already set. This guards against a mistake, not against a job that clears its env.
export const NO_PUSH_HELPER = "pitwall-push-refused-checked-by-another-provider";
// Takes a refusal back out of an environment that inherited one (the last entry, as noPushEnv adds it).
export function withoutNoPush(env = {}) {
  const out = { ...env }, n = Number(out.GIT_CONFIG_COUNT) || 0;
  if (n && out[`GIT_CONFIG_KEY_${n - 1}`] === `url.${NO_PUSH_HELPER}::.pushInsteadOf`) { delete out[`GIT_CONFIG_KEY_${n - 1}`]; delete out[`GIT_CONFIG_VALUE_${n - 1}`]; if (n === 1) delete out.GIT_CONFIG_COUNT; else out.GIT_CONFIG_COUNT = String(n - 1); }
  delete out.PITWALL_NO_PUSH;
  return out;
}
export function noPushEnv(env = {}) {
  const n = Number(env.GIT_CONFIG_COUNT) || 0;
  return { GIT_CONFIG_COUNT: String(n + 1), [`GIT_CONFIG_KEY_${n}`]: `url.${NO_PUSH_HELPER}::.pushInsteadOf`, [`GIT_CONFIG_VALUE_${n}`]: "", PITWALL_NO_PUSH: "1" };
}
const INFRA = [
  [/Cannot connect to the Docker daemon|docker daemon is not running|error during connect:[^\n]*docker|dockerDesktop/i, "stack or Docker down"],
  [/overloaded_error|usage_limit_reached|rate_limit_error|"status":\s*529|API Error: (?:5\d\d|Connection)/i, "Claude usage or API limit"],
  [/ETIMEDOUT|ECONNRESET|EAI_AGAIN|ENOTFOUND|socket hang up|Could not resolve host|getaddrinfo|HTTP 50[234]|TLS handshake timeout|i\/o timeout|gh: .*timed out/i, "network or GitHub timeout"],
];
const infraReason = (text) => { for (const [re, why] of INFRA) if (re.test(text ?? "")) return why; return null; };

// null for a successful end. Otherwise { cls: "retryable" | "final", reason }.
//   retryable: a usage or API limit, the stack or Docker down, a network or GitHub timeout, a runner that died
//              silently (no result.json and no clean finish), a time cap on a job whose draft PR is pushed.
//   final:     the job reported failed for a code reason, "held", an alert (needs a person), a time cap with
//              nothing pushed, a clean exit that never wrote result.json.
export function classifyEnd({ result, tail = "", code, kind, hadPr, stopped = false }) {
  const outcome = result?.outcome;
  if (stopped && !outcome) return { cls: "final", reason: "stopped from the panel" };
  // A job that could not run a check because a tool was down says so in `retry` (e.g. "design tool not reachable:
  // <step>"). Any non-empty `retry` makes the end retryable, whatever the outcome.
  if (typeof result?.retry === "string" && result.retry.trim()) return { cls: "retryable", reason: result.retry.trim().replace(/\s+/g, " ").slice(0, 200) };
  if (SUCCESS.has(outcome)) return null;
  const recent = tail.slice(-6000);
  if (!outcome) { // no result.json (tick.mjs may have added only pr and note after finding a left draft)
    if (/usage_limit_reached/.test(tail)) return { cls: "retryable", reason: "Claude usage limit" };
    if (code === "timeout") return hadPr && kind === "build"
      ? { cls: "retryable", reason: "time cap, draft pushed" } : { cls: "final", reason: "time cap, nothing pushed" };
    const infra = infraReason(recent);
    if (infra) return { cls: "retryable", reason: infra };
    const cleanExit = /"type":"runner_exit","code":0/.test(tail) && /"type":"result"/.test(tail) && !/"is_error":true/.test(tail);
    if (cleanExit) return { cls: "final", reason: "ended its turn without writing result.json" };
    return { cls: "retryable", reason: /"is_error":true/.test(tail) ? "Claude error before a result" : "runner died silently" };
  }
  if (outcome === "held" || result.alert) return { cls: "final", reason: "needs a person" };
  const infra = infraReason(`${result.note ?? ""}`);
  if (infra) return { cls: "retryable", reason: infra };
  return { cls: "final", reason: "job reported failed" };
}

// Stable parts first (they are byte-identical across jobs, so Claude's prompt cache hits), the per-job section last.
export function assemblePrompt({ common, prompt, rules, lessons, header }) {
  // The standing rules (core/standing-rules.md) lead every builder job: the same bytes each time, so the prompt cache still hits.
  const stable = [rulesText(), common, prompt, rules, lessons].map((s) => String(s ?? "").trimEnd()).filter(Boolean).join("\n\n");
  const jobSection = `## This job\n\n${String(header ?? "").trimEnd()}\n`;
  return { text: `${stable}\n\n${jobSection}`, order: ["common", "kind", "rules", "lessons", "header"] };
}

export function buildReceipt({ common, prompt, rules, lessons, header, text, job, model, account, slot, head, runDir }) {
  const slugs = [...String(lessons ?? "").matchAll(/^- ([a-z0-9-]+): /gm)].map((m) => m[1]);
  return {
    at: new Date().toISOString(), kind: job.kind, target: job.target, model, account: account || null, slot, head: head ?? null, runDir,
    order: ["common", "kind", "rules", "lessons", "header"],
    parts: { common: String(common ?? "").length, kind: String(prompt ?? "").length, rules: String(rules ?? "").length, lessons: String(lessons ?? "").length, header: String(header ?? "").length },
    totalChars: String(text ?? "").length, lessons: slugs,
  };
}
