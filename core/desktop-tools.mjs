import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { access, copyFile, mkdir, mkdtemp, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const script = fileURLToPath(import.meta.url);
const platformSupported = () => process.platform === "win32" && process.arch === "x64";
const version = "v0.3.0";
const download = `https://github.com/walidboulanouar/freefall/releases/download/${version}/Freefall-windows-x64.msi`;
const digest = "3d8e58fe9de50db96f83176f8855cac56ed002b3a0c885660820832f03c96da9";
const id = "freefall-background-pilot";
const runQuiet = (file, args, options = {}) => exec(file, args, {
  shell: false, windowsHide: true, timeout: 30_000, maxBuffer: 128 * 1024, ...options,
});
const folderFor = (folder) => join(folder, "desktop-tools", "freefall", version);
const extractedClient = (dir) => join(dir, "files", "PFiles64", "Freefall", "bin", "freefall-windows.exe");
const clientFor = (dir) => join(dir, "client", "freefall-windows.exe");
const pythonFor = (dir) => join(dir, "files", "PFiles64", "Freefall", "brain", "python", "python.exe");
const fixtureFor = (dir) => join(dir, "PitwallBackgroundFixture.exe");
const receiptFor = (dir) => join(dir, "verified.json");
const exists = (file) => access(file).then(() => true, () => false);
const safe = (s) => String(s).replaceAll("'", "''");
class SetupError extends Error {}
const checkId = /^[a-z][a-z0-9-]{0,47}$/;
const appName = /^[a-z0-9][a-z0-9 ._-]{0,79}$/i;

async function savedChecks(folder) {
  try {
    const raw = JSON.parse(await readFile(join(folder, "desktop-tools.json"), "utf8"));
    const url = new URL(raw.brain);
    if (raw.enabled !== true || !Array.isArray(raw.checks) || url.protocol !== "ws:" ||
        url.hostname !== "127.0.0.1" || !url.port || url.pathname !== "/v1/session" ||
        url.username || url.password || url.search || url.hash) return [];
    const checks = raw.checks.filter((c) => c && typeof c.id === "string" && checkId.test(c.id) && c.id !== id &&
      typeof c.name === "string" && c.name.length >= 1 && c.name.length <= 100 && !/[\r\n]/.test(c.name) &&
      typeof c.app === "string" && appName.test(c.app) && typeof c.request === "string" &&
      c.request.trim().length > 0 && c.request.length <= 500 && typeof c.proof?.path === "string" &&
      isAbsolute(c.proof.path) && typeof c.proof.equals === "string" && c.proof.equals.length > 0 && c.proof.equals.length <= 500);
    if (new Set(checks.map((c) => c.id)).size !== checks.length) return [];
    const local = [], yes = raw.captureApproved === true;
    for (const c of checks) {
      const key = createHash("sha256").update(JSON.stringify([version, url.href, c, ...(yes ? [true] : [])])).digest("hex");
      const receipt = join(folderFor(folder), `check-${c.id}.json`);
      const verified = await readFile(receipt, "utf8").then((text) => text === key, () => false);
      local.push({ ...c, brain: url.href, yes, key, receipt, verified });
    }
    return local;
  } catch { return []; }
}

async function readProof(path) {
  try {
    const file = await open(path, "r");
    try {
      const meta = await file.stat({ bigint: true });
      if (!meta.isFile() || meta.size > 4096n) return null;
      return { text: await file.readFile("utf8"), stamp: `${meta.ino}/${meta.mtimeNs}/${meta.ctimeNs}` };
    } finally { await file.close(); }
  } catch { return null; }
}

export async function verifyNamedCheck(dir, check, invoke = runQuiet) {
  const before = await readProof(check.proof.path);
  try {
    await invoke(clientFor(dir), ["--brain", check.brain, "--mode", "background", "--private",
      check.app, "--seconds", "20", "--text", check.request, ...(check.yes === true ? ["--yes"] : [])]);
    const after = await readProof(check.proof.path);
    if (!after || after.text !== check.proof.equals || after.stamp === before?.stamp) {
      return { status: "unverified", reason: "The app did not produce fresh proof." };
    }
    return { status: "verified", check: check.id };
  } catch {
    return { status: "unavailable", reason: "The local Freefall service or dedicated app could not complete the check." };
  }
}

export async function desktopStatus(folder, { supported = platformSupported() } = {}) {
  if (!supported) return { state: "unsupported" };
  const dir = folderFor(folder);
  let verified = false;
  try {
    const receipt = JSON.parse(await readFile(receiptFor(dir), "utf8"));
    verified = receipt.version === version && receipt.status === "verified" &&
      await exists(clientFor(dir)) && await exists(pythonFor(dir)) && await exists(fixtureFor(dir));
  } catch {}
  return {
    state: verified ? "verified" : "off",
    checks: verified ? (await savedChecks(folder)).filter((c) => c.verified).map(({ id, name }) => ({ id, name })) : [],
    setup: `node '${safe(script)}' setup '${safe(folder)}'`,
    ...(verified ? { disable: `node '${safe(script)}' disable '${safe(folder)}'` } : {}),
  };
}

export async function desktopToolPrompt(kind, folder, { builder, ...deps } = {}) {
  if (!["build", "fix", "finish"].includes(kind) || builder === "cli") return "";
  const status = await desktopStatus(folder, deps);
  if (status.state !== "verified") return "";
  return [
    `Optional Windows desktop tool: ${id} verifies background input and focus in an isolated test window.`,
    `Choose it only to diagnose desktop automation. Run node "${script}" check "${folder}" ${id}.`,
    "The diagnostic runs offline. Treat only status verified as evidence. If unavailable, continue the job with its usual tools.",
    ...status.checks.map((c) => `Optional operator-verified desktop check ${c.id} (${c.name}). Use the same command with ID ${c.id} only if it directly matches the job.`),
  ].join("\n");
}

const fixture = `using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Runtime.InteropServices;
class Fixture : Form {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    readonly Timer focusTimer = new Timer { Interval = 30 };
    protected override CreateParams CreateParams {
        get { var p = base.CreateParams; p.ExStyle |= 0x08000000; return p; }
    }
    protected override bool ShowWithoutActivation { get { return true; } }
    Fixture(string file) {
        Text = "Pitwall background proof fixture";
        ClientSize = new Size(380,100);
        StartPosition = FormStartPosition.Manual;
        Location = new Point(36,36);
        var button = new Button { Text = "Verify", Name = "verify", Bounds = new Rectangle(18,18,100,40) };
        button.Click += (s,e) => File.WriteAllText(file, "verified");
        Controls.Add(button);
        focusTimer.Tick += (s,e) => {
            if (GetForegroundWindow() == Handle) File.WriteAllText(file + ".focus", "focused");
        };
        Shown += (s,e) => focusTimer.Start();
        Activated += (s,e) => File.WriteAllText(file + ".focus", "activated");
    }
    [STAThread] static void Main(string[] args) {
        Application.EnableVisualStyles();
        Application.Run(new Fixture(args[0]));
    }
}`;

const brainSource = `import asyncio, pathlib, sys
from freefall.config import Config
from freefall.server import Hub
from websockets.asyncio.server import serve

async def fixture_brain():
    cfg = Config(provider="fake:scripted", decider="fake", stt="fake:search", data_dir=pathlib.Path(sys.argv[1]))
    hub = Hub(cfg)
    async with serve(hub.websocket, "127.0.0.1", 0, max_size=8 << 20, origins=[None]) as server:
        print(server.sockets[0].getsockname()[1], flush=True)
        await asyncio.to_thread(sys.stdin.read)

asyncio.run(fixture_brain())
`;

function portFrom(child) {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const timeout = setTimeout(() => reject(new Error("The offline Freefall service did not start.")), 8000);
    child.once("error", () => { clearTimeout(timeout); reject(new Error("The offline Freefall service could not launch.")); });
    child.once("exit", () => { clearTimeout(timeout); reject(new Error("The offline Freefall service exited.")); });
    child.stdout.on("data", (part) => {
      buffer += part;
      const match = buffer.match(/^(\d+)\r?\n/);
      if (match) { clearTimeout(timeout); resolve(match[1]); }
    });
  });
}

function waitForExit(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((done) => {
    const fallback = setTimeout(done, 2500);
    child.once("close", () => { clearTimeout(fallback); done(); });
    child.kill();
  });
}

export async function verifyDesktop(dir) {
  const work = await mkdtemp(join(tmpdir(), "pitwall-desktop-"));
  const proof = join(work, "proof.txt");
  let view, brain;
  const started = Date.now();
  try {
    const plan = join(work, "plan.txt"), source = join(work, "offline.py");
    await writeFile(plan, 'press #5\ndone "finished"\n');
    await writeFile(source, brainSource);
    view = spawn(fixtureFor(dir), [proof], { shell: false, stdio: "ignore" });
    const launched = new Promise((resolve, reject) => {
      view.once("spawn", resolve); view.once("error", reject);
    });
    brain = spawn(pythonFor(dir), ["-I", "-B", source, work], {
      shell: false, windowsHide: true, stdio: ["pipe", "pipe", "ignore"],
      env: { ...process.env, FREEFALL_FAKE_SCRIPT_FILE: plan },
    });
    brain.stdin.on("error", () => {});
    const [port] = await Promise.all([portFrom(brain), launched]);
    await new Promise((resolve) => setTimeout(resolve, 700));
    await runQuiet(clientFor(dir), ["--brain", `ws://127.0.0.1:${port}/v1/session`, "--mode", "background",
      "--private", "PitwallBackgroundFixture", "--seconds", "15", "--text", "Press Verify in the Pitwall fixture", "--yes"], { timeout: 20_000 });
    if ((await readFile(proof, "utf8").catch(() => "")) !== "verified" || await exists(proof + ".focus")) {
      return { status: "unverified", reason: "No confirmed button press with unchanged focus." };
    }
    return { status: "verified", version, hostedModelCalls: 0, elapsedMs: Date.now() - started };
  } catch {
    return { status: "unavailable", reason: "Freefall could not finish its background check in this Windows session." };
  } finally {
    brain?.stdin.end();
    await Promise.all([waitForExit(view), waitForExit(brain)]);
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

async function setup(folder) {
  const dir = folderFor(folder);
  await mkdir(dir, { recursive: true });
  const msi = join(dir, "freefall.msi"), unpacked = join(dir, "files");
  if (!await exists(extractedClient(dir)) || !await exists(pythonFor(dir))) {
    const res = await fetch(download, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new SetupError("The pinned Freefall download did not respond.");
    const bytes = Buffer.from(await res.arrayBuffer());
    if (createHash("sha256").update(bytes).digest("hex") !== digest) throw new SetupError("The Freefall download did not match the pinned checksum.");
    await writeFile(msi, bytes);
    await runQuiet(join(process.env.SystemRoot, "System32", "msiexec.exe"),
      ["/a", `"${msi}"`, "/qn", `TARGETDIR="${unpacked}"`], { timeout: 90_000, windowsVerbatimArguments: true });
    await rm(msi, { force: true });
  }
  await mkdir(join(dir, "client"), { recursive: true });
  await copyFile(extractedClient(dir), clientFor(dir));
  const source = join(dir, "fixture.cs");
  await writeFile(source, fixture);
  await runQuiet(join(process.env.SystemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
    ["/nologo", "/target:winexe", `/out:${fixtureFor(dir)}`, "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll", source]);
  const result = await verifyDesktop(dir);
  const receipt = receiptFor(dir);
  if (result.status === "verified") {
    await writeFile(receipt + ".tmp", JSON.stringify(result));
    await rename(receipt + ".tmp", receipt);
  } else {
    await rm(receipt, { force: true });
  }
  return result;
}

const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === "EPERM"; }
};

export async function takeLock(lock, isAlive = alive) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const claim = await open(lock, "wx").catch(() => null);
    if (claim) {
      await claim.writeFile(String(process.pid));
      return claim;
    }
    const owner = Number(await readFile(lock, "utf8").catch(() => ""));
    if (Number.isSafeInteger(owner) && owner > 0 && isAlive(owner)) return null;
    await rm(lock, { force: true });
  }
  return null;
}

export async function desktopCommand(action, folder, requested) {
  if (!platformSupported() || !["setup", "check", "verify", "disable"].includes(action)) {
    return { status: "unavailable", reason: "This optional tool supports Windows x64 and named background checks only." };
  }
  if (action !== "setup" && action !== "disable" && (await desktopStatus(folder)).state !== "verified") {
    return { status: "unavailable", reason: "Run the local setup check first." };
  }
  const named = requested !== id && (action === "check" || action === "verify")
    ? (await savedChecks(folder)).find((c) => c.id === requested) : null;
  if (action === "verify" && !named || action === "check" && requested !== id && !named?.verified) {
    return { status: "unavailable", reason: "This desktop check has not passed local verification." };
  }
  const dir = folderFor(folder), lock = join(dir, "busy");
  if (action === "disable") {
    await rm(receiptFor(dir), { force: true });
    return { status: "disabled" };
  }
  await mkdir(dir, { recursive: true });
  const claim = await takeLock(lock);
  if (!claim) return { status: "unavailable", reason: "Another local desktop check is running." };
  try {
    if (action === "setup") return await setup(folder);
    if (!named) return await verifyDesktop(dir);
    const result = await verifyNamedCheck(dir, named);
    if (action === "verify") {
      if (result.status === "verified") {
        await writeFile(named.receipt + ".tmp", named.key);
        await rename(named.receipt + ".tmp", named.receipt);
      } else await rm(named.receipt, { force: true });
    }
    return result;
  }
  finally { await claim.close(); await rm(lock, { force: true }); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [action, folder, requested] = process.argv.slice(2);
  const result = folder ? await desktopCommand(action, resolve(folder), requested)
    .catch((error) => ({ status: "unavailable", reason: error instanceof SetupError ? error.message : error?.killed ? "The local setup timed out." : "Local setup could not prepare the Windows tool." }))
    : { status: "unavailable", reason: "Open Setup in Pitwall for your local setup command." };
  console.log(JSON.stringify(result));
  if (!["verified", "disabled"].includes(result.status)) process.exitCode = 1;
}