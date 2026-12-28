// The panel server's own Settings rows ("panel.<path>"): switches and numbers kept in config.json, for any brain. The
// part of the key after "panel." is where the value sits in the file. The page can never set a command, a path, a
// login folder, a token or a web address: a row that depends on one only names it, in `needs`.
import { copyFileSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { checkNeeds, checkValue, needsOf, publicRow } from "../core/settings-rows.mjs";
import { settings as engineSettings } from "../core/docker-engine.mjs";
import { settings as notionSettings } from "../core/notion.mjs";
import { settings as syncSettings } from "../core/notion-sync.mjs";
import { readToken } from "../core/notion-api.mjs";
import { keepAliveSettings } from "./keepalive.mjs";

const isObj = (x) => x != null && typeof x === "object" && !Array.isArray(x);
const FILE = "in config.json first";
const when = (key) => ({ key, is: ["true"] });
const missing = (what, keys) => (keys.length ? `${what} (${keys.join(", ")}) ${FILE}` : null);
const doctorNeeds = (cfg) => (engineSettings(cfg).doctor.command ? null : `a command (dockerEngine.doctor.command) ${FILE}`);
const keepNeeds = (cfg) => missing("the heartbeat file and the start command", (({ heartbeat, start }) => [!heartbeat && "keepAlive.heartbeat", !start.length && "keepAlive.start"])(keepAliveSettings(cfg)).filter(Boolean));
function notionNeeds(cfg) {
  const s = notionSettings(cfg), n = cfg?.notion ?? {};
  if (n.write === true && n.writeWithoutAsking === true) return `notion.writeWithoutAsking set to false ${FILE}; with it on, this switch would let Pitwall write to Notion without asking you`;
  return missing("your Notion views", ["requests", "plan", "releases"].filter((k) => !s[k].view).map((k) => `notion.${k}.view`));
}
function syncNeeds(cfg) {
  const s = syncSettings(cfg), n = cfg?.notion?.sync ?? {};
  if (n.write === true && n.ask === false) return `notion.sync.ask set to true ${FILE}; with it off, this switch would let Pitwall write to Notion without asking you`;
  const at = (k) => (k === "dataSource" ? "notion.sync.dataSource" : `notion.${k}`);
  return missing("the Notion connection", [...s.missing.map(at), ...(readToken(s, process.env) ? [] : ["notion.sync.tokenFile"])]);
}
function mergeNeeds(cfg) {
  const n = cfg?.notion ?? {}, s = syncSettings({ ...cfg, notion: { ...n, sync: { ...n.sync, mergeUpdates: { ...n.sync?.mergeUpdates, on: true } } } }), at = (k) => (/^(dataSource|mergeUpdates)/.test(k) ? `notion.sync.${k}` : `notion.${k}`);
  return missing("the Notion token, the data source and the start time", [...(readToken(s, process.env) ? [] : ["notion.sync.tokenFile"]), ...s.missing.map(at)]);
}
const PC = { group: "PC and upkeep" }, NOTION = { group: "Notion", section: "Notion" };
export const ROWS = [
  { key: "panel.keepAlive.on", ...PC, section: "Keep running", label: "Panel restarts the brain's watch", type: "bool", default: true, needs: keepNeeds, read: (cfg) => keepAliveSettings(cfg).on,
    on: "When the watch's heartbeat goes stale, the panel runs the watch.", off: "Only your scheduler runs the watch.", help: "It runs the start command from keepAlive.start in config.json, with no shell. The Start button on Autopilot works either way." },
  { key: "panel.keepAlive.staleMin", ...PC, section: "Keep running", label: "Minutes without a heartbeat", help: "After this long the panel runs the watch.", type: "num", default: 3, min: 2, max: 60, unit: "min", showWhen: when("panel.keepAlive.on") },
  { key: "panel.keepAlive.maxPerHour", ...PC, section: "Keep running", label: "Failed starts before it stops trying", help: "Counted over one hour. The Autopilot row in Health then says so.", type: "num", default: 4, min: 1, max: 20, unit: "starts", showWhen: when("panel.keepAlive.on") },
  { key: "panel.priority.raise", ...PC, section: "Keep running", label: "Panel goes before background work", type: "bool", default: true,
    on: "The panel and its brain run a step above normal priority.", off: "The panel and its brain run at normal priority.", help: "Keeps the page quick on a busy PC. On Linux and macOS a normal user may not raise a priority; then nothing changes." },
  { key: "panel.plainCards.rewrite", ...PC, section: "Questions for you", label: "Say old questions again in plain words", type: "bool", default: true,
    on: "A question that is hard to read is said again in simple words when you open it, or when it is first in line.", off: "Such a question shows its first words, with a line that says so.", help: "It uses the cheapest model with room, once per question. The first words always stay one click away. Without a model set up nothing runs." },
  { key: "panel.plainCards.maxPerDay", ...PC, section: "Questions for you", label: "Questions said again in a day", help: "No more than this many in one day.", type: "num", default: 40, min: 1, max: 300, unit: "a day", showWhen: when("panel.plainCards.rewrite") },
  { key: "panel.dockerEngine.on", ...PC, section: "Docker", label: "Watch Docker's engine", type: "bool", default: false,
    confirm: "Every minute Pitwall checks Docker. When the engine stays down it starts Docker Desktop, or quits and restarts it. Your containers stop during that restart.",
    on: "Pitwall checks Docker every minute, and jobs that need it wait while it is down.", off: "Nobody checks Docker's engine.", help: "It never deletes data, resets Docker or changes its limits. A restart already under way finishes after you turn this off." },
  { key: "panel.dockerEngine.recover", ...PC, section: "Docker", label: "Restart Docker when its engine is down", type: "bool", default: true, showWhen: when("panel.dockerEngine.on"),
    confirm: "Pitwall will start, or quit and restart, Docker Desktop when its engine stays down. Your containers stop during that restart.",
    on: "Pitwall starts Docker Desktop, or quits and restarts it, 15 minutes apart.", off: "Pitwall only watches; you start Docker yourself.", help: "After two failed tries it slows down to one try an hour." },
  { key: "panel.dockerEngine.doctor.on", ...PC, section: "Docker", label: "Ask an agent when restarts fail", type: "bool", default: false, needs: doctorNeeds, read: (cfg) => engineSettings(cfg).doctor.on, showWhen: when("panel.dockerEngine.on"),
    confirm: "After two failed restarts, Pitwall runs the agent command from config.json on this PC. It gets Docker's logs, memory, disk and process list.",
    on: "After two failed restarts the agent looks once and picks from a fixed list of steps.", off: "No agent looks; one more restart is tried each hour.", help: "The list has no step that deletes data or resets Docker. The command is set only in config.json (dockerEngine.doctor.command)." },
  { key: "panel.dockerEngine.doctor.timeoutMin", ...PC, section: "Docker", label: "Agent time limit", help: "The agent is stopped after this long.", type: "num", default: 20, min: 2, max: 20, unit: "min", showWhen: when("panel.dockerEngine.doctor.on") },
  { key: "panel.dockerPorts.on", ...PC, section: "Docker", label: "Watch Docker's forwarded ports", type: "bool", default: false,
    confirm: "Pitwall tries a few localhost ports every minute. When all of them fail while Docker still answers, it restarts Docker Desktop. Your containers stop during that restart.",
    on: "Pitwall tries a few forwarded localhost ports every minute.", off: "Nobody checks the forwarded ports.", help: "Broken means every tried port failed across at least 3 containers, in at least two checks, while Docker itself answers." },
  { key: "panel.dockerPorts.heal", ...PC, section: "Docker", label: "Restart Docker when its ports break", type: "bool", default: true, showWhen: when("panel.dockerPorts.on"),
    confirm: "Pitwall will restart Docker Desktop when its forwarded ports break. Your containers stop during that restart.",
    on: "Pitwall restarts Docker Desktop when every tried port fails.", off: "Pitwall only notes it; builds and reviews still retry without losing a try.", help: "At most the number of restarts an hour set below." },
  { key: "panel.dockerPorts.maxPerHour", ...PC, section: "Docker", label: "Port restarts in an hour", help: "No more restarts of Docker Desktop than this in one hour.", type: "num", default: 2, min: 1, max: 6, unit: "restarts", showWhen: when("panel.dockerPorts.heal") },
  { key: "panel.cleanup.on", ...PC, section: "Cleanup", label: "Clean up leftover programs", type: "bool", default: false,
    confirm: "Every 5 minutes Pitwall looks for programs that finished jobs and closed agent sessions left behind, and stops them. At most 5 are stopped each time. While the PC is busy, a model also reads the name and command line of a heavy program nobody recognises, and Pitwall stops it if the model judges it safe. You can turn that part off after this.",
    on: "Every 5 minutes Pitwall looks for leftovers of finished jobs and closed sessions.", off: "Nothing looks for leftover programs.", help: "A program must be seen as left over twice in a row and be at least 20 minutes old. Windows, Docker, browsers, editors, running jobs and the words in cleanup.protect are never stopped." },
  { key: "panel.cleanup.live", ...PC, section: "Cleanup", label: "Stop what it finds", type: "bool", default: true, showWhen: when("panel.cleanup.on"),
    confirm: "Pitwall will stop leftover programs on this PC by itself, at most 5 every 5 minutes.",
    on: "Leftovers are stopped.", off: "A dry run: the log says what it would stop, and nothing is stopped.", help: "The list of stops is in proc-cleanup.json in the data folder." },
  { key: "panel.cleanup.askModel", ...PC, section: "Cleanup", label: "Ask a model about unknown heavy programs", type: "bool", default: true, showWhen: when("panel.cleanup.on"),
    confirm: "While the PC is busy, a model sees the name and command line of a heavy program nobody recognises, and may judge it safe to stop.",
    on: "While the PC is busy, a model judges a heavy program that no rule knows.", off: "A program no rule knows is left alone.", help: "It is stopped only on a clear yes. When the first model is unsure, a second one is asked." },
  { key: "panel.cleanup.busyPercent", ...PC, section: "Cleanup", label: "The PC counts as busy from", help: "Total CPU use. A model is asked only while the PC is this busy.", type: "num", default: 75, min: 30, max: 100, unit: "%", showWhen: when("panel.cleanup.askModel") },
  { key: "panel.cleanup.heavyPercent", ...PC, section: "Cleanup", label: "A program is heavy from", help: "CPU use of one program, where 100 is one full core.", type: "num", default: 50, min: 10, max: 1200, unit: "%", showWhen: when("panel.cleanup.askModel") },
  { key: "panel.cleanup.heavyMB", ...PC, section: "Cleanup", label: "Or uses this much memory", help: "A program over this counts as heavy too.", type: "num", default: 2048, min: 256, max: 65536, unit: "MB", showWhen: when("panel.cleanup.askModel") },
  { key: "panel.notion.on", ...NOTION, label: "Show Notion beside GitHub", type: "bool", default: false, needs: notionNeeds,
    on: "Pitwall reads your Notion requests, plan and releases in the background.", off: "Pitwall reads nothing from Notion here.", help: "Each read starts the agent command from config.json, with your Notion connection. Turning this on writes nothing without your yes. Whether Pitwall may prepare writes at all (notion.write) is set only in config.json." },
  { key: "panel.notion.everyMin", ...NOTION, label: "Read Notion every", help: "How often the background read runs.", type: "num", default: 30, min: 5, max: 1440, unit: "min", showWhen: when("panel.notion.on") },
  { key: "panel.notion.sync.on", ...NOTION, label: "Compare Notion with GitHub", type: "bool", default: false, needs: syncNeeds,
    on: "Pitwall compares your requests in Notion with your GitHub issues and pull requests.", off: "Nothing compares Notion with GitHub.", help: "Turning this on writes nothing without your yes. Whether Pitwall may offer writes at all (notion.sync.write) is set only in config.json." },
  { key: "panel.notion.sync.mergeUpdates.on", ...NOTION, label: "Merge updates only", type: "bool", default: false, needs: mergeNeeds,
    confirm: "When a pull request of yours is merged, Pitwall adds its links to the one Notion request that names it and moves the status forward. With writing and unattended on in config.json, this happens without asking you.",
    on: "Your merged pull requests update the one Notion request that names them. Only links and the status are written.", off: "A merge changes nothing in Notion by this switch.", help: "While it is on it replaces the full comparison above. It counts merges since the start time in config.json, also those made while it was off. The start time, writing, unattended, what counts as Done and the live branches are set only in config.json (notion.sync)." },
  { key: "panel.notion.sync.mergeUpdates.starts", ...NOTION, label: "Also while the work goes on", type: "bool", default: false, showWhen: when("panel.notion.sync.mergeUpdates.on"),
    confirm: "When work on an issue of yours starts, Pitwall adds the issue and pull request links to the one Notion request it belongs to and sets it to In progress. With writing on and unattended true in config.json, this happens without asking you; with \"merges\" there, only once a pull request of that request is merged.",
    on: "A request gets its issue link, its pull request link and In progress while the work goes on, not only after the merge.", off: "Nothing changes in Notion before a merge.", help: "Work means a build Pitwall is running, or an open pull request of yours. A new issue is tied by a line in its text: \"Notion request:\" and the request's number or link." },
  { key: "panel.notion.sync.everyMin", ...NOTION, label: "Compare every", help: "How often the comparison, or the check for merged pull requests, runs.", type: "num", default: 15, min: 5, max: 1440, unit: "min", showWhen: (cfg) => when(cfg?.notion?.sync?.on === true ? "panel.notion.sync.on" : "panel.notion.sync.mergeUpdates.on") },
];
const partsOf = (row) => row.key.split(".").slice(1);
const SECTIONS = [...new Set(ROWS.map((r) => partsOf(r)[0]))];
const at = (o, parts) => parts.reduce((x, k) => (isObj(x) && Object.hasOwn(x, k) ? x[k] : undefined), o);
function valueOf(row, cfg) {
  if (row.read) return row.read(cfg);
  const v = at(cfg, partsOf(row));
  if (row.type === "bool") return row.default ? v !== false : v === true;
  const n = Number(v);
  return v === undefined || v === null || !Number.isFinite(n) ? row.default : Math.min(row.max, Math.max(row.min, n));
}

export function editFile(file, edit, { copy = false } = {}) {
  let real = file, raw = null, mode = 0o600;
  try { real = realpathSync(file); raw = readFileSync(real, "utf8"); mode = statSync(real).mode; } catch (e) { if (e.code !== "ENOENT") throw Error("config.json could not be read, so nothing was changed"); }
  let o = {};
  if (raw !== null) try { o = JSON.parse(raw); } catch { o = null; }
  if (!isObj(o)) throw Error("config.json is not valid JSON, so nothing was changed. Repair the file first");
  edit(o);
  if (copy && raw !== null) copyFileSync(real, `${real}.bak-${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}`);
  const tmp = `${real}.${process.pid}.tmp`;
  try { writeFileSync(tmp, JSON.stringify(o, null, 2) + "\n", { mode }); renameSync(tmp, real); }
  catch (e) { try { unlinkSync(tmp); } catch {} throw Error(`config.json could not be saved (${e.code ?? e.message})`); }
}
function put(o, parts, value) {
  parts.slice(0, -1).forEach((k, i) => {
    if (!Object.hasOwn(o, k)) o[k] = {};
    if (!isObj(o[k])) throw Error(`${parts.slice(0, i + 1).join(".")} in config.json is not a block of settings, so nothing was changed`);
    o = o[k];
  });
  o[parts.at(-1)] = value;
}
function drop(o, parts) {
  const h = at(o, parts.slice(0, -1));
  if (!isObj(h) || !Object.hasOwn(h, parts.at(-1))) return false;
  delete h[parts.at(-1)]; return true;
}

export const ownsKey = (key) => /^rule\.panel(\.|$)/.test(String(key ?? ""));
export function makePanelSettings({ cfg, file = null, onChange = () => {}, log = () => {} }) {
  const stamp = () => { try { const s = statSync(file); return `${s.mtimeMs}:${s.size}`; } catch { return ""; } };
  let seen = file ? stamp() : "";
  function sync() {
    if (!file) return;
    const now = stamp();
    if (now === seen || !now) return;
    let o; try { o = JSON.parse(readFileSync(file, "utf8")); } catch { return; }
    if (!isObj(o)) return;
    seen = now;
    for (const s of SECTIONS) {
      if (JSON.stringify(cfg[s]) === JSON.stringify(o[s])) continue;
      const before = cfg[s];
      if (o[s] === undefined) delete cfg[s]; else cfg[s] = o[s];
      onChange(s, before);
    }
  }
  const apply = (edit, opts) => {
    if (file) { editFile(file, edit, opts); seen = ""; sync(); }
    else { const before = structuredClone(cfg); edit(cfg); for (const s of SECTIONS) if (JSON.stringify(before[s]) !== JSON.stringify(cfg[s])) onChange(s, before[s]); }
  };
  const hidden = (r) => { const v = at(cfg, partsOf(r)); return r.type === "bool" && needsOf(r, cfg) && typeof v === "boolean" && v !== r.default && v !== valueOf(r, cfg); };
  const run = (fn) => { try { return { ok: true, output: fn() }; } catch (e) { return { ok: false, output: e.message }; } };
  return {
    sync,
    rules(brain) {
      sync();
      const own = (brain?.catalog ?? []).filter((r) => !/^panel(\.|$)/.test(String(r?.key ?? "")));
      return { ...(brain ?? {}), catalog: [...own, ...ROWS.map((r) => ({ ...publicRow(r, cfg), ...(typeof r.showWhen === "function" ? { showWhen: r.showWhen(cfg) } : {}), ...(hidden(r) ? { saved: at(cfg, partsOf(r)) } : {}) }))], values: { ...(brain?.values ?? {}), ...Object.fromEntries(ROWS.map((r) => [r.key, valueOf(r, cfg)])) } };
    },
    set: (args) => run(() => {
      const [key, raw, flag, ...more] = (Array.isArray(args) ? args : []).map(String), row = ROWS.find((r) => `rule.${r.key}` === key);
      if (!row) throw Error("That is not a setting of the panel. Commands, paths, tokens and addresses are set only in config.json on this PC.");
      if (more.length || (flag !== undefined && flag !== "confirmed")) throw Error("not allowed: set");
      const value = checkValue(row, raw);
      sync();
      checkNeeds(row, value, cfg);
      if (row.confirm && value === true && flag !== "confirmed") throw Error("Turning this on needs the confirm step in the panel.");
      apply((o) => put(o, partsOf(row), value));
      log(`settings: ${partsOf(row).join(".")} set to ${value}`);
      return `${row.label}: ${row.type === "bool" ? (value ? "On" : "Off") : `${value}${row.unit ? ` ${row.unit}` : ""}`}`;
    }),
    defaults: () => run(() => {
      sync();
      const saved = ROWS.filter((r) => at(cfg, partsOf(r)) !== undefined), changed = saved.filter((r) => hidden(r) || (!needsOf(r, cfg) || valueOf(r, cfg) === true) && String(valueOf(r, cfg)) !== String(r.default));
      if (!saved.length) return "";
      apply((o) => { for (const r of saved) drop(o, partsOf(r)); }, { copy: true });
      log(`settings: ${saved.length} panel setting(s) back to default`);
      return changed.length ? `${changed.length} panel setting${changed.length === 1 ? "" : "s"} back to default: ${changed.map((r) => r.label).join(", ")}.` : "";
    }),
  };
}
