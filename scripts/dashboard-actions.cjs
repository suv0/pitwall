// Run with Playwright and Chromium installed: node scripts/dashboard-actions.cjs
// No live server. All network requests terminate in this harness.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { chromium } = require(process.env.PITWALL_PLAYWRIGHT || "playwright");

async function check(browser, width) {
  const demo = await import("../server/demo.mjs");
  const { makePanelSettings } = await import("../server/panel-settings.mjs");
  const base = demo.state(), state = { ...base, rules: makePanelSettings({ cfg: demo.panelConfig() }).rules(base.rules), ui: demo.UI, demo: true, stale: false };
  const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: "block" });
  page.setDefaultTimeout(4000);
  const errors = [], posts = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(() => { window.EventSource = class {}; });
  let reply = () => ({ json: { ok: true } });
  await page.route("**/*", async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (req.method() === "POST") {
      const data = req.postDataJSON();
      posts.push(data);
      return route.fulfill(await reply(data));
    }
    if (path === "/") return route.fulfill({ contentType: "text/html", body: readFileSync("server/index.html") });
    if (path === "/api/state") return route.fulfill({ json: state });
    return route.fulfill({ status: 404 });
  });
  await page.goto("http://127.0.0.1:47810/#reviews");
  await page.waitForFunction(() => !!S);
  await page.evaluate(() => {
    window.prBefore = S.prFollowUp; window.myBefore = [S.myPrs, S.control.prs]; delete S.myPrs; delete S.control.prs; // an older brain: the older list
    S.prFollowUp = {available:true, rows:[{n:8,repo:"example/project",title:"Menu",state:"unknown",
      url:"https://github.com/example/project/pull/8", unknowns:["Branch protections not verified"],
      nextAction:"Working on feedback now. <img src=x>"}]};
    location.hash = "#builder/prs";
    render();
  });
  // A PR that waits on someone else is folded, and its blockers are in its Details: open both, then read the row.
  await page.evaluate(() => document.querySelectorAll("#followRows details").forEach((d) => { d.open = true; }));
  const row = page.locator("#followRows .item").first();
  await row.waitFor();
  assert.match(await row.innerText(), /Working on feedback/);
  assert.match(await row.innerText(), /Branch protections/);
  assert.equal(await row.locator("img").count(),0);
  assert.ok(await row.evaluate(el=>el.scrollWidth <= el.clientWidth+1));
  assert.equal(await page.evaluate(() => route().p), "prs", "the old address opens My PRs");
  assert.equal(await page.evaluate(() => $("prsCtl").closest(".card").hidden), true, "no switch for a brain that reports none");
  // My PRs: one status and one thing it waits for per PR, the switch, and one block per part on the Overview.
  await page.evaluate(() => { [S.myPrs, S.control.prs] = window.myBefore; S.myPrs = { ...S.myPrs, rows: S.myPrs.rows.map((r) => r.n === 1201 ? { ...r, title: "Search <img src=x>" } : r) }; render(); });
  await page.selectOption("#myPrMobileFilter", "working");
  assert.equal(await page.locator("#followRows .item").count(),1,"fix and pre-check share one PR row");
  assert.match(await page.locator("#followRows").innerText(),/Verification phase progress/);
  await page.selectOption("#myPrMobileFilter", "you");
  const mine = await page.locator("#p-prs").innerText();
  assert.match(mine, /PR 1179[^]*waiting for Docs PR 88 to merge\. There: [^\n]*your answer to 2 questions\. \(for 25 hours\)/);
  assert.equal(await page.locator("#followRows img").count(), 0);
  assert.equal(await page.locator('#p-prs [data-do="pause:prs"]').count(), 1);
  for (const st of ["paused", "stopped", "on"]) { await page.evaluate((s) => { S.control = { ...S.control, prs: { state: s } }; render(); }, st); assert.match(await page.locator("#prsState").innerText(), new RegExp(st, "i")); }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scroll on My PRs");
  await page.evaluate(() => { location.hash = "#overview"; render(); });
  assert.deepEqual((await page.locator("#three .lane-strip > a").allInnerTexts()).slice(0,3), ["Reviews", "Builder", "My PRs"]);
  assert.doesNotMatch(await page.locator("#three").innerText(), /NaN|undefined/);
  // Running progress belongs above decisions on a phone, and a paused test
  // copy must not imply that independent review/build/PR switches are off.
  const work = await page.evaluate(() => {
    const before = [S.control, S.watcher.prs];
    S.control = { ...S.control, base: { state:"paused" }, reviews: { state:"on" }, builder: { state:"on" }, prs: { state:"on" } };
    S.watcher.prs = S.watcher.prs.map(p => p.status === "active" ? { ...p, progress:{ elapsedSec:120, typicalMin:8, samples:10, completed:2, total:10, lastStep:"Checking authorization" } } : p);
    render();
    const card = document.querySelector("#overviewRunning"), meter = document.querySelector("#running [role=progressbar]"), note = document.querySelector("#overviewBaseNote");
    const result = { top:card.getBoundingClientRect().top, bottom:meter?.getBoundingClientRect().bottom, meter:meter?.getAttribute("aria-valuenow"),
      note:note.textContent, action:document.querySelector("#bResumeAll").dataset.do, folded:!document.querySelector("#overviewControls").open };
    [S.control, S.watcher.prs]=before; render(); return result;
  });
  assert.ok(work.top < 200 && work.bottom < 900, "measured progress fits in the initial viewport: "+JSON.stringify(work));
  assert.equal(work.meter, "20");
  assert.match(work.note,/Test copy paused.*Reviews remain enabled.*separate switches/);
  assert.equal(work.action,"resume:base");
  assert.equal(work.folded,width<=600);
  // Notion in step: the values are shown as text, each button sends its own verb, and Undo asks first.
  await page.evaluate(() => {
    const id = "0".repeat(32), row = { id, title: "Save a search <img src=x>", ref: "REQ-7", url: "https://www.notion.so/example/" + id };
    const some = (...list) => ({ n: list.length, list });
    S.notionSync = { on: true, write: true, ask: true, stopped: null, at: new Date().toISOString(), error: null, unread: 0, issues: 3, same: 0, plans: some({ ...row, why: "PR 20 is open", lines: ["Status: Untriaged → In progress"] }),
      diffs: some({ ...row, items: [{ field: "Status", has: "Planned", says: "Done", why: "A person changed it." }] }), conflicts: some(), unsure: some({ ...row, why: "more than one request names it" }), log: [{ n: 3, title: row.title, url: row.url, at: new Date().toISOString(), by: "you", state: "written", note: "", lines: ["Status: Planned → Done"], undo: true }] };
    location.hash = "#builder/issues"; render(); document.querySelectorAll("#nstepRows details").forEach((d) => { d.open = true; });
  });
  const sync = page.locator("#nstepCard");
  await sync.waitFor();
  assert.match(await sync.innerText(), /Notion has Planned, GitHub says Done/);
  assert.match(await sync.innerText(), /every write waits for your yes/);
  assert.equal(await sync.locator("img").count(), 0);
  assert.ok(await sync.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  const syncPosts = async (label) => { const n = posts.length; await sync.getByRole("button", { name: label, exact: true }).click(); if (label === "Undo") { assert.equal(posts.length, n); await page.getByRole("button", { name: "Go ahead" }).click(); } await page.waitForTimeout(150); return posts.slice(n).map((p) => [p.verb, ...(p.args ?? [])].filter(Boolean).join(" ")); };
  assert.deepEqual(await syncPosts("Use GitHub's value"), ["notion-sync-take " + "0".repeat(32)]);
  assert.deepEqual(await syncPosts("Undo"), ["notion-sync-undo 3"]);
  assert.deepEqual(await syncPosts("Stop"), ["notion-sync-stop"]);
  await page.evaluate(() => { Object.assign(S.notionSync, { ask: false, merge: { since: "2026-12-19T00:00:00Z", halted: new Date().toISOString() }, error: "Merge updates stopped: check it." }); render(); });
  assert.match(await sync.innerText(), /Merge updates stopped: check it\. · merge updates only · they go without asking/);
  assert.deepEqual(await syncPosts("Start again"), ["notion-sync-start"]);
  await page.evaluate(() => { delete S.notionSync; render(); });
  assert.ok(await sync.isHidden());
  posts.length = 0;
  await page.evaluate(() => { S.prFollowUp=window.prBefore; location.hash="#reviews"; render(); });
  await page.evaluate(() => {
    window.oldReviewControl = S.control.reviews.state;
    S.control.reviews.state = "on";
    S.reviews.capacity = {blocked:true,count:2,until:new Date(Date.now()+600000).toISOString()};
    render();
  });
  const notice = page.locator("#revCapacity");
  assert.match(await notice.innerText(), /Next check after/);
  assert.ok(await notice.isVisible());
  assert.ok(await notice.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  assert.doesNotMatch(await page.locator("#revState").innerText(), /undefined/);
  await page.evaluate(() => { S.reviews.capacity.blocked=false; render(); });
  assert.match(await notice.innerText(), /used up until .*(Reviews run on|other reviewers meanwhile)/);
  await page.evaluate(() => { S.control.reviews.state="paused"; render(); });
  assert.ok(await notice.isHidden());
  await page.evaluate(() => {
    S.control.reviews.state=window.oldReviewControl;
    S.reviews.capacity.until = new Date(0).toISOString(); render();
  });
  assert.ok(await notice.isHidden());
  await page.evaluate(() => { delete S.reviews.capacity; render(); });
  const dialog = page.locator("#cfm");
  const choose = async yes => {
    await dialog.waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), "cfmNo");
    await page.click(yes ? "#cfmYes" : "#cfmNo");
    await dialog.waitFor({ state: "hidden" });
    await page.waitForFunction(() => !confirming);
  };
  // Use real document handlers for controls conditional on platform or controller.
  const dispatch = (key, value) => page.evaluate(([key, value]) => {
    const b = document.createElement("button");
    b.dataset[key] = value;
    document.body.append(b); b.click(); b.remove();
  }, [key, value]);
  const idle = () => page.waitForFunction(() => !sending.size && !issueRequests.size && !suBusy && !closingIssues && !confirming);
  // Global and scoped search: same PR number across repositories, exact queue action, no POST while typing.
  await page.evaluate(() => {
    const head="a".repeat(40), row=(repo,title)=>({repo,n:700,title,head,target:repo+"#700@"+head,requested:true,status:"waiting"});
    const rows=[row("example/shop","Holiday checkout"),row("example/docs","Holiday guide")];
    window.__catalog=S.reviewCatalog; S.reviewCatalog={repos:["example/shop","example/docs"],rows,open:rows};
    searchWorkOpen("all","700");
  });
  assert.equal(await page.locator("#workFindRows .work-find-row").count(),2);
  assert.equal(posts.length,0,"search alone is read-only");
  await page.fill("#workFindInput","example/docs 700");
  assert.equal(await page.locator("#workFindRows .work-find-row").count(),1);
  assert.equal(await page.locator("#workFindRows a").getAttribute("href"),"https://github.com/example/docs/pull/700");
  assert.equal(await page.locator("#workFindRows [data-work-action]").innerText(),"Review next");
  await page.evaluate(()=>{offline=true;searchWorkRender()});
  assert.equal(await page.locator("#workFindRows [data-work-action]").count(),0,"stale search cannot queue");
  await page.evaluate(()=>{offline=false;S.reviewCatalog=window.__catalog;});
  await page.click("#workFindClose");
  const review = page.locator("#revPr");
  await review.fill("0");
  await page.click('[data-act="review"]');
  assert.equal(posts.length, 0);
  if (await page.locator("#workFind").isVisible()) await page.click("#workFindClose");
  await review.fill("123");
  reply = () => ({ status: 403, json: { error: "Not allowed" } });
  await page.click('[data-act="review"]');
  await idle();
  assert.equal(await review.inputValue(), "123");
  assert.match(await page.innerText("#toast"), /Not allowed/);
  let release;
  reply = () => new Promise(resolve => { release = () => resolve({ json: { ok: true } }); });
  const request = page.waitForRequest(r => r.method() === "POST");
  await page.evaluate(() => {
    const b = document.querySelector('[data-act="review"]');
    b.click(); b.click(); document.getElementById("revPr").value = "456";
  });
  await request;
  await page.waitForFunction(() => sending.size === 1);
  release(); await idle();
  assert.equal(posts.length, 2);
  assert.equal(await review.inputValue(), "456");
  reply = () => ({ json: { ok: true } });
  await page.click('[data-act="review"]'); await idle();
  assert.equal(await review.inputValue(), "");
  assert.deepEqual(posts.at(-1), { verb: "review", args: ["456"] });

  const waiting = state.watcher.prs.find(p => p.status === "waiting").n;
  const stop = "review-stop:" + waiting;
  await dispatch("do", stop);
  await page.evaluate(n => { S.watcher.prs.find(p => p.n === n).status = "active"; }, waiting);
  await choose(true); await idle();
  assert.equal(posts.length, 3);
  assert.match(await page.innerText("#toast"), /review changed/);
  for (const action of [stop, "restart:now", "proc-stop:4321", "stop:builder", "stop:all"]) {
    const count = posts.length;
    await dispatch("do", action); await choose(false);
    await dispatch("do", action); await page.keyboard.press("Escape"); await idle();
    assert.equal(posts.length, count);
    await dispatch("do", action); await choose(true); await idle();
    const [verb, arg] = action.split(":");
    assert.deepEqual(posts.slice(count), [{ verb, args: [arg] }]);
  }
  // Skip this version on a waiting row: the toast offers Undo, which sends review-unskip for the same PR.
  await page.evaluate(n => { S.watcher.prs.find(p => p.n === n).status = "waiting"; }, waiting);
  await dispatch("do", stop); await choose(true); await idle();
  assert.deepEqual(posts.at(-1), { verb: "review-stop", args: [String(waiting)] });
  await page.click("#toastUndo"); await idle();
  assert.deepEqual(posts.at(-1), { verb: "review-unskip", args: [String(waiting)] });
  for (const step of ["enable", "disable", "clone"]) {
    const count = posts.length;
    await dispatch("su", step); await choose(false); assert.equal(posts.length, count);
    reply = () => ({ status: 500, json: { ok: true } });
    await dispatch("su", step); await choose(true); await idle();
    assert.deepEqual(posts.slice(count), [{ step }]);
    assert.equal(await page.evaluate(() => suMsg.ok), false);
  }
  // A decision brief: building is one click; a choice that posts on GitHub shows the exact words and asks; an old brief is off.
  await page.evaluate(() => {
    const o = (title, act, text = "") => ({ title, what: "w", risk: "", act, text, who: act === "ask" ? "maya" : null, whoName: act === "ask" ? "Maya" : null });
    const row = (issue, sure, stale, pick = 0) => ({ issue, title: "Example", group: "call", actions: ["okay", "tell", "close", "hide"], decision: { id: "77", what: "w", question: "Which one " + issue + "?", why: "y", sure, pick, stale, options: [o("First", "build", "do it"), o("Second", "ask", "@maya which one?")], sources: [] } });
    S.builderDetail.skipped = [row(31, "high", false), row(32, "medium", false), row(33, "medium", true), row(34, "low", false, null)];
    location.hash = "#builder/issues"; render();
  });
  reply = () => ({ json: { ok: true, output: "ok" } });
  let sent = posts.length;
  assert.equal(await page.locator('[data-dgo^="33:"]').isDisabled(), true);
  assert.equal(await page.locator('[data-dgo^="34:"]').count(), 0);
  await page.click('[data-dgo="31:0"]'); await idle();
  assert.deepEqual(posts.slice(sent).filter((x) => x.verb !== "decide-list"), [{ verb: "decide", args: ["31", "0", "77"] }]);
  await page.click('[data-dopen="32"]'); await page.click('[data-dp="32"][value="1"]');
  sent = posts.length;
  await page.click('[data-dgo="32:1"]');
  assert.match(await page.innerText("#cfmText"), /@maya which one\?/);
  await page.click("#cfmNo"); assert.equal(posts.slice(sent).filter((x) => x.verb !== "decide-list").length, 0);
  await page.click('[data-dgo="32:1"]'); await page.click("#cfmYes"); await idle();
  assert.deepEqual(posts.slice(sent).filter((x) => x.verb !== "decide-list"), [{ verb: "decide", args: ["32", "1", "77"] }]);
  // Saved at once with its own state; a failure keeps its reason and can be put back or tried again.
  assert.match(await page.innerText("#dSentBox"), /Second[^]*Waiting for its turn/);
  assert.equal(await page.locator('[data-row="32"]').count(), 0);
  await page.evaluate(() => { S.builderDetail.skipped = [41, 42, 43].map((n) => ({ ...S.builderDetail.skipped[0], issue: n, decision: { ...S.builderDetail.skipped[0].decision, id: "8" + n, sure: "high" } })); dLocal.clear(); dServer = []; dDraw(); });
  sent = posts.length;
  reply = data => data.verb === "decide-all" ? { json: { ok: false, output: "The disk is full." } } : { json: { ok: true, output: "[]" } };
  await page.click("[data-dall]"); await page.click("#cfmYes"); await idle();
  assert.deepEqual(posts.slice(sent).filter((x) => x.verb !== "decide-list"), [{ verb: "decide-all", args: ["41:0:841,42:0:842,43:0:843"] }]);
  assert.equal(await page.locator(".dsr.bad").count(), 3);
  assert.match(await page.innerText("#dSentBox"), /3 did not go through[^]*The disk is full/);
  await page.click('[data-dback="42"]:not([data-again])'); await idle();
  assert.equal(await page.locator('[data-row="42"]').count(), 1);
  sent = posts.length;
  await page.click('[data-dback="41"][data-again]'); await idle();
  assert.deepEqual(posts.slice(sent).filter((x) => x.verb !== "decide-list" && x.verb !== "decide-drop"), [{ verb: "decide", args: ["41", "0", "841"] }]);
  await page.evaluate(() => { clearTimeout(dPoll); dPoll = null; dLocal.clear(); dServer = []; });
  await page.evaluate(() => {
    S.builderDetail.skipped = [21,22,23].map(issue => ({ issue, title: "Example", group: "close", actions: ["close"] }));
  });
  const count = posts.length;
  await dispatch("sk", "closeall");
  await page.fill("#cfmBody", "  ");
  await page.click("#cfmYes");
  assert.equal(await page.innerText("#cfmErr"), "Write a short comment first.");
  assert.equal(posts.length, count);
  await page.fill("#cfmBody", "Done");
  reply = data => ({ json: { ok: data.args[0] !== "22", output: "Refused" } });
  await page.click("#cfmYes"); await idle();
  assert.deepEqual(posts.slice(count), ["21", "22"].map(id => ({ verb: "close", args: [id, "Done"] })));
  assert.match(await page.innerText("#toast"), /Closed 1 of 3.*Refused/);
  await page.evaluate(() => {
    S.issueSync = { items: [{ repo: "docs", issue: 24, comment: "Ready" }] };
  });
  await dispatch("sync", "apply:docs:24");
  await page.evaluate(() => { S.issueSync.items[0].comment = "Changed"; });
  await choose(true); await idle();
  assert.equal(posts.length, count + 2);
  await idle();
  const issueStart = posts.length;
  reply = () => ({ json: { ok: true, output: "ok" } });
  await page.evaluate(() => {
    const r = (issue, group, actions, line = "l") => ({ issue, title: "[FE] Row " + issue, group, actions, line, code: group === "call" ? "needsReview" : "skipped", reason: "skipped: why " + issue + " (skip.json manual)" });
    skDone.clear();
    S.builderDetail.skipped = [r(51, "call", ["okay", "tell", "close", "hide"], "Held for your okay. Okay it and the builder picks it up."), r(52, "notcode", ["build", "tell", "close", "hide"]), r(53, "waiting", ["close", "hide"]), r(54, "hidden", ["unhide"]), r(55, "notcode", ["build", "tell", "close", "hide"])];
    skOpen.waiting = skOpen.notcode = skOpen.hidden = true; skSig = ""; isRepo = "main"; render();
  });
  const issuePost = async (click, want, confirm = false) => {
    const before = posts.length;
    await click(); if (confirm) await page.click("#cfmYes"); await idle();
    assert.deepEqual(posts.slice(before).filter((x) => x.verb !== "decide-list"), [want]);
  };
  assert.ok(await page.locator("#bldSkipCard").evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  assert.match(await page.innerText('[data-row="51"]'), /Waits for your okay/);
  assert.doesNotMatch(await page.innerText('[data-row="51"]'), /\[FE\]|skip\.json/);
  await issuePost(() => page.click('[data-row="51"] .isact > [data-sk="okay:51"]'), { verb: "okay", args: ["51"] }, true);
  await issuePost(() => page.click('[data-row="52"] .isact > [data-sk="build:52"]'), { verb: "build", args: ["52"] });
  assert.equal(await page.locator('[data-row="53"] .isact > button').count(), 0);
  await page.click('[data-row="53"] details.skmenu > summary');
  assert.equal(await page.locator('[data-row="53"] details.skmenu a.btn[href*="/issues/53"]').count(), 1);
  await issuePost(() => page.click('[data-row="53"] details.skmenu [data-sk="hide:53"]'), { verb: "hide", args: ["53"] });
  await issuePost(() => page.click('[data-row="54"] .isact > [data-sk="unhide:54"]'), { verb: "unhide", args: ["54"] });
  assert.ok(await page.evaluate(() => !!S.issuePriority));
  await page.click('[data-row="55"] details.skmenu > summary');
  const pkey = await page.locator('[data-row="55"] select[data-pri]').getAttribute("data-pri");
  await issuePost(() => page.selectOption('[data-row="55"] select[data-pri]', "high"), { verb: "priority", args: [pkey, "high"] });
  await page.evaluate(() => { priSent.clear(); skSig = ""; render(); });
  if (!(await page.locator('[data-row="55"] details.skmenu').evaluate((d) => d.open))) await page.click('[data-row="55"] details.skmenu > summary');
  await page.click('[data-row="55"] details.skmenu [data-sk="tell:55"]');
  await page.fill('[data-skf="55"] input', "Use the small one");
  await issuePost(() => page.click('[data-skf="55"] button'), { verb: "tell", args: ["55", "Use the small one"] });
  await page.evaluate(() => { S.builderDetail.skipped = [56, 57, 58, 59].map((issue) => ({ issue, title: "Done " + issue, group: "close", actions: ["close"], line: "Nothing left." })); skDone.clear(); skSig = ""; render(); });
  let closeAt = posts.length;
  await page.click('#bldSkip summary [data-sk="closeall:0"]');
  await page.fill("#cfmBody", "All done"); await page.click("#cfmYes"); await idle();
  assert.deepEqual(posts.slice(closeAt), [56, 57, 58, 59].map((n) => ({ verb: "close", args: [String(n), "All done"] })));
  await page.evaluate(() => { skDone.clear(); S.builderDetail.skipped = [{ issue: 60, title: "Done 60", group: "close", actions: ["close"], line: "Nothing left." }]; skSig = ""; render(); });
  closeAt = posts.length;
  await page.click('[data-row="60"] .isact > [data-sk="close:60"]');
  await page.fill("#cfmBody", "Done here"); await page.click("#cfmYes"); await idle();
  assert.deepEqual(posts.slice(closeAt), [{ verb: "close", args: ["60", "Done here"] }]);
  await page.evaluate(() => {
    S.projects = [{ repo: "example/docs", me: "me", mode: "build", branch: "main", base: "main", prs: [], checkedAt: new Date().toISOString(), assigned: [
      { n: 7, title: "[FE] Docs line for the menu", author: "me", updated: new Date().toISOString(), hold: "Blocked" },
      { n: 8, title: "A free one", author: "maya", updated: new Date().toISOString(), hold: null },
      { n: 9, title: "Held by a label", author: "me", updated: new Date().toISOString(), hold: "Blocked" }] }];
    if (S.issuePriority) { S.issuePriority.repos = [...(S.issuePriority.repos ?? []), "example/docs"]; S.issuePriority.items = [...(S.issuePriority.items ?? []), { repo: "example/docs", n: 7, priority: "normal", held: "waits for your okay (Needs review)" }]; }
    skSig = ""; render();
  });
  assert.match(await page.locator('#isHead [data-isrepo="main"]').getAttribute("aria-pressed"), /true/);
  await page.click('#isHead [data-isrepo="example/docs"]');
  assert.equal(await page.locator('#isHead [data-isrepo="example/docs"]').getAttribute("aria-pressed"), "true");
  assert.ok(await page.locator("#isOther").isVisible());
  assert.ok(await page.locator("#bldSkip").isHidden());
  const docsText = await page.innerText("#isOther");
  assert.match(docsText, /Waits for your okay[^]*Docs line for the menu/);
  assert.match(docsText, /The builder can take these/);
  assert.equal(await page.locator('#isOther a.btn[href="https://github.com/example/docs/issues/7"]').count(), 1);
  assert.ok(await page.locator("#bldSkipCard").evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await page.click('#isHead [data-isrepo="main"]');
  assert.ok(await page.locator("#bldSkip").evaluate((e) => !e.hidden));
  await page.evaluate(() => { location.hash = "#builder/upkeep"; render(); });
  assert.equal(await page.locator('#projectRows a[data-isrepo="example/docs"]').count(), 1);
  await page.evaluate(() => { $("projectCard").open = true; });
  await page.click('#projectRows a[data-isrepo="example/docs"]');
  assert.equal(await page.locator('#isHead [data-isrepo="example/docs"]').getAttribute("aria-pressed"), "true");
  await page.evaluate(() => { S.projects[0].error = "GitHub did not answer"; skSig = ""; render(); });
  assert.ok(await page.locator("#bldSkip").evaluate((e) => !e.hidden));
  await page.evaluate(() => { delete S.projects[0].error; skSig = ""; render(); });
  assert.ok(await page.locator("#isOther").evaluate((e) => !e.hidden));
  assert.equal(await page.evaluate(() => typeof briefRow === "function" && decisionRow.length === 2), true);
  posts.splice(issueStart);
  await page.evaluate(() => { offline = true; });
  await dispatch("do", stop);
  assert.equal(await dialog.isVisible(), false);
  assert.equal(posts.length, count + 2);
  const cases = await page.evaluate(() => {
    offline = false; lastOk = Date.now();
    S.reviewCatalog = { rows: [] };
    const pr = {repo:"demo/docs", n:7, head:"a".repeat(40), target:"demo/docs#7", status:"active", why:"Reviewing"};
    const progress = {elapsedSec:120, typicalMin:8, samples:10, quietSec:12, lastStep:"Tests <private>"};
    const row = progress => reviewRow({...pr,progress});
    const scoped = reviewRow({...pr,author:"test-user",progress:{...progress,logFile:"run-now-docs-7.log"}});
    if (!scoped.includes("by test-user") || !scoped.includes('data-log="review:run-now-docs-7.log"')) throw Error("Missing review author or exact log");
    if (!row(progress).includes("data-review-activity=")) throw Error("Missing review activity");
    const box = document.createElement("div");
    put(box, row(progress));
    box.querySelector("details").open = true;
    put(box, row({...progress, elapsedSec:190}));
    if (!box.querySelector("details").open) throw Error("Lost expanded details");
    put(box, reviewRow({...pr,target:"new-commit",progress}));
    if (box.querySelector("details").open) throw Error("Expanded the wrong review");
    const active = row(progress), unknown = row({elapsedSec:10}), quiet = row({...progress,quietSec:315,elapsedSec:610});
    offline = true;
    const stale = row(progress);
    offline = false;
    const item = {...pr,priority:10,progress,title:"Example"};
    S.watcher.prs = [item];
    S.upNext = {review:[item]};
    reviews({});
    if (!document.querySelector("#revRunning .reviewTiming") || document.querySelector("#revUp .reviewTiming, #revList .reviewTiming")) throw Error("Running review duplicated or missing");
    S.extra.builds = [4,6,10,12,18].map(minutes => ({minutes,outcome:"pr",kind:"build"}));
    const build = jobMeter({kind:"build",elapsed:7});
    const steps = row({...progress,completed:7,total:10});
    const late = jobMeter({kind:"build",elapsed:15});
    return {active,unknown,quiet,build,steps,late,offline:stale,queued:reviewRow({...pr,status:"waiting",progress}),generic:row({...progress,lastStep:"Tool activity"}),named:reviewRow({...pr,model:"opus",account:"review",progress}),
      oldWhy:reviewRow({...pr,why:"Review in progress with gpt-6.1-sol.",progress}),peer:reviewRow({...pr,provider:"codex",model:"gpt-6.1-sol",progress})};
  });
  // One line per running review: what, who, model and time; the step only when it is a real step.
  assert.match(cases.active,/>Review someone else&#39;s PR · 2 of ~8 min</);
  assert.match(cases.named,/>Review someone else&#39;s PR · Claude review · opus · 2 of ~8 min</);
  assert.doesNotMatch(cases.generic,/Tool activity/);
  assert.match(cases.oldWhy,/>Review someone else&#39;s PR · gpt-6\.1-sol · 2 of ~8 min</, "an older brain's model is read from its sentence");
  assert.match(cases.oldWhy,/aria-label="Review in progress, stage unknown"/);
  assert.match(cases.active,/>Reviewing</, "a reason that says more than the line stays");
  assert.match(cases.peer,/>Review someone else&#39;s PR · Codex · gpt-6\.1-sol · 2 of ~8 min</, "a provider is named by its own label");
  assert.match(cases.active,/Tests &lt;private&gt;/);
  assert.match(cases.active,/median of 10/);
  assert.match(cases.active,/Elapsed time \(not completion\): 2 min.*usual ~8 min/);
  assert.match(cases.active,/role="meter"[^>]*aria-valuenow="25"/);
  assert.match(cases.active,/role="progressbar" aria-label="Review in progress, stage unknown"/);
  assert.doesNotMatch(cases.active,/role="progressbar"[^>]*aria-valuenow/);
  assert.match(cases.steps,/7 of 10 steps done \(70%\)/);
  assert.match(cases.steps,/role="progressbar"/);
  assert.match(cases.steps,/aria-valuenow="70"/);
  assert.match(cases.build,/Elapsed time \(not completion\): 7 min.*usual ~10 min/);
  assert.match(cases.build,/role="meter"[^>]*aria-valuenow="70"/);
  assert.match(cases.late,/Elapsed time \(not completion\): 15 min.*remaining time unknown/);
  assert.match(cases.late,/role="meter"[^>]*aria-valuenow="100"/);
  assert.doesNotMatch(cases.late,/steps done/);
  assert.doesNotMatch(cases.unknown + cases.quiet + cases.offline + cases.queued,/workMeter/);
  assert.match(cases.unknown,/Review someone else&#39;s PR · under 1 min/);
  assert.match(cases.quiet,/10 of ~8 min, longer than usual/);
  assert.match(cases.quiet,/No output for 5 min/);
  assert.match(cases.quiet,/role="progressbar" aria-label="Review in progress, stage unknown"/);
  assert.doesNotMatch(cases.offline + cases.queued,/role="progressbar"/);
  assert.match(cases.offline,/Updates paused/);
  // Risky switches (2.25.0): turning one on asks first with Cancel focused; Cancel sends nothing, Yes sends the flag; off asks nothing.
  const before = posts.length;
  await page.evaluate(() => { window.__r = setRule("rule.reviewer.post", "true"); });
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /post review verdicts on GitHub in your name/);
  await choose(false);
  assert.equal(await page.evaluate(() => window.__r), false);
  assert.equal(posts.length, before);
  await page.evaluate(() => { window.__r = setRule("rule.builder.merge.whenHeld", "ai"); });
  await choose(true);
  await page.waitForTimeout(100);
  assert.deepEqual(posts.at(-1), { verb: "set", args: ["rule.builder.merge.whenHeld", "ai", "confirmed"] });
  await page.evaluate(() => setRule("rule.reviewer.post", "false"));
  await page.waitForTimeout(100);
  assert.equal(await dialog.isVisible(), false);
  assert.deepEqual(posts.at(-1), { verb: "set", args: ["rule.reviewer.post", "false"] });
  await page.evaluate(() => setRule("rule.builder.caps.startsPer24h", "5"));
  await page.waitForTimeout(100);
  assert.equal(await dialog.isVisible(), false);
  // s13: a catalog switch whose confirm is only a sentence asks when it is turned on, and not when it is turned off.
  await page.evaluate(() => { S.rules = { ...(S.rules ?? {}), catalog: [...(S.rules?.catalog ?? []), { key: "demo.actsForYou", type: "bool", label: "Acts for you", confirm: "Turn on? It will post in your name." }] }; window.__r = setRule("rule.demo.actsForYou", "true"); });
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /post in your name/);
  await choose(true);
  await page.waitForTimeout(100);
  assert.deepEqual(posts.at(-1), { verb: "set", args: ["rule.demo.actsForYou", "true", "confirmed"] });
  await page.evaluate(() => setRule("rule.demo.actsForYou", "false"));
  // The panel's own switches: a risky one asks and sends one set, a safe one sends one set, and one that still needs a
  // value in config.json is disabled, says which key, and sends nothing.
  await page.evaluate(() => { location.hash = "#settings/g-pc-and-upkeep"; });
  const sw = (key) => page.locator(`#rules [id="r-${key.replace(/\./g, "-")}"]`);
  await sw("panel.cleanup.on").waitFor();
  let at = posts.length;
  await sw("panel.cleanup.on").click(); assert.equal(posts.length, at, "asks first"); await page.click("#cfmNo"); assert.equal(posts.length, at);
  await sw("panel.cleanup.on").click(); await page.click("#cfmYes"); await idle();
  assert.deepEqual(posts.slice(at), [{ verb: "set", args: ["rule.panel.cleanup.on", "true", "confirmed"] }]);
  at = posts.length;
  await sw("panel.priority.raise").click(); await idle();
  assert.deepEqual(posts.slice(at), [{ verb: "set", args: ["rule.panel.priority.raise", "false"] }]);
  at = posts.length;
  const off = sw("panel.dockerEngine.doctor.on");
  assert.equal(await off.isDisabled(), true); assert.match(await off.locator("xpath=ancestor::div[contains(@class,'tg')][1]").innerText(), /Needs a command \(dockerEngine\.doctor\.command\) in config\.json first/);
  await off.click({ force: true }); await off.evaluate((b) => b.click()); await idle();
  assert.equal(posts.length, at, "a disabled switch sends nothing");
  await page.evaluate(() => { S.rules.catalog.find((r) => r.key === "panel.dockerEngine.doctor.on").saved = true; void resetAll(); });
  await dialog.waitFor(); assert.match(await dialog.innerText(), /Ask an agent when restarts fail: On in the file → Off/); await page.click("#cfmNo"); await idle();
  await page.waitForTimeout(100);
  assert.equal(await dialog.isVisible(), false);
  // Team focus (2.27.0): Focus sends the person and the chosen timer; Add to focus keeps the timer; End focus sends none.
  await page.evaluate(() => { location.hash = "#reviews/team"; });
  await page.waitForSelector('#teamCard:not([hidden]) [data-focus="+dana"]');
  await page.selectOption("#focusFor", "4");
  await page.click('[data-focus="+dana"]'); await idle();
  assert.deepEqual(posts.at(-1), { verb: "focus", args: ["dana", "4"] });
  await page.evaluate(() => { S.team.focus = { people: ["dana"], hours: 4, since: new Date().toISOString(), until: new Date(Date.now() + 4 * 3600e3).toISOString() }; S.team.people.find(p => p.login === "dana").focused = true; render(); });
  await page.waitForSelector('[data-focus="+alice"]');
  assert.match(await page.innerText("#allState"), /Focus: dana/);
  assert.match(await page.innerText("#teamFocus"), /Focus: dana/);
  await page.click('[data-focus="+alice"]'); await idle();
  assert.deepEqual(posts.at(-1), { verb: "focus", args: ["dana,alice", "4"] });
  await page.click('#teamFocus [data-focus="none"]'); await idle();
  assert.deepEqual(posts.at(-1), { verb: "focus", args: ["none", "0"] });
  await page.evaluate(() => { S.team.focus = null; S.team.people.forEach(p => { p.focused = false; }); render(); });
  // Sections inside a page (docs/panel-design.md): every tab by click and keyboard, its own address, Back, the
  // remembered tab, and a refresh that keeps the tab, the scroll, open details and typed text.
  const sel = (pg) => page.evaluate((pg) => document.querySelector(`#p-${pg}>.tabs [aria-selected="true"]`)?.dataset.t ?? null, pg);
  const shownPanels = (pg) => page.evaluate((pg) => [...document.querySelectorAll(`#p-${pg} .tabp`)].filter((x) => !x.hidden).map((x) => x.dataset.tab), pg);
  await page.evaluate(() => { window.__prs = S.prFollowUp; S.prFollowUp = { available: true, rows: [{ n: 8, repo: "example/project", title: "Menu", state: "unknown", url: "https://github.com/example/project/pull/8", unknowns: ["Branch protections not verified"] }] };
    try { localStorage.clear(); } catch {} location.hash = "#overview"; });
  await page.waitForFunction(() => route().p === "overview");
  await page.evaluate(() => { location.hash = "#builder"; });
  await page.waitForFunction(() => location.hash === "#builder/now");
  assert.equal(await sel("builder"), "now", "Builder opens at Now");
  const strip = await page.evaluate(() => { const s = document.querySelector("#p-builder>.tabs"); return { role: s.getAttribute("role"), tabs: [...s.querySelectorAll(".tab")].map((b) => ({ t: b.dataset.t, role: b.getAttribute("role"), ctl: document.getElementById(b.getAttribute("aria-controls"))?.getAttribute("role"), h: b.getBoundingClientRect().height })) }; });
  assert.equal(strip.role, "tablist");
  assert.deepEqual(strip.tabs.map((x) => x.t), ["now", "issues", "analysis", "history", "upkeep"]);
  for (const x of strip.tabs) { assert.equal(x.role, "tab"); assert.equal(x.ctl, "tabpanel"); if(width>600) assert.ok(x.h >= 44, `tab ${x.t} is ${x.h} px tall`); }
  for (const t of ["issues", "analysis", "history", "upkeep", "now"]) {
    if(width<=600) await page.selectOption("#p-builder .route-section-picker select", t); else await page.click(`#p-builder .tabs .tab[data-t="${t}"]`);
    assert.equal(await page.evaluate(() => location.hash), "#builder/" + t);
    assert.deepEqual(await shownPanels("builder"), [t]);
  }
  await page.goBack(); await page.waitForFunction(() => location.hash === "#builder/upkeep");
  assert.equal(await sel("builder"), "upkeep", "Back returns to the tab before");
  await page.goBack(); await page.waitForFunction(() => location.hash === "#builder/history");
  assert.deepEqual(await shownPanels("builder"), ["history"]);
  // Keyboard: Right, Left (wrapping), Home, End move and show; the focus follows.
  if(width>600) {
  await page.focus('#p-builder .tabs .tab[aria-selected="true"]');
  for (const [key, want] of [["ArrowRight", "upkeep"], ["ArrowRight", "now"], ["ArrowLeft", "upkeep"], ["Home", "now"], ["End", "upkeep"]]) {
    await page.keyboard.press(key);
    assert.equal(await sel("builder"), want, key);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.t), want);
    assert.deepEqual(await shownPanels("builder"), [want]);
  }
  }
  // An address that names a card opens the tab that holds it; old addresses keep working.
  await page.evaluate(() => { location.hash = "#builder/priorities"; });
  await page.waitForFunction(() => location.hash === "#builder/priorities");
  await page.waitForFunction(() => document.querySelector('#p-builder .tab[data-t="issues"]')?.getAttribute("aria-selected") === "true");
  assert.equal(await page.evaluate(() => document.getElementById("priCard").open), true, "the card opens");
  await page.evaluate(() => { location.hash = "#follow-up"; }); await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => route().p), "prs");
  await page.evaluate(() => { location.hash = "#settings/who"; }); await page.waitForTimeout(200);
  assert.equal(await sel("settings"), "who");
  await page.evaluate(() => { location.hash = "#help/needs-you"; }); await page.waitForTimeout(300);
  assert.equal(await sel("help"), "parts", "a help link opens the tab with its part");
  // The menu reopens the tab used last on a page; after 30 minutes, the first tab.
  await page.evaluate(() => { location.hash = "#reviews/history"; }); await page.waitForTimeout(200);
  await page.evaluate(() => { location.hash = "#overview"; }); await page.waitForTimeout(150);
  await page.evaluate(() => { location.hash = "#reviews"; }); await page.waitForTimeout(200);
  assert.equal(await sel("reviews"), "history");
  assert.equal(await page.evaluate(() => location.hash), "#reviews/history", "the address names the tab");
  await page.evaluate(() => { localStorage.setItem("pw.tab.reviews", JSON.stringify({ tab: "history", at: Date.now() - 31 * 60_000 })); location.hash = "#overview"; });
  await page.waitForTimeout(150);
  await page.evaluate(() => { location.hash = "#reviews"; }); await page.waitForTimeout(200);
  assert.equal(await sel("reviews"), "now");
  // Without stored data (storage throws), the first tab still opens.
  await page.evaluate(() => { window.__ls = Storage.prototype.getItem; Storage.prototype.getItem = () => { throw Error("blocked"); }; location.hash = "#overview"; });
  await page.waitForTimeout(150);
  await page.evaluate(() => { location.hash = "#builder"; }); await page.waitForTimeout(200);
  assert.equal(await sel("builder"), "now");
  await page.evaluate(() => { Storage.prototype.getItem = window.__ls; });
  // The 10 second refresh keeps the tab, the scroll, what is open and what is typed.
  await page.evaluate(() => { location.hash = "#prs"; }); await page.waitForTimeout(200);
  await page.selectOption("#myPrMobileFilter", "all");
  await page.evaluate(() => { S.myPrs.rows = S.myPrs.rows.map(r=>r.n===1179?{...r,note:"A different note for the refresh test"}:r); render(); const d = document.querySelector("#followRows details[data-review-key]"); if(!d)throw Error("Expected a waiting PR details card"); d.open = true; window.__d = d.dataset.reviewKey; });
  await page.evaluate(() => { const sc = document.getElementById("scroll"); sc.scrollTop = 120; scrollTo(0, 120); window.__y = [sc.scrollTop, scrollY]; });
  await page.evaluate(() => { for (let i = 0; i < 3; i++) render(); });
  assert.equal(await page.evaluate(() => route().p), "prs");
  assert.equal(await page.evaluate(() => document.querySelector(`#followRows details[data-review-key="${CSS.escape(window.__d)}"]`)?.open), true);
  assert.deepEqual(await page.evaluate(() => [document.getElementById("scroll").scrollTop, scrollY]), await page.evaluate(() => window.__y));
  await page.evaluate(() => { location.hash = "#builder/now"; }); await page.waitForTimeout(200);
  await page.fill("#bldIssue", "4242"); await page.focus("#bldIssue");
  await page.evaluate(() => { S.builderDetail.queue = []; render(); render(); });
  assert.equal(await page.inputValue("#bldIssue"), "4242");
  assert.equal(await sel("builder"), "now");
  await page.fill("#bldIssue", "");
  // Settings search finds settings in every tab: the strip steps aside while you search.
  await page.evaluate(() => { location.hash = "#settings/panel"; }); await page.waitForTimeout(250);
  const word = await page.evaluate(() => (S.rules?.catalog ?? []).find((r) => r.group && r.label)?.label.split(" ")[0] ?? "");
  if (word) {
    await page.fill("#setFind", word);
    assert.equal(await page.evaluate(() => document.querySelector("#p-settings>.tabs").hidden), true);
    assert.ok((await shownPanels("settings")).some((t) => t.startsWith("g-")), "a match from a group tab shows");
    await page.fill("#setFind", "");
    assert.equal(await page.evaluate(() => document.querySelector("#p-settings>.tabs").hidden), false);
    assert.equal(await sel("settings"), "panel", "clearing the search returns to the tab you were on");
  }
  // A page with one section left shows no strip and draws as one list (an older brain, an empty first day).
  await page.evaluate(() => { window.__keep = [S.team, S.extra.verdicts, S.scorecard]; S.team = null; S.extra.verdicts = []; S.scorecard = null; location.hash = "#overview"; });
  await page.waitForTimeout(150);
  await page.evaluate(() => { location.hash = "#reviews"; }); await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => document.querySelector("#p-reviews>.tabs").hidden), true, "one section: no strip");
  assert.match(await page.innerText("#verdicts"), /No review history yet/);
  await page.evaluate(() => { [S.team, S.extra.verdicts, S.scorecard] = window.__keep; S.prFollowUp = window.__prs; location.hash = "#overview"; });
  await page.waitForTimeout(150);
  // Hand-off states: a sign-in fallback is amber with a copy-only command, nothing started is red, the default stays blue.
  const ho = await page.evaluate(() => {
    const ext = (u, l) => `<a href="${u}">${l}</a>`;
    return { warn: handoffLine({ state: "warn", text: "Sent on the long-lived token", cmd: "claude auth login --email <a@b>", cmdLabel: "Sign in with" }, ext),
      bad: handoffLine({ state: "bad", text: "Not opened: signed out" }, ext), plain: handoffLine({ text: "Sent to Claude", url: "https://claude.ai/code" }, ext),
      odd: handoffLine({ state: "other", text: "x", cmd: 42 }, ext) };
  });
  assert.match(ho.warn, /pill warn">Handed off</);
  assert.match(ho.warn, /Sign in with:/);
  assert.match(ho.warn, /data-copy="claude auth login --email &lt;a@b&gt;"/);
  assert.doesNotMatch(ho.warn, /<a@b>/);
  assert.match(ho.bad, /pill bad">Not opened</);
  assert.doesNotMatch(ho.bad, /data-copy/);
  assert.match(ho.plain, /pill info">Handed off</);
  assert.match(ho.odd, /pill info">Handed off</);
  assert.doesNotMatch(ho.odd, /data-copy/);
  // No page scrolls sideways, even with long data: every sentence the brain sends gets a long link and a long path
  // (words that cannot break), and every fold is open. Reports the widest element when one sticks out.
  await page.evaluate(() => {
    const tail = " see https://github.com/example-organisation/a-rather-long-repository-name/pull/12345#discussion_r1234567890 in C:\\Users\\someone\\work\\a-long-checkout-folder\\src\\components\\SomethingQuiteLong.tsx";
    const grow = (o, depth = 0) => { if (!o || typeof o !== "object" || depth > 8) return;
      for (const [k, v] of Object.entries(o)) {
        if (typeof v === "string" && v.includes(" ") && v.length > 12 && !/url|href|key|id$/i.test(k)) o[k] = v + tail;
        else if (typeof v === "object") grow(v, depth + 1);
      } };
    grow(S);
  });
  const every = [];
  for (const p of ["overview", "reviews", "builder", "accounts", "activity", "settings", "help"]) {
    await page.evaluate((p) => { location.hash = "#" + p; render(); }, p);
    await page.waitForTimeout(150);
    const tabs = await page.evaluate((p) => { const s = document.querySelector(`#p-${p}>.tabs`); return s && !s.hidden ? [...s.querySelectorAll(".tab")].map((b) => b.dataset.t) : [""]; }, p);
    for (const t of tabs) every.push([p, t]);
  }
  for (const [p, t] of every) {
    await page.evaluate(([p, t]) => { location.hash = "#" + p + (t ? "/" + t : ""); render(); }, [p, t]);
    await page.waitForTimeout(150);
    await page.evaluate(() => document.querySelectorAll("section.page.on details").forEach((d) => { d.open = true; }));
    await page.waitForTimeout(100);
    const wide = await page.evaluate(() => {
      const W = document.documentElement.clientWidth, over = document.scrollingElement.scrollWidth - W;
      if (over <= 1) return null;
      let worst = null;
      const name = (el) => el.tagName + (el.id ? "#" + el.id : "") + "." + String(el.className).split(" ").join(".") + " in " + (el.closest("[id]")?.id ?? "?");
      const text = []; // text wider than its own box (a select clips its own text, so it is left out)
      for (const el of document.querySelectorAll("body *")) {
        const r = el.getBoundingClientRect(); if (r.width && r.right > W + 1 && (!worst || r.right > worst.r)) worst = { r: Math.round(r.right), tag: name(el) };
        if (el.tagName !== "SELECT" && el.scrollWidth > el.clientWidth + 1 && el.clientWidth && getComputedStyle(el).overflowX === "visible" && r.right + el.scrollWidth - el.clientWidth > W + 1 && text.length < 12) text.push({ tag: name(el), by: el.scrollWidth - el.clientWidth });
      }
      return { over, worst, text };
    });
    assert.equal(wide, null, `${p}${t ? "/" + t : ""} scrolls sideways at ${width}: ${JSON.stringify(wide)}`);
  }
  // The account rows stay inside their card at every width between the two checked above (the side menu makes 820 to 1160 tight).
  if (width > 1000) for (const w of [768, 840, 1000, 1150, 1170, 1280]) {
    await page.setViewportSize({ width: w, height: 900 });
    for (const p of ["overview", "accounts"]) {
      await page.evaluate((h) => { location.hash = h; }, "#" + p); await page.waitForTimeout(150);
      const out = await page.evaluate(() => [...document.querySelectorAll(".wkrow")].filter((r) => r.offsetParent).flatMap((r) => {
        const edge = r.closest(".card, .wk").getBoundingClientRect().right + 1;
        return [...r.children].filter((x) => x.getBoundingClientRect().right > edge).map((x) => x.className + ": " + x.textContent.slice(0, 40));
      }));
      assert.deepEqual(out, [], `an account row leaves its card on ${p} at ${w}`);
    }
  }
  reply = () => ({ json: { ok: true, output: "ok" } });
  await page.evaluate(() => { location.hash = "#settings"; render(); });
  await page.fill("#setFind", "Usage that turns light mode on");
  const num = page.locator('#rules input[data-rule="usage.lightAt"]');
  const sets = () => posts.filter((x) => x.verb === "set");
  let setStart = sets().length;
  await num.fill("85"); await num.press("Enter"); await idle();
  assert.deepEqual(sets().slice(setStart), [{ verb: "set", args: ["rule.usage.lightAt", "85"] }]);
  setStart = sets().length;
  await num.fill("90"); await num.press("Tab"); await idle();
  assert.deepEqual(sets().slice(setStart), [{ verb: "set", args: ["rule.usage.lightAt", "90"] }]);
  setStart = sets().length;
  await num.fill("7"); await num.press("Enter"); await idle();
  assert.equal(sets().length, setStart);
  assert.equal(await num.getAttribute("aria-invalid"), "");
  const search = await page.evaluate(() => S.rules.catalog.find((r) => r.key === "builder.ciTriggerText").label);
  await page.fill("#setFind", search);
  const text = page.locator('#rules input[data-rule="builder.ciTriggerText"]');
  setStart = sets().length;
  await text.fill("run ci"); await text.press("Enter"); await idle();
  assert.deepEqual(sets().slice(setStart), [{ verb: "set", args: ["rule.builder.ciTriggerText", "run ci"] }]);
  if (width === 390) {
    await page.fill("#setFind", "");
    await page.evaluate(() => { location.hash = "#builder"; });
    await page.waitForSelector("#p-builder.on>.route-section-picker select");
    await page.evaluate(() => { tabMark("builder", "issues", 17, "warn", "x"); tabMark("builder", "upkeep", "Stopped", "bad", "x"); tabsSync("builder"); });
    const strip = await page.locator("#p-builder>.route-section-picker select").evaluate(s => ({ over: document.documentElement.scrollWidth-innerWidth, short: s.getBoundingClientRect().height<44, stopped: /Stopped/.test(s.textContent) }));
    assert.deepEqual(strip, { over: 0, short: false, stopped: true });
  }
  // Last, on its own data: One question, one look (2.34): the best answer is picked, another answer sends its own verb, and a card that is hard to
  // read is asked for by its hash when it is opened, never on a redraw.
  {
    const { makePlainCards } = await import("../server/plain-cards.mjs");
    const plain = makePlainCards({ dataDir: ".", demo: true, demoAnswers: demo.plainAnswers }).attach(demo.state());
    const issues = plain.builderDetail.skipped.filter((s) => s.decision), moves = plain.projects;
    const sent = async (n, ok = () => true) => { for (let i = 0; i < 100 && posts.filter(ok).length < n; i++) await page.waitForTimeout(50); await idle(); }; // a request leaves the page a moment after the click
    Object.assign(state, { needsYou: plain.needsYou, builderDetail: { ...state.builderDetail, skipped: issues }, projects: moves }); // what the page reads again after an action
    await page.evaluate(([needs, skipped, projects]) => { S.needsYou = needs; S.builderDetail.skipped = skipped; S.projects = projects; location.hash = "#overview"; render(); }, [plain.needsYou, issues, moves]);
    reply = () => ({ json: { ok: true, output: "ok" } });
    const box = (q) => page.locator("#needs .need", { hasText: q }), a = box("Should the address stay on the box label?"), old = box("Should the weekly revenue chart"), from = posts.length;
    assert.equal(await a.locator(".qcard").evaluate(e=>e.open),false,"decision details stay collapsed until the user opens them");
    if (!(await a.locator(".qcard").evaluate((e) => e.open))) await a.locator(".qcard > summary").click(); // the first card starts open
    assert.match(await a.innerText(), /The label on each box is too full\.[^]*For example:[^]*Today[^]*After the best answer[^]*Take the address off[^]*Best[^]*But: A lost box[^]*Pitwall picks this\.[^]*Not checked:[^]*how often a box gets lost/);
    assert.equal(await a.locator(".pqgo .primary").innerText(), "Take the address off");
    const low = await a.evaluate((el) => Math.min(...[...el.querySelectorAll(".dopt, .pqgo button, .pqgo .btn")].map((x) => x.getBoundingClientRect().height)));
    assert.ok(low >= (width < 821 ? 44 : 40), `big targets, the smallest is ${low}`);
    await a.locator('.dopt input[value="1"]').check();
    assert.equal(await a.locator(".pqgo .primary").innerText(), "Make the words smaller");
    assert.equal(posts.length, from, "reading and picking send nothing");
    await a.locator(".pqgo .primary").click(); await sent(from + 1);
    assert.deepEqual(posts.slice(from), [{ verb: "jam-pick", args: ["1200", "1"] }]);
    await old.locator(".qcard > summary").click(); await sent(from + 2);
    assert.deepEqual(posts.slice(from + 1), [{ hash: plain.needsYou.find((c) => /weekly revenue/.test(c.text)).plainView.hash }]);
    assert.match(await old.innerText(), /This card is not in plain words yet\./);
    await page.evaluate(() => { S.needsYou = S.needsYou.map((c) => ({ ...c })); render(); }); await idle();
    assert.equal(posts.length, from + 2, "a redraw asks for nothing");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scroll with cards open");
    await old.locator(".pqfold > summary").click(); assert.match(await old.innerText(), /rebase onto the new schema[^]*Risk: shops see no chart until then/);
    await page.evaluate(() => { location.hash = "#builder/issues"; render(); });
    const n = posts.length; await page.click('[data-dopen="416"]'); await page.click('[data-dp="416"][value="1"]');
    assert.match(await page.innerText('[data-row="416"]'), /The list says 18:40\. The mail says 6:40 PM\./); await page.click('[data-dgo="416:1"]'); await sent(1, (x) => x.verb === "decide" && x.args[0] === "416");
    assert.deepEqual(posts.slice(n).filter((x) => x.verb !== "decide-list"), [{ verb: "decide", args: ["416", "1", "1002"] }]);
    await page.evaluate(() => { location.hash = "#prs"; render(); }); await page.waitForTimeout(200);
    await page.evaluate(() => { $("pickArea").open = true; const d = document.querySelector(".pkpr"); if (!d.open) d.querySelector("summary").click(); });
    const k = posts.length, pk = page.locator(".pkcard").first(); assert.match(await pk.innerText(), /When should the shop stop trying\?[^]*A buyer gets money back/);
    reply = () => ({ json: { ok: true, output: "ok", pick: null } }); await pk.locator('input[value="1"]').check(); await page.locator('.pkcard [data-pk-act="review"]').first().click(); await sent(1, (x) => x.verb === "draft");
    assert.deepEqual(posts.slice(k).filter((x) => x.verb !== "decide-list").map((x) => [x.verb, x.choice]), [["draft", 1]]);
  }
  assert.deepEqual(errors, []);
  await page.close();
  console.log("Dashboard action checks passed at", width);
}

(async () => {
  const browser = await chromium.launch();
  try { for (const width of [390, 1440]) await check(browser, width); }
  finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
