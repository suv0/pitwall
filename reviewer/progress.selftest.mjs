// node reviewer/progress.selftest.mjs
import assert from "node:assert/strict";
import { classify, tracker, providerFault } from "./progress.mjs";

let t = 0;
const tr = tracker({ now: () => t });
const J = (o) => JSON.stringify(o);
const tool = (id, cmd) => J({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: cmd } }] } });
const res = (id, body) => J({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: body }] } });

assert.equal(classify(J({ type: "tool_progress", heartbeat: true })).progress, false, "a heartbeat is not progress");
assert.equal(classify(J({ type: "system", subtype: "thinking_tokens" })).progress, false, "a thinking counter is not progress");
assert.equal(classify("plain text line").progress, true, "plain provider output is progress");

t = 1000; assert.equal(tr.feedLine(tool("a", "npm test")), true);
t = 2000; assert.equal(tr.feedLine(res("a", "1 passed")), true);
t = 3000; tr.feedLine(tool("b", "tail log")); tr.feedLine(res("b", "same"));
t = 4000; assert.equal(tr.feedLine(tool("c", "tail log")), true, "a second identical call still counts");
assert.equal(tr.feedLine(res("c", "same")), false, "the same command with the same output is a poll that learned nothing");
t = 5000; assert.equal(tr.feedLine(tool("d", "tail log")), false, "a third identical call is a loop");
assert.equal(tr.feedLine(res("d", "new line")), true, "new output from the same command is progress");
t = 9000; for (let i = 0; i < 50; i++) tr.feedLine(J({ type: "tool_progress", heartbeat: true }));
assert.equal(tr.idleMs(), 4000, "heartbeats do not reset the idle clock");
assert.equal(tr.feed("{\"type\":\"result\",\"subtype\":\"success\"}\n"), true, "the result line is progress");

assert.equal(providerFault(J({ type: "result", is_error: true, result: "API Error: 529 Overloaded" })), "API Error: 529");
assert.equal(providerFault(res("x", "connect ECONNRESET from a test")), null, "tool output is never a provider fault");
console.log("progress selftest: ok");
