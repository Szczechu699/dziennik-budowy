// Silnik offline: podaje ekranom bazę i pliki z telefonu, a zapisy wysyła kolejką do serwera.
// Ekrany i dane przychodzą z serwera dopiero po podaniu kodu dostępu; w tym pliku ich nie ma.
(()=>{
'use strict';
const $=s=>document.querySelector(s),clone=x=>x===undefined?undefined:JSON.parse(JSON.stringify(x));
const hex=()=>[...crypto.getRandomValues(new Uint8Array(16))].map(x=>x.toString(16).padStart(2,'0')).join('');
// --- telefon
let D;
const open=()=>new Promise((r,x)=>{const q=indexedDB.open('dziennikOffline',1);q.onupgradeneeded=()=>{const d=q.result;d.createObjectStore('kv',{keyPath:'k'});d.createObjectStore('docs',{keyPath:'path'});d.createObjectStore('q',{keyPath:'path'});d.createObjectStore('blobs',{keyPath:'id'})};q.onsuccess=()=>r(q.result);q.onerror=()=>x(q.error)});
// obietnica spełnia się dopiero po zakończeniu transakcji, czyli gdy dane naprawdę są w telefonie
const tx=(stores,mode,fn)=>new Promise((r,x)=>{const t=D.transaction(stores,mode);let out;t.oncomplete=()=>r(out);t.onabort=t.onerror=()=>x(t.error||new Error('idb'));fn(t,v=>out=v)});
const all=s=>tx(s,'readonly',(t,o)=>{t.objectStore(s).getAll().onsuccess=e=>o(e.target.result)});
const kv=k=>tx('kv','readonly',(t,o)=>{t.objectStore('kv').get(k).onsuccess=e=>o(e.target.result?.v)});
const kvSet=(k,v)=>tx('kv','readwrite',t=>t.objectStore('kv').put({k,v}));
let base=new Map(),queue=new Map(),wait=0,badFiles=0,konto,stan={od:0},shown='',note='',noteBad=false;
async function load(){base=new Map((await all('docs')).map(x=>[x.path,x]));queue=new Map((await all('q')).map(x=>[x.path,x]));await countFiles();stan=await kv('stan')||{od:0}}
async function countFiles(){let n=0,b=0;await tx('blobs','readonly',t=>{t.objectStore('blobs').openCursor().onsuccess=e=>{const c=e.target.result;if(!c)return;if(c.value.czeka)c.value.blad?b++:n++;c.continue()}});wait=n;badFiles=b}
const chan='BroadcastChannel'in self?new BroadcastChannel('dziennik'):null;
const tell=()=>chan?.postMessage(1);
// --- baza widziana przez ekrany
const eff=p=>{const q=queue.get(p);return q?(q.data===null?undefined:q.data):base.get(p)?.data};
const subs=new Set();
const snap=p=>{const d=eff(p);return{id:p.split('/').pop(),exists:d!==undefined,data:()=>clone(d),metadata:{fromCache:!stan.pelna}}};
function list(col){const out=[],pre=col+'/',seen=new Set();for(const p of[...base.keys(),...queue.keys()])if(p.startsWith(pre)&&!p.slice(pre.length).includes('/')&&!seen.has(p)){seen.add(p);if(eff(p)!==undefined)out.push(snap(p))}out.sort((a,b)=>a.id<b.id?-1:1);return{docs:out,size:out.length,empty:!out.length,metadata:{fromCache:!stan.pelna}}}
const parent=p=>p.slice(0,p.lastIndexOf('/'));
function fire(paths){const cols=paths&&new Set(paths.map(parent));for(const s of subs)if(!paths||cols.has(s.col))try{s.cb(list(s.col))}catch(e){console.error(e)}}
async function write(path,data){
 data=data===null?null:clone(data);let item;
 await tx(['q'],'readwrite',t=>{const s=t.objectStore('q');s.get(path).onsuccess=e=>{const o=e.target.result;item={path,data,req:hex(),wersja:o?o.wersja:base.get(path)?.wersja||0,at:o?.at||Date.now()};s.put(item)}});
 queue.set(path,item);tell();fire([path]);status();setTimeout(cycle,50)}
const doc=p=>({id:p.split('/').pop(),path:p,get:async()=>snap(p),set:v=>write(p,v),delete:()=>write(p,null),collection:c=>collection(p+'/'+c)});
const collection=c=>({doc:id=>doc(c+'/'+(id||hex())),get:async()=>list(c),onSnapshot(cb){const s={col:c,cb};subs.add(s);queueMicrotask(()=>subs.has(s)&&cb(list(c)));return()=>subs.delete(s)}});
const db={doc,collection};
const assets={async upload(blob){const id=hex();await tx('blobs','readwrite',t=>t.objectStore('blobs').put({id,blob,czeka:1,at:Date.now()}));wait++;status();setTimeout(cycle,50);return{id,url:'_blob/'+id}}};
const user={id:async()=>stan.ja?.id,canEdit:async()=>!!stan.ja,isOwner:async()=>stan.ja?.rola==='wlasciciel',profiles:async ids=>Object.fromEntries(ids.map(i=>[i,{name:stan.ludzie?.[i]||''}]))};
const downloads={async save({filename,data}){const a=document.createElement('a'),u=URL.createObjectURL(data instanceof Blob?data:new Blob([data],{type:'text/plain;charset=utf-8'}));a.href=u;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000)}};
// Google działa tylko z siecią i tylko u właściciela; „kursy” czytają walutę, „mcp” zapisuje arkusz i kalendarz, gdy serwer na to pozwala
const google={callTool:async(_,co,args)=>({payload:await api('google',{co,args})})};
const caps=n=>({db,assets,user,downloads,kursy:stan.ja?.rola==='wlasciciel'?google:null,mcp:stan.google?google:null})[n]??null;
// „odswiez” zwraca prawdę, gdy serwer ma nowsze ekrany niż te na telefonie
window.claude={use:async n=>caps(n),odswiez:async()=>{await cycle();if(note)throw new Error(note);return nowe()}};
const nowe=()=>!!stan.ekrany&&!!shown&&stan.ekrany!==shown;
// --- serwer
class Odmowa extends Error{}
async function api(akcja,dane,ms=60000){
 const c=new AbortController(),t=setTimeout(()=>c.abort(),ms);
 try{const r=await fetch(konto.u,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({akcja,token:konto.t,dane}),signal:c.signal});
  if(!r.ok)throw new Error('http '+r.status);const o=await r.json();if(!o.ok)throw new(o.chwilowy?Error:Odmowa)(o.blad||'?');return o.dane}finally{clearTimeout(t)}}
async function sendDocs(){
 const done=new Set();
 for(;;){
  const l=[...queue.values()].filter(x=>!x.blad&&!done.has(x.req)).sort((a,b)=>a.at-b.at).slice(0,20);if(!l.length)return;
  const w=await api('zapisz',{telefon:konto.tel,zapisy:l.map(({path,data,req,wersja})=>({path,data,req,wersja}))});
  await tx(['q','docs'],'readwrite',t=>{const q=t.objectStore('q'),d=t.objectStore('docs');l.forEach((x,i)=>{done.add(x.req);const r=w[i]||{blad:'?'};
   q.get(x.path).onsuccess=e=>{const now=e.target.result,same=now?.req===x.req;
    if(r.wersja){const b={path:x.path,data:x.data,wersja:r.wersja};if(x.data===null){d.delete(x.path);base.delete(x.path)}else{d.put(b);base.set(x.path,b)}
     // w trakcie wysyłki powstała nowsza zmiana: zostaje w kolejce i liczy się już od nowej wersji
     if(same){q.delete(x.path);queue.delete(x.path)}else if(now){now.wersja=r.wersja;q.put(now);queue.set(x.path,now)}}
    else if(same){now.blad=r.blad;now.kod=r.kod;q.put(now);queue.set(x.path,now)}}})});
  tell();status()}}
const b64=b=>new Promise((r,x)=>{const f=new FileReader();f.onload=()=>r(f.result.slice(f.result.indexOf(',')+1));f.onerror=()=>x(f.error);f.readAsDataURL(b)});
async function sendFiles(){
 const ids=await tx('blobs','readonly',(t,o)=>{const l=[];o(l);t.objectStore('blobs').openCursor().onsuccess=e=>{const c=e.target.result;if(!c)return;if(c.value.czeka&&!c.value.blad)l.push(c.key);c.continue()}});
 for(const id of ids){const f=await tx('blobs','readonly',(t,o)=>{t.objectStore('blobs').get(id).onsuccess=e=>o(e.target.result)});if(!f?.czeka)continue;
  try{await api('plik.zapisz',{id,typ:f.blob.type,b64:await b64(f.blob)},300000);f.czeka=0}catch(e){if(!(e instanceof Odmowa))throw e;f.blad=e.message}
  await tx('blobs','readwrite',t=>t.objectStore('blobs').put(f));await countFiles();status()}}
async function pull(){
 const w=await api('zmiany',{od:stan.od||0,zakres:stan.zakres||''}),ch=new Set();
 if(w.ekrany&&w.ekrany!==stan.ekrany){const h=await api('ekrany',{},120000);await kvSet('html',h.html);w.ekrany=h.tag}
 // zmieniony zakres uprawnień: telefon zapomina wszystko i pobiera tylko to, co wolno
 const n={od:w.od,zakres:w.zakres,ekrany:w.ekrany||stan.ekrany,ja:w.ja,google:w.google,ludzie:w.ludzie,pelna:true};
 await tx(['docs','kv'],'readwrite',t=>{const d=t.objectStore('docs');if(w.reset)d.clear();for(const x of w.docs)x.data===null?d.delete(x.path):d.put(x);t.objectStore('kv').put({k:'stan',v:n})});
 if(w.reset){base.forEach((_,p)=>ch.add(p));base.clear()}
 for(const x of w.docs){x.data===null?base.delete(x.path):base.set(x.path,x);ch.add(x.path)}
 const first=!stan.pelna;stan=n;if(ch.size||first){fire(first||w.reset?null:[...ch]);tell()}}
let busy=false,again=false;
async function cycle(){
 if(!konto||!D)return;if(busy){again=true;return}if(!navigator.onLine)return status();
 busy=true;note='';noteBad=false;status();
 const go=async()=>{await sendDocs();await pull();await sendFiles()};
 try{navigator.locks?await navigator.locks.request('dziennik',{ifAvailable:true},l=>l&&go()):await go();stan.kiedy=Date.now()}
 catch(e){noteBad=e instanceof Odmowa;note=noteBad?e.message:L('Brak połączenia z serwerem. Spróbuję ponownie.','Sin conexión con el servidor. Intentaré de nuevo.')}
 busy=false;status();if(again){again=false;setTimeout(cycle,300)}}
// --- pasek stanu
const lang=()=>{try{return localStorage.getItem('dz:lang')}catch{return null}},L=(p,e)=>(lang()??(/^pl/.test(navigator.language)?'0':'1'))==='0'?p:e;
const el=(n,x,...k)=>{const e=Object.assign(document.createElement(n),x);e.append(...k);return e};
let panel=false;
const NAZ={people:['Wpis','Registro'],contacts:['Kontakt','Contacto'],plans:['Plan','Plan'],projects:['Projekt','Proyecto'],reviews:['Potwierdzenie','Confirmación'],settings:['Ustawienie','Ajuste'],topics:['Temat','Tema'],contracts:['Umowa','Contrato']};
const label=x=>{const n=NAZ[x.path.split('/')[0]]||[x.path,x.path],d=x.data||{};return L(...n)+': '+(x.data===null?L('usunięcie','eliminar'):[d.date||d.due,d.who||d.name,d.text||d.title].filter(v=>typeof v==='string'&&v).join(', ').slice(0,90))};
function status(){
 const b=$('#dzStan');if(!b)return;const n=[...queue.values()].filter(x=>!x.blad).length+wait,bad=[...queue.values()].filter(x=>x.blad).length+badFiles,off=!navigator.onLine;
 const txt=bad?L(`Do sprawdzenia: ${bad}`,`Por revisar: ${bad}`):n?(off?L(`Bez internetu. W telefonie czeka: ${n}`,`Sin internet. En espera en el teléfono: ${n}`):busy?L(`Wysyłam: ${n}`,`Enviando: ${n}`):L(`Czeka na wysłanie: ${n}`,`Por enviar: ${n}`)):off?L('Bez internetu. Możesz zapisywać.','Sin internet. Puede registrar.'):noteBad?note:note||(stan.kiedy?L('Wszystko wysłane','Todo enviado'):L('Łączę…','Conectando…'));
 const h=el('button',{type:'button',id:'dzB',textContent:txt});h.setAttribute('aria-expanded',panel);h.className=bad||noteBad?'zle':n||off?'czeka':'';h.onclick=()=>{panel=!panel;status()};
 if(panel&&b.querySelector('input')===document.activeElement&&document.activeElement)return;
 const f=document.activeElement?.id==='dzB';b.replaceChildren(h);if(f)h.focus();
 if(nowe()){const g=el('button',{type:'button',className:'czeka',textContent:L('Jest nowa wersja aplikacji. Zapisz to, co piszesz, i dotknij tutaj.','Hay una versión nueva. Guarde lo que está escribiendo y toque aquí.')});g.onclick=()=>location.reload();b.append(g)}
 if(!panel)return;
 const p=el('div',{id:'dzP'});if(note)p.append(el('p',{textContent:note}));
 for(const x of queue.values()){const r=el('div',{className:'dzR'},el('p',{textContent:label(x)}));
  if(x.blad){r.append(el('p',{className:'zle',textContent:x.kod==='konflikt'?L('Ktoś inny zmienił to w międzyczasie.','Otra persona lo cambió mientras tanto.'):x.blad}));
   const g=el('button',{type:'button',textContent:x.kod==='konflikt'?L('Wyślij moją wersję','Enviar mi versión'):L('Spróbuj ponownie','Intentar de nuevo')});g.onclick=async()=>{const y={...x,wersja:base.get(x.path)?.wersja||0,req:hex()};delete y.blad;delete y.kod;await tx('q','readwrite',t=>t.objectStore('q').put(y));queue.set(x.path,y);status();cycle()};
   let sure=false;const u=el('button',{type:'button',textContent:x.kod==='konflikt'?L('Zostaw wersję z serwera','Dejar la versión del servidor'):L('Usuń moją zmianę','Quitar mi cambio')});u.onclick=async()=>{if(!sure){sure=true;u.textContent=L('Na pewno? Moja zmiana zniknie','¿Seguro? Mi cambio se pierde');return}await tx('q','readwrite',t=>t.objectStore('q').delete(x.path));queue.delete(x.path);tell();fire([x.path]);status()};r.append(g,u)}
  p.append(r)}
 if(wait||badFiles)p.append(el('p',{textContent:L(`Zdjęcia i pliki do wysłania: ${wait}`,`Fotos y archivos por enviar: ${wait}`)}));
 if(badFiles){const g=el('button',{type:'button',textContent:L(`Ponów odrzucone pliki: ${badFiles}`,`Reintentar archivos rechazados: ${badFiles}`)});g.onclick=async()=>{await tx('blobs','readwrite',t=>{t.objectStore('blobs').openCursor().onsuccess=e=>{const c=e.target.result;if(!c)return;if(c.value.blad){const v=c.value;delete v.blad;c.update(v)}c.continue()}});await countFiles();cycle()};p.append(g)}
 p.append(el('p',{textContent:L('Wysyłanie działa tylko przy otwartej aplikacji.','El envío solo funciona con la aplicación abierta.')}));
 if(noteBad){const i=el('input',{type:'text',autocomplete:'off'}),m=el('p',{className:'zle'}),g=el('button',{type:'button',textContent:L('Zapisz nowy kod','Guardar el código nuevo')});i.setAttribute('aria-label',L('Nowy kod dostępu','Código de acceso nuevo'));
  g.onclick=async()=>{g.disabled=true;const x=await change(i.value);if(x){m.textContent=x;g.disabled=false}else{note='';noteBad=false;cycle()}};p.append(el('p',{textContent:L('Masz nowy kod dostępu? Wklej go tutaj. Wpisy w telefonie zostaną.','¿Tiene un código nuevo? Péguelo aquí. Los registros del teléfono se conservan.')}),i,g,m)}
 const s=el('button',{type:'button',textContent:L('Wyślij i odśwież teraz','Enviar y actualizar ahora')});s.onclick=cycle;p.append(s);b.append(p)}
// --- start
const say=(i,e='')=>{const s=$('#start');if(!s)return;s.hidden=false;$('#info').textContent=i;$('#blad').textContent=e};
function code(s){const m=/[A-Za-z0-9_-]{40,}/.exec(s.replace(/^.*#kod=/s,'').replace(/\s/g,''));if(!m)return null;try{const o=JSON.parse(atob(m[0].replace(/-/g,'+').replace(/_/g,'/')));const u=new URL(o.u);return typeof o.t==='string'&&(u.protocol==='https:'&&u.hostname==='script.google.com'||location.hostname==='localhost'&&u.hostname==='localhost')?{u:o.u,t:o.t}:null}catch{return null}}
// zwraca treść błędu albo pusty tekst
async function change(s){const k=code(s),old=konto;if(!k)return L('Kod jest niepełny.','El código está incompleto.');
 konto={...k,tel:old.tel};
 try{const w=await api('zmiany',{od:stan.od,zakres:stan.zakres});if(w.ja.id!==stan.ja?.id&&(queue.size||wait||badFiles))throw new Odmowa(L('To kod innej osoby, a w telefonie są niewysłane wpisy.','Es el código de otra persona y hay registros sin enviar.'));await kvSet('konto',konto);return''}
 catch(e){konto=old;return e instanceof Odmowa?e.message:L('Brak połączenia.','Sin conexión.')}}
async function enter(s){const k=code(s);if(!k)return say('','Kod jest niepełny. Skopiuj go w całości. / El código está incompleto. Cópielo completo.');
 konto={...k,tel:hex()};say('Łączę… / Conectando…');
 try{await pull()}catch(e){konto=null;return say('',e instanceof Odmowa?e.message:'Brak połączenia. / Sin conexión.')}
 await kvSet('konto',konto);navigator.storage?.persist?.().catch(()=>{});show()}
async function show(){
 const html=await kv('html');if(!html)return say('','Brak ekranów na serwerze. / Faltan las pantallas en el servidor.');
 if('serviceWorker'in navigator&&!navigator.serviceWorker.controller)await Promise.race([new Promise(r=>navigator.serviceWorker.addEventListener('controllerchange',r,{once:true})),new Promise(r=>setTimeout(r,4000))]);
 // document.write kasuje nasłuch zdarzeń, dlatego własny dodajemy dopiero potem
 shown=stan.ekrany;document.open();document.write(html);document.close();
 addEventListener('online',cycle);addEventListener('offline',status);document.addEventListener('visibilitychange',()=>document.visibilityState==='visible'&&cycle());
 if(chan)chan.onmessage=async()=>{await load();fire();status()};
 setInterval(()=>{if(document.visibilityState==='visible'||queue.size||wait)cycle()},45000);
 status();cycle()}
(async()=>{
 if('serviceWorker'in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
 try{D=await open();await load();konto=await kv('konto')}catch{return say('','Telefon nie pozwala zapisywać danych (tryb prywatny?). / El teléfono no permite guardar datos.')}
 const nowy=location.hash.startsWith('#kod=')&&location.hash;if(nowy)history.replaceState(null,'',location.pathname);
 if(konto&&stan.pelna){if(nowy)await change(nowy);return show()}
 say('');$('#wejscie').hidden=false;$('#wejscie').onsubmit=e=>{e.preventDefault();enter($('#kod').value)};
 if(nowy)enter(nowy)
})();
})();
