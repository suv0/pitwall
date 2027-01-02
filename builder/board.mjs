// Project board sync for the starter builder: keeps your rows on a GitHub Projects board current from what this
// builder knows (core/project-board.mjs has the rules). The board is named only in the builder config file
// ("board"); the panel switches the sync and the dry run on and off. Each write is a line in builder.log, so Activity
// shows it.
//
//   node builder/board.mjs [--config <file>]              one pass (the tick starts it every board.everyMin minutes)
//   node builder/board.mjs --dry-run [--config <file>]    print every change it would make now, write nothing
import { execFileSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { appendLog, loadConfig, loadState, now, pidUp, readJson, writeJsonAtomic } from "./common.mjs";
import { boardSettings, boardValues, changeLine, configured, planBoard, prStates, readBoard, readProjectSnapshot, readProjectCard, moveProjectRow, projectAdmission, projectProgress, releaseEvidence, collectReleaseEvidence, writeProjectProgress, viewerLogin, addProjectTodo, remember, usableChanges, writeChanges } from "../core/project-board.mjs";
import { activeLimit, clearLimit, isLimitError, noteLimit } from "../core/ghlimit.mjs";

export const boardPaths = (cfg) => ({ state: join(cfg.dataDir, "board-state.json"), cache: join(cfg.dataDir, "board-cache.json"), plan: join(cfg.dataDir, "board-plan.json"), lock: join(cfg.dataDir, "board.lock") });
// The board's values for the build order: only while the sync is on and the copy is less than a day old.
export function boardCache(cfg) {
  if (!cfg.board?.on || !configured(boardSettings(cfg.board))) return {};
  const c = readJson(boardPaths(cfg).cache, null);
  return c && Date.now() - c.at < 864e5 ? c.items ?? {} : {};
}
// Due for a pass: on, configured, and board.everyMin minutes since the last start.
export const boardDue = (cfg, state, nowMs = Date.now()) => { const s = boardSettings(cfg.board); return (s.on || cfg.workFrom === "project") && configured(s) && nowMs - (Date.parse(state.boardAt ?? "") || 0) >= s.everyMin * 60_000; };

// What this builder knows about a row, as core/project-board.mjs facts. info: { [pr]: { open, draft } } for PRs the
// builder tracks that the row does not list (null: not looked up yet, such PRs count with draft unknown).
export function factsFrom(state, cfg, info = null) {
  const jobs = [state.job, ...(state.more ?? [])].filter((j) => j?.pid && pidUp(j.pid));
  const report = state.lastReport ?? [], byIssue = new Map(report.filter((r) => r.issue).map((r) => [Number(r.issue), r])), byPr = new Map(report.filter((r) => r.pr && !r.issue).map((r) => [Number(r.pr), r]));
  const extra = (n) => (info ? (info[n]?.open ? { n, draft: info[n].draft } : null) : { n, draft: null });
  const prWait = (n, draft) => /^(merge|fold):/.test(String(byPr.get(n)?.need ?? "")) ? { wait: { kind: "merging", pr: n } } : draft ? { wait: { kind: "draft", pr: n } } : {};
  return (row) => {
    if (row.repo !== cfg.repo) return {};
    if (row.type === "pr") return row.state === "open" ? prWait(row.n, row.draft) : {};
    const prs = [...(row.prs ?? [])];
    for (const [k, p] of Object.entries(state.prs ?? {})) {
      if (Number(p.issue) !== row.n || p.mergedAt || p.closedAt || prs.some((q) => q.n === Number(k))) continue;
      const e = extra(Number(k)); if (e) prs.push(e);
    }
    if (jobs.some((j) => j.kind === "build" && Number(j.target) === row.n)) return { prs, working: true, wait: { kind: "building" } };
    const open = prs.find((p) => !p.draft) ?? prs[0];
    if (open) return { prs, ...prWait(open.n, open.draft) };
    // Its PR merged but the issue is still open (merged into another branch, or not linked to close it): closing is a person's call.
    const merged = Object.entries(state.prs ?? {}).find(([, p]) => Number(p.issue) === row.n && p.mergedAt);
    if (merged) return { prs, wait: { kind: "mergedOpen", pr: Number(merged[0]) } };
    return byIssue.get(row.n)?.pick ? { prs, wait: { kind: "queued" } } : { prs };
  };
}

const ghIn = (args, input) => execFileSync("gh", args, { encoding: "utf8", input, timeout: 90_000, maxBuffer: 64 << 20, windowsHide: true });

// One pass. dry: plan and print, write nothing.
export function pass(cfg, { dry = false, print = false, gh = ghIn } = {}) {
  const s = boardSettings(cfg.board), P = boardPaths(cfg);
  if (!configured(s)) return "board: name the project in the config file (board.owner, board.number)";
  const lim = activeLimit();
  if (lim) return `board: GitHub limit pause until ${lim.until}`;
  mkdirSync(cfg.dataDir, { recursive: true });
  const keep = readJson(P.state, { ledger: {} });
  let board, info;
  const state = loadState(cfg), first = factsFrom(state, cfg), unknown = new Set();
  try {
    if (cfg.workFrom === "project") {
      let snapshot = readProjectSnapshot(gh, s);
      if (!dry && s.on && !s.dryRun) snapshot = syncProjectProgress(cfg,snapshot,gh);
      writeJsonAtomic(P.cache, { ...snapshot, items: boardValues(snapshot.rows) });
      // Project mode never uses the legacy inferred status progression.
      writeJsonAtomic(P.state, { ...keep, lastRun: now(), error: null });
      return "project: refreshed " + snapshot.rows.length + " assigned cards";
    }
    board = readBoard(gh, s);
    writeJsonAtomic(P.cache, { at: Date.now(), items: boardValues(board.rows) });
    for (const r of board.rows) for (const p of first(r).prs ?? []) if (p.draft === null) unknown.add(p.n);
    info = prStates(gh, cfg.repo, [...unknown]);
    clearLimit();
  } catch (e) { if (isLimitError(e)) noteLimit(e, "board"); writeJsonAtomic(P.state, { ...keep, error: String(e.message).split("\n")[0].slice(0, 200), errorAt: now() }); throw e; }
  const planned = planBoard(board.rows, factsFrom(state, cfg, info), keep.ledger ?? {}, s), use = usableChanges(board.project, planned.changes), plan = { ...planned, changes: use.ok };
  if (!dry && use.dropped.length && keep.dropped !== use.dropped.join("; ")) appendLog(cfg, `Board: left out what the project can't take (${use.dropped.join("; ")})`);
  keep.dropped = use.dropped.join("; ");
  const name = (c) => `${c.type === "pr" ? "PR" : "issue"} ${c.repo === cfg.repo ? "" : `${c.repo}#`}${c.n}`;
  const willWrite = !dry && !s.dryRun;
  writeJsonAtomic(P.plan, { at: now(), dryRun: !willWrite, rows: board.rows.length, changes: plan.changes.map((c) => ({ ...c, line: changeLine(c, name) })) });
  if (print) { for (const c of plan.changes) console.log(changeLine(c, name)); console.log(`${plan.changes.length} change(s) on ${board.rows.length} row(s).`); }
  if (!willWrite) {
    if (!dry && keep.lastDryCount !== plan.changes.length) appendLog(cfg, `Board dry run: ${plan.changes.length} change(s) would be written on ${board.rows.length} of your rows`);
    if (!dry) writeJsonAtomic(P.state, { ...keep, ledger: plan.ledger, lastDryCount: plan.changes.length, lastRun: now(), error: null });
    return `board: ${plan.changes.length} change(s) planned, none written (dry run)`;
  }
  let ledger = plan.ledger, written = [], error = null;
  try { written = writeChanges(gh, board.project, plan.changes.slice(0, s.maxWrites), { batch: 10, pause: () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500) }); }
  catch (e) { written = e.written ?? []; if (isLimitError(e)) noteLimit(e, "board"); error = String(e.message).split("\n")[0].slice(0, 200); }
  for (const c of written) { ledger = remember(ledger, c); appendLog(cfg, changeLine(c, name)); }
  writeJsonAtomic(P.state, { ledger, lastRun: now(), lastWrites: written.length, left: plan.changes.length - written.length, error, lastDryCount: null, dropped: keep.dropped });
  return `board: ${written.length} write(s), ${plan.changes.length - written.length} left for the next pass${error ? ` (stopped: ${error})` : ""}`;
}

const norm = (p) => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));
if (process.argv[1] && norm(process.argv[1]) === norm(fileURLToPath(import.meta.url))) {
  const cfg = loadConfig(), dry = process.argv.includes("--dry-run"), P = boardPaths(cfg);
  if (!dry && !cfg.board?.on && cfg.workFrom !== "project") { console.log("board: off (board.on in the builder config file)"); process.exit(0); }
  mkdirSync(cfg.dataDir, { recursive: true });
  let fd;
  try { if (Date.now() - statSync(P.lock).mtimeMs > 15 * 60_000) rmSync(P.lock, { force: true }); } catch {}
  try { fd = openSync(P.lock, "wx"); } catch { console.log("board: another pass is running"); process.exit(0); }
  try { console.log(pass(cfg, { dry, print: dry })); }
  catch (e) { console.error(`board: ${String(e.message).split("\n")[0]}`); process.exitCode = 1; }
  finally { closeSync(fd); rmSync(P.lock, { force: true }); }
}

export function projectView(cfg) {
  if (cfg.workFrom !== "project") return null;
  const s = boardSettings(cfg.board), P = boardPaths(cfg), snapshot = readJson(P.cache, null), state = readJson(P.state, {}), work=loadState(cfg);
  const valid = snapshot?.project && snapshot.owner === s.owner && snapshot.number === s.number && snapshot.viewer?.toLowerCase() === s.me.toLowerCase();
  return { owner:s.owner, number:s.number, me:s.me,mainRepo:cfg.repo, todo:valid?snapshot.project.fields.status.options.find(o=>o.name.toLowerCase()===s.status.todo.toLowerCase())?.name??s.status.todo:s.status.todo, releaseDate:s.releaseDate, releaseSetting:"rule.builder.board.releaseDate", requireRelease:s.requireRelease,
    canWrite:s.on && !s.dryRun && (!valid||snapshot.project.canUpdate!==false), stale:!valid || Date.now() - snapshot.at > 600_000, error:state.error ?? null, at:valid ? snapshot.at : null,
    projects:readJson(join(cfg.dataDir,"project-list.json"),{}).projects ?? [], title:valid ? snapshot.project.title : "", columns:valid ? snapshot.project.fields.status.options.map(o=>o.name) : [],
    rows:valid ? snapshot.rows.map(r=>{
      const same=r.repo===cfg.repo&&r.type==="issue";
      const j=same?[work.job,...(work.more??[])].find(j=>j?.kind==="build"&&Number(j.target)===r.n&&j.pid&&pidUp(j.pid)):null;
      const rep=same?(work.lastReport??[]).find(x=>x.issue===r.n):null;
      const record=same?work.issues?.[r.n]:null;
      const prs=[...(r.linkedPrs??[]).map(p=>({...p,merged:p.state==="MERGED",closed:p.state==="CLOSED"})),...(same?Object.entries(work.prs??{}).filter(([,p])=>Number(p.issue)===r.n).map(([n,p])=>({repo:cfg.repo,n:Number(n),merged:!!p.mergedAt,closed:!!p.closedAt})):[])].filter((p,i,a)=>a.findIndex(q=>q.repo===p.repo&&q.n===p.n)===i);
      const isTodo=String(r.values?.status??"").toLowerCase()===s.status.todo.toLowerCase();
      const ready=j?.runDir&&readJson(join(j.runDir,"project-ready.json"),null)?.ready===true;
      const hold=isTodo?projectAdmission(snapshot,s,r):null;
      return {...r,hold,local:{state:j?(ready?"Implementing":"Checking requirements"):record?.status==="answered"?"Needs a decision":isTodo?(hold?"Waiting":rep?.pick?"Queued":"Todo"):"",next:record?.status==="answered"?record.note:rep?.reason,prs}};
    }) : [] };
}
export function projectMove(cfg, input, gh = ghIn) {
  const s = boardSettings(cfg.board), P = boardPaths(cfg);
  if (cfg.workFrom !== "project" || !s.on || s.dryRun) throw Error("Project writes are off or plan-only; change the board settings first.");
  const cache=readJson(P.cache,null);const live=cache?.project&&cache.owner===s.owner&&cache.number===s.number?cache:readProjectSnapshot(gh,s);
  const read=()=>readProjectCard(gh,s,live,input.item), row=live.rows.find(r=>r.item===input.item);
  const out = row?.type==="issue" && input.to.toLowerCase()===s.status.todo.toLowerCase()
    ? addProjectTodo(gh,s,{repo:row.repo,n:row.n,expectedStatus:input.from,snapshot:live})
    : moveProjectRow(read,(changes,project)=>writeChanges(gh,project,changes),s,input);
  writeJsonAtomic(P.cache,{...out,items:boardValues(out.rows)});
  return out;
}
export function projectHold(cfg, repo, n, { fresh = false, continuation=false, gh = ghIn } = {}) {
  const s = boardSettings(cfg.board), P = boardPaths(cfg);
  try {
    const snapshot = fresh ? readProjectSnapshot(gh,s) : readJson(P.cache,null);
    if (fresh) writeJsonAtomic(P.cache,{...snapshot,items:boardValues(snapshot.rows)});
    const row=snapshot?.rows?.find(r=>r.repo===repo&&r.n===Number(n)&&r.type==="issue");
    const own=readJson(join(cfg.dataDir,"project-progress-owned.json"),{})[repo+"#"+n];
    if(continuation&&row&&own?.item===row.item&&own.project===snapshot.project.id&&String(row.values?.status).toLowerCase()===s.status.progress.toLowerCase()){
      return projectAdmission({...snapshot,rows:snapshot.rows.map(r=>r.item===row.item?{...r,values:{...r.values,status:s.status.todo}}:r)},s,{repo,n});
    }
    return projectAdmission(snapshot,s,{repo,n});
  } catch(e) { return "GitHub Project check failed: " + String(e.message).split("\n")[0]; }
}
export function discoverProjects(cfg, gh = ghIn) {
  const viewer = viewerLogin(gh);
  if (viewer.toLowerCase() !== String(cfg.assignee).toLowerCase()) throw Error("Signed-in GitHub user does not match the builder owner.");
  const owners = new Set([viewer, String(cfg.repo).split("/")[0]].filter(Boolean)), projects = [], errors=[];
  try{
    let after=null;for(let i=0;i<30;i++){
      const d=JSON.parse(gh(["api","graphql","--input","-"],JSON.stringify({query:"query($a:String){viewer{organizations(first:100,after:$a){nodes{login} pageInfo{hasNextPage endCursor}}}}",variables:{a:after}}))).data.viewer.organizations;
      for(const o of d.nodes)owners.add(o.login);
      if(!d.pageInfo.hasNextPage)break;if(!d.pageInfo.endCursor||d.pageInfo.endCursor===after)break;after=d.pageInfo.endCursor;
    }
  }catch{} // read:org may not be granted; personal and configured repository owner still work.

  for (const owner of owners) {
    try {const result=JSON.parse(gh(["project","list","--owner",owner,"--format","json","--limit","1000"]));
    for (const p of result.projects??[]) if(!p.closed)projects.push({owner,number:p.number,title:p.title,url:p.url});}catch(e){errors.push(owner);}
  }
  const out = { viewer, projects, errors, at:Date.now() };
  mkdirSync(cfg.dataDir,{recursive:true});
  writeJsonAtomic(join(cfg.dataDir,"project-list.json"),out);
  return out;
}
export function selectProject(cfg, owner, number, gh = ghIn) {
  const list = discoverProjects(cfg,gh);
  if (!list.projects.some(p=>p.owner.toLowerCase()===owner.toLowerCase() && p.number===number)) throw Error("Select a project from the discovered list.");
  const s = boardSettings({...cfg.board,owner,number,me:list.viewer});
  const snapshot = readProjectSnapshot(gh,s);
  const old = readJson(join(cfg.dataDir,"settings.json"),{});
  writeJsonAtomic(join(cfg.dataDir,"settings.json"),{...old,workFrom:"project",board:{...old.board,owner,number,me:list.viewer,on:false,dryRun:true,releaseDate:"",requireRelease:!!snapshot.project.releaseField}});
  writeJsonAtomic(boardPaths(cfg).cache,{...snapshot,items:boardValues(snapshot.rows)});
  return snapshot;
}
export function refreshProject(cfg, gh = ghIn) {
  if (!configured(boardSettings(cfg.board))) { discoverProjects(cfg,gh); return "Discovered GitHub projects. Select one."; }
  const s = boardSettings(cfg.board), snapshot=readProjectSnapshot(gh,s);
  writeJsonAtomic(boardPaths(cfg).cache,{...snapshot,items:boardValues(snapshot.rows)});
  writeJsonAtomic(boardPaths(cfg).state,{...readJson(boardPaths(cfg).state,{}),error:null,lastRun:now()});
  return "Refreshed " + snapshot.rows.length + " assigned cards.";
}
function projectComment(cfg,gh,row,s,stage,prs=[]){
  const path=join(cfg.dataDir,"project-progress-comments.json"),ledger=readJson(path,{}),k=row.repo+"#"+row.n,sig=JSON.stringify([stage,prs]);
  if(ledger[k]?.sig===sig&&Date.now()-ledger[k].at<86400000)return;
  writeProjectProgress(gh,row,s,{stage,prs});ledger[k]={sig,at:Date.now()};writeJsonAtomic(path,ledger);
}
function syncProjectProgress(cfg,snapshot,gh) {
  const s=boardSettings(cfg.board), state=loadState(cfg), jobs=[state.job,...(state.more??[])].filter(j=>j?.kind==="build" && j.pid && pidUp(j.pid));
  let writes=0; for (const row of snapshot.rows.filter(r=>r.repo===cfg.repo && r.type==="issue")) {
    if(writes>=s.maxWrites)break;
    const j=jobs.find(j=>Number(j.target)===row.n);
    const ready=j?.runDir && readJson(join(j.runDir,"project-ready.json"),null)?.ready === true;
    let facts={working:!!j,ready:!!ready};
    if (String(row.values?.status).toLowerCase()===s.status.progress.toLowerCase() && s.readyBranch) {
      const rec=state.issues?.[row.n];
      const ns=Object.entries(state.prs??{}).filter(([,p])=>Number(p.issue)===row.n).map(([n])=>Number(n));
      if (rec?.status==="pr" && ns.includes(Number(rec.pr))) {
        const prs=ns.map(n=>JSON.parse(gh(["pr","view",String(n),"-R",cfg.repo,"--json","number,state,baseRefName,body,url"])));
        const last=prs.find(p=>p.number===Number(rec.pr));
        const exact=new RegExp("(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\s+(?:"+cfg.repo.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+")?#"+row.n+"(?!\\d)","i");
        const implementationRepo=cfg.board?.implementationRepo||cfg.repo;
        if(implementationRepo!==cfg.repo){
          const e=collectReleaseEvidence(gh,row,{implementationRepo,target:s.readyBranch,branches:cfg.board?.requiredBranches??{},known:ns.map(n=>({repo:cfg.repo,n}))});
          facts={...facts,target:s.readyBranch,finalScope:e?.ready===true,prs:(e?.linked??[]).filter(p=>p.repo===implementationRepo).map(p=>({state:p.state,base:p.base,url:p.url}))};
        }else{
          const e=releaseEvidence(row,prs.map(p=>({...p,repo:cfg.repo,n:p.number,base:p.baseRefName})),{implementationRepo,target:s.readyBranch});
          facts={...facts,target:s.readyBranch,finalScope:e.ready,prs:prs.map(p=>({state:p.state,base:p.baseRefName,url:p.url}))};
        }
      }
    }
    const to=projectProgress(row,facts,s), col=snapshot.project.fields.status.options.find(o=>o.name.toLowerCase()===String(to??"").toLowerCase())?.name;
    if (!col) {if(facts.prs?.some(p=>p.state==="OPEN"))try{projectComment(cfg,gh,row,s,"pr",facts.prs.filter(p=>p.url).map(p=>({repo:row.repo,n:Number(p.url.split("/").pop())})));}catch{}continue;}
    // Start only after the readiness phase of an actual worker; never overwrite a concurrent human move.
    snapshot=moveProjectRow(()=>readProjectSnapshot(gh,s),(changes,p)=>writeChanges(gh,p,changes),s,{item:row.item,from:row.values.status??"",to:col});
    writes++;
    if(String(col).toLowerCase()===s.status.progress.toLowerCase()){const file=join(cfg.dataDir,"project-progress-owned.json"),ledger=readJson(file,{});ledger[row.repo+"#"+row.n]={item:row.item,project:snapshot.project.id};writeJsonAtomic(file,ledger);try{projectComment(cfg,gh,row,s,"implementation");}catch{}}
    else if(String(col).toLowerCase()===s.status.ready.toLowerCase())try{projectComment(cfg,gh,row,s,"ready",(facts.prs??[]).filter(p=>p.url).map(p=>({repo:row.repo,n:Number(p.url.split("/").pop())})));}catch{}
    appendLog(cfg,"Project: " + row.repo + "#" + row.n + " → " + col + " (verified on GitHub)");
  }
  return snapshot;
}
export function scheduleProjectTodo(cfg,n,gh=ghIn,repo=cfg.repo) {
  if(cfg.workFrom!=="project") throw Error("Select GitHub Project work source first.");
  const s=boardSettings(cfg.board);
  const snapshot=readJson(boardPaths(cfg).cache,null);
  const out=addProjectTodo(gh,s,{repo,n,snapshot:snapshot?.project&&snapshot.owner===s.owner&&snapshot.number===s.number?snapshot:undefined});
  writeJsonAtomic(boardPaths(cfg).cache,{...out,items:boardValues(out.rows)});
  return out;
}

export function projectSetupView(cfg) {
  const list=readJson(join(cfg.dataDir,"project-list.json"),{});
  return {me:list.viewer??cfg.assignee,owner:"",number:0,title:"Select a GitHub Project",stale:true,canWrite:false,requireRelease:false,columns:[],rows:[],projects:list.projects??[],discoveredAt:list.at??null,setup:true};
}

export function projectScore(cfg,repo,n) {
  const snapshot=readJson(boardPaths(cfg).cache,null),row=snapshot?.rows?.find(r=>r.repo===repo&&r.n===Number(n)&&r.type==="issue");
  return Number(row?.values?.priority)||0;
}
