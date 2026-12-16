// Moves your own open PRs forward in every connected repository: take the base in when it conflicts, start one fix job
// per new review point, ask the reviewer again, merge when the gate passes. Pure decisions plus one loop; the local
// controller supplies every read and write (io), so a repository differs only by its policy, never by its own code.
const HOUR=3600000;
export const MODES=["follow","build"];
const NOTES=/\b(nit|nits|non-?blocking|follow-?up|small points?|minor|suggest(?:ion)?s?|findings?|optional)\b/i;
const HOLD=/\b(do not merge|don'?t merge|hold (?:this|off|until)|please hold|wait(?:ing)? (?:for|until|on)|blocked (?:on|by|until))\b/i;
const STOP=/blocked|on hold|do not (?:build|merge)|needs decision|wontfix/i;
const at=x=>Date.parse(x?.at)||0;
export const POLICY={merge:"auto",mergeBy:null,askFirst:[],bots:[],updatesPerDay:3,updateGapHours:1,fixesPerDay:3};

// Everything other people said after your last word. An approval counts only when it carries notes.
// after: the newest word a finished job already dealt with; a thank-you must not start the same job again.
export function newWords(pr,o,after=0){
  const mine=x=>x.by===o.me,bot=x=>!x.by||x.bot||x.outsider||/\[bot\]$/i.test(x.by)||o.bots.includes(x.by);
  const said=[...pr.comments,...pr.reviews,...pr.threads.flatMap(t=>t.comments)];
  const last=Math.max(after,...said.filter(mine).map(at));
  return said.filter(x=>!mine(x)&&!bot(x)&&at(x)>last&&x.state!=="DISMISSED"&&
    (x.state==="CHANGES_REQUESTED"||String(x.body??"").trim()&&(x.state!=="APPROVED"||NOTES.test(x.body))));
}
export function standing(pr,me){
  const by=new Map();
  for(const r of [...pr.reviews].sort((a,b)=>at(a)-at(b)))
    if(r.by&&r.by!==me&&!r.bot&&(r.canPush!==false||r.state!=="APPROVED")&&["APPROVED","CHANGES_REQUESTED","DISMISSED"].includes(r.state))by.set(r.by,r);
  return {approvals:[...by.values()].filter(r=>r.state==="APPROVED"),asked:[...by.values()].filter(r=>r.state==="CHANGES_REQUESTED")};
}
const names=list=>[...new Set(list.map(x=>x.by))].join(", ");
const wait=(why,on="none",extra={})=>({do:"wait",why,on,...extra});

// s: what this lane remembers about the PR. Returns {do:"wait"|"update"|"fix"|"merge"|"ask",why,on}.
export function decide(pr,s={},options={}){
  const o={...POLICY,now:Date.now(),...options},within=list=>(list??[]).filter(t=>o.now-Date.parse(t)<24*HOUR);
  if(pr.draft)return wait("Draft: waits for you to mark it ready","you");
  if(pr.fork)return wait("Comes from a fork: not followed","you");
  if(pr.base!==o.base)return wait("Goes into "+pr.base+", not "+o.base+": not followed","you");
  const label=(pr.labels??[]).find(l=>STOP.test(l));
  if(label)return wait("Label "+label+": waits until it is taken off","you");
  if(pr.partial)return wait("Too long to read in full: look at it yourself","you");
  if(!["MERGEABLE","CONFLICTING"].includes(pr.mergeable))return wait("GitHub is still working out whether it merges");
  const conflict=pr.mergeable==="CONFLICTING",done=s.handled??0,words=newWords(pr,o,done),newest=Math.max(0,...words.map(at));
  const open=pr.threads.filter(t=>!t.resolved),left=open.filter(t=>t.comments.length&&t.comments.at(-1).by!==o.me&&at(t.comments.at(-1))>done);
  const bad=pr.checks.filter(c=>["FAILURE","ERROR","TIMED_OUT","CANCELLED","ACTION_REQUIRED","STARTUP_FAILURE"].includes(c.state));
  const {approvals,asked}=standing(pr,o.me);
  const business=o.askFirst.length>0&&[pr.title,...(pr.labels??[])].some(t=>o.askFirst.some(a=>new RegExp("(?<![a-z])"+a.replace(/[^\w ]/g,"\\$&")+"s?(?![a-z])","i").test(t)));
  const hard=conflict&&s.hard===pr.head;
  const points=[words.length&&names(words)+" wrote something new",left.length&&left.length+" open thread"+(left.length>1?"s":""),bad.length&&bad.length+" red check"+(bad.length>1?"s":"")].filter(Boolean);
  if(conflict&&!hard&&(business||!points.length)){
    const recent=within(s.updates),last=recent.at(-1);
    if(recent.length>=o.updatesPerDay)return wait("Conflicts again after "+recent.length+" updates in 24 h: waits, so reviewers are not asked all day","time");
    if(last&&o.now-Date.parse(last)<o.updateGapHours*HOUR)return wait("Conflicts again: the next update is at least "+o.updateGapHours+" h after the last one","time");
    return {do:"update",why:"Conflicts with "+o.base};
  }
  if(points.length||hard){
    const onlyRed=!words.length&&!left.length&&!hard,key=[pr.head,newest,left.length,bad.length,hard?1:0].join(":");
    const why=[...(hard?["conflict that needs reading"]:conflict?["conflicts with "+o.base]:[]),...points].join(", ");
    if(points.length&&business&&!hard)return {do:"ask",why:"Your call first (business or money): "+points.join(", "),on:"you",key:newest+":"+left.length};
    if((s.tried?.[key]??0)>=(s.retry===key?2:1))return wait((s.note?s.note+" ":"")+"A fix was tried on this commit; waits for something new",s.waitsOn??"you");
    if(within(s.fixes).length>=o.fixesPerDay)return wait(o.fixesPerDay+" fix rounds in 24 h: waits for you","you");
    if(onlyRed&&(s.redRuns??0)>=2)return wait("Still red after 2 fix jobs: "+bad.map(c=>c.name??"a check").join(", "),"you");
    const spoken=Math.max(newest,0,...left.map(t=>at(t.comments.at(-1))));
    return {do:"fix",why,key,conflict,mergeOnly:business,spoken,onlyRed};
  }
  // Decisions a job left for the owner: nobody is asked to look again and nothing merges until the owner has spoken.
  if(s.decisions?.length&&![...pr.comments,...pr.reviews,...pr.threads.flatMap(t=>t.comments)].some(x=>x.by===o.me&&at(x)>Date.parse(s.decisionsAt)))
    return wait("Your decision"+(s.decisions.length>1?"s ("+s.decisions.length+")":"")+": "+s.decisions.join(" | "),"you");
  if(asked.length)return wait("Answered; waits for "+names(asked)+" to look again","person",
    {request:asked.map(x=>x.by).filter(x=>!(pr.requested??[]).includes(x))});
  if(open.length)return wait(open.length+" answered thread"+(open.length>1?"s":"")+" not resolved yet","person");
  const need=Math.max(1,pr.rules?.approvals??1),seen=approvals.some(r=>r.commit===pr.head||s.carried?.to===pr.head&&s.carried.from.includes(r.commit));
  if(approvals.length<need)return wait("Waits for "+(need-approvals.length)+" more approval"+(need-approvals.length>1?"s":"")+" ("+approvals.length+" of "+need+")","person");
  const fresh=approvals.some(r=>r.commit===pr.head);
  if(pr.rules?.lastPush?!fresh:!seen){
    const who=[...approvals].sort((a,b)=>at(b)-at(a))[0].by;
    return wait("Approved, but the newest commit needs a fresh approval","person",{request:(pr.requested??[]).length?[]:[who]});
  }
  const held=pr.comments.find(c=>at(c)>Math.max(...approvals.map(at))&&HOLD.test(c.body??""));
  if(held)return wait(held.by+" asked to hold it","person");
  const ok=pr.checks.every(c=>["SUCCESS","NEUTRAL","SKIPPED"].includes(c.state));
  if(!ok)return wait("Checks still running","ci");
  if(o.merge!=="auto")return wait("Ready: "+(o.mergeBy??"a person")+" merges this repository","person",{ready:true});
  if(!pr.checks.length)return wait("Ready, but this repository ran no check: you merge it","you",{ready:true});
  if(pr.state!=="CLEAN")return wait("Approved and green, but GitHub still blocks it ("+String(pr.state).toLowerCase()+")","you");
  return {do:"merge",why:"Approved by "+names(approvals)+", every check green, no open thread"};
}

// Both sides of a base update must leave what the PR itself changes as it was. skip: files joined by their own tool.
export function changedLines(patch,skip=[]){
  const out=new Map();let file=null,body=false;
  for(const line of patch.split("\n")){
    if(line.startsWith("diff --git ")){file=line.split(" b/").at(-1);body=false;continue}
    if(line.startsWith("@@")){body=true;continue}
    if(!body||!file||skip.includes(file)||!/^[+-]/.test(line))continue;
    const key=file+"\0"+line.replace(/\r$/,"");
    out.set(key,(out.get(key)??0)+1);
  }
  return out;
}
export function samePatch(before,after,skip=[]){
  const a=changedLines(before,skip),b=changedLines(after,skip);
  return a.size===b.size&&[...a].every(([k,n])=>b.get(k)===n);
}

// One pass over every followed repository. Writes happen only through io, only while io.allowed() stays true, and only
// with the PR's claim in hand; the PR is read again right before each write.
export async function pass({rows,state,io,preview=false,now=()=>Date.now()}){
  const report=[],stamp=()=>new Date(now()).toISOString();
  state.prs??={};
  for(const row of rows.filter(r=>MODES.includes(r.mode))){
    let prs,policy;
    try{policy={...await io.policy(row),me:io.me};prs=await io.list(row,policy)}
    catch(e){report.push({repo:row.repo,n:null,do:"wait",why:"Could not read GitHub",error:String(e?.message??e).split("\n")[0].slice(0,160)});continue}
    const keys=new Set(prs.map(p=>row.repo+"#"+p.n));
    for(const k of Object.keys(state.prs))if(k.startsWith(row.repo+"#")&&!keys.has(k)&&state.job?.key!==k)delete state.prs[k];
    for(const pr of prs){
      const key=row.repo+"#"+pr.n,s=state.prs[key]??={};
      const say=d=>{Object.assign(s,{n:pr.n,title:pr.title,head:pr.head,do:d.do,why:d.why,on:d.on??"none",ready:!!d.ready,at:stamp()});report.push({repo:row.repo,n:pr.n,...d})};
      if(state.job?.key===key){say(wait("A fix job is running","job"));continue}
      const holder=io.holder(key);
      if(holder){say(wait("Someone is working on it ("+holder+")","job"));continue}
      const d=decide(pr,s,{...policy,now:now()});
      if(preview||!["update","fix","merge"].includes(d.do)){
        if(!preview&&d.request?.length&&s.requested!==pr.head&&io.allowed()){
          s.requested=pr.head;
          try{await io.request(row,pr,d.request)}catch{s.requested=null}
        }
        if(!preview&&d.do==="ask"&&s.told!==d.key){s.told=d.key;io.tell(key,pr,d.why)}
        say(d);continue;
      }
      if(d.do==="update"&&state.job?.repo===row.repo){say(wait("Next: "+d.why+", after the fix job that runs in this repository","job"));continue}
      if(d.do==="fix"&&state.job){say(wait("Next: "+d.why,"job"));continue}
      if(!io.allowed()){say(wait("The builder is paused","you"));continue}
      if(!io.claim(key,pr)){say(wait("Someone else just took it","job"));continue}
      let keep=false;
      try{
        const live=await io.read(row,pr.n,policy),again=live&&decide(live,s,{...policy,now:now()});
        if(!live||live.head!==pr.head||again.do!==d.do){say(wait("Changed a moment ago: looked at again next time"));continue}
        if(d.do==="update"){
          const r=await io.update(row,live,policy);
          if(r.pushed){
            s.updates=[...(s.updates??[]),stamp()].slice(-10);
            s.carried={to:r.pushed,from:[...(s.carried?.to===pr.head?s.carried.from:[]),pr.head]};
            say(wait("Took "+policy.base+" in"+(r.note?" ("+r.note+")":""),"person"));
          }else if(r.hard){s.hard=pr.head;s.hardWhy=r.hard;say(wait("Conflict needs reading: "+r.hard,"job"))}
          else say(wait("Update did not go through: "+(r.error??"unknown"),"time"));
        }else if(d.do==="merge"){
          const r=await io.merge(row,live);
          say(wait(r.merged?"Merged "+r.merged:"GitHub refused the merge: "+r.error,r.merged?"none":"you"));
        }else{
          const job=await io.fix(row,live,{...d,hardWhy:d.conflict&&s.hard===pr.head?s.hardWhy:null},policy);
          if(!job){say(wait("Waits for a model with room: "+d.why,"time"));continue}
          keep=true;state.job={...job,key,repo:row.repo,n:pr.n,head:pr.head,try:d.key,spoken:d.mergeOnly?0:d.spoken,startedAt:stamp()};s.redRuns=d.onlyRed?(s.redRuns??0)+1:0;
          s.tried={[d.key]:(s.tried?.[d.key]??0)+1};s.fixes=[...(s.fixes??[]),stamp()].slice(-10);
          say(wait("Fix job started: "+d.why,"job"));
        }
      }catch(e){say(wait("Stopped: "+String(e?.message??e).split("\n")[0].slice(0,160),"time"))}
      finally{if(!keep)io.release(key);io.save?.()}
    }
  }
  return report;
}
// Ends a fix job that is over. result: what it wrote, or null when it died.
export function finish(state,result,now=Date.now()){
  const job=state.job;if(!job)return null;
  const s=state.prs[job.key]??={};
  const ok=["fixed","nothing to do"].includes(result?.outcome);
  s.note=String(result?.note??"The fix job ended without a result.").replace(/\s+/g," ").slice(0,300);
  s.waitsOn=result?.alert?"you":ok?"person":"you";
  if(ok&&job.spoken)s.handled=Math.max(s.handled??0,job.spoken);
  s.retry=ok||result?.alert?null:job.try;
  const open=(Array.isArray(result?.decisions)?result.decisions:[]).map(d=>String(d?.point??d).replace(/\s+/g," ").trim().slice(0,300)).filter(Boolean).slice(0,20);
  if(open.length){s.decisions=open;s.decisionsAt=new Date(now).toISOString()}
  delete state.job;
  return {key:job.key,ok,decisions:open,note:s.note,alert:result?.alert?String(result.alert).slice(0,400):null};
}
