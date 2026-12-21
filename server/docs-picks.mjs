// Docs PR pick buttons (2026-12-21). You pick an option, or type your own answer, on a decision the repository lane left on
// one of your PRs. The panel writes the reply's exact words at once and shows them; nothing is posted until you okay those
// words. The lane (builder/repo-prs.mjs + its controller) then writes the decision into the PR and posts the words once,
// with a hidden marker so the reply is never taken for a second answer. One writer per file: this module writes only
// docs-picks.json; the lane writes only project-prs.json and reads this file.
import {existsSync,readFileSync,renameSync,unlinkSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {hashText} from "../builder/repo-prs.mjs";

const FILE="docs-picks.json";
const read=(f,d)=>{try{return JSON.parse(readFileSync(f,"utf8"))}catch{return d}};
export const readPicks=dir=>{const p=read(join(dir,FILE),{});return p&&typeof p==="object"&&p.picks&&typeof p.picks==="object"?p:{picks:{}}};
function save(dir,data){const f=join(dir,FILE);writeFileSync(f+".tmp",JSON.stringify(data,null,1));renameSync(f+".tmp",f)}
const one=t=>String(t??"").replace(/\s+/g," ").trim();
const end=t=>/[.!?]$/.test(t)?t:t+".";

// The reply in your voice: who raised it, the decision, why, and the evidence. Plain words, no dashes, every person an @tag.
export function wordsFor(card,{choice=null,answer="",why=""}={}){
  const opt=Number.isInteger(choice)?card.options?.[choice]:null;
  const said=opt?"I'll go with this: "+end(one(opt.text)):end(one(answer));
  const reason=one(why)||(opt?one(opt.why)||(choice===card.pick?one(card.why):""):"");
  const tags=(card.raisedBy??[]).map(x=>"@"+x).join(" ");
  const about=one(card.label)||one(card.question).slice(0,120);
  const lines=[(tags?tags+" ":"")+"on "+about.replace(/[?.]$/,"")+": "+said];
  if(reason)lines.push("Why: "+end(reason));
  const ev=opt&&choice===card.pick?(card.evidence??[]):[];
  if(ev.length)lines.push("Evidence:\n"+ev.map(e=>"- `"+e.path+"`"+(e.line?" line "+e.line:"")+": \""+one(e.quote)+"\"").join("\n"));
  return lines.join("\n\n").replace(/\s[\u2013\u2014]\s/g,", ").replace(/[\u2013\u2014]/g,", ");
}

// The voice check the posting side runs too (check-text.mjs in the builder folder), so refused words never reach the okay.
export function voiceCheck(words,checker){
  if(!checker||!existsSync(checker))return {ok:true};
  const tmp=join(process.env.TEMP??process.env.TMPDIR??".","pitwall-pick-"+process.pid+".md");
  writeFileSync(tmp,words);
  const r=spawnSync(process.execPath,[checker,tmp],{encoding:"utf8",windowsHide:true,timeout:20000});
  try{unlinkSync(tmp)}catch{}
  return r.status===0?{ok:true}:{ok:false,why:one(r.stdout||r.stderr).slice(0,240)||"refused"};
}

function cardIn(dir,key,id){
  const lane=read(join(dir,"project-prs.json"),{});
  if(lane.cardsOn!==true)return {error:"Pick buttons are off (rule builder.docsPicks)."};
  const s=lane.prs?.[key];
  const card=(s?.cards??[]).find(c=>c.id===id);
  if(!card)return {error:"This decision is no longer on the PR. Refresh the page."};
  if(card.status!=="open")return {error:card.status==="posted"?"Already answered from Pitwall.":"Already answered on GitHub."};
  return {card,head:s.head??null};
}
const KEY=/^[\w.-]+\/[\w.-]+#\d{1,7}$/,ID=/^[0-9a-f]{8}$/;

// verbs: draft {choice|answer, why?}, words {words}, ok {hash}, cancel. Returns {code, body}.
export function handlePick(dir,body,{now=Date.now(),checker=null}={}){
  const verb=String(body?.verb??""),key=String(body?.key??""),id=String(body?.id??"");
  if(!KEY.test(key)||!ID.test(id))return {code:400,body:{ok:false,output:"Unknown decision."}};
  const data=readPicks(dir),mine=data.picks[key]??={},was=mine[id];
  if(verb==="ok"){
    if(was?.status==="okayed"&&String(body.hash)===was.hash)return {code:200,body:{ok:true,already:true,output:"Already okayed: it posts once."}};
    if(!was||was.status!=="draft")return {code:409,body:{ok:false,output:"Pick an answer first."}};
    if(String(body.hash)!==was.hash||hashText(was.words)!==was.hash)return {code:409,body:{ok:false,output:"The words changed. Look at them again before you okay."}};
    if(typeof body.words==="string"&&body.words.replace(/\r\n/g,"\n").trim()!==was.words)return {code:409,body:{ok:false,output:"Your edit is not saved. Save it, then okay the words."}};
    const c=cardIn(dir,key,id);if(c.error)return {code:409,body:{ok:false,output:c.error}};
    const v=voiceCheck(was.words,checker);if(!v.ok)return {code:409,body:{ok:false,output:"Change the words first: "+v.why}};
    mine[id]={...was,status:"okayed",okAt:new Date(now).toISOString()};save(dir,data);
    return {code:200,body:{ok:true,output:"Okayed. On its next pass (about 10 minutes) the lane writes it into the PR and posts these words once."}};
  }
  if(verb==="cancel"){
    if(!was)return {code:200,body:{ok:true,output:"Nothing to cancel."}};
    if(was.status==="okayed"){const c=cardIn(dir,key,id);if(c.error)return {code:409,body:{ok:false,output:c.error}}}
    delete mine[id];if(!Object.keys(mine).length)delete data.picks[key];save(dir,data);
    return {code:200,body:{ok:true,output:was.status==="okayed"?"Taken back. If the lane had already posted it, the card shows Posted.":"Cancelled. Nothing was posted."}};
  }
  const c=cardIn(dir,key,id);if(c.error)return {code:409,body:{ok:false,output:c.error}};
  let pick;
  if(verb==="draft"){
    const choice=body.choice==null||body.choice===""?null:Number(body.choice),answer=String(body.answer??"").slice(0,1500),why=String(body.why??"").slice(0,600);
    if(choice!=null&&!(Number.isInteger(choice)&&choice>=0&&choice<(c.card.options?.length??0)))return {code:400,body:{ok:false,output:"Unknown option."}};
    if(choice==null&&one(answer).length<2)return {code:400,body:{ok:false,output:"Type your answer first."}};
    const opt=choice!=null?c.card.options[choice]:null;
    const words=wordsFor(c.card,{choice,answer,why});
    pick={id,key,choice,answer:opt?opt.text:one(answer),why:one(why)||(opt?.why??(choice===c.card.pick?c.card.why:null))||null,words,question:c.card.question,link:c.card.link,head:c.head};
  }else if(verb==="words"){
    if(!was||was.status!=="draft")return {code:409,body:{ok:false,output:"Pick an answer first."}};
    const words=String(body.words??"").replace(/\r\n/g,"\n").trim().slice(0,3000);
    if(words.length<4)return {code:400,body:{ok:false,output:"The reply is empty."}};
    if(/<!--/.test(words))return {code:400,body:{ok:false,output:"Hidden comments are added by Pitwall."}};
    pick={...was,words,edited:true};
  }else return {code:400,body:{ok:false,output:"Unknown action."}};
  const v=voiceCheck(pick.words,checker);
  mine[id]={...pick,status:"draft",hash:hashText(pick.words),check:v.ok?null:v.why,at:new Date(now).toISOString()};save(dir,data);
  return {code:200,body:{ok:true,pick:mine[id],output:v.ok?"Here are the words. Nothing is posted until you okay them.":"The voice check refuses these words: "+v.why}};
}
