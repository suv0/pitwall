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
}finally{rmSync(dir,{recursive:true,force:true})}
