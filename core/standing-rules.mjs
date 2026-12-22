// standing-rules.mjs: the one place every job prompt takes Pitwall's standing rules from (core/standing-rules.md, or the
// file named by config.standingRules). Change the file and every prompt built through here follows.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const RULES_FILE = join(dirname(fileURLToPath(import.meta.url)), "standing-rules.md");
export const RULES_HEAD = "How Pitwall works";
export const rulesText = (file = RULES_FILE) => { try { return readFileSync(file, "utf8").trim(); } catch { return `# ${RULES_HEAD}\nNever stop because one way is blocked; never go round a permission refusal, an approval or a review.`; } };
export const withRules = (prompt, file) => (String(prompt).includes(RULES_HEAD) ? String(prompt) : `${rulesText(file)}\n\n${prompt}`);
