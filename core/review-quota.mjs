// Only trust structured provider errors, never the text of prompts or tool output.
export function providerReset(log, now = Date.now()) {
  let rejected, refusal;
  for (const line of log.split('\n')) {
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (!msg || typeof msg !== 'object') continue;
    if (msg.type === 'rate_limit_event') {
      const info = msg.rate_limit_info;
      rejected = info?.status === 'rejected' ? info : null;
      continue;
    }
    if (msg.type === 'result' && msg.is_error === false) {
      refusal = rejected = null;
      continue;
    }
    const err = msg.error && typeof msg.error === 'object' ? msg.error : msg;
    if (![msg.api_error, err.api_error, err.code, err.type, err.error].some(
      c => c === 'usage_limit_reached' || c === 'rate_limit_error' || c === 'overloaded_error')) continue;
    if (/hit your Fable limit/i.test(msg.result ?? '')) return null;
    const raw = err.resets_at ?? err.resetsAt ?? msg.resetsAt ?? rejected?.resetsAt;
    const n = Number(raw);
    const reset = n < 1e10 ? n * 1000 : n;
    const until = reset > now && reset <= now + 32 * 86400000 ? reset + 60000 : now + 300000;
    refusal = Math.max(refusal ?? 0, until);
  }
  return refusal ?? null;
}
