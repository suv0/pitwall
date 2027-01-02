import {validRepo,projects,change,readRepo,reviewFile,reviewFacts} from "./projects.mjs";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
const dir=mkdtempSync(join(tmpdir(),"portfolio-"));
try{
for(const bad of ["../owner","a/b/c","-a/b","a/..","a/b;cd","a/ab..a"])assert(!validRepo(bad));
for(const repo of ["owner/a","owner/b"])change(dir,repo,"add");
assert.throws(()=>change(dir,"OWNER/A","add"));
assert.throws(()=>change(dir,"owner/root","add","owner/root"));
assert.throws(()=>change(dir,"owner/a","draft"));
change(dir,"owner/a","draft",null,true);
assert.equal(projects(dir)[1].mode,"monitor");
assert.throws(()=>change(dir,"owner/b","follow"));
change(dir,"owner/new","add",null,true);assert.equal(projects(dir)[2].mode,"follow");
change(dir,"owner/new","build",null,true,{"owner/new":"dev"});change(dir,"owner/new","follow",null,true);
assert.deepEqual(projects(dir)[2],{repo:"owner/new",mode:"follow"});change(dir,"owner/new","remove");
change(dir,"owner/a","remove");
assert.equal(projects(dir)[0].repo,"owner/b");
const row=repo=>({status:"active",repo,n:7,head:"a".repeat(40),target:repo+"#7@"+"a".repeat(40),progress:{logFile:"run-stamp-"+repo.split("/")[1]+"-7.log"}});
const rows=["org/a","org/b"].map(row);
assert.equal(reviewFile(rows,"run-stamp-b-7.log"),"run-stamp-b-7.log");
for(const bad of ["run-stamp-z-7.log","../run-stamp-b-7.log","run-stamp-a-8.log"])assert.equal(reviewFile(rows,bad),null);
assert.equal(reviewFile([...rows,rows[1]],"run-stamp-b-7.log"),null);
const data=await readRepo("org/b",async ([k])=>k==="issue"?[{number:7,labels:[{name:"Blocked"}]},{number:9,labels:[]},{number:10,labels:[],title:"[Design] frame"}]:k==="pr"?[{number:7,closingIssuesReferences:[{number:9}]}]:{nameWithOwner:"org/b",defaultBranchRef:{name:"stable"}});
assert.equal(data.assigned[0].hold,"Blocked");assert.equal(data.assigned[1].hold,"Linked PR open");
assert.equal(data.prs[0].url,"https://github.com/org/b/pull/7");assert.equal(data.branch,"stable");assert.equal(data.assigned[2].hold,"Design tools required");
const answer={data:{viewer:{pullRequests:{nodes:[
  {number:7,repository:{nameWithOwner:"Org/b"},reviewRequests:{nodes:[{requestedReviewer:{login:"sam"}},{requestedReviewer:{}}]},latestOpinionatedReviews:{nodes:[{state:"CHANGES_REQUESTED",author:{login:"sam"}},{state:"CHANGES_REQUESTED",author:{login:"lee"}},{state:"APPROVED",author:{login:"kim"}}]}},
  {number:8,repository:{nameWithOwner:"org/other"}}]}}}};
assert.deepEqual([...reviewFacts(answer,"org/b")],[[7,{changesBy:["sam","lee"],askedAgain:["sam"]}]]);
assert.equal(reviewFacts(null,"org/b").size,0);
console.log("Repository isolation checks passed");
}finally{rmSync(dir,{recursive:true,force:true})}
import {candidates,acceptable,prepare} from "../builder/project-worker.mjs";
import {writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
const repo="org/docs", user="dev";
const row={repo,branch:"master",assigned:[{n:3,author:user,updated:new Date().toISOString()},{n:4,author:"other"},{n:5,author:user,hold:"Blocked"}],prs:[]};
assert.deepEqual(candidates(row,user).map(i=>i.n),[3]);
assert.deepEqual(candidates({...row,partial:true},user),[]);
const red={...row,branch:"main",assigned:[],prs:[{n:8,author:user,base:"main",decision:"CHANGES_REQUESTED",head:"c".repeat(40)}]};
assert.equal(candidates(red,user).length,1);assert.equal(candidates(red,user,"build").length,0);
const patch="diff --git a/x.md b/x.md\n--- a/x.md\n+++ b/x.md\n@@ -1 +1 @@\n-a\n+b\n";
assert(acceptable(patch,()=>true));
for(const path of ["../x.md",".git/config","x y"])assert(!acceptable(patch.replaceAll("x.md",path),()=>true));
const dataDir=mkdtempSync(join(tmpdir(),"draft-"));
try{
 change(dataDir,repo,"add");change(dataDir,repo,"draft",null,true);
 let calls=0,released=0;
 const opts={dir:dataDir,login:user,enabled:()=>true,inspect:async()=>row,claim:()=>true,release:()=>released++,build:async(j,d)=>{
   calls++;writeFileSync(join(d,"change.patch"),patch);
   return {writer:"a",checker:"b",verified:true,digest:createHash("sha256").update(patch).digest("hex")};
 }};
 await prepare({...opts,enabled:()=>false});await prepare({...opts,claim:()=>false});await prepare({...opts,preview:true});assert.equal(calls,0);
 await prepare(opts);await prepare(opts);assert.equal(calls,1);assert.equal(released,1);
}finally{rmSync(dataDir,{recursive:true,force:true})}

for(const scenario of ["ok","pause","claim","unassigned","badDigest","same","monitor","blocked","draft","missingAdapter"]){
 const dir=mkdtempSync(join(tmpdir(),"pw-build-"));
 try{
   const targets={[repo]:"main"};
   change(dir,repo,"add");
   assert.throws(()=>change(dir,repo,"build",null,true));
   change(dir,repo,"build",null,true,targets);
   assert.equal(projects(dir)[0].base,"main");
   let live=true,count=0,rowChanged=false;
   const it={n:44,author:"teammate",updated:new Date().toISOString(),hold:scenario==="blocked"?"blocked":null};
   const opts={dir,login:user,enabled:()=>live,claim:()=>scenario!=="claim",release:()=>{},
    inspect:async()=>({...row,branch:"main",assigned:rowChanged?[]:[it]}),build:async(j,folder)=>{
      writeFileSync(join(folder,"change.patch"),patch);
      if(scenario==="pause")live=false;
      if(scenario==="unassigned")rowChanged=true;
      if(scenario==="monitor")change(dir,repo,"monitor");
      return {writer:"A",checker:scenario==="same"?"a":"B",verified:true,digest:scenario==="badDigest"?"x":createHash("sha256").update(patch).digest("hex")};
    },publish:scenario==="missingAdapter"?undefined:async(j,d,r,current)=>{assert(await current());assert.equal(j.n,44);count++;return 89}};
   if(scenario==="draft")change(dir,repo,"draft",null,true);
   await prepare({...opts,preview:true});assert.equal(count,0);
   await prepare(opts);await prepare(opts);assert.equal(count,scenario==="ok"?1:0,scenario);
 }finally{rmSync(dir,{recursive:true,force:true})}
}
{ const {pickCards}=await import("./projects.mjs"),at=new Date().toISOString(),card=(i,status)=>({id:"c"+i,point:"Point number "+i+" about topic "+i,question:"Question "+i+"?",status,at,options:[]});
  const all=[...Array(30).keys()].map(i=>card(i,"open")),done=[...Array(20).keys()].map(i=>card(100+i,"settled"));
  assert.equal(pickCards({cards:all}).length,30,"every open question shows");assert.equal(pickCards({cards:[...done,...all]}).filter(c=>c.status==="open").length,30);assert.equal(pickCards({cards:done}).length,12,"answered ones stay short"); }
console.log("Build authorization and handoff tests passed");
const seen=[];
const targeted=await readRepo("org/b",async args=>{
  seen.push(args);
  if(args[0]==="issue")return {number:Number(args[2]),state:"OPEN",title:"Selected issue",updatedAt:"2027-01-02T00:00:00Z",author:{login:"maya"},assignees:[{login:"maya"}],labels:[]};
  if(args[0]==="pr")return [];
  if(args[0]==="repo")return {nameWithOwner:"org/b",defaultBranchRef:{name:"main"}};
  return null;
},{numbers:[900],login:"maya"});
assert.equal(targeted.partial,false);
assert.deepEqual(targeted.assigned.map(r=>r.n),[900]);
assert.ok(seen.some(a=>a[0]==="issue"&&a[1]==="view"&&a[2]==="900"));
assert.ok(!seen.some(a=>a[0]==="issue"&&a[1]==="list"));
console.log("Project scope reads exact selected issues instead of the capped broad list");
