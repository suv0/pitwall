// standing-rules.mjs: one place for Pitwall's standing rules (core/standing-rules.md). A prompt built with withRules()
// carries them once; change the file and every such prompt follows. withRules looks at the start of the prompt only, so
// an issue or a log that quotes the heading can't keep the rules out.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const RULES_FILE = join(dirname(fileURLToPath(import.meta.url)), "standing-rules.md");
export const RULES_HEAD = "How Pitwall works";
const SHORT = `# ${RULES_HEAD}\nNever stop because one way is blocked; never go round a permission refusal, an approval or a review.\nNever assume: match what you say against the current data at its source, else say "not checked: <what>". Never be led by the owner's words: if the data says something else, say so plainly, with the source.`;
export const rulesText = (file = RULES_FILE) => { try { return readFileSync(file, "utf8").trim(); } catch { return SHORT; } };
export const withRules = (prompt, file) => (String(prompt).trimStart().startsWith(`# ${RULES_HEAD}`) ? String(prompt) : `${rulesText(file)}\n\n${prompt}`);
