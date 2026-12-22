// Shared by the server and the starter builder, which both shorten log lines for the Activity page.
// An activity line is cut to n characters, but the marker that says what happens next ("[retryable: reason, retry in
// 15 min]", "[final: needs a person]") is kept at the end, shortened, so the page can still tell a retry from a failure.
export function cutLine(text, n = 260) {
  const t = String(text ?? "");
  if (t.length <= n) return t;
  const m = /\s*\[(retryable|final)(?::\s*([^\]]*))?\]/.exec(t);
  if (!m || m.index < n - 40) return t.slice(0, n);
  const why = (m[2] ?? "").trim(), tail = /,\s*(no try used.*|retry in .*)$/i.exec(why)?.[1] ?? "";
  const head = why.replace(/,\s*(no try used.*|retry in .*)$/i, "").slice(0, 120);
  const marker = ` [${m[1]}${why ? `: ${head}${head.length < why.length - tail.length - 2 ? " ..." : ""}${tail ? ", " + tail : ""}` : ""}]`;
  return t.slice(0, Math.max(40, n - marker.length - 4)) + " ..." + marker;
}
