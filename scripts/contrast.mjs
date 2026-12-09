// node scripts/contrast.mjs [server/index.html]: text contrast of the panel colours, dark and light theme. Fails below WCAG AA (4.5:1).
import { readFileSync } from "node:fs";
const s = readFileSync(process.argv[2] ?? new URL("../server/index.html", import.meta.url), "utf8");
const block=(re)=>{const m=re.exec(s);const o={};for(const [,k,v] of m[1].matchAll(/--([\w-]+):(oklch\([^)]*\))/g))o[k]=v;return o;};
const dark=block(/:root\{([\s\S]*?)\}/), light={...dark,...block(/:root\[data-theme=light\]\{([\s\S]*?)\}/)};
function ok2rgb(str){const [L,C,H,,A]=str.match(/[\d.]+/g).map(Number);const a=C*Math.cos(H*Math.PI/180),b=C*Math.sin(H*Math.PI/180);
const l=(L+0.3963377774*a+0.2158037573*b)**3,m=(L-0.1055613458*a-0.0638541728*b)**3,s2=(L-0.0894841775*a-1.2914855480*b)**3;
let r=4.0767416621*l-3.3077115913*m+0.2309699292*s2,g=-1.2684380046*l+2.6097574011*m-0.3413193965*s2,bb=-0.0041960863*l-0.7034186147*m+1.7076147010*s2;
const alpha=/\//.test(str)?Number(str.split('/')[1].replace(')','')):1;return {c:[r,g,bb].map(x=>Math.min(1,Math.max(0,x))),alpha};}
const lin=(c)=>c; // oklab gives linear rgb already
const lum=(c)=>0.2126*c[0]+0.7152*c[1]+0.0722*c[2];
const over=(fg,bg)=>fg.c.map((x,i)=>x*fg.alpha+bg[i]*(1-fg.alpha));
const cr=(a,b)=>{const x=lum(a)+0.05,y=lum(b)+0.05;return Math.max(x,y)/Math.min(x,y);};
for(const [name,T] of [['dark',dark],['light',light]]){const C=(k)=>ok2rgb(T[k]);const bg=(k)=>C(k).c;
 const pairs=[['fg','bg'],['fg','panel'],['dim','bg'],['dim','panel'],['dim','raise'],['accent','panel'],['accent','bg'],['ok','panel'],['warn','panel'],['bad','panel'],['info','panel'],['on-accent','accent'],['on-accent','ok'],['on-accent','warn'],['on-accent','bad']];
 const out=[];for(const [f,b] of pairs){const v=cr(C(f).c,bg(b));out.push(`${f}/${b} ${v.toFixed(1)}${v<4.5?' LOW':''}`);if(v<4.5)process.exitCode=1;}
 for(const k of ['ok','warn','bad','info']){const tint=over(C(k+'-bg'),bg('panel'));const v=cr(C(k).c,tint);out.push(`${k} on ${k}-bg ${v.toFixed(1)}${v<4.5?' LOW':''}`);if(v<4.5)process.exitCode=1;}
 console.log(name+': '+out.join(' | '));}
process.exit(process.exitCode ?? 0);
