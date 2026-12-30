// Search with AND, OR, NOT, groups, phrases and NEAR.
// Used by snstranscripts.html. A searchable item needs f_title and f_text, made with fold().
"use strict";
/* ---------- testo ---------- */
const FM=new Map();
const f1=c=>{let r=FM.get(c);if(r===undefined){r=/[’‘ʼ`´]/.test(c)?"'":/[“”«»]/.test(c)?'"':(c.normalize("NFD")[0]||c).toLowerCase()[0]||c;FM.set(c,r)}return r};
// ripiega maiuscole e accenti mantenendo la stessa lunghezza, così le posizioni coincidono col testo originale
const fold=s=>s.replace(/[^\x00-\x7f]/g,f1).toLowerCase();
const esc=s=>s.replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
/* ---------- analisi della query ---------- */
class QErr extends Error{}
const W="a-z0-9";
function lex(src){
  const s=src.replace(/[“”«»]/g,'"'),out=[];let i=0;
  while(i<s.length){
    const c=s[i];
    if(/\s/.test(c)){i++;continue}
    if(c==="("||c===")"){out.push({t:c});i++;continue}
    if(c==='"'){const j=s.indexOf('"',i+1);if(j<0)throw new QErr("Manca la virgoletta di chiusura");const v=s.slice(i+1,j).trim();if(!v)throw new QErr("Le virgolette sono vuote");out.push({t:"term",v,exact:true});i=j+1;continue}
    let m=s.slice(i).match(/^(&&?|\|\|?|!)/);
    if(m){out.push({t:m[0][0]==="&"?"AND":m[0][0]==="|"?"OR":"NOT"});i+=m[0].length;continue}
    if(c==="-"&&/[^\s)]/.test(s[i+1]||" ")){out.push({t:"NOT"});i++;continue}
    m=s.slice(i).match(/^(titolo|title|testo|text):/i);
    if(m){out.push({t:"field",v:/^tit/i.test(m[1])?"title":"text"});i+=m[0].length;continue}
    m=s.slice(i).match(/^[^\s()"&|]+/);const w=m[0];i+=w.length;
    let n=w.match(/^near(?:\/(\d+))?$/i)||w.match(/^VICINO(?:\/(\d+))?$/);
    if(n)out.push({t:"NEAR",n:n[1]?+n[1]:10});
    else if(/^and$/i.test(w)||w==="E")out.push({t:"AND"});
    else if(/^or$/i.test(w)||w==="O")out.push({t:"OR"});
    else if(/^not$/i.test(w)||w==="NON")out.push({t:"NOT"});
    else{if(!/[\p{L}\p{N}]/u.test(w))continue;out.push({t:"term",v:w,exact:false})}
  }
  return out;
}
const NAMES={AND:"AND",OR:"OR",NEAR:"NEAR",NOT:"NOT"};
function parse(src,whole){
  const T=lex(src);let p=0;const pk=()=>T[p];
  const starts=k=>k&&(k.t==="term"||k.t==="("||k.t==="NOT"||k.t==="field");
  const or=()=>{const a=[and()];while(pk()?.t==="OR"){p++;a.push(and("OR"))}return a.length>1?{op:"OR",a}:a[0]};
  const and=after=>{const a=[near(after)];for(;;){if(pk()?.t==="AND"){p++;if(pk()?.t==="OR")throw new QErr("AND e OR sono uno accanto all'altro");a.push(near("AND"))}else if(starts(pk()))a.push(near());else break}return a.length>1?{op:"AND",a}:a[0]};
  const near=after=>{let l=not(after);while(pk()?.t==="NEAR"){const n=T[p++].n,r=not("NEAR");for(const x of[l,r])if(!posOk(x))throw new QErr("NEAR collega solo parole, frasi o gruppi con OR");l={op:"NEAR",n,a:[l,r]}}return l};
  const posOk=x=>x.op==="TERM"||x.op==="NEAR"||(x.op==="OR"&&x.a.every(posOk))||(x.op==="FIELD"&&posOk(x.a[0]));
  const not=after=>{if(pk()?.t==="NOT"){p++;return{op:"NOT",a:[not("NOT")]}}return atom(after)};
  const atom=after=>{const k=pk();
    if(!k)throw new QErr(after?`Manca qualcosa dopo ${after}`:"La ricerca è incompleta");
    if(k.t==="("){p++;if(pk()?.t===")")throw new QErr("Le parentesi sono vuote");const e=or();if(pk()?.t!==")")throw new QErr("Manca una parentesi chiusa");p++;return e}
    if(k.t==="field"){p++;const n=k.v==="title"?"titolo:":"testo:";if(!["term","("].includes(pk()?.t))throw new QErr(`Manca una parola dopo ${n}`);return{op:"FIELD",f:k.v,a:[atom()]}}
    if(k.t==="term"){p++;return term(k,whole)}
    if(k.t===")")throw new QErr("C'è una parentesi chiusa di troppo");
    throw new QErr(after?`Manca una parola tra ${after} e ${NAMES[k.t]}`:`Manca una parola prima di ${NAMES[k.t]}`)};
  if(!T.length)return null;
  const e=or();
  if(p<T.length){if(pk().t===")")throw new QErr("C'è una parentesi chiusa di troppo");throw new QErr("Non riesco a leggere la ricerca")}
  return e;
}
let termN=0;
function term(k,whole){
  const w=k.exact||whole,v=fold(k.v);
  const body=v.split(/\s+/).map(x=>x.split("*").map(y=>y.replace(/[.*+?^${}()|[\]\\\/]/g,"\\$&")).join(`[${W}]*`)).join("\\s+");
  const a=w&&/^[a-z0-9]/.test(v)?`(?<![${W}])`:"",b=w&&/[a-z0-9]$/.test(v)?`(?![${W}])`:"";
  if(!/[\p{L}\p{N}]/u.test(v))throw new QErr("Serve almeno una lettera o un numero");
  return{op:"TERM",id:termN++,re:new RegExp(a+body+b,"g"),label:k.exact?`"${k.v}"`:k.v};
}
function show(e,top=true){
  if(e.op==="TERM")return e.label;
  if(e.op==="NOT")return"NOT "+show(e.a[0],false);
  if(e.op==="FIELD")return(e.f==="title"?"titolo:":"testo:")+show(e.a[0],false);
  const s=e.a.map(x=>show(x,false)).join(e.op==="NEAR"?` NEAR/${e.n} `:` ${e.op} `);return top?s:`(${s})`;
}
/* ---------- valutazione ---------- */
function spans(re,s,id){re.lastIndex=0;const o=[];let m;while((m=re.exec(s))){if(!m[0].length){re.lastIndex++;continue}o.push([m.index,m.index+m[0].length,id])}return o}
const words=s=>(s.match(/[\p{L}\p{N}]+/gu)||[]).length;
function pos(e,d,f){ // posizioni nel solo campo f
  if(e.op==="TERM")return spans(e.re,d["f_"+f],e.id);
  if(e.op==="FIELD")return e.f===f?pos(e.a[0],d,f):[];
  if(e.op==="OR")return e.a.flatMap(x=>pos(x,d,f)).sort((a,b)=>a[0]-b[0]);
  const A=pos(e.a[0],d,f);if(!A.length)return[];const B=pos(e.a[1],d,f),s=d["f_"+f],keep=new Map();let lo=0;
  const reach=(e.n+1)*40;
  for(const a of A){while(lo<B.length&&B[lo][1]<a[0]-reach)lo++;
    for(let j=lo;j<B.length&&B[j][0]<=a[1]+reach;j++){const b=B[j];if(b[0]<a[1]&&a[0]<b[1])continue;
      const gap=b[0]>=a[1]?s.slice(a[1],b[0]):s.slice(b[1],a[0]);if(words(gap)<=e.n){keep.set(a[0]+"_"+a[1],a);keep.set(b[0]+"_"+b[1],b)}}}
  return[...keep.values()].sort((a,b)=>a[0]-b[0]);
}
function test(e,d,f){
  switch(e.op){
    case"AND":return e.a.every(x=>test(x,d,f));
    case"OR":return e.a.some(x=>test(x,d,f));
    case"NOT":return!test(e.a[0],d,f);
    case"FIELD":return test(e.a[0],d,f&&f!==e.f?"none":e.f);
    case"NEAR":return(f?[f]:["title","text"]).some(x=>x!=="none"&&pos(e,d,x).length>0);
    default:return(f?[f]:["title","text"]).some(x=>{if(x==="none")return false;e.re.lastIndex=0;return e.re.test(d["f_"+x])});
  }
}
function hits(e,d,f){ // occorrenze da evidenziare, senza i termini negati
  if(e.op==="NOT")return[];
  if(e.op==="FIELD")return e.f===f?hits(e.a[0],d,f):[];
  if(e.op==="TERM"||e.op==="NEAR")return pos(e,d,f);
  return e.a.flatMap(x=>hits(x,d,f));
}
// occorrenze di ogni singola parola o frase cercata (quelle dopo NOT non si contano)
function labels(e,m=new Map()){if(e.op==="TERM")m.set(e.id,e.label.toLowerCase());else if(e.op!=="NOT")e.a.forEach(x=>labels(x,m));return m}
function perWord(L,ht,hx){const m=new Map([...L.values()].map(l=>[l,new Set()]));for(const[p,h]of[["t",ht],["x",hx]])for(const x of h)m.get(L.get(x[2])).add(p+x[0]);return[...m].map(([l,s])=>[l,s.size])}
let COL=new Map(); // colore di ogni termine: 0 per il primo, 1 per il secondo...
function colors(L){const n=[...new Set(L.values())];COL=new Map([...L].map(([id,l])=>[id,n.indexOf(l)%8]))}
const num=n=>n.toLocaleString("it-IT",{useGrouping:true});
function merge(h){h.sort((a,b)=>a[0]-b[0]||b[1]-a[1]);const o=[];for(const x of h){const l=o[o.length-1];if(l&&x[0]<l[1]){l[1]=Math.max(l[1],x[1]);l[2].add(x[2])}else o.push([x[0],x[1],new Set([x[2]])])}return o}
/* ---------- evidenziazione ---------- */
function hl(s,from,to,H,idx){let o="",i=from;for(let k=0;k<H.length;k++){const h=H[k];if(h[1]<=from)continue;if(h[0]>=to)break;const a=Math.max(h[0],i),b=Math.min(h[1],to);o+=esc(s.slice(i,a))+`<mark class="k${COL.get([...h[2]][0])||0}"${idx&&h[0]>=from?` data-h="${k}"`:""}>`+esc(s.slice(a,b))+"</mark>";i=b}return o+esc(s.slice(i,to))}
