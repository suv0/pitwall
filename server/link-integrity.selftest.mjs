import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
const p=readFileSync(new URL("./index.html",import.meta.url),"utf8");
const links={stripPrefix:"shop-",defaultRepo:"monorepo",pr:"https://github.com/example/shop-{repo}/pull/{n}",issue:"https://github.com/example/shop-{repo}/issues/{n}"};
const repos=["example/shop-monorepo","example/shop-docs","example/shop-infrastructure"];
const context={UI:{links},S:{reviewCatalog:{repos}},isLocal:()=>true,esc:String};
const a=p.slice(p.indexOf("const repoOf ="),p.indexOf("// Write a section only")); const b=p.slice(p.indexOf("function activityLinks("),p.indexOf("// x1: Activity"));
const f=vm.runInNewContext(a+"\n"+b+"\n({linkTo,safeUrl,lk,activityLinks})",context);
for(const repo of repos){assert.equal(f.linkTo(links.pr,repo,1737),"https://github.com/"+repo+"/pull/1737");assert.equal(f.linkTo(links.issue,repo,1737),"https://github.com/"+repo+"/issues/1737");}
assert.equal(f.linkTo(links.pr,"docs",1737),"https://github.com/example/shop-docs/pull/1737");
assert.equal(f.linkTo(links.pr,repos[0],"abc"),null);
assert.equal(f.safeUrl("#builder/issues"),"#builder/issues");assert.ok(!f.lk("#builder/issues","Issues").includes("target="));
assert.match(f.activityLinks("builder: my PRs: example/shop-monorepo#3621 is approved","actions",links,repos),/\/pull\/3621/);
assert.match(f.activityLinks("review started for docs 1737","reviews",links,repos),/\/shop-docs\/pull\/1737/);
assert.ok(!f.activityLinks("refer to example/shop-docs#1737","actions",links,repos).includes("<a"));
assert.ok(!f.activityLinks("review started for docs 12","reviews",links,["one/docs","two/docs"]).includes("<a"));
console.log("Link integrity tests passed");
