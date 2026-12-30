// Moves your own open PRs forward in every connected repository: take the base in when it conflicts, start one fix job
// per new review point, ask the reviewer again, merge when the gate passes. Pure decisions plus one loop; the local
// controller supplies every read and write (io), so a repository differs only by its policy, never by its own code.
import {alike,pushNeeded} from "../core/pr-check.mjs";
import {shapePlain} from "../core/plain.mjs";
const HOUR=3600000;
// A note about these is never held back to keep an approval.
const RISKY=/secur|password|secret|token|leak|money|refund|charge|payment|data loss|production|log ?in/i;
export const MODES=["follow","build"];
const NOTES=/\b(nit|nits|non-?blocking|follow-?up|small points?|minor|suggest(?:ion)?s?|findings?|optional)\b/i;
const HOLD=/\b(do not merge|don'?t merge|hold (?:this|off|until)|holding (?:this|it|off|until)|please hold|wait(?:ing)? (?:for|until|on)|blocked (?:on|by|until))\b/i;
const STOP=/blocked|on hold|do not (?:build|merge)|needs decision|wontfix/i;
const at=x=>Date.parse(x?.at)||0;
// Words that lift a hold note, when the person who wrote the hold says them later (or approves later).
const LIFT=/\b(go ahead|un-?hold|hold (?:is )?(?:lifted|over)|no longer hold|(?:ok|okay|good|fine|free) to merge|can merge( it| this)?( now)?)\b/i;
// An approval's notes (policy.holdPushes): small ones never push the branch, because the push would lose the approval.
// SERIOUS always counts. A finding the reviewer tagged [minor] or [nit] is excused, its own lines only; all other text
// counts when it asks for a change or a wait, or names something wrong. A review with no tag at all is also read for
// risk words.
const SERIOUS=/\[(?:major|blocker|critical|must|high|medium|severe)[^\]\n]*\]|\b[1-9]\d* things? to fix\b|\bmust[- ]fix\b|\b(?:do not|don'?t) merge\b|\bunsafe\b|\brisky\b|\bdata loss\b/i;
const TAG=/^\s{0,3}(?:\d+[.)]|[-*])\s+\**\[(?:minor|nit)\]/i;
const ASK=/\b(?:please (?:fix|change|update|remove|add|correct|rename|revert)|should (?:say|be|read|not)|(?:is|are) (?:wrong|incorrect|broken)|contradicts|wait for|merge after|before (?:this|it|we|you) merges?|still open)\b/i;
const WRONG=/\b(?:wrong|incorrect|broken|breaks|(?<!report a )bug|risk|contradicts|fix before)\b/i;
const DENIED=/\b(?:no|not|nothing|never|without|low)\b[^.;\n]{0,20}\b(?:wrong|incorrect|broken|breaks|bug|risk)\b|\bno (?:major|blocking|serious) issues?\b/gi;
// The text outside the tagged findings: a finding runs from its tagged line over the indented and blank lines after it.
function untagged(text){
  let inside=false;
  return text.split("\n").filter(l=>{if(TAG.test(l)){inside=true;return false}if(inside&&(!l.trim()||/^\s/.test(l)))return false;inside=false;return true}).join("\n");
}
export const asksSomething=body=>{const t=String(body??"");return SERIOUS.test(t)||ASK.test(untagged(ownWords(t)))};
export function smallNote(body){
  const t=String(body??"");if(asksSomething(t))return false;
  const rest=untagged(ownWords(t)).replace(DENIED," ");
  return !WRONG.test(rest)&&(TAG.test(t)||/\bno (?:major|blocking|serious) issues?\b/i.test(t)||!RISKY.test(rest));
}
const ROUND=10*60000;
export const itemKey=x=>x.url??(x.by+"@"+x.at);
// Which of these words does an approval on this commit already answer, or carry as a small note? Only the approver's own:
// the approval itself and what they wrote in the same round (small only), and everything older than that round.
export function coveredBy(words,approvalsNow){
  return words.filter(x=>approvalsNow.some(a=>a.by===x.by&&(at(x)<at(a)-ROUND||at(x)<=at(a)+60000&&x.state!=="CHANGES_REQUESTED"&&smallNote(x.body))));
}
export const POLICY={youMerge:[],ownAutoMerge:false,precheck:false,merge:"auto",mergeBy:null,askFirst:[],bots:[],updatesPerDay:3,updateGapHours:1,fixesPerDay:3,ignore:[],holdPushes:false,keepCards:false,reviewCheck:false,checkRounds:3,checkTries:2,checkIgnore:[],autoReadyDrafts:[]};

// Everything other people said after your last word. An approval counts only when it carries notes.
// after: the newest word a finished job already dealt with; a thank-you must not start the same job again.
export function newWords(pr,o,after=0){
  const mine=x=>x.by===o.me,bot=x=>!x.by||x.bot||x.outsider||/\[bot\]$/i.test(x.by)||o.bots.includes(x.by);
  const said=[...pr.comments,...pr.reviews,...pr.threads.flatMap(t=>t.comments)];
  const last=Math.max(after,...said.filter(mine).map(at));
  return said.filter(x=>!mine(x)&&!bot(x)&&at(x)>last&&x.state!=="DISMISSED"&&
    (x.state==="CHANGES_REQUESTED"||String(x.body??"").trim()&&(x.state!=="APPROVED"||NOTES.test(x.body)||asksSomething(x.body))));
}
// Track requests per person and head: the first affected reviewer must not suppress the others.
export function pendingReviewRequests(pr,s,desired){
 const already=new Set([...(pr.requested??[]),...(s.requested===pr.head?s.requestedWho??[]:[])].map(x=>String(x).toLowerCase()));
 return [...new Set(desired??[])].filter(x=>x&&!already.has(x.toLowerCase()));
}
export function standing(pr,me){
  const by=new Map();
  for(const r of [...pr.reviews].sort((a,b)=>at(a)-at(b)))
    if(r.by&&r.by!==me&&!r.bot&&(r.canPush!==false||r.state!=="APPROVED")&&["APPROVED","CHANGES_REQUESTED","DISMISSED"].includes(r.state))by.set(r.by,r);
  return {approvals:[...by.values()].filter(r=>r.state==="APPROVED"),asked:[...by.values()].filter(r=>r.state==="CHANGES_REQUESTED")};
}
const names=list=>[...new Set(list.map(x=>x.by))].join(", ");
const wait=(why,on="none",extra={})=>({do:"wait",why,on,...extra});

// Recovery can resume a verified saved commit once; never override a human hold.
export function savedRecoveryDecision(pr,s={},o={},evidence=null){
 if(!evidence||evidence.head!==pr.head||!/^([a-f0-9]{40})$/.test(evidence.pending??"")||!/^([a-f0-9]{40})$/.test(evidence.proof??""))return null;
 if(pr.author!==o.me||pr.fork||pr.partial||pr.draft||pr.base!==o.base||!["MERGEABLE","CONFLICTING"].includes(pr.mergeable))return null;
 if((o.ignore??[]).map(Number).includes(Number(pr.n))||(pr.labels??[]).some(l=>STOP.test(l)||(o.holdLabels??[]).some(h=>String(h).toLowerCase()===String(l).toLowerCase())))return null;
 if(holdNote(pr)||openCards(s).length||s.decisions?.length||!standing(pr,o.me).approvals.length)return null;
 const last=s.recoveryAttempt,now=o.now??Date.now();
 if(evidence.baseDelta){
  if(!last||last.baseDelta||last.head!==pr.head||last.pending!==evidence.priorPending||!/master moved|base moved|main docs.*moved|checks already ran|pre-push check refused|check before the push has used up/i.test(s.note??""))return null;
 }else{
  if(!/check before the push has used up|checks already ran|pre-push check refused|limit of \d+ is used up/i.test(s.note??""))return null;
  if(last&&(last.pending===evidence.pending||now-Date.parse(last.at)<24*HOUR))return null;
 }
 return {do:"fix",why:"Recover saved verified fixes; reconcile current base and verify only what is necessary (one bounded recovery)",key:"saved-recovery:"+pr.head+":"+evidence.pending,conflict:pr.mergeable==="CONFLICTING",mergeOnly:false,spoken:Math.max(0,...pr.reviews.map(at),...pr.comments.map(at),...pr.threads.flatMap(t=>t.comments).map(at)),onlyRed:false,recovery:evidence};
}
// People who left points in a plain review (no verdict) on an older commit: they were answered, so they look again too.
export function commenters(pr,o){
  const by=new Map(),{approvals,asked}=standing(pr,o.me),verdict=new Set([...approvals,...asked].map(r=>r.by));
  for(const r of pr.reviews)if(r.by&&r.by!==o.me&&!r.bot&&!r.outsider&&!(o.bots??[]).includes(r.by)&&!/\[bot\]$/i.test(r.by)&&r.state==="COMMENTED"&&String(r.body??"").trim()&&!verdict.has(r.by)&&at(r)>=at(by.get(r.by)))by.set(r.by,r);
  return [...by.values()].filter(r=>r.commit!==pr.head).map(r=>r.by);
}
// s: what this lane remembers about the PR. Returns {do:"wait"|"update"|"fix"|"merge"|"ask",why,on}.
export function draftVersionRepair(pr,s,gate){
 if(!pr.draft||pr.mergeable!=="MERGEABLE"||!gate||gate.ok||gate.retry||s.check?.head!==pr.head||s.check.status!=="clean"||s.check.verified!==true||s.check.strictDraft!==true||openCards(s).length||s.decisions?.length)return false;
 if(s.draftVersionAttempt?.head===pr.head||s.draftVersionAttempt?.base===pr.baseOid)return false;
 const allowed=/^(?:[^:]+\.md: (?:[0-9.]+ (?:is below [0-9.]+, which open PR \d+ holds; take a number above every open PR|is also held by open PR \d+|is not above master's [0-9.]+)|the version line still reads [0-9.]+; a changed file takes the next free number)|the title (?:names [0-9.]+, which no changed version line reads \(the diff has [^)]*\)|does not name [0-9.]+, which the diff sets))$/;
 return Array.isArray(gate.diagnostics)&&gate.diagnostics.length>0&&gate.diagnostics.every(x=>allowed.test(x));
}
export function decide(pr,s={},options={}){
  const o={...POLICY,now:Date.now(),...options},within=list=>(list??[]).filter(t=>o.now-Date.parse(t)<24*HOUR);
  if((o.ignore??[]).map(Number).includes(Number(pr.n)))return wait("On the hands-off list: Pitwall never touches it","you");
  if(pr.draft&&!(o.autoReadyDrafts??[]).map(Number).includes(Number(pr.n)))return wait("Draft: waits for you to mark it ready","you");
  if(pr.fork)return wait("Comes from a fork: not followed","you");
  if(pr.base!==o.base)return wait("Goes into "+pr.base+", not "+o.base+": not followed","you");
  const label=(pr.labels??[]).find(l=>STOP.test(l)||(o.holdLabels??[]).some(h=>String(h).toLowerCase()===String(l).toLowerCase()));
  if(label)return wait("Label "+label+": waits until it is taken off","you");
  if(pr.partial)return wait("Too long to read in full: look at it yourself","you");
  if(!["MERGEABLE","CONFLICTING"].includes(pr.mergeable))return wait("GitHub is still working out whether it merges");
  if(pr.draft){
    if(holdNote(pr)||openCards(s).length||s.decisions?.length)return wait("Draft waits for a decision or hold to be resolved","you");
    if(pr.mergeable==="CONFLICTING"){
      if(s.hard===pr.head)return s.baseTried===pr.head?wait("Draft conflict needs a decision after one bounded merge-only attempt","you"):{do:"fix",why:"Draft conflict: take "+o.base+" in without changing business rules",key:"draft-base:"+pr.head,conflict:true,mergeOnly:true,baseOnly:true,spoken:0,onlyRed:false};
      const recent=within(s.updates),last=recent.at(-1);
      if(recent.length>=o.updatesPerDay||last&&o.now-Date.parse(last)<o.updateGapHours*HOUR)return wait("Draft conflict update is rate-limited","time");
      return {do:"update",why:"Draft conflicts with "+o.base+": take it in without changing business rules"};
    }

    if(!o.reviewCheck||(o.checkIgnore??[]).map(Number).includes(Number(pr.n)))return wait("Draft auto-ready requires complete independent verification","you");
    return {do:"prepareDraft",why:"Verify existing draft before marking ready",on:"pitwall"};
  }
  const conflict=pr.mergeable==="CONFLICTING",done=s.handled??0,kept=new Set(s.kept??[]),words=newWords(pr,o,done).filter(x=>!kept.has(itemKey(x))),newest=Math.max(0,...words.map(at));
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
  // A pick you okayed in Pitwall goes first: it is your own decision, so it is not a fix round and has no daily cap.
  // A pick that did not go through on this commit does not hold the PR: review points and the rest carry on, and the
  // card says it failed, so you can change the answer (a new pick runs again) or answer on GitHub.
  const cardsOn=o.cards===true&&(s.cards?.length??0)>0,mine=cardsOn?okayed(s,o.picks):[];
  const applyKey=mine.length?"apply:"+pr.head+":"+mine.map(p=>p.id+"="+p.hash+"@"+(p.okAt??"")).join(","):null,stuck=!!applyKey&&(s.applyTried?.[applyKey]??0)>=1;
  if(mine.length&&!stuck)return {do:"fix",apply:mine.map(p=>p.id),key:applyKey,why:"Writing your pick"+(mine.length>1?"s ("+mine.length+")":"")+" into the PR and answering on GitHub"};
  // policy.holdPushes: an approval stands on this head and everything new is that approver's small notes or older words,
  // so nothing is pushed just for them (a push would make the approval stale). The notes are kept for the owner. A
  // conflict, a red check, a change request or an open thread still gets its job.
  const standingNow=approvedNow(pr,s,approvals);
  const covered=o.holdPushes===true&&standingNow.length?coveredBy(words,standingNow):[];
  const notesOnly=o.holdPushes===true&&standingNow.length>0&&covered.length===words.length&&
    !pushNeeded({approved:true,conflict,mustBeCurrent:!!(pr.rules?.upToDate&&pr.state==="BEHIND"),redCheck:bad.length>0,changesAsked:asked.length>0||left.length>0});
  if((points.length||hard)&&!notesOnly){
    const onlyRed=!words.length&&!left.length&&!hard,key=[pr.head,newest,left.length,bad.length,hard?1:0].join(":");
    const why=[...(hard?["conflict that needs reading"]:conflict?["conflicts with "+o.base]:[]),...points].join(", ");
    if(points.length&&business&&!hard)return {do:"ask",why:"Your call first (business or money): "+points.join(", "),on:"you",key:newest+":"+left.length};
    // Taking the base in is upkeep, not a fix round: when the fix rounds wait (the daily cap, still red), a
    // conflict is still cleared. A plain one is a base update with its own limits; one that needs reading gets one
    // merge-only job per commit, which answers no point, is not counted as a round and leaves the decisions alone.
    const baseOnly=held=>{
      if(!conflict||business)return held;
      if(hard)return s.baseTried===pr.head?held:{do:"fix",why:"Conflict that needs reading: taking "+o.base+" in only, while "+held.why.toLowerCase(),key:"base:"+pr.head,conflict:true,mergeOnly:true,baseOnly:true,spoken:0,onlyRed:false};
      const recent=within(s.updates),last=recent.at(-1);
      if(recent.length>=o.updatesPerDay||last&&o.now-Date.parse(last)<o.updateGapHours*HOUR)return held;
      return {do:"update",why:"Conflicts with "+o.base+": taking it in only, while "+held.why.toLowerCase()};
    };
    if((s.tried?.[key]??0)>=(s.retry===key?2:1))return wait((s.note?s.note+" ":"")+"A fix was tried on this commit; waits for something new",s.waitsOn??"you");
    if(within(s.fixes).length>=o.fixesPerDay)return baseOnly(wait(o.fixesPerDay+" fix rounds in 24 h: waits for you","you"));
    if(onlyRed&&(s.redRuns??0)>=2)return baseOnly(wait("Still red after 2 fix jobs: "+bad.map(c=>c.name??"a check").join(", "),"you"));
    const spoken=Math.max(newest,0,...left.map(t=>at(t.comments.at(-1))));
    return {do:"fix",why,key,conflict,mergeOnly:business,spoken,onlyRed};
  }
  // Decisions a job left for the owner: nobody is asked to look again and nothing merges until the owner has spoken.
  // With cards on, each decision clears on its own: a posted pick, or a reply of his that a model judged to answer it.
  // With holdPushes, an approval that meets the rule answers what was not marked as holding the merge: those cards stay
  // open in Pitwall for him, but they no longer hide a ready PR.
  const approved=o.holdPushes===true&&!asked.length&&!open.length&&standingNow.length>=Math.max(1,pr.rules?.approvals??1);
  if(cardsOn){
    const left=openCards(s).filter(c=>!approved||c.blocking===true||!standingNow.some(a=>at(a)>raisedAt(c)));
    if(left.length){
      const not=left.filter(c=>c.judged&&!c.judged.answered).map(c=>c.judged.why).filter(Boolean);
      return wait((stuck?"Writing your pick did not go through"+(s.note?" ("+s.note+")":"")+": change the answer in Pitwall or answer on GitHub. ":"")+"Your decision"+(left.length>1?"s ("+left.length+")":"")+": "+left.map(c=>c.point).join(" | ")+(not.length?" (your reply on GitHub does not settle it yet: "+not[0]+")":""),"you");
    }
  }else if(s.decisions?.length&&!(approved&&standingNow.some(a=>at(a)>Date.parse(s.decisionsAt)))&&![...pr.comments,...pr.reviews,...pr.threads.flatMap(t=>t.comments)].some(x=>x.by===o.me&&at(x)>Date.parse(s.decisionsAt)))
    return wait("Your decision"+(s.decisions.length>1?"s ("+s.decisions.length+")":"")+": "+s.decisions.join(" | "),"you");
  const stale=approvals.filter(a=>a.commit!==pr.head).map(a=>a.by);
  const freshReview=approvals.some(a=>a.commit===pr.head);
  const listed=new Set((pr.requested??[]).map(x=>String(x).toLowerCase())),off=list=>[...new Set(list)].filter(x=>!listed.has(x.toLowerCase())),spoke=commenters(pr,o);
  // answered: everyone whose points were answered and who is not on GitHub's list; also: those of them who gave no verdict.
  if(asked.length)return wait("Answered; waits for "+names(asked)+" to look again","person",
    {answered:off([...asked.map(x=>x.by),...spoke]),also:pendingReviewRequests(pr,s,spoke),request:pendingReviewRequests(pr,s,[...asked.map(x=>x.by),...(!freshReview?stale:[])])});
  if(open.length)return wait(open.length+" answered thread"+(open.length>1?"s":"")+" not resolved yet","person");
  const need=Math.max(1,pr.rules?.approvals??1),seen=approvals.some(r=>r.commit===pr.head||s.carried?.to===pr.head&&s.carried.from.includes(r.commit));
  if(approvals.length<need)return wait("Waits for "+(need-approvals.length)+" more approval"+(need-approvals.length>1?"s":"")+" ("+approvals.length+" of "+need+")","person",{answered:off(spoke),also:pendingReviewRequests(pr,s,spoke),request:pendingReviewRequests(pr,s,stale)});
  const fresh=approvals.some(r=>r.commit===pr.head);
  if(pr.rules?.lastPush?!fresh:!seen){
    return wait("Approved, but the newest commit needs a fresh approval","person",{request:pendingReviewRequests(pr,s,stale)});
  }
  const held=pr.comments.find(c=>at(c)>Math.max(...approvals.map(at))&&HOLD.test(c.body??""));
  if(held)return wait(held.by+" asked to hold it","person");
  const auto=o.ownAutoMerge===true||o.merge==="auto";
  if(o.strictHolds||o.ownAutoMerge){const h=holdNote(pr);if(h)return h}
  const green=c=>["SUCCESS","NEUTRAL","SKIPPED"].includes(c.state);
  // The base branch's own rule on GitHub, read live each pass: required checks, up to date, code owners.
  const missing=(pr.rules?.checks??[]).filter(n=>!pr.checks.some(c=>c.name===n&&green(c)));
  if(missing.length)return wait("Required check"+(missing.length>1?"s":"")+" not green yet: "+missing.join(", "),"ci");
  if(pr.rules?.upToDate&&pr.state==="BEHIND")return wait("The base branch's rule asks for it to be up to date with "+o.base+" first","you");
  if(["REVIEW_REQUIRED","CHANGES_REQUESTED"].includes(pr.reviewDecision))return wait("GitHub's review rule is not met yet"+(pr.rules?.codeOwners?" (a code owner must approve)":""),"person");
  // The owner gate holds a merge by this lane. Where a person merges, it is a note beside "ready". The owner's own
  // auto merge (ownAutoMerge) goes by GitHub's rule alone.
  const gate=o.ownersGate&&!o.ownAutoMerge?ownersGate(pr,approvals,o):null;
  if(gate&&auto)return gate;
  if(!pr.checks.every(green))return wait("Checks still running","ci");
  if(conflict)return wait("Conflicts with "+o.base,"time");
  const count=new Set([...kept,...covered.map(itemKey)]).size,extra=count?" ("+count+" small note"+(count>1?"s":"")+" kept for you)":"";
  if(!auto){
    if(["BLOCKED","DIRTY"].includes(pr.state))return wait("Approved, but GitHub still blocks it ("+String(pr.state).toLowerCase()+")","you");
    return wait((gate?"Ready: "+(o.mergeBy??"a person")+" merges this repository. Note: "+gate.why:o.readyText??"Ready: "+(o.mergeBy??"a person")+" merges this repository")+extra,"person",{ready:true});
  }
  if(o.ownAutoMerge&&!o.precheck)return wait("Ready, but Pitwall's own check is off for this repository: you merge it"+extra,"you",{ready:true});
  // A repository with no check at all is merged only when Pitwall's own check runs before it (ownAutoMerge).
  if(!pr.checks.length&&!(o.ownAutoMerge&&o.precheck))return wait("Ready, but this repository ran no check: you merge it","you",{ready:true});
  if(!["CLEAN","HAS_HOOKS"].includes(pr.state))return wait("Approved and green, but GitHub still blocks it ("+String(pr.state).toLowerCase()+")","you");
  if(o.ownAutoMerge){
    // Every review of this commit, and what its approvers wrote in the same round, is read again: a later reply of
    // yours or of a job does not make a finding go away.
    // An approver: that round and later. Anyone else: everything they wrote, until they approve or a later review of
    // theirs is dismissed.
    const read=x=>{const own=approvals.filter(a=>a.by===x.by);return own.length?own.every(a=>at(x)>=at(a)-ROUND):!pr.reviews.some(r=>r.by===x.by&&r.state==="DISMISSED"&&at(r)>at(x))};
    const open2=[...pr.reviews.filter(r=>r.state!=="DISMISSED"),...pr.comments].find(x=>x.by!==o.me&&!x.bot&&read(x)&&!smallNote(x.body));
    if(open2)return wait("Ready, you merge: "+open2.by+"'s note on this commit may ask for a change"+extra,"you",{ready:true});
    if(pr.author!==o.me)return wait("Not your PR: never merged here","person");
    const label=(pr.labels??[]).find(l=>/needs review|blocked/i.test(l));
    if(label)return wait("Label "+label+": waits until it is taken off","you");
    if((o.youMerge??[]).length){
      if(!Array.isArray(pr.files)||!pr.files.length)return wait("Ready, you merge: the changed files could not be read in full"+extra,"you",{ready:true});
      const res=o.youMerge.map(w=>new RegExp("(?<![a-z])"+String(w).replace(/[^\w-]/g,"").replace(/s$/i,"")+"s?(?![a-z])","i"));
      const hit=pr.files.find(f=>res.some(r=>r.test(f)));
      if(hit)return wait("Ready, you merge: it changes "+hit+extra,"you",{ready:true});
    }
  }
  return {do:"merge",why:"Approved by "+names(approvals)+", "+(pr.checks.length?"every check green":"Pitwall's own check passed")+", no open thread"+extra};
}
// Approvals that count for this head.
export function approvedNow(pr,s,approvals){
  return approvals.filter(r=>r.commit===pr.head||!pr.rules?.lastPush&&s.carried?.to===pr.head&&s.carried.from.includes(r.commit));
}
// What an approval on this head answered: the small notes, the open cards every person who raised them has approved
// since, and the cards left open that no longer hold the PR. Returns the lines for the owner's follow-up list.
export function settleOnApproval(pr,s,options={}){
  const o={...POLICY,now:Date.now(),...options};
  if(o.holdPushes!==true)return [];
  const {approvals,asked}=standing(pr,o.me),now=approvedNow(pr,s,approvals);
  if(asked.length||pr.threads.some(t=>!t.resolved)||now.length<Math.max(1,pr.rules?.approvals??1))return [];
  // An approval that itself asks for something answers nothing, and a pick you okayed is still written.
  if(now.some(a=>asksSomething(a.body)))return [];
  const picked=new Set(okayed(s,o.picks).map(p=>p.id));
  const out=[],kept=new Set(s.kept??[]),words=newWords(pr,o,s.handled??0).filter(x=>!kept.has(itemKey(x)));
  const covered=coveredBy(words,now);
  if(words.length===covered.length&&pr.mergeable==="MERGEABLE")for(const x of covered){
    kept.add(itemKey(x));
    if(String(x.body??"").trim())out.push({key:itemKey(x),by:x.by,text:clip(x.body,300),url:x.url??null});
  }
  if(kept.size)s.kept=[...kept].slice(-200);
  let closed=false;
  for(const c of openCards(s)){
    if(picked.has(c.id))continue;
    const t=raisedAt(c),by=(c.raisedBy??[]).filter(x=>x!==o.me);
    const all=c.blocking!==true&&by.length>0&&by.every(x=>now.some(a=>a.by===x&&at(a)>t));
    if(all){c.auto=true;c.status="answered";c.answer="Approved on this commit by "+by.join(", ");c.judged={at:new Date(o.now).toISOString(),answered:true,why:"Everyone who raised it approved the PR afterwards"};closed=true}
    else if(c.blocking===true||!now.some(a=>at(a)>t))continue;
    out.push({key:"card:"+c.id,by:by.join(", ")||"a fix job",text:clip(c.point,300)+(all?" (closed by their approval)":" (still open, does not hold the PR)"),url:c.link??null});
  }
  if(closed)sync(s);
  return out;
}

// A hold note anywhere: a comment, a review, a thread, or pr.holdNotes (the PR body and linked issues, read by the
// controller). It holds until the same person approves later or says a lifting word later. Only strong words count
// (STRONG), and never inside code, a diagram, a quote line or quotation marks: a PR about payments quotes "waits for"
// and "holding" from its documents all the time.
const STRONG=/\b(do not merge|don'?t merge|not (?:ready )?to (?:be )?merged?|hold (?:this|it|the merge|off)\b|holding (?:this|it|the merge|off|until)\b|please hold|hold (?:until|till)\b)/i;
export const ownWords=text=>String(text??"").replace(/```[\s\S]*?(```|$)/g," ").replace(/`[^`\n]*`/g," ").split(/\r?\n/).filter(l=>!/^\s*>/.test(l)).join("\n")
  .replace(/"[^"\n]*"/g," ").replace(/\u201c[^\u201d\n]*\u201d/g," ");
export function holdNote(pr){
  const said=[...pr.comments,...pr.reviews,...pr.threads.flatMap(t=>t.comments),...(pr.holdNotes??[])].filter(x=>!x.bot);
  const note=said.filter(x=>STRONG.test(ownWords(x.body))&&!said.some(y=>y.by&&y.by===x.by&&at(y)>at(x)&&(!STRONG.test(ownWords(y.body))&&(y.state==="APPROVED"||LIFT.test(ownWords(y.body))&&!/\b(?:not|never|cannot|can.t)\b[^.!?\n]{0,30}\b(?:okay|ok|good|fine|free|go ahead|merge)\b/i.test(ownWords(y.body)))))).sort((a,b)=>at(b)-at(a))[0];
  if(!note)return null;
  const words=ownWords(note.body).match(new RegExp(".{0,40}"+STRONG.source+".{0,40}","i"))?.[0]??"";
  return wait((note.by??"Someone")+" wrote a hold note"+(note.where?" in "+note.where:"")+": \""+words.replace(/\s+/g," ").trim()+"\"","person");
}
// Owners of the changed files, from the controller: pr.owners = {groups:[{label,files,owners,secondary,away}],unowned,error}.
// The author's own groups need nothing more; any other group needs an approval from one of its owners, from a
// secondary owner only while the primary is away, or from o.cto. A file with no owner waits for o.unownedBy.
export function ownersGate(pr,approvals,o={}){
  const w=pr.owners,me=pr.author??o.me;
  if(!w||w.error)return wait("The owner list could not be read"+(w?.error?" ("+w.error+")":"")+": not merged","you");
  if(w.unowned?.length)return wait("Needs "+(o.unownedBy??"a person")+"'s merge: "+w.unowned.join(", "),"person");
  const by=new Set(approvals.map(r=>r.by)),short=[];
  for(const g of w.groups??[]){
    if((g.owners??[]).includes(me))continue;
    const can=[...(g.owners??[]),...(g.away?g.secondary??[]:[]),...(o.cto?[o.cto]:[])];
    if(!can.some(x=>by.has(x)))short.push((g.owners??[]).join(" or ")+(o.cto?" (or "+o.cto+")":"")+" for "+g.files.join(", "));
  }
  return short.length?wait("Needs an approving review from "+short.join("; "),"person"):null;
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

// Exact branch refresh; version allocation separately fetches the current open PR heads.
export function checkoutRefspecs(base,branch){
 const refs=[...new Set([base,branch])];
 for(const ref of refs)if(typeof ref!=="string"||!ref||ref==="@"||ref.startsWith("-")||ref.endsWith(".")||ref.includes("..")||ref.includes("@{")||/[\x00-\x20\x7f~^:?*\[\\]/.test(ref)||ref.split("/").some(x=>!x||x.startsWith(".")||x.endsWith(".lock")))throw Error("Invalid branch ref");
 return refs.map(ref=>"+refs/heads/"+ref+":refs/remotes/origin/"+ref);
}
// Open-number inventory is authoritative; paused PRs need no full diff to remain visible.
export function pausedPrSnapshot(n,previous={},policy={},paused=false){
 if(!paused&&!(policy.ignore??[]).map(Number).includes(Number(n)))return null;
 return {n:Number(n),title:previous?.title??"PR "+n,head:previous?.head??null,snapshotOnly:true};
}
// One pass over every followed repository. Writes happen only through io, only while io.allowed() stays true, and only
// with the PR's claim in hand; the PR is read again right before each write.
export async function pass({rows,state,io,preview=false,now=()=>Date.now()}){
  const report=[],stamp=()=>new Date(now()).toISOString(),mergedIn=new Set();
  state.prs??={};
  for(const row of rows.filter(r=>MODES.includes(r.mode))){
    let prs,policy;
    try{policy={...await io.policy(row),me:io.me};prs=await io.list(row,policy)}
    catch(e){report.push({repo:row.repo,n:null,do:"wait",why:"Could not read GitHub",error:String(e?.message??e).split("\n")[0].slice(0,160)});continue}
    const keys=new Set(prs.map(p=>row.repo+"#"+p.n));
    for(const k of Object.keys(state.prs))if(k.startsWith(row.repo+"#")&&!keys.has(k)&&state.job?.key!==k)delete state.prs[k];
    // Approved PRs first, so a ready one is not behind a slow update.
    for(const pr of [...prs].sort((a,b)=>(b.reviewDecision==="APPROVED")-(a.reviewDecision==="APPROVED"))){
      const key=row.repo+"#"+pr.n,s=state.prs[key]??={};
      const say=d=>{Object.assign(s,{n:pr.n,title:pr.title,head:pr.head,do:d.do,why:d.why,on:d.on??"none",ready:!!d.ready,at:stamp()});report.push({repo:row.repo,n:pr.n,...d})};
      if((policy.ignore??[]).map(Number).includes(Number(pr.n))){say(wait("On the hands-off list: Pitwall never touches it","you"));continue}
      if(state.job?.key===key){say(wait("A fix job is running","job"));continue}
      const holder=io.holder(key);
      if(holder){say(wait("Someone is working on it ("+holder+")","job"));continue}
      if(pr.snapshotOnly){say(wait("Scope changed while listing; read full PR next pass","time"));continue}
      if(policy.keepCards===true)s.keep=true;else delete s.keep;
      if(policy.cards===true){
        cardsFromStrings(s,now(),pr,io.me);
        const picked=io.picks?.(key)??{};
        if(s.cards){const n=s.cards.length;s.cards=collapseCards(s.cards,id=>!!picked[id]);if(s.cards.length!==n)sync(s)}
        await optionsFor(row,pr,s,{io,preview,now,report});
        const said=replyCandidates(pr,s,io.me),newest=Math.max(0,...said.map(at));
        const pause=s.judgeFail?Math.min(4*HOUR,30*60000*2**Math.min(s.judgeFail.n-1,3)):0;
        if(said.length&&newest>(s.judgedNewest??0)&&(preview||!s.judgeFail||now()-Date.parse(s.judgeFail.at)>=pause)){
          if(preview)report.push({repo:row.repo,n:pr.n,do:"wait",why:"Would judge "+said.length+" new comment"+(said.length>1?"s":"")+" of yours against "+openCards(s).length+" open decision"+(openCards(s).length>1?"s":"")});
          else if(io.judge){let v=null;try{v=await io.judge(row,pr,openCards(s),said)}catch{}
            if(v){applyVerdicts(s,v,newest,now());delete s.judgeFail}else s.judgeFail={n:(s.judgeFail?.n??0)+1,at:stamp()}}
        }
      }
      if(!preview){const later=settleOnApproval(pr,s,{...policy,now:now()});if(later.length){try{io.followUp?.(key,pr,later)}catch{}}}
      let d=decide(pr,s,{...policy,now:now(),picks:io.picks?.(key)});
      if(d.do==="wait"&&io.savedRecovery){const evidence=await io.savedRecovery(row,pr,s,policy);d=savedRecoveryDecision(pr,s,{...policy,now:now()},evidence)??d;}
      if(d.do==="prepareDraft"){
        if(preview){say(d);continue}
        if(!io.allowed()||!io.draftCheck||!io.readyDraft||!io.draftMechanical){say(wait("Draft verification path unavailable or paused","you"));continue}
        // Review check is asynchronous and shared by exact content. Never treat disabled/skipped/partial as complete.
        d=await checkFirst(row,pr,s,{do:"readyDraft",why:"Independent review complete",on:"pitwall"},{io:{...io,reviewCheck:io.draftCheck},policy:{...policy,strictDraft:true},stamp,me:io.me});
        if(d.note&&s.toldCheck!==d.note.key){s.toldCheck=d.note.key;io.tell(key,pr,d.note.why)}
        if(d.do==="readyDraft"){
          if(d.unchecked||s.check?.status!=="clean"){say(wait("Draft not verified; no review requested","you"));continue}
          if(!io.claim(key,pr)){say(wait("Another session reserved it","job"));continue}
          let draftKeep=false;
          try{
            const gate=await io.draftMechanical(row,pr,policy);
            if(!gate?.ok){
              if(draftVersionRepair(pr,s,gate)&&io.fix&&!state.job&&io.allowed()){
                const live=await io.read(row,pr.n,policy),latest={...await io.policy(row),me:io.me};
                if(live&&live.head===pr.head&&live.baseOid===pr.baseOid&&decide(live,s,{...latest,now:now()}).do==="prepareDraft"){
                  const why="Draft version-only readiness recovery: exact mechanical version/title refresh, reuse clean receipt";
                  const job=await io.fix(row,live,{do:"fix",why,key:"draft-version:"+pr.head,mergeOnly:true,draftVersion:true,conflict:false,spoken:0,onlyRed:false},latest);
                  if(job){
                    draftKeep=true;s.draftVersionAttempt={head:pr.head,base:pr.baseOid,at:stamp()};
                    state.job={...job,key,repo:row.repo,n:pr.n,head:pr.head,try:"draft-version:"+pr.head,spoken:0,mergeOnly:true,startedAt:stamp()};
                    say(wait("Fixing only draft version numbers with saved clean evidence","job"));continue;
                  }
                }
              }
              say(wait("Draft readiness: "+(gate?.why??"check failed"),gate?.retry?"time":"you"));continue;
            }
            const live=await io.read(row,pr.n,policy), latestPolicy={...await io.policy(row),me:io.me};
            const latestKey=await io.checkKey?.(row,pr,policy)??pr.head;
            if(!io.allowed()||!live||live.head!==pr.head||live.baseOid!==pr.baseOid||!live.draft||decide(live,s,{...latestPolicy,now:now()}).do!=="prepareDraft"||latestKey!==s.check.key){say(wait("Draft changed during verification; checking again","time"));continue}
            await io.readyDraft(row,live,latestPolicy);say(wait("Verified draft is ready for review","person"));
          }catch(e){say(wait("Draft readiness stopped: "+String(e.message??e).slice(0,180),"you"))}finally{if(!draftKeep)io.release(key);io.save?.()}
          continue;
        }
      }
      // The repository's own check before a merge (policy.precheck): run once per PR head and base tip, by the controller.
      if(policy.precheck&&!io.precheck&&d.do==="merge")d=wait("Pitwall's own check before the merge cannot run here","you");
      if(policy.precheck&&io.precheck&&(d.do==="merge"||d.ready)){
        const at2=pr.head+":"+(pr.baseOid??"");
        // A check that could not run (r.retry: a busy clone, a timeout) is not kept, so it runs again next pass.
        let pre=s.pre?.key===at2?s.pre:null;
        if(!pre){let r;try{r=await io.precheck(row,pr,policy)}catch(e){r={ok:false,retry:true,why:String(e.message).split("\n")[0].slice(0,200)}}
          pre={key:at2,ok:!!r?.ok,why:r?.why??null,at:stamp()};if(!r?.retry)s.pre=pre}
        if(!pre.ok)d=wait("Pitwall's own check before the merge: "+(pre.why??"did not pass"),"you");
      }
      // policy.reviewCheck: nobody is asked to look until the whole PR was checked on this head (scripts/pr-check.mjs,
      // run by io.reviewCheck). Findings the check may fix start one fix job; the rounds are limited.
      const answered=d.do==="wait"?d.answered??[]:[],also=d.do==="wait"?d.also??[]:[];
      const checkHere=policy.reviewCheck&&d.request?.length&&!(policy.checkIgnore??[]).map(Number).includes(Number(pr.n));
      if(preview&&checkHere)d={...d,why:d.why+" (the whole-PR check would run before asking "+d.request.join(", ")+")"};
      if(!preview&&checkHere){
        if(!io.reviewCheck)d=wait("Not asked for review: the check is on, but this controller cannot run it","you");
        else if(!io.allowed())d=wait("The builder is paused","you");
        else{
          d=await checkFirst(row,pr,s,d,{io,policy,stamp,me:io.me});
          // Points that are yours, and a check that never ran, are told once per content.
          if(d.note&&s.toldCheck!==d.note.key){s.toldCheck=d.note.key;io.tell(key,pr,d.note.why)}
          // The check takes minutes: ask or fix only if the PR is still what it was.
          if(d.request?.length||d.check){let live=null;try{live=await io.read(row,pr.n,policy)}catch{}
            if(!live||live.head!==pr.head||live.draft||JSON.stringify(live.labels)!==JSON.stringify(pr.labels))d=wait("Changed while it was checked: looked at again next time","time")}
        }
      }
      if(preview||!["update","fix","merge"].includes(d.do)){
        let toldNow=[];
        // Someone without a verdict is asked beside the others, or alone when this content is known to be clean. No check is bought for it.
        if(!preview&&also.length&&d.do==="wait"&&io.allowed()){
          const free=!policy.reviewCheck||(policy.checkIgnore??[]).map(Number).includes(Number(pr.n))||d.request?.length||!checkHere&&!!await cleanEvidence(row,pr,{io,policy});
          if(free)d={...d,request:[...new Set([...(d.request??[]),...also])]};
        }
        if(!preview&&d.request?.length&&io.allowed()){
          const who=pendingReviewRequests(pr,s,d.request);
          if(who.length)try{await io.request(row,pr,who);toldNow=who;s.requestedWho=[...new Set([...(s.requested===pr.head?s.requestedWho??[]:[]),...who])];s.requested=pr.head}catch{}
        }
        const notYet=d.do==="wait"?answered.filter(x=>!toldNow.includes(x)):[];
        if(notYet.length)d={...d,why:d.why.replace(/\.?$/,". ")+"Answered, but not in GitHub's list of requested reviewers: "+notYet.join(", ")};
        if(!preview&&d.do==="ask"&&s.told!==d.key){s.told=d.key;io.tell(key,pr,d.why)}
        say(d);continue;
      }
      // One merge per repository per pass: the next one is read again on the new base.
      if(d.do==="merge"&&mergedIn.has(row.repo)){say(wait("Next in line: read again after the merge before it","time",{again:true}));continue}
      if(d.do==="update"&&state.job?.repo===row.repo){say(wait("Next: "+d.why+", after the fix job that runs in this repository","job"));continue}
      if(d.do==="fix"&&state.job){say(wait("Next: "+d.why,"job"));continue}
      if(!io.allowed()){say(wait("The builder is paused","you"));continue}
      // Do not buy another fix if its mandatory verification budget cannot admit the resulting change.
      if(d.do==="fix"&&io.fixAdmission){const gate=await io.fixAdmission(row,pr,d,policy,s);if(gate?.hold){say(wait(gate.why,"you"));continue}}
      if(!io.claim(key,pr)){say(wait("Someone else just took it","job"));continue}
      let keep=false;
      try{
        const live=await io.read(row,pr.n,policy); let again=live&&decide(live,s,{...policy,now:now(),picks:io.picks?.(key)}); if(live&&d.recovery&&io.savedRecovery){const proof=await io.savedRecovery(row,live,s,policy);again=savedRecoveryDecision(live,s,{...policy,now:now()},proof)??again;}
        if(!live||live.head!==pr.head||!d.check&&again.do!==d.do||d.recovery&&again?.key!==d.key){say(wait("Changed a moment ago: looked at again next time"));continue}
        if(d.do==="update"){
          const r=await io.update(row,live,policy);
          if(r.pushed){
            s.updates=[...(s.updates??[]),stamp()].slice(-10);
            s.carried={to:r.pushed,from:[...(s.carried?.to===pr.head?s.carried.from:[]),pr.head]};
            say(wait("Took "+policy.base+" in"+(r.note?" ("+r.note+")":""),"person"));
          }else if(r.hard){s.hard=pr.head;s.hardWhy=r.hard;say(wait("Conflict needs reading: "+r.hard,"job"))}
          else say(wait("Update did not go through: "+(r.error??"unknown"),"time"));
        }else if(d.do==="merge"){
          // Run again, never from the cache: the base may have moved since the cached answer.
          if(policy.precheck){const pre=await io.precheck(row,live,policy);if(!pre?.ok){delete s.pre;say(wait("Pitwall's own check before the merge: "+(pre?.why??"did not pass"),"you"));continue}}
          // The check takes minutes: the PR, the base, the setting and the pause are read again before the merge.
          const policy2={...await io.policy(row),me:io.me},last=await io.read(row,pr.n,policy2);
          if(!io.allowed()||!last||last.head!==live.head||last.baseOid!==live.baseOid||decide(last,s,{...policy2,now:now(),picks:io.picks?.(key)}).do!=="merge"){say(wait("Changed while it was checked: looked at again next time","time",{again:true}));continue}
          const r=await io.merge(row,last);
          if(r.merged)mergedIn.add(row.repo);
          say(wait(r.merged?"Merged "+r.merged:"GitHub refused the merge: "+r.error,r.merged?"none":"you"));
        }else{
          const job=await io.fix(row,live,{...d,hardWhy:d.conflict&&s.hard===pr.head?s.hardWhy:null},policy);
          if(!job){say(wait("Waits for a model with room: "+d.why,"time"));continue}
          if(d.apply){
            keep=true;state.job={...job,key,repo:row.repo,n:pr.n,head:pr.head,try:d.key,spoken:0,apply:d.apply,startedAt:stamp()};
            s.applyTried={[d.key]:1};say(wait("Writing your pick: "+d.why,"job"));continue;
          }
          if(d.baseOnly){
            keep=true;state.job={...job,key,repo:row.repo,n:pr.n,head:pr.head,try:d.key,spoken:0,baseOnly:true,startedAt:stamp()};
            s.baseTried=pr.head;say(wait("Merge-only job started: "+d.why,"job"));continue;
          }
          if(d.check){s.checkRounds=(s.checkRounds??0)+1;if(s.check)s.check.fixTried=true}
          keep=true;state.job={...job,key,repo:row.repo,n:pr.n,head:pr.head,try:d.key,spoken:d.mergeOnly?0:d.spoken,...(d.mergeOnly?{mergeOnly:true}:{}),...(d.check?{check:true}:{}),startedAt:stamp()};s.redRuns=d.onlyRed?(s.redRuns??0)+1:0;
          if(d.recovery)s.recoveryAttempt={...d.recovery,at:stamp()};s.tried={[d.key]:(s.tried?.[d.key]??0)+1};s.fixes=[...(s.fixes??[]),stamp()].slice(-10);
          say(wait("Fix job started: "+d.why,"job"));
        }
      }catch(e){say(wait("Stopped: "+String(e?.message??e).split("\n")[0].slice(0,160),"time"))}
      finally{if(!keep)io.release(key);io.save?.()}
    }
  }
  return report;
}
// What is already written down about this content (a finished check, or a fresh reader's own read). It only looks and starts nothing.
async function cleanEvidence(row,pr,{io,policy}){
  if(!io.reviewEvidence)return null;
  try{const r=await io.reviewEvidence(row,pr,policy);return r?.status==="clean"&&r.verified===true?r:null}catch{return null}
}
// The decision to ask for review, held back until the check of this head is clean. status: clean | findings | limit |
// error. A check that could not run (retry) is not kept. It never says the PR will be approved.
export async function checkFirst(row,pr,s,d,{io,policy,stamp,me=null}){
  const seen=async(key,tries)=>{const r=await cleanEvidence(row,pr,{io,policy});return r&&{head:pr.head,key,tries,strictDraft:policy.strictDraft===true,verified:true,final:false,status:"clean",why:r.why,findings:[],at:stamp()}};
  // The limit holds the paid check only: a free read of this commit still opens the way.
  const read=s.budgetWait?.head===pr.head?await seen(pr.head,0):null;
  if(read){s.check=read;delete s.budgetWait}
  if(s.budgetWait?.head===pr.head)return wait("PR check budget full. Automatic retry after "+s.budgetWait.until+"; saved work retained.","time");
  // The key is the PR's content (io.checkKey), so a base merge or a new version number does not buy a second check.
  let ck=pr.head;if(io.checkKey)try{ck=await io.checkKey(row,pr,policy)??pr.head}catch{}
  const same=s.check&&(policy.strictDraft?s.check.key===ck&&s.check.strictDraft===true:s.check.key===ck||s.check.head===pr.head);
  let c=same?s.check:null;
  const unchecked=x=>x?.status==="error"||x?.status==="limit";
  // A check that did not run to the end is tried again after an hour, up to policy.checkTries times in all.
  const tries=same?s.check.tries??1:0,max0=policy.checkTries??2;
  // Looked at on every pass: a read or a proof can be written down hours after the check stopped or left its points.
  if(unchecked(c)||c?.status==="findings"){const r=await seen(ck,tries);if(r){c=r;s.check=r}}
  if(unchecked(c)&&tries<max0&&Date.parse(stamp())-Date.parse(c.at)>=HOUR)c=null;
  if(!c){
    let r;try{r=await io.reviewCheck(row,pr,policy)}catch(e){r={status:"error",why:String(e.message).split("\n")[0].slice(0,200)}}
    if(r?.status==="running")return wait("The check before review is running","time");
    c={head:pr.head,key:ck,tries:tries+1,strictDraft:policy.strictDraft===true,verified:r?.verified===true,final:!!r?.final,status:r?.status??"error",why:String(r?.why??"").slice(0,300),findings:(r?.findings??[]).slice(0,40),at:stamp()};
    if(!r?.retry)s.check=c;else return wait("The check before review waits: "+c.why,"time");
  }
  if(c.status==="clean"){if(policy.strictDraft&&!c.verified)return wait("Draft lacks independent verification evidence","you");delete s.checkRounds;return d}
  // Never passed, and never held for good: after the last try the reviewers are asked, and it says the PR was not checked.
  if(unchecked(c)){
    if(policy.strictDraft)return wait("Draft remains unverified: "+c.why,"you");
    if(policy.requireCleanReview&&(c.final||c.status==="limit"||(c.tries??1)>=max0))return {...wait("Review not requested: required verification did not complete. "+c.why,"you"),note:{key:ck+":unchecked",why:"Fix the verification blocker or explicitly waive the check before requesting review: "+c.why}};
    // A cost or round limit would only be reached again, so it is not tried twice.
    if(c.final||c.status==="limit"||(c.tries??1)>=max0)return {...d,why:d.why+" (not checked before review: "+c.why+")",unchecked:true,note:{key:ck+":unchecked",why:"Reviewers are asked WITHOUT the check before review, because it did not finish: "+c.why}};
    return wait("Not checked yet, tried again in an hour: "+c.why,"time");
  }
  // An owner label is a model conclusion, not permission to skip source verification.
// Logical-policy repair may investigate a concrete cited source once; the repair prompt still forbids
// inventing business terms or applying an unresolved owner decision. Existing per-content/round guards remain.
const counts=f=>f.severity==="must"||f.risk,ownerEvidence=f=>policy.points==="logical"&&f.owner&&typeof f.proof?.path==="string"&&f.proof.path.trim()&&typeof f.proof?.quote==="string"&&f.proof.quote.trim(),
    fixable=c.findings.filter(f=>counts(f)&&(!f.owner||ownerEvidence(f))),used=s.checkRounds??0,max=policy.checkRounds??3;
  const yours=c.findings.filter(f=>f.owner&&counts(f));
  const ownerNote=points=>points.length?{key:ck+":yours",why:"The check before review left "+points.length+" point"+(points.length>1?"s":"")+" for you to decide: "+points.map(f=>(f.file??"?")+(f.line?":"+f.line:"")+" "+f.problem).join(" | ").slice(0,900)}:undefined;
  const note=ownerNote(yours);
  const business=(policy.askFirst??[]).some(a=>[pr.title,...(pr.labels??[])].some(t=>String(t??"").toLowerCase().includes(a.toLowerCase())));
  // Points that were the owner's: once you have written on the PR after the check, they are answered and do not hold it.
  // Only words you wrote count: a job's reply, a posted pick or an empty review around a thread reply does not.
  const answered=me&&[...(pr.comments??[]),...(pr.reviews??[]),...(pr.threads??[]).flatMap(t=>t.comments??[])].some(x=>x.by===me&&at(x)>Date.parse(c.at)&&String(x.body??"").trim()&&!JOB_MARK.test(x.body)&&!MARKED.test(x.body));
  if(!policy.strictDraft&&!policy.requireCleanReview&&c.status==="findings"&&answered&&(!fixable.length||business||c.fixTried))return d;
  if(c.status==="findings"&&fixable.length&&used<max&&!business&&!c.fixTried)
    return {do:"fix",why:(fixable.some(f=>f.owner)?"Verify evidence-backed findings before asking for a decision: ":"The check before review found ")+fixable.length+" point"+(fixable.length>1?"s":""),key:"check:"+pr.head,check:fixable,spoken:0,mergeOnly:false,onlyRed:false,note:ownerNote(yours.filter(f=>!fixable.includes(f)))};
  const holdInstruction=policy.requireCleanReview?"Resolve the findings or explicitly waive the check.":"Write on the PR to ask them anyway.";
  const open=c.findings.filter(counts),stuck=note??{key:ck+":open",why:"Reviewers wait: the check before review left "+open.length+" point"+(open.length===1?"":"s")+" open. "+holdInstruction+" "+open.map(f=>(f.file??"?")+(f.line?":"+f.line:"")+" "+f.problem).join(" | ").slice(0,900)};
  return {...wait("Not asked for review yet: "+(used>=max?"the limit of "+max+" check rounds is reached with points still open":c.why||"the check left points open")+". "+holdInstruction,"you"),note:stuck};
}
// Ends a fix job that is over. result: what it wrote, or null when it died.
export function finish(state,result,now=Date.now(),{cards=false,keep=false}={}){
  const job=state.job;if(!job)return null;
  const s=state.prs[job.key]??={};
  if(job.apply){
    // A pick job only writes the text and commits it; the lane pushes and posts in plain code (deliver), never the model.
    const commit=/^[0-9a-f]{40}$/.test(result?.commit??"")?result.commit:null,ok=result?.outcome==="applied"&&!!commit||result?.outcome==="nothing to change";
    s.note=String(result?.note??"The job ended without a result.").replace(/\s+/g," ").slice(0,300);
    delete state.job;
    return {key:job.key,ok,apply:job.apply,try:job.try,commit:ok?commit:null,head:job.head,runDir:job.runDir,decisions:[],note:s.note,alert:result?.alert?String(result.alert).slice(0,400):null};
  }
  if(job.baseOnly){
    // A merge-only job only took the base in: the review points, the retry it earned and the decisions stay as they were.
    s.note=String(result?.note??"The merge-only job ended without a result.").replace(/\s+/g," ").slice(0,300);
    delete state.job;
    return {key:job.key,ok:["fixed","nothing to do"].includes(result?.outcome),decisions:[],note:s.note,alert:result?.alert?String(result.alert).slice(0,400):null};
  }
  const ok=["fixed","nothing to do"].includes(result?.outcome);
  s.note=String(result?.note??"The fix job ended without a result.").replace(/\s+/g," ").slice(0,300);
  s.waitsOn=result?.alert?"you":ok?"person":"you";
  if(ok&&job.spoken)s.handled=Math.max(s.handled??0,job.spoken);
  s.retry=ok||result?.alert?null:job.try;
  const open=(Array.isArray(result?.decisions)?result.decisions:[]).map(d=>String(d?.point??d).replace(/\s+/g," ").trim().slice(0,300)).filter(Boolean).slice(0,keep||s.keep?200:20);
  const fresh=cards?(Array.isArray(result?.decisions)?result.decisions:[]).slice(0,keep||s.keep?200:20).map(d=>cardOf(d,now)).filter(Boolean):[];
  if(fresh.length)s.cards=mergeCards(s.cards,fresh,{keep:keep||s.keep===true});
  const still=cards?fresh.filter(c=>openCards(s).some(x=>x.id===c.id)).map(c=>c.point):open;
  if(open.length){s.decisions=cards&&s.cards?openCards(s).map(c=>c.point):open;if(!s.decisions.length)delete s.decisions;else s.decisionsAt=new Date(now).toISOString()}
  // The newest job went through every open point and left none (allSettled): older cards are answered.
  if(ok&&result.allSettled===true&&!result.alert&&!job.mergeOnly&&!job.check&&Array.isArray(result.decisions)&&!result.decisions.length){
    for(const c of openCards(s).filter(c=>c.blocking!==true)){c.auto=true;c.status="answered";c.answer="The newest fix job found no point left for you";c.judged={at:new Date(now).toISOString(),answered:true,why:c.answer}}
    sync(s);
  }
  delete state.job;
  return {key:job.key,ok,decisions:still,note:s.note,alert:result?.alert?String(result.alert).slice(0,400):null};
}

// ---- Docs PR pick buttons (2026-12-21, Shuvo: "Pitwall buttons and GitHub comments both work", no double actions) ----
// A fix job's decisions become cards: the question, 2 to 4 options with a marked pick, and evidence. s.decisions stays the
// plain list of open points, so everything that reads it keeps working. A card is open until its pick is posted (status
// "posted") or a reply of his on GitHub is judged to answer it ("answered"). GitHub stays the record: Pitwall only caches.
// Off switch: policy.cards (rule builder.docsPicks); off, decide() waits exactly as before (any comment of yours clears).
export const PICK_MARK=id=>"<!-- pitwall-pick:"+id+" -->";
const MARKED=/<!-- pitwall-pick:[a-z0-9]+ -->/i,JOB_MARK=/<!-- autobuild -->/i;
const clip=(t,n)=>String(t??"").replace(/\s+/g," ").trim().slice(0,n);
export function hashText(t){let h=0x811c9dc5;for(const ch of String(t)){h^=ch.codePointAt(0);h=Math.imul(h,0x01000193)>>>0}return h.toString(16).padStart(8,"0")}
export function cardOf(d,now=Date.now()){
  if(d==null||typeof d==="number"||typeof d==="boolean")return null;
  const point=clip(d?.point??d,300);if(!point)return null;
  const link=typeof d?.link==="string"&&/^https:\/\/github\.com\//.test(d.link)?d.link.slice(0,300):null;
  const options=(Array.isArray(d?.options)?d.options:[]).map(x=>({text:clip(x?.text??x,200),why:clip(x?.why,200)||null})).filter(x=>x.text).slice(0,4);
  const said=shapePlain(d?.plain,options.length),two=options.length>=2,pick=two&&Number.isInteger(d?.pick)&&d.pick>=0&&d.pick<options.length?d.pick:null;
  const evidence=(Array.isArray(d?.evidence)?d.evidence:[]).map(e=>({path:clip(e?.path,200),line:Number.isInteger(e?.line)?e.line:null,quote:clip(e?.quote,300)})).filter(e=>e.path&&e.quote).slice(0,4);
  const by=Array.isArray(d?.raisedBy)?d.raisedBy:typeof d?.raisedBy==="string"?d.raisedBy.split(/[,\s]+/):[];
  return {id:hashText((link??"")+"\n"+point.slice(0,120).toLowerCase()),point,question:clip(d?.question,300)||point,label:clip(d?.label,80)||null,link,
    raisedBy:[...new Set(by.map(x=>String(x).replace(/^@/,"")).filter(x=>/^[A-Za-z\d][\w-]{0,38}$/.test(x)))].slice(0,6),
    options:two?options:[],pick,why:clip(d?.why,300)||null,evidence,...(two&&said?{plain:{...said,pick}}:{}),derived:d?.derived===true,...(d?.blocks===true||d?.blocking===true?{blocking:true}:{}),status:"open",at:new Date(now).toISOString()};
}
// The same decision again keeps what is known about it (its status, an earlier judgement, richer options).
export function mergeCards(old=[],fresh=[],{keep=false}={}){
  const by=new Map((old??[]).map(c=>[c.id,c]));
  for(const c of fresh){
    let was=by.get(c.id);
    if(was?.auto){const {auto,answer,judged,...rest}=was;was={...rest,status:"open",at:c.at}}
    by.set(c.id,!was?c:{...was,...(c.derived?{}:{again:later(was,c)}),...Object.fromEntries(Object.entries(c).filter(([k,v])=>v!=null&&v!==""&&!(Array.isArray(v)&&!v.length)&&!["status","at","derived","pick"].includes(k))),
      ...(c.options.length?{pick:c.pick,derived:c.derived,plain:c.plain}:{})});
  }
  const all=collapseCards([...by.values()]);
  if(!keep)return all.slice(-30);
  // policy.keepCards: near repeats become one card, and an open decision is never dropped for being old.
  const one=mergeNear(all),closed=new Set(one.filter(c=>c.status!=="open").slice(-30));
  return one.filter(c=>c.status==="open"||closed.has(c));
}
// The same question in other words. The first card stays (its id and any pick in progress) and takes over what it lacked
// and who else raised it. A posted or answered card never swallows an open one.
export function mergeNear(cards,same=0.6){
  const out=[];
  for(const c of cards){
    // Different numbers, or two different threads, are two questions however alike the words are.
    const nums=x=>(String(x.question??x.point).match(/\d+/g)??[]).join();
    const i=out.findIndex(o=>o.status===c.status&&nums(o)===nums(c)&&!(o.link&&c.link&&o.link!==c.link)&&alike(o.question??o.point,c.question??c.point)>=same);
    if(i<0){out.push(c);continue}
    const o=out[i];
    out[i]={...o,again:later(o,c),...(c.blocking?{blocking:true}:{}),raisedBy:[...new Set([...(o.raisedBy??[]),...(c.raisedBy??[])])],link:o.link??c.link,
      ...(!o.options?.length&&c.options?.length?{options:c.options,pick:c.pick,why:c.why,derived:c.derived,...(c.plain?{plain:c.plain}:{})}:{}),
      also:[...new Set([...(o.also??[]),c.point,...(c.also??[])])]};
    // The other wording stays in what you read, so a question that only looked the same is not lost.
    const other=c.question??c.point;
    if(!String(o.question??o.point).includes(other))out[i].question=(o.question??o.point)+" Also asked: "+other;
  }
  return out;
}
// One decision, one card (2026-12-22). A card's id hashes its thread link with its words, and s.decisions keeps only the
// words, so the next pass used to turn them back into a second card with no link and no options. The words are the key:
// a card without a link (or with the same link) is the twin of one with the same words; the same question on two threads stays two.
// The card kept has the pick in progress, else the options, else the link; it takes over a posted state, or an answer a
// model judged real, never the old rule's guess ("Answered before pick buttons").
const pointKey=t=>clip(t,300).slice(0,120).toLowerCase();
const raisedAt=c=>Date.parse(c.again??c.at)||0;
const later=(a,b)=>raisedAt(b)>raisedAt(a)?b.again??b.at:a.again??a.at;
const OLD_GUESS="Answered before pick buttons";
const doneRank=c=>c.status==="posted"?2:c.status==="answered"&&c.judged?.answered===true&&c.answer!==OLD_GUESS?1:0;
export function collapseCards(cards=[],busy=()=>false){
  const by=new Map(),score=c=>(busy(c.id)?8:0)+(c.options?.length?4:0)+(c.link?2:0);
  for(const c of cards??[]){
    const k=pointKey(c.point),was=by.get(k);
    if(!was||(c.link&&was.link&&c.link!==was.link)){by.set(was?k+"\n"+c.id:k,c);continue}
    const [win,lose]=score(c)>=score(was)?[c,was]:[was,c],out={...win};
    out.again=later(win,lose);if(win.blocking||lose.blocking)out.blocking=true;
    // An answer the lane gave by itself is never copied onto a card raised later.
    if(doneRank(lose)>doneRank(out)&&!(lose.auto&&raisedAt(win)>raisedAt(lose)))for(const f of ["status","posted","judged","answer"])if(lose[f]!==undefined)out[f]=lose[f];
    by.set(k,out);
  }
  return [...by.values()];
}
// A decision that came without options gets them worked out from its own words by the controller's io.recard
// (row, pr, cards) -> [{id, label, question, options, pick, why, evidence, raisedBy}]. Each card is tried at most 3 times,
// a failed call counting as a try, and a failed call backs off like the judge. optionsWait tells the page a try is coming. Never in a preview, and the card keeps its id, so nothing typed is lost.
export async function optionsFor(row,pr,s,{io,preview=false,now=()=>Date.now(),report=[]}={}){
  const plain=openCards(s).filter(c=>!c.options?.length&&(c.optionsTried??0)<3);
  if(!plain.length||typeof io?.recard!=="function")return 0;
  for(const c of plain)c.optionsWait=true;
  if(preview){report.push({repo:row.repo,n:pr.n,do:"wait",why:"Would work out options for "+plain.length+" decision"+(plain.length>1?"s":"")});return 0}
  const pause=s.recardFail?Math.min(4*HOUR,30*60000*2**Math.min(s.recardFail.n-1,3)):0;
  if(s.recardFail&&now()-Date.parse(s.recardFail.at)<pause)return 0;
  let out=null;try{out=await io.recard(row,pr,plain.map(c=>({...c})))}catch{}
  if(!Array.isArray(out)){s.recardFail={n:(s.recardFail?.n??0)+1,at:new Date(now()).toISOString()};for(const c of plain)c.optionsTried=(c.optionsTried??0)+1;return 0}
  delete s.recardFail;
  const got=out.map(v=>{const c=plain.find(x=>x.id===v?.id);if(!c)return null;const d=cardOf({...v,point:c.point,link:c.link,derived:true},Date.parse(c.at)||now());return d&&d.id===c.id&&d.options.length?d:null}).filter(Boolean);
  for(const c of plain)if(!got.some(d=>d.id===c.id))c.optionsTried=(c.optionsTried??0)+1;
  if(got.length)s.cards=mergeCards(s.cards,got,{keep:s.keep===true});
  return got.length;
}
export const openCards=s=>(s?.cards??[]).filter(c=>c.status==="open");
const sync=s=>{const left=openCards(s).map(c=>c.point);if(left.length)s.decisions=left;else{delete s.decisions;delete s.decisionsAt}};
// Old state: decisions as plain strings and no cards yet. Each string becomes a card with no options (only a typed answer).
// Also any string a job left while the rule was off, when cards already exist: no decision is ever dropped.
export function cardsFromStrings(s,now=Date.now(),pr=null,me=null){
  const t=Date.parse(s.decisionsAt)||now,have=new Set((s.cards??[]).flatMap(c=>[c.id,pointKey(c.point)]));
  const add=(s.decisions??[]).map(d=>cardOf(d,t)).filter(c=>c&&!have.has(c.id)&&!have.has(pointKey(c.point)));
  if(!add.length)return false;
  const spoke=pr&&me?[...pr.comments,...pr.reviews,...pr.threads.flatMap(c=>c.comments)].find(x=>x.by===me&&at(x)>t):null;
  s.cards=[...(s.cards??[]),...add.map(c=>spoke?{...c,status:"answered",answer:"Answered before pick buttons",judged:{at:new Date(now).toISOString(),answered:true,why:"A comment of yours came after it (the old rule)",url:spoke.url??null}}:c)];
  if(spoke)sync(s);
  return true;
}
// Picks you okayed in Pitwall for open cards, whose words still match what you okayed.
export function okayed(s,picks={}){
  return Object.values(picks??{}).filter(p=>p&&p.status==="okayed"&&typeof p.words==="string"&&p.hash===hashText(p.words)&&openCards(s).some(c=>c.id===p.id));
}
// Your own comments since the oldest open card, without a pick marker: these may answer a decision on GitHub. A comment
// posted from a Pitwall pick carries the marker and is never judged again.
export function replyCandidates(pr,s,me){
  const left=openCards(s);if(!left.length)return [];
  const since=Math.min(...left.map(c=>Date.parse(c.at)||0));
  return [...pr.comments,...pr.reviews,...pr.threads.flatMap(t=>t.comments)]
    .filter(x=>x.by===me&&at(x)>since&&String(x.body??"").trim()&&!MARKED.test(x.body)&&!JOB_MARK.test(x.body)).sort((a,b)=>at(a)-at(b));
}
// verdicts: [{id, answered, quote, why, url}] from a model. Only a clear yes clears a card; anything else keeps it open.
export function applyVerdicts(s,verdicts,newest,now=Date.now()){
  for(const v of Array.isArray(verdicts)?verdicts:[]){
    const c=openCards(s).find(x=>x.id===v?.id);if(!c)continue;
    c.judged={at:new Date(now).toISOString(),newest,answered:v.answered===true,why:clip(v.why,200)||null,quote:clip(v.quote,300)||null,url:typeof v.url==="string"?v.url.slice(0,300):null};
    if(c.judged.answered){c.status="answered";c.answer=c.judged.quote}
  }
  s.judgedNewest=newest;sync(s);
}
export function markPosted(s,id,{url=null,commit=null,at=new Date().toISOString()}={}){
  const c=(s.cards??[]).find(x=>x.id===id);if(!c)return false;
  c.status="posted";c.posted={at,url,commit};sync(s);return true;
}

// A cheap look between passes: has anything that can make a PR ready changed? nodes: one row per open PR of yours.
export function probeKeys(nodes){
  return Object.fromEntries(nodes.map(n=>[n.key,[n.head,n.reviewDecision??"",n.state??"",n.draft?1:0,[...(n.labels??[])].sort().join(","),n.lastReview??""].join("|")]));
}
export const probeChanged=(before,after)=>Object.keys(after).filter(k=>before?.[k]!==after[k]).concat(Object.keys(before??{}).filter(k=>!(k in after)));
