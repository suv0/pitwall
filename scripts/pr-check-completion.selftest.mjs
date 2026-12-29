import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
const dir=mkdtempSync(join(tmpdir(),"pw-completion-test-")), repo=join(dir,"repo"), fake=join(dir,"fake.mjs"), config=join(dir,"config.json");
try{
  mkdirSync(repo);
  const git=(...a)=>execFileSync("git",["-C",repo,...a],{encoding:"utf8",windowsHide:true});
  git("init","-q");git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-q","-m","base");const base=git("rev-parse","HEAD").trim();
  writeFileSync(join(repo,"example.mjs"),"export const value = 1;\n");git("add","example.mjs");git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","-q","-m","change");
  writeFileSync(fake,`import {readFileSync} from "node:fs";readFileSync(0,"utf8");const mode=process.env.PW_COMPLETION_MODE;const value=mode==="missing"?{findings:[]}:mode==="wrong-type"?{complete:"true",findings:[]}:mode==="array"?[]:{complete:mode==="complete",findings:[]};console.log(JSON.stringify({result:JSON.stringify(value),is_error:false,total_cost_usd:0,num_turns:1}));`);
  writeFileSync(config,JSON.stringify({kind:"code",parts:false,finders:1,models:["opus","sonnet"],claudeCommand:[process.execPath,fake],lowPriority:false}));
  const script=fileURLToPath(new URL("./pr-check.mjs",import.meta.url));
  for(const [mode,expected,exit] of [["missing","error",3],["explicit-false","error",3],["wrong-type","error",3],["array","error",3],["complete","clean",0]]){
    const out=join(dir,mode), r=spawnSync(process.execPath,[script,"--repo",repo,"--base",base,"--head","HEAD","--config",config,"--out",out],{env:{...process.env,PW_COMPLETION_MODE:mode},encoding:"utf8",windowsHide:true});
    const result=JSON.parse(readFileSync(join(out,"result.json"),"utf8"));assert.equal(result.status,expected,mode);assert.equal(r.status,exit,mode);
    if(expected==="error")assert.match(result.why,/Not a full check/,mode);
  }
  console.log("whole-check completion: five cases passed");
  const cfg=JSON.parse(readFileSync(config,"utf8"));cfg.incremental=true;writeFileSync(config,JSON.stringify(cfg));
  const testRun=(name,extra=[])=>{const out=join(dir,name);const r=spawnSync(process.execPath,[script,"--repo",repo,"--base",base,"--head","HEAD","--config",config,"--out",out,...extra],{env:{...process.env,PW_COMPLETION_MODE:"complete"},encoding:"utf8",windowsHide:true});assert.equal(r.status,0,r.stderr);return {out,result:JSON.parse(readFileSync(join(out,"result.json"),"utf8"))};};
  const first=testRun("baseline");assert.equal(first.result.coverageComplete,true);assert.equal(first.result.short,false);
  writeFileSync(join(repo,"example.mjs"),"export const value = 2;\n");git("add","example.mjs");git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","-q","-m","followup");
  const next=testRun("delta",["--earlier",first.out]);assert.equal(next.result.short,true);assert.equal(next.result.coverageComplete,true);
  cfg.brief=["New requirement"];writeFileSync(config,JSON.stringify(cfg));assert.equal(testRun("changed-scope",["--earlier",first.out]).result.short,false);
  writeFileSync(join(repo,"other.md"),"Other authoritative document.\n");git("add","other.md");git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","-q","-m","other reference");
  const pin=git("rev-parse","HEAD").trim();cfg.references=[{as:"docs",repo,ref:pin,paths:["example.mjs"]}];writeFileSync(config,JSON.stringify(cfg));
  const refFirst=testRun("reference-one");assert.equal(testRun("reference-same",["--earlier",refFirst.out]).result.short,true);
  cfg.references[0].paths=["other.md"];writeFileSync(config,JSON.stringify(cfg));const refSwap=testRun("reference-swap",["--earlier",refFirst.out]);
  assert.notEqual(refSwap.result.scope,refFirst.result.scope,"same count but different selected reference file");assert.equal(refSwap.result.short,false);
  console.log("incremental follow-up: complete proof reused; changed scope falls back");
}finally{rmSync(dir,{recursive:true,force:true})}
