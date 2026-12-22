import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,writeFileSync,rmSync,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {saveWip,wipFor,wipLine,isDone,wipRef} from "./resume.mjs";
const dir=mkdtempSync(join(tmpdir(),"resume-")),run=mkdtempSync(join(tmpdir(),"resume-run-"));
const g=(...a)=>execFileSync("git",["-C",dir,...a],{encoding:"utf8"}).trim();
try{
 g("init","-q","-b","main");g("config","user.email","t@t");g("config","user.name","t");
 writeFileSync(join(dir,"a.txt"),"one\n");g("add","-A");g("commit","-qm","base");
 const base=g("rev-parse","HEAD");
 // A clean checkout with no unpushed work keeps nothing... except here HEAD is on no remote, so it is unpushed work.
 writeFileSync(join(dir,"a.txt"),"two\n");writeFileSync(join(dir,"new.txt"),"x\n");
 const w=saveWip(dir,"build","42",run,{baseRef:"main"});
 assert.ok(w&&w.ref===wipRef("build","42"));
 assert.equal(g("show",w.sha+":a.txt"),"two");assert.equal(g("show",w.sha+":new.txt"),"x");
 assert.equal(g("rev-parse",w.sha+"^"),base);
 // The working files and the real index are untouched.
 assert.equal(g("status","--porcelain").split("\n").length,2);
 assert.ok(wipFor({wip:{"build:42":w}},"build","42"));
 assert.equal(wipFor({wip:{"build:42":{...w,at:"2020-01-01T00:00:00Z"}}},"build","42"),null);
 assert.ok(wipLine(w).includes(w.sha));
 assert.ok(isDone("pr")&&isDone("nothing-to-do")&&!isDone("failed")&&!isDone("timed out"));
 assert.ok(existsSync(w.patch));
 // A fix starts from its PR head: only this try's change is kept.
 g("add","-A");g("commit","-qm","pushed part");const prHead=g("rev-parse","HEAD");
 writeFileSync(join(dir,"later.txt"),"y\n");
 const w2=saveWip(dir,"fix","43",run,{baseRef:"main",startHead:prHead});
 assert.equal(w2.base,prHead);assert.equal(w2.files,1);
 assert.throws(()=>wipRef("build","x;rm"));
 console.log("resume selftest ok");
}finally{rmSync(dir,{recursive:true,force:true});rmSync(run,{recursive:true,force:true})}
