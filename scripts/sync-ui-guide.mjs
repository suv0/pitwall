import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const r = fileURLToPath(new URL("../README.md", import.meta.url)), h = fileURLToPath(new URL("../docs/how-it-works.md", import.meta.url));
const a = "<!-- pitwall-ui-guide:start -->", b = "<!-- pitwall-ui-guide:end -->";
function range(s) { const x = s.indexOf(a), y = s.indexOf(b, x + a.length); if(x<0 || y<0 || s.indexOf(a,x+a.length)!==-1 || s.indexOf(b,y+b.length)!==-1) throw Error("Missing or duplicate UI guide markers"); return [x,y+b.length]; }
const rd=readFileSync(r,"utf8").replace(/\r\n/g,"\n"), hd=readFileSync(h,"utf8").replace(/\r\n/g,"\n"), [x,y]=range(rd), [i,j]=range(hd), next=hd.slice(0,i)+rd.slice(x,y)+hd.slice(j);
if(process.argv.includes("--check")) { if(next!==hd) throw Error("Workspace guide drift: run node scripts/sync-ui-guide.mjs"); console.log("README and app workspace guide match"); } else { writeFileSync(h,next); console.log("Synced app guide from README"); }
