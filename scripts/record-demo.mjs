// Records the README walkthrough and screenshots against the demo server (node server/server.mjs --demo).
// Needs playwright-core (with its Chromium: npx playwright-core install chromium) and ffmpeg on PATH.
// Works on Windows, macOS and Linux. Run from any folder that has playwright-core installed:
//   node <repo>/scripts/record-demo.mjs <repo>/docs
// PITWALL_CHROMIUM=<path> picks a browser binary; PITWALL_DEMO_URL picks the demo server (default :47810).
// Writes demo.gif, demo.mp4, overview.png, builder.png, settings.png, help.png, phone.png and phone/{overview,reviews,builder,accounts,activity,settings,help}.png into that folder.
import { chromium } from "playwright-core";
import { readdirSync, renameSync, rmSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
const OUT = process.argv[2] ?? "docs", URL = process.env.PITWALL_DEMO_URL || "http://127.0.0.1:47810";
const exe = process.env.PITWALL_CHROMIUM || undefined; // undefined = playwright's own Chromium
const W = 1280, H = 800, VID = join(OUT, "vid");
rmSync(VID, { recursive: true, force: true }); mkdirSync(VID, { recursive: true });
const b = await chromium.launch({ executablePath: exe });
const ctx = await b.newContext({ viewport: { width: W, height: H }, colorScheme: "dark", recordVideo: { dir: VID, size: { width: W, height: H } } });
// A visible pointer, since headless video has none.
await ctx.addInitScript(() => addEventListener("DOMContentLoaded", () => {
  const c = document.createElement("div");
  c.style.cssText = "position:fixed;left:0;top:0;width:22px;height:22px;z-index:99999;pointer-events:none;transform:translate(-100px,-100px);transition:transform .05s linear";
  c.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M4 2l15 11-7 1-4 7z" fill="#fff" stroke="#111" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  document.body.appendChild(c);
  addEventListener("mousemove", (e) => { c.style.transform = `translate(${e.clientX - 3}px,${e.clientY - 2}px)`; }, true);
  addEventListener("mousedown", () => { c.firstChild.style.transform = "scale(.85)"; }, true);
  addEventListener("mouseup", () => { c.firstChild.style.transform = ""; }, true);
}));
const v0 = Date.now(), p = await ctx.newPage();
const errs = []; p.on("pageerror", (e) => errs.push(String(e))); p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
const wait = (ms) => p.waitForTimeout(ms);
async function go(loc) { await loc.scrollIntoViewIfNeeded(); const box = await loc.boundingBox(); await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 14 }); await wait(150); }
async function click(loc) { await go(loc); await p.mouse.down(); await wait(90); await p.mouse.up(); }
const t0 = Date.now();
const hush = () => p.evaluate(() => { document.getElementById("toast").hidden = true; });
const nav = async (page) => { await hush(); await click(p.locator(`nav a[data-p="${page}"]`)); };
const tab = (page, t) => click(p.locator(`#p-${page} .tab[data-t="${t}"]`));
// 1. Overview: what needs you, then pause everything and undo it from the message
await p.goto(URL + "/#overview"); await p.waitForSelector(".need"); const lead = ((Date.now() - v0) / 1000 + 0.3).toFixed(2); await p.mouse.move(700, 420); await wait(1600);
await click(p.locator("#bPauseAll")); await wait(900);
await click(p.locator("#toastUndo")); await wait(700);
// 2. A decision on an issue: open its other answers, pick one, send it
await nav("builder"); await wait(600);
await tab("builder", "issues"); await wait(600);
await click(p.locator('[data-dopen="412"]')); await wait(800);
await click(p.locator('input[data-dp="412"]').nth(1)); await wait(900);
await click(p.locator('[data-dgo^="412:"]').first()); await wait(1600);
// 3. Reviews: Selective, pick one PR, see your picks, back to Auto, then the Team tab
await nav("reviews"); await wait(700);
await click(p.locator('[data-mode="reviews:selective"]')); await wait(900);
await click(p.getByRole("button", { name: "Keep as picks" })); await wait(700);
await hush(); await click(p.locator('#p-reviews [data-dn="review:1215"]')); await wait(700);
await hush(); await p.mouse.move(700, 420, { steps: 8 }); await p.mouse.wheel(0, -2000); await wait(1700);
await click(p.locator('[data-mode="reviews:auto"]')); await wait(700);
await hush(); await tab("reviews", "team"); await wait(1200);
// 4. Builder: the running jobs, one log in plain steps, your PRs, the issues of each repository, the analysis
await nav("builder"); await wait(400);
await tab("builder", "now"); await wait(900);
await click(p.locator('#p-builder [data-log="run:fix-1188-demo"]').first()); await wait(1700);
await click(p.locator("#dlgClose")); await wait(400);
await tab("builder", "prs"); await wait(1200);
await tab("builder", "issues"); await wait(500);
await click(p.locator('[data-isrepo="octo-org/specs"]')); await wait(700);
await click(p.locator('[data-isrepo="main"]')); await wait(500);
await go(p.locator('[data-dgo="414:0"]')); await wait(700);
await tab("builder", "analysis"); await wait(1200);
// 5. Accounts: the limit bars, then one account's row
await nav("accounts"); await wait(1200);
await click(p.locator("#p-accounts summary", { hasText: "Claude review" }).first()); await wait(1300);
// 6. Activity: what the agents did
await nav("activity"); await wait(1400);
// 7. Settings: who does the work, change one number, then Reset all
await nav("settings"); await wait(600);
await tab("settings", "who"); await wait(1400);
await tab("settings", "g-builder"); await wait(600);
await click(p.locator('input[data-rule="builder.waitForReviewsMin"]')); await p.keyboard.press("Control+A"); await p.keyboard.type("30", { delay: 120 }); await p.keyboard.press("Enter"); await wait(1000);
await hush(); await p.mouse.wheel(0, -2000); await wait(500);
await click(p.locator("[data-sreset]")); await wait(1000);
await click(p.locator("#cfmYes")); await wait(1000);
// 8. How it works: the round from issue to merge, then one scroll
await nav("help"); await p.mouse.move(700, 300, { steps: 12 }); await wait(2000);
await p.mouse.wheel(0, 650); await wait(1700);
console.log("seconds:", (Date.now() - t0) / 1000, "errors:", errs);
await ctx.close();
// Stills: a computer, then a phone
const desk = await b.newContext({ viewport: { width: W, height: H }, colorScheme: "dark" });
const d = await desk.newPage(); d.on("pageerror", (e) => errs.push(String(e))); d.on("console", (m) => m.type() === "error" && errs.push(m.text()));
const unfold = () => d.evaluate(() => document.querySelectorAll("#p-settings details").forEach((x) => (x.open = true)));
await d.goto(URL + "/#settings"); await d.waitForSelector("#p-settings .tabs .tab"); await d.waitForTimeout(1200);
await d.locator('#p-settings .tab[data-t="g-builder"]').click();
await unfold(); await d.locator('input[data-rule="builder.fixRounds24h"]').fill("5"); await d.keyboard.press("Enter"); await d.waitForTimeout(600);
await d.locator('[data-rule-choice="builder.ciTrigger"]').selectOption("comment"); await d.waitForTimeout(600);
await d.locator('#p-settings .tab[data-t="g-reviews"]').click();
await unfold(); await d.locator('button[data-set2="rule.review.finishPopup:false"]').click(); await d.waitForTimeout(600);
const ready = { overview: ".need", reviews: "#p-reviews .tabs .tab", builder: "#p-builder .tabs .tab", accounts: "#p-accounts summary", activity: '#p-activity [data-f="all"]', settings: "#p-settings .tabs .tab", help: "#tab-help-start" };
const still = async (page, name, file) => {
  await page.goto("about:blank"); await page.goto(URL + "/#" + name); await page.waitForSelector(ready[name]);
  if (name === "settings") await page.locator('#p-settings .tab[data-t="changed"]').click();
  await page.waitForTimeout(1200); await page.screenshot({ path: join(OUT, file) });
};
for (const name of ["overview", "builder", "settings", "help"]) await still(d, name, name + ".png");
await desk.close();
const phone = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: "dark", isMobile: true, hasTouch: true });
const q = await phone.newPage(); q.on("pageerror", (e) => errs.push(String(e))); q.on("console", (m) => m.type() === "error" && errs.push(m.text()));
mkdirSync(join(OUT, "phone"), { recursive: true });
await still(q, "overview", "phone.png");
for (const name of Object.keys(ready)) await still(q, name, join("phone", name + ".png"));
await phone.close(); await b.close();
console.log("errors:", errs);
const f = readdirSync(VID).find((x) => x.endsWith(".webm")); renameSync(join(VID, f), join(OUT, "walkthrough.webm")); rmSync(VID, { recursive: true, force: true });
const src = join(OUT, "walkthrough.webm");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", lead, "-i", src, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "26", "-movflags", "+faststart", join(OUT, "demo.mp4")]);
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", join(OUT, "demo.mp4"), "-vf", "fps=6,scale=900:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=160:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle", join(OUT, "demo.gif")]);
rmSync(src);
console.log("ok");
