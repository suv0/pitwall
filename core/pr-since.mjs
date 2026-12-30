// What changed in a pull request since an earlier read of it, with a merge of the base taken out: the lines the author
// changed, not the ones that came in from the base. git is a function (args...) -> text, run inside the repository.
const DIFF = ["-c", "core.quotepath=off", "-c", "diff.noprefix=false", "-c", "diff.mnemonicprefix=false", "diff", "--no-color", "--no-ext-diff", "--no-textconv"];
const names = (git, ...range) => git(...DIFF, "--name-only", "--no-renames", "-z", ...range).split("\0").filter(Boolean);
const marked = /\[-|\{\+/;
// In a word diff only a marked line changed: an unchanged list item starts with "-" too. The plain part (see wordDiff) counts its + and - lines.
export function changedLines(text) {
  let n = 0;
  for (const part of String(text ?? "").split(/^(?=diff --git )/m)) {
    const lines = part.split("\n"), words = lines.filter((l) => marked.test(l)).length;
    n += words || lines.filter((l) => /^[+-](?!\+\+ |-- )/.test(l)).length;
  }
  return n;
}
// A word diff shows nothing for a change of spaces alone (an indent in YAML or Python), so such a file is shown line by line.
export function wordDiff(git, ...range) {
  const at = range.indexOf("--"), refs = at < 0 ? range : range.slice(0, at);
  return git(...DIFF, "--word-diff=plain", ...range).split(/^(?=diff --git )/m).map((part) => {
    const file = part.match(/^diff --git .* b\/(.+)$/m)?.[1]?.trim();
    return !file || marked.test(part) || /^Binary files |^GIT binary/m.test(part) || !/^@@/m.test(part) ? part : git(...DIFF, ...refs, "--", file);
  }).join("");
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
  return { words, lines: changedLines(words), files: names(git, tree, head, "--"), clashed };
}
// The other half: what the base brought into the files this pull request touches (and into the files that record
// decisions, also), and the names of everything else it changed.
export function baseChange(git, was, from, files, also = []) {
  const old = git("merge-base", was, from).trim();
  if (old === from) return { words: "", others: [] };
  const words = wordDiff(git, old, from, "--", ...new Set([...files, ...also])), shown = new Set([...words.matchAll(/^diff --git .* b\/(.+)$/gm)].map((m) => m[1].trim()));
  return { words, others: names(git, old, from, "--").filter((f) => !shown.has(f)) };
}
