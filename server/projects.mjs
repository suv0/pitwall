import {existsSync,readFileSync,writeFileSync,renameSync} from "node:fs";
import {join} from "node:path";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {readPicks} from "./docs-picks.mjs";
import {collapseCards} from "../builder/repo-prs.mjs";
const run=promisify(execFile);
export const validRepo=s=>typeof s==="string"&&/^[a-z\d][a-z\d-]{0,38}\/[a-z\d_][\w.-]{0,99}$/i.test(s)&&!s.includes("..")&&!s.endsWith(".");
export function projects(dir){
  const path=join(dir,"projects.json");
  if(!existsSync(path))return [];
  const list=JSON.parse(readFileSync(path,"utf8"));
  if(!Array.isArray(list)||list.length>20||list.some(p=>!validRepo(p?.repo)||!["monitor","draft","follow","build"].includes(p.mode))||
    new Set(list.map(p=>p.repo.toLowerCase())).size!==list.length)throw Error("Invalid projects.json");
  return list;
}
export function change(dir,repo,action,primary,adapter,targets={}){
  if(!validRepo(repo)||!["add","draft","monitor","remove","follow","build"].includes(action))throw Error("Invalid repository or mode");
  const rows=projects(dir), match=p=>p.repo.toLowerCase()===repo.toLowerCase(),found=rows.find(match);
  if(action==="add"){
    if(found||primary?.toLowerCase()===repo.toLowerCase()||rows.length>=20)throw Error("Already connected or repository limit reached");
    rows.push({repo,mode:adapter===true?"follow":"monitor"});
  }else{
    if(!found)throw Error("Repository is no longer connected");
    if((action==="draft"||action==="follow")&&!adapter)throw Error("No local preparation adapter");
    if(action==="build"){
      const base=Object.hasOwn(targets,found.repo)?targets[found.repo]:null;
      if(adapter!==true||typeof base!=="string"||!/^[a-z0-9][a-z0-9_-]{0,79}$/i.test(base))throw Error("No build adapter for this repository");
      found.base=base;
    }else delete found.base;
    if(action==="remove")rows.splice(rows.indexOf(found),1);
    else found.mode=action;
  }
  const path=join(dir,"projects.json");
  writeFileSync(path+".tmp",JSON.stringify(rows,null,2));renameSync(path+".tmp",path);
}
export function reviewFile(rows,id){
  if(!/^run-[\w.-]{1,130}-[1-9]\d{0,8}\.log$/.test(id)||id.includes(".."))return null;
  const matches=rows.filter(p=>p.status==="active"&&p.progress?.logFile===id&&p.target===p.repo+"#"+p.n+"@"+p.head&&
    validRepo(p.repo)&&/^[a-f0-9]{40}$/.test(p.head)&&id.endsWith("-"+p.n+".log"));
  return matches.length===1?id:null;
}
// Who asked for changes on your open PRs, and which of them you have asked to look again. One call for all repositories;
// when it fails the PR keeps its plain "Changes asked".
const MINE="query{viewer{pullRequests(states:OPEN,first:100){nodes{number repository{nameWithOwner} reviewRequests(first:50){nodes{requestedReviewer{...on User{login}}}} latestOpinionatedReviews(first:50){nodes{state author{login}}}}}}}";
export function reviewFacts(answer,repo){
  const out=new Map();
  for(const p of answer?.data?.viewer?.pullRequests?.nodes??[]){
    if(p?.repository?.nameWithOwner?.toLowerCase()!==repo.toLowerCase())continue;
    const asked=new Set((p.reviewRequests?.nodes??[]).map(x=>x?.requestedReviewer?.login).filter(Boolean));
    const changesBy=(p.latestOpinionatedReviews?.nodes??[]).filter(r=>r?.state==="CHANGES_REQUESTED").map(r=>r.author?.login).filter(Boolean);
    out.set(p.number,{changesBy,askedAgain:changesBy.filter(x=>asked.has(x))});
  }
  return out;
}
export async function readRepo(repo,query=async args=>JSON.parse((await run("gh",args,{timeout:35000,windowsHide:true,maxBuffer:16<<20})).stdout),scope=null){
  // Project-source jobs come from an already-complete personal board, not a truncated broad assignment list.
  const targeted=Array.isArray(scope?.numbers);
  if(targeted&&(!scope.login||scope.numbers.some(n=>!Number.isSafeInteger(n)||n<1)))throw Error("Invalid targeted issues");
  const pullLimit=targeted?1000:200;
  const issueRead=targeted?Promise.all([...new Set(scope.numbers)].map(n=>query(["issue","view",String(n),"-R",repo,"--json","number,title,labels,author,updatedAt,state,assignees"]))).then(rows=>rows.filter(i=>i.state==="OPEN"&&i.assignees?.some(a=>a.login.toLowerCase()===scope.login.toLowerCase()))):query(["issue","list","-R",repo,"--assignee","@me","--state","open","--limit","200","--json","number,title,labels,author,updatedAt"]);
  if(!validRepo(repo))throw Error("Invalid project");
  const [issues,pulls,meta,mine]=await Promise.all([
    issueRead,
    query(["pr","list","-R",repo,"--state","open","--limit",String(pullLimit),"--json","number,title,author,headRefName,headRefOid,baseRefName,isDraft,reviewDecision,statusCheckRollup,mergeable,closingIssuesReferences"]),
    query(["repo","view",repo,"--json","defaultBranchRef,viewerPermission,nameWithOwner"]),
    Promise.resolve().then(()=>query(["api","graphql","-f","query="+MINE])).catch(()=>null)
  ]);
  if(meta.nameWithOwner.toLowerCase()!==repo.toLowerCase()||!meta.defaultBranchRef?.name)throw Error("Repository identity changed");
  const branch=meta.defaultBranchRef.name;
  const checkedAt=new Date().toISOString(), facts=reviewFacts(mine,repo);
  const prs=pulls.map(p=>{
    const checks=(p.statusCheckRollup??[]).map(c=>c.conclusion||c.state||c.status);
    const ci=!checks.length?"none":checks.some(x=>["FAILURE","ERROR","TIMED_OUT","CANCELLED"].includes(x))?"red":checks.every(x=>x==="SUCCESS")?"green":"waiting";
    return {repo,n:p.number,title:p.title,author:p.author?.login,head:p.headRefOid,base:p.baseRefName,defaultBranch:branch,
      url:"https://github.com/"+repo+"/pull/"+p.number,checkedHead:p.headRefOid,checkedAt,checkedBase:p.baseRefName,
      ci,decision:p.reviewDecision,draft:p.isDraft,mergeable:p.mergeable,expectedBase:branch,...(facts.get(p.number)??{})};
  });
  const assigned=issues.map(i=>{
    const blocked=i.labels.some(l=>/blocked|needs review|on hold|wontfix|do not build|needs decision/i.test(l.name));
    const design=/^\[design\]|\.pen\b/i.test(i.title);
    const linked=pulls.some(p=>p.closingIssuesReferences?.some(r=>r.number===i.number)||
      new RegExp("(?:^|[/_-])(?:issue[-_])?"+i.number+"(?:$|[/_-])","i").test(p.headRefName??"")||
      new RegExp("#"+i.number+"(?![0-9])").test(p.title??""));
    return {n:i.number,title:i.title,author:i.author?.login,updated:i.updatedAt,
      hold:blocked?"Blocked":linked?"Linked PR open":design?"Design tools required":pulls.length>=pullLimit?"PR list incomplete":null};
  });
  return {repo,checkedAt,branch,assigned,prs,partial:pulls.length>=pullLimit||(!targeted&&issues.length>=200)};
}
export function portfolio(dir){
  const cache=new Map();
  let refreshing=false;
  async function refresh(){
    if(refreshing)return;
    refreshing=true;
    try{
      const rows=projects(dir);
      for(const key of cache.keys())if(!rows.some(p=>p.repo===key))cache.delete(key);
      if(!rows.length)return;
      const me=(await run("gh",["api","user","--jq",".login"],{timeout:20000,windowsHide:true})).stdout.trim();
      for(const {repo} of rows){
        try{const data=await readRepo(repo);cache.set(repo,{...data,me})}
        catch{cache.set(repo,{repo,error:"Could not refresh GitHub. Check access."})}
      }
    }catch{cache.clear()}finally{refreshing=false}
  }
  function view(){
    try{return projects(dir).map(p=>{
      const row=cache.get(p.repo);
      let work=null,moves=null;
      try{const data=JSON.parse(readFileSync(join(dir,"project-work.json"),"utf8"));
        work=data[p.repo]??null;
        if(work?.stage==="running"&&Date.now()-Date.parse(work.at)>1800000)work={...work,stage:"Check worker status"};
      }catch{}
      try{const data=JSON.parse(readFileSync(join(dir,"project-prs.json"),"utf8")),picks=readPicks(dir);
        if(["follow","build"].includes(p.mode)&&Date.now()-Date.parse(data.checkedAt)<3600000)moves=Object.fromEntries(Object.entries(data.prs??{}).filter(([k,s])=>k.startsWith(p.repo+"#")&&Number.isSafeInteger(s?.n))
          .map(([k,s])=>[s.n,{why:String(s.why??""),on:String(s.on??"none"),ready:s.ready===true,at:s.at??null,head:s.head??null,...(data.cardsOn===true?{key:k,cards:pickCards(s,picks.picks?.[k])}:{})}]));
      }catch{}
      if(!row||row.error||Date.now()-Date.parse(row.checkedAt)>600000)return {...p,error:row?.error||"Waiting for current GitHub data"};
      return {...row,...p,work:moves&&work?.kind==="pr"?null:work,moves,authors:Object.fromEntries(row.prs.map(x=>[x.n,x.author])),prs:row.prs.filter(x=>x.author===row.me)};
    })}catch{return [{error:"Check projects.json"}]}
  }
  return {view,refresh};
}

// Docs PR pick buttons: each decision card with your pick on it, open ones first; answered ones stay two days so you see
// where they went (the posted reply, or the comment of yours that settled it).
export function pickCards(s,picks={}){
  const recent=c=>c.status==="open"||Date.now()-Date.parse(c.posted?.at??c.judged?.at??c.at)<2*86400000;
  return collapseCards(Array.isArray(s?.cards)?s.cards:[],id=>!!picks?.[id]).filter(recent).sort((a,b)=>(a.status==="open"?0:1)-(b.status==="open"?0:1)).filter((c,i)=>c.status==="open"||i<12)
    .map(c=>({...c,mine:picks?.[c.id]??null,stuck:/Writing your pick did not go through/.test(s?.why??"")&&picks?.[c.id]?.status==="okayed"?String(s.note??"It stopped."):null}));
}
