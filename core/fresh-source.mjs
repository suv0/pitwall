// fresh-source.mjs: bring a local checkout to the verified tip of a remote branch before a job reads it, walking other
// paths when one is blocked (pathways.mjs): fetch origin, fetch over https, other local checkouts of the same repository,
// a fresh clone into a temp folder, then a model diagnosis that may only say retry, wait or re-run a path. A permission
// refusal ends the ladder (never gone round). Never an old copy in silence: a failed result means the job does not run,
// and record() writes one needs-you alert (removed again on the next good refresh) and one Activity line.
//
//   cfg = { docs: <local checkout>, repo: "owner/name", branch, seconds: [other checkouts], alert, events, last, label }
//   const r = await ensure({ cfg, objectsOnly, diagnose, deadlineMs })   (hold a lock around it: two refreshes of one copy never run at once)  -> { ok, sha, short, path, via, tip, tried, why, denied }
//   record(r, { cfg, strict })
import { execFileSync } from "node:child_process";
import { writeFileSync, appendFileSync, rmSync, existsSync, mkdtempSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { tryPaths } from "./pathways.mjs";

const realExec = (cmd, args, timeout = 120_000) => execFileSync(cmd, args, { encoding: "utf8", timeout, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();
const SHA = /^[0-9a-f]{40}$/;

export async function ensure({ exec: rawExec = realExec, cfg, objectsOnly = false, diagnose = null, sleep = async () => {}, exists = existsSync, tempDir = () => mkdtempSync(join(tmpdir(), "fresh-source-")), deadlineMs = 300_000 } = {}) {
  // One overall deadline (callers wait 600 s: the lock up to 180 s, then this): no step or diagnosis starts after it,
  // none runs past it, and the diagnosis only starts with 130 s left.
  const end = Date.now() + deadlineMs;
  const exec = (cmd, args, timeout = 120_000) => { const left = end - Date.now(); if (left < 5_000) throw Error("fresh-docs deadline reached"); return rawExec(cmd, args, Math.min(timeout, left)); };
  const sleepCapped = async (ms) => sleep(Math.max(0, Math.min(ms, end - Date.now() - 30_000)));
  const git = (...a) => exec("git", ["-C", cfg.docs, ...a]);
  const url = `https://github.com/${cfg.repo}.git`;
  const tip = await tryPaths([
    { name: "ls-remote origin", run: () => { const s = git("ls-remote", "origin", `refs/heads/${cfg.branch}`).split(/\s+/)[0]; if (!SHA.test(s)) throw Error(`no ${cfg.branch} on origin`); return s; } },
    { name: "ls-remote https", run: () => { const s = git("ls-remote", url, `refs/heads/${cfg.branch}`).split(/\s+/)[0]; if (!SHA.test(s)) throw Error(`no ${cfg.branch} over https`); return s; } },
    { name: "gh api", run: () => { const s = exec("gh", ["api", `repos/${cfg.repo}/commits/${cfg.branch}`, "--jq", ".sha"]); if (!SHA.test(s)) throw Error("gh api gave no sha"); return s; } },
  ], { diagnose, sleep: sleepCapped, timeLeft: () => end - Date.now(), goal: `the newest commit id of ${cfg.repo} ${cfg.branch}` });
  if (!tip.ok) return { ok: false, path: cfg.docs, tried: tip.tried, denied: tip.denied, diagnosis: tip.diagnosis, why: `cannot read the ${cfg.branch} tip: ${tip.why}` };
  const sha = tip.value;
  const has = () => { try { git("cat-file", "-e", `${sha}^{commit}`); return true; } catch { return false; } };
  let head = ""; try { head = git("rev-parse", "HEAD"); } catch {}
  const clean = () => { try { return !git("status", "--porcelain"); } catch { return false; } };
  if (objectsOnly ? has() : head === sha && clean()) return { ok: true, sha, short: sha.slice(0, 7), path: cfg.docs, via: "already", tip: tip.via, tried: tip.tried };
  const need = (what) => { if (!has()) throw Error(`${what} ran but commit ${sha.slice(0, 7)} is still missing`); return true; };
  const steps = [
    { name: "fetch origin", run: () => { git("fetch", "-q", "origin", cfg.branch); return need("fetch origin"); } },
    { name: "fetch https", run: () => { git("fetch", "-q", url, cfg.branch); return need("fetch https"); } },
    { name: "second checkout", run: () => {
      const errs = [];
      for (const s of cfg.seconds.filter((p) => exists(p))) {
        try { try { exec("git", ["-C", s, "fetch", "-q", "origin", cfg.branch]); } catch {} git("fetch", "-q", s, `+refs/remotes/origin/${cfg.branch}:refs/pitwall/fresh`); if (has()) return true; errs.push(`${s}: no tip`); }
        catch (e) { errs.push(`${s}: ${String(e.message ?? e).split("\n")[0]}`); }
      }
      throw Error(errs.length ? errs.join("; ").slice(0, 300) : "no second checkout on this machine");
    } },
    { name: "temp clone", run: () => {
      const dir = tempDir();
      try { exec("git", ["clone", "-q", "--no-checkout", "--reference", cfg.docs, url, join(dir, "c")], 300_000); git("fetch", "-q", join(dir, "c"), `+refs/heads/${cfg.branch}:refs/pitwall/fresh`); return need("temp clone"); }
      finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
    } },
  ];
  const got = await tryPaths(steps, { diagnose, sleep: sleepCapped, timeLeft: () => end - Date.now(), goal: `commit ${sha} of ${cfg.repo} in the local copy ${cfg.docs}` });
  const tried = [...tip.tried, ...got.tried];
  if (!got.ok) return { ok: false, sha, path: cfg.docs, tried, denied: got.denied, diagnosis: got.diagnosis, why: `cannot get ${cfg.branch} ${sha.slice(0, 7)}: ${got.why}` };
  if (!objectsOnly) {
    try { git("checkout", "-q", "--detach", "--force", sha); git("clean", "-fdxq"); } catch (e) { return { ok: false, sha, path: cfg.docs, tried, why: `checkout of ${sha.slice(0, 7)} failed: ${String(e.message ?? e).split("\n")[0]}` }; }
    let now = ""; try { now = git("rev-parse", "HEAD"); } catch {}
    if (now !== sha) return { ok: false, sha, path: cfg.docs, tried, why: `copy is on ${now.slice(0, 7) || "nothing"} after checkout, not ${sha.slice(0, 7)}` };
  }
  return { ok: true, sha, short: sha.slice(0, 7), path: cfg.docs, via: got.via, tip: tip.via, tried, diagnosis: got.diagnosis ?? null };
}

// Side effects of a result: the last-run file, one Activity line when a fallback was needed or it failed, and the one
// needs-you alert (written on failure, removed on success).
export function record(r, { cfg, strict = false } = {}) {
  try { writeFileSync(cfg.last, JSON.stringify({ at: new Date().toISOString(), ...r }, null, 1)); } catch {}
  const fell = r.ok && r.via !== "already" && r.via !== "fetch origin";
  if (fell || !r.ok) try { appendFileSync(cfg.events, JSON.stringify({ t: new Date().toISOString(), part: cfg.part ?? "source", kind: r.ok ? "fix" : "stuck", msg: r.ok ? `${cfg.label ?? "Source"} ${r.short} reached by ${r.via} after ${r.tried.map((t) => t.name).join(", ")} failed` : `${cfg.label ?? "Source"} not refreshed${strict ? ", the job did not start" : ""}: ${r.why}` }) + "\n"); } catch {}
  try {
    if (r.ok) { if (existsSync(cfg.alert)) unlinkSync(cfg.alert); }
    else writeFileSync(cfg.alert, [`**Pitwall: the latest ${cfg.label ?? "source"} could not be fetched, so jobs that read it wait.**`, "", `Needs you: ${r.denied ? "a permission or login refusal (Pitwall never goes round it)" : "every path failed"}.`, "", `Why: ${r.why}`, "", ...(r.tried ?? []).map((t) => `- ${t.name}: ${t.error}`), "", `Seen ${new Date().toISOString()}. Cleared by itself on the next good refresh.`].join("\n"));
  } catch {}
}

