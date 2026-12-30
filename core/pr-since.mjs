// What changed in a pull request since an earlier read of it, with a merge of the base taken out: the lines the author
// changed, not the ones that came in from the base. git is a function (args...) -> text, run inside the repository.
const DIFF = ["-c", "core.quotepath=off", "-c", "diff.noprefix=false", "-c", "diff.mnemonicprefix=false", "diff", "--no-color", "--no-ext-diff", "--no-textconv"];
const names = (git, ...range) => git(...DIFF, "--name-only", "--no-renames", "-z", ...range).split("\0").filter(Boolean);
// git's own count of changed lines per file: { file: lines }. A binary file counts as one.
const counts = (git, ...range) => new Map(git(...DIFF, "--numstat", "--no-renames", "-z", ...range).split("\0").filter(Boolean).map((l) => { const [a, d, f] = l.split("\t"); return [f, a === "-" ? 1 : Math.max(Number(a), Number(d))]; }));
export const changedLines = (git, ...range) => [...counts(git, ...range).values()].reduce((a, n) => a + n, 0);
// A word diff hides a change of spaces (an indent in YAML or Python). A file that has one is shown line by line as well.
export function wordDiff(git, ...range) {
  const at = range.indexOf("--"), refs = at < 0 ? range : range.slice(0, at), all = counts(git, ...range), words = counts(git, "-w", ...range);
  const spaces = [...all].filter(([f, n]) => words.get(f) !== n).map(([f]) => f);
  return git(...DIFF, "--word-diff=plain", ...range) + (spaces.length ? git(...DIFF, ...refs, "--", ...spaces) : "");
}

// The older head put on the base that the new head stands on, as a tree, and the files where the two clash. In a clash the
// older head's words are kept, so the way it was solved shows as a change to them, word by word; a clash solved with only
// one side shows nothing there, so clashed names the files to open. Throws when git cannot do it (before 2.38) or no
// longer has the older commit: the caller then reads everything again.
export function carriedTree(git, was, from) {
  const merge = (...more) => { try { return { text: git("merge-tree", "--write-tree", "--no-messages", ...more, was, from), clash: false }; } catch (e) { if (e.status !== 1) throw e; return { text: String(e.stdout ?? ""), clash: true }; } };
  const plain = merge("--name-only"), [tree, ...files] = plain.text.split("\n").map((l) => l.trim()).filter(Boolean);
  let out = tree;
  // An older git has no -X here: its tree then holds both sides with markers, which is longer to read and no less true.
  if (plain.clash) try { out = merge("-X", "ours").text.split("\n")[0].trim(); } catch {}
  if (!/^[0-9a-f]{40,64}$/.test(out ?? "")) throw new Error("the earlier commit could not be put on today's base");
  return { tree: out, clashed: plain.clash ? files : [] };
}
// from: where the new head leaves its base (git merge-base).
export function ownChange(git, was, head, from) {
  const { tree, clashed } = carriedTree(git, was, from), words = wordDiff(git, tree, head, "--");
  return { words, lines: changedLines(git, tree, head, "--"), files: names(git, tree, head, "--"), clashed };
}
// The other half: what the base brought into the files this pull request touches (and into the files that record
// decisions, also), and the names of everything else it changed.
export function baseChange(git, was, from, files, also = []) {
  const old = git("merge-base", was, from).trim();
  if (old === from) return { words: "", others: [] };
  const words = wordDiff(git, old, from, "--", ...new Set([...files, ...also])), shown = new Set([...words.matchAll(/^diff --git .* b\/(.+)$/gm)].map((m) => m[1].trim()));
  return { words, others: names(git, old, from, "--").filter((f) => !shown.has(f)) };
}
