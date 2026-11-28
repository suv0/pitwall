import { chromium } from "playwright-core";
import { readdirSync, renameSync, rmSync, mkdirSync } from "node:fs";
const exe = process.env.LOCALAPPDATA + "/ms-playwright/chromium_headless_shell-1148/chrome-win/headless_shell.exe";
const W = 1280, H = 800;
rmSync("vid", { recursive: true, force: true }); mkdirSync("vid");
const b = await chromium.launch({ executablePath: exe });
const ctx = await b.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: "vid", size: { width: W, height: H } } });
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
const p = await ctx.newPage();
const errs = []; p.on("pageerror", (e) => errs.push(String(e))); p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
const wait = (ms) => p.waitForTimeout(ms);
let at = { x: 640, y: 400 };
async function go(loc) {
  await loc.scrollIntoViewIfNeeded(); const box = await loc.boundingBox(); const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await p.mouse.move(x, y, { steps: 18 }); at = { x, y }; await wait(250);
}
async function click(loc) { await go(loc); await p.mouse.down(); await wait(90); await p.mouse.up(); }
const t0 = Date.now();
await p.goto("http://127.0.0.1:47810/#overview"); await p.waitForSelector(".need"); await p.mouse.move(700, 420);
await wait(2600);
await click(p.getByRole("button", { name: "Build again now" }));       // needs-you action
await wait(2600);
await click(p.locator('nav a[data-p="builder"]'));                     // Builder page
await wait(2800);
await click(p.locator('nav a[data-p="accounts"]'));                    // Accounts: cap stepper
await wait(1500);
const minus = p.locator('button[aria-label="lower Weekly cap"]').first();
await click(minus); await wait(900); await click(minus); await wait(900); await click(minus);
await wait(2200);
await click(p.locator('nav a[data-p="activity"]'));                    // Activity: show older
await wait(1600);
await p.mouse.move(760, 520, { steps: 14 }); for (let i = 0; i < 8; i++) { await p.mouse.wheel(0, 320); await wait(120); } await wait(900);
await click(p.getByRole("button", { name: /Show the last 7 days/ }));
await wait(1500);
await p.mouse.move(760, 520, { steps: 10 }); for (let i = 0; i < 6; i++) { await p.mouse.wheel(0, 300); await wait(140); } await wait(1800);
await wait(400);
console.log("seconds:", (Date.now() - t0) / 1000, "errors:", errs);
await ctx.close(); await b.close();
const f = readdirSync("vid").find((x) => x.endsWith(".webm")); renameSync("vid/" + f, "walkthrough.webm"); console.log("ok");
