import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { createHash } from "node:crypto";
import { desktopStatus, desktopToolPrompt, takeLock, verifyNamedCheck } from "./desktop-tools.mjs";

test("fresh, unsupported and verified desktop installs expose the right capabilities", async () => {
  const folder = await mkdtemp(join(tmpdir(), "pitwall-desktop-test-"));
  try {
    const supported = { supported: true };
    assert.deepEqual(await desktopStatus(folder, { supported: false }), { state: "unsupported" });
    assert.equal((await desktopStatus(folder, supported)).state, "off");
    assert.equal(await desktopToolPrompt("build", folder, supported), "");
    const target = join(folder, "desktop-tools", "freefall", "v0.3.0");
    const freefall = join(target, "files", "PFiles64", "Freefall");
    await mkdir(join(target, "client"), { recursive: true });
    await mkdir(join(freefall, "brain", "python"), { recursive: true });
    await writeFile(join(target, "client", "freefall-windows.exe"), "");
    await writeFile(join(freefall, "brain", "python", "python.exe"), "");
    await writeFile(join(target, "PitwallBackgroundFixture.exe"), "");
    await writeFile(join(target, "verified.json"), JSON.stringify({ version: "v0.3.0", status: "verified" }));
    assert.equal((await desktopStatus(folder, supported)).state, "verified");
    assert.match(await desktopToolPrompt("fix", folder, supported), /freefall-background-pilot/);
    assert.equal(await desktopToolPrompt("merge", folder, supported), "");
    assert.equal(await desktopToolPrompt("fix", folder, { ...supported, builder: "cli" }), "");
    assert.match(await desktopToolPrompt("fix", folder, { ...supported, builder: "claude" }), /freefall-background-pilot/);
    const brain = "ws://127.0.0.1:8765/v1/session";
    const named = { id: "fixture", name: "Fixture test", app: "Fixture", request: "Press Verify", proof: { path: join(folder, "out"), equals: "verified" } };
    await writeFile(join(folder, "desktop-tools.json"), JSON.stringify({ enabled: true, brain, checks: [named] }));
    assert.deepEqual((await desktopStatus(folder, supported)).checks, []);
    const receipt = createHash("sha256").update(JSON.stringify(["v0.3.0", brain, named])).digest("hex");
    await writeFile(join(target, "check-fixture.json"), receipt);
    assert.deepEqual((await desktopStatus(folder, supported)).checks, [{ id: named.id, name: named.name }]);
    assert.match(await desktopToolPrompt("fix", folder, supported), /Fixture test/);
    await writeFile(join(folder, "desktop-tools.json"), JSON.stringify({ enabled: true, brain, checks: [{ ...named, request: "Different action" }] }));
    assert.deepEqual((await desktopStatus(folder, supported)).checks, []);
    await writeFile(join(folder, "desktop-tools.json"), JSON.stringify({ enabled: true, brain: "ws://example.org:8765/v1/session", checks: [named] }));
    assert.deepEqual((await desktopStatus(folder, supported)).checks, []);
    await writeFile(named.proof.path, "verified");
    assert.equal((await verifyNamedCheck(target, { ...named, brain }, async () => {})).status, "unverified");
    assert.equal((await verifyNamedCheck(target, { ...named, brain }, async () => { throw Error("offline"); })).status, "unavailable");
    await writeFile(named.proof.path, "previous");
    assert.equal((await verifyNamedCheck(target, { ...named, brain }, async (file, args) => {
      assert.equal(file, join(target, "client", "freefall-windows.exe"));
      assert.deepEqual(args, ["--brain", brain, "--mode", "background", "--private", "Fixture", "--seconds", "20", "--text", "Press Verify"]);
      await new Promise((done) => setTimeout(done, 50));
      await writeFile(named.proof.path, "verified");
    })).status, "verified");
    await writeFile(named.proof.path, "previous");
    assert.equal((await verifyNamedCheck(target, { ...named, brain, yes: true }, async (file, args) => {
      assert.equal(args.at(-1), "--yes");
      await new Promise((done) => setTimeout(done, 50));
      await writeFile(named.proof.path, "verified");
    })).status, "verified");
    await writeFile(join(folder, "desktop-tools.json"), JSON.stringify({ enabled: true, captureApproved: true, brain, checks: [named] }));
    assert.deepEqual((await desktopStatus(folder, supported)).checks, [], "approving capture needs a new verification");
    const lock = join(folder, "busy");
    const first = await takeLock(lock);
    assert.ok(first);
    assert.equal(await takeLock(lock), null, "a running check keeps its lock");
    await first.close();
    await writeFile(lock, "999999");
    const stale = await takeLock(lock, () => false);
    assert.ok(stale, "a lock left by a stopped process is taken over");
    await stale.close();
  } finally {
    if (resolve(folder).startsWith(resolve(tmpdir()) + sep)) await rm(folder, { recursive: true, force: true });
  }
});