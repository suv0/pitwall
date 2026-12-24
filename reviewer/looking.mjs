// The "looking" mark: when a review starts, GitHub's eyes reaction goes on the PR, so its author knows someone is on it.
// It runs beside the review and never holds it up: a failure is only a line in the log. GitHub keeps one eyes reaction
// per account on a PR, so a retry or a re-review adds nothing new. It stays on the PR after the review.
//   node reviewer/looking.mjs <owner/name> <PR number> <author login>
import { execFile } from "node:child_process";
import { pathToFileURL } from "node:url";

const same = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();
export const reactionArgs = (repo, number) => ["api", "--method", "POST", `repos/${repo}/issues/${number}/reactions`, "-f", "content=eyes", "--silent"];
const gh = (args) => new Promise((ok, no) => execFile("gh", args, { encoding: "utf8", timeout: 30_000, windowsHide: true }, (e, out) => (e ? no(e) : ok(String(out ?? "").trim()))));

// Answers "added", "own PR", "unknown author" or "failed: ...", and never throws.
export async function looking({ repo, number, author, me = null }, { run = gh } = {}) {
  try {
    if (!author) return "unknown author";
    const login = me ?? await run(["api", "user", "--jq", ".login"]);
    if (!login) return "failed: no GitHub login";
    if (same(author, login)) return "own PR";
    await run(reactionArgs(repo, number));
    return "added";
  } catch (e) { return `failed: ${String(e?.message ?? e).split(/\r?\n/)[0].slice(0, 200)}`; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [repo, number, author] = process.argv.slice(2);
  await looking({ repo, number, author });
}
