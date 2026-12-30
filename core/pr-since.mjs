// What changed in a pull request since an earlier read of it, with a merge of the base taken out: the lines the author
// changed, not the ones that came in from the base. git is a function (args...) -> text, run inside the repository.
const DIFF = ["-c", "core.quotepath=off", "-c", "diff.noprefix=false", "-c", "diff.mnemonicprefix=false", "diff", "--no-color", "--no-ext-diff", "--no-textconv"];
export const changedLines = (wordDiff) => String(wordDiff ?? "").split("\n").filter((l) => /\[-|\{\+|^[+-](?![+-])/.test(l)).length;
export const changedFiles = (diff) => [...String(diff ?? "").matchAll(/^diff --git .* b\/(.+)$/gm)].map((m) => m[1].trim());

// The older head put on the base that the new head stands on, as a tree. Where the two clash the older head's words are
// kept, so the way the clash was solved shows as a change to them, word by word. Throws when git cannot do it (before
// 2.38) or no longer has the older commit: the caller then reads everything again.
export function carriedTree(git, was, from) {
  const merge = (...more) => { try { return git("merge-tree", "--write-tree", "--no-messages", ...more, was, from); } catch (e) { if (e.status !== 1) throw e; return String(e.stdout ?? ""); } };
  let text;
  // An older git has no -X here: its tree then holds both sides with markers, which is longer to read and no less true.
  try { text = merge("-X", "ours"); } catch { text = merge(); }
  const tree = text.split("\n")[0].trim();
  if (!/^[0-9a-f]{40,64}$/.test(tree)) throw new Error("the earlier commit could not be put on today's base");
  return tree;
}
// from: where the new head leaves its base (git merge-base).
export function ownChange(git, was, head, from) {
  const words = git(...DIFF, "--word-diff=plain", carriedTree(git, was, from), head, "--");
  return { words, lines: changedLines(words), files: changedFiles(words) };
}
// The other half: what the base brought into the files this pull request touches.
export function baseChange(git, was, from, files) {
  const old = git("merge-base", was, from).trim();
  if (old === from || !files.length) return "";
  return git(...DIFF, "--word-diff=plain", old, from, "--", ...files);
}
