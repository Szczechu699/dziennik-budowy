// Pliki aplikacji zawsze z pamięci; nową wersję włącza zmiana numeru w CACHE.
const CACHE='dziennik-1',FONTS='dziennik-fonts',FILES=['./','./index.html','./silnik.js','./manifest.webmanifest','./icon-192.png','./icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:'reload'})))));self.skipWaiting()});
// inne aplikacje pod tym samym adresem mają własne pamięci, więc usuwane są tylko „dziennik-”
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('dziennik-')&&x!==CACHE&&x!==FONTS).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
const SCOPE=new URL(self.registration.scope).pathname;
const idb=()=>new Promise((r,x)=>{const q=indexedDB.open('dziennikOffline',1);q.onsuccess=()=>r(q.result);q.onerror=()=>x(q.error);q.onupgradeneeded=()=>{q.transaction.abort();x(0)}});
const one=(d,s,k)=>new Promise((r,x)=>{const q=d.transaction(s).objectStore(s).get(k);q.onsuccess=()=>r(q.result);q.onerror=()=>x(q.error)});
let slots=4;const wait=[];
const take=()=>slots?(slots--,Promise.resolve()):new Promise(r=>wait.push(r)),give=()=>wait.length?wait.shift()():slots++;
const OK=/^(image\/(jpeg|png|webp|gif)|video\/(mp4|webm|quicktime)|audio\/[\w.+-]+|application\/pdf)$/;
async function blobOf(id){
 const d=await idb();
 try{
  const b=await one(d,'blobs',id);if(b)return b.blob;
  const k=await one(d,'kv','konto');if(!k)return null;
  await take();
  try{
   const r=await(await fetch(k.v.u,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({akcja:'plik.wez',token:k.v.t,dane:{id}})})).json();
   if(!r.ok||!OK.test(r.dane.typ))return null;
   const s=atob(r.dane.b64),u=new Uint8Array(s.length);for(let i=0;i<s.length;i++)u[i]=s.charCodeAt(i);
   const blob=new Blob([u],{type:r.dane.typ});
   // shortcut: obejrzane zdjęcia zostają w telefonie bez limitu, dodać czyszczenie przy kilkuset MB
   await new Promise(r=>{const t=d.transaction('blobs','readwrite');t.objectStore('blobs').put({id,blob,czeka:0});t.oncomplete=t.onabort=r}).catch(()=>{});
   return blob}finally{give()}
 }finally{d.close()}}
async function serve(req,id){
 let b=null;try{b=await blobOf(id)}catch{}
 if(!b)return new Response('',{status:404});
 const type=OK.test(b.type)?b.type:'application/octet-stream',h={'Content-Type':type,'Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff'},m=/^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range')||'');
 if(!m||!m[1]&&!m[2])return new Response(b,{headers:{...h,'Content-Length':b.size}});
 const a=m[1]?+m[1]:Math.max(0,b.size-m[2]),z=m[1]&&m[2]?Math.min(+m[2],b.size-1):b.size-1;
 if(a>z)return new Response('',{status:416,headers:{'Content-Range':'bytes */'+b.size}});
 return new Response(b.slice(a,z+1,type),{status:206,headers:{...h,'Content-Range':`bytes ${a}-${z}/${b.size}`,'Content-Length':z-a+1}})}
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url);if(e.request.method!=='GET')return;
 if(/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname))return e.respondWith(caches.open(FONTS).then(async c=>await c.match(e.request)||fetch(e.request).then(r=>{c.put(e.request,r.clone());return r})));
 if(u.origin!==location.origin||!u.pathname.startsWith(SCOPE))return;
 const p=u.pathname.slice(SCOPE.length),m=/^_blob\/([\w-]+)$/.exec(p);
 if(m)return e.respondWith(serve(e.request,m[1]));
 e.respondWith(caches.open(CACHE).then(c=>c.match(e.request.mode==='navigate'?'./index.html':e.request,{ignoreSearch:true})).then(r=>r||fetch(e.request)));
});
