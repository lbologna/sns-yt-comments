"use strict";
// The mailbox key, locked with the password. Everything here runs in the browser: the password is never sent anywhere.
const B64={to:b=>{let s="";const u=new Uint8Array(b);for(let i=0;i<u.length;i+=8192)s+=String.fromCharCode(...u.subarray(i,i+8192));return btoa(s)},from:s=>Uint8Array.from(atob(s.replace(/\s/g,"")),c=>c.charCodeAt(0))};
const tidy=p=>p.normalize("NFC").trim().replace(/\s+/g," ").toLowerCase();
async function aes(password,salt,rounds){
  const k=await crypto.subtle.importKey("raw",new TextEncoder().encode(tidy(password)),"PBKDF2",false,["deriveKey"]);
  return crypto.subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",salt,iterations:rounds},k,{name:"AES-GCM",length:256},false,["encrypt","decrypt"])}
async function lock(repo,token,password){
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12)),rounds=1000000;
  return{repo,rounds,salt:B64.to(salt),iv:B64.to(iv),key:B64.to(await crypto.subtle.encrypt({name:"AES-GCM",iv},await aes(password,salt,rounds),new TextEncoder().encode(token)))}}
async function unlockKey(box,password){ // null when the password is wrong
  const k=await aes(password,B64.from(box.salt),box.rounds);
  try{return new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:B64.from(box.iv)},k,B64.from(box.key)))}catch(_){return null}}
const github=(repo,token,path,o={})=>fetch(`https://api.github.com/repos/${repo}/contents/${path}`,{...o,cache:"no-store",headers:{Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28",Authorization:"Bearer "+token},...(o.body&&{body:JSON.stringify(o.body)})});
async function readBox(repo,token,path){ // {data,sha}, or null when there is nothing
  const r=await github(repo,token,path);if(r.status===404)return null;if(!r.ok)throw Object.assign(new Error(),{status:r.status});
  const j=await r.json();return{sha:j.sha,data:JSON.parse(new TextDecoder().decode(B64.from(j.content)))}}
async function writeBox(repo,token,path,data,sha,message){
  const r=await github(repo,token,path,{method:"PUT",body:{message,content:B64.to(new TextEncoder().encode(JSON.stringify(data))),...(sha&&{sha})}});
  if(!r.ok)throw Object.assign(new Error(),{status:r.status});return r.json()}
