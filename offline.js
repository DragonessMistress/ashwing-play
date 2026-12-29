// Scoped to this Pages directory. Never intercept a WebSocket, another
// project, save data, or an arbitrary request to the same GitHub origin.
const root=self.registration.scope;
const bucket='ashwing-v2:'+root;
const address=name=>new URL(name,root).href;
const parts=['loader','code','framework','data'];
const art=['app.webmanifest','crest.png','frontispiece.jpg'];
const asset=/^[a-f0-9]{14}\.(?:loader\.js|wasm\.unityweb|framework\.js\.unityweb|data\.unityweb)$/;
const writes=new Map();
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));

async function stored(name){
  const cache=await caches.open(bucket);
  if(name==='index.html'){
    const meta=await cache.match(address('release.json'));
    if(!meta)return Response.error();
    name+='?rev='+(await meta.json()).shell;
  }
  return await cache.match(address(name)) || Response.error();
}
self.addEventListener('fetch',e=>{
  const r=e.request,u=new URL(r.url);
  if(r.method!=='GET'||!r.url.startsWith(root)||new URL('.',u).href!==root)return;
  const name=u.pathname.split('/').pop()||'index.html';
  const file=asset.test(name);
  if(!file && name!=='release.json' && name!=='index.html' && !art.includes(name))return;
  // An online launch always sees the normal server and CDN checks.
  // Only loss of connectivity falls back to the last successful boot.
  let copy;
  const request=fetch(r).then(async response=>{
    if(file && response.status===200 && !/text\/html/i.test(response.headers.get('content-type')||'')){
      // Immutable hash. Keep the previous successful stream on later boots
      // and avoid a second full Wasm write when the phone already has it.
      const cache=await caches.open(bucket).catch(()=>null);
      if(!cache || (await cache.keys(address(name)).catch(()=>[])).length)return response;
      copy=cache.put(address(name),response.clone()).catch(()=>{});
      writes.set(name,copy);
      copy.then(()=>{if(writes.get(name)===copy)writes.delete(name)});
    }
    return response;
  },()=>stored(name));
  e.respondWith(request);
  e.waitUntil(request.then(()=>copy).catch(()=>{}));
});

async function store(m){
  if(!m || !/^[\da-z.-]{1,36}$/i.test(m.version) || !/^[a-f0-9]{14}$/.test(m.shell))return false;
  const names=parts.map(k=>m[k]);
  if(!names.every(n=>asset.test(n)))return false;
  const cache=await caches.open(bucket);
  const index='index.html?rev='+m.shell;
  const meta=address('release.json');
  for(const name of names){
    await writes.get(name);
    if(!(await cache.keys(address(name))).length)return false;
  }
  if(!await cache.match(address(index))){
    const page=await fetch(address(index),{cache:'no-store'});
    if(!page.ok || !(await page.clone().text()).includes("m.shell!=='"+m.shell+"'"))return false;
    await cache.put(address(index),page);
    await Promise.all(art.map(async name=>{
      const r=await fetch(address(name),{cache:'force-cache'});
      if(r.ok)await cache.put(address(name),r);
    }));
  }
  // A single manifest selects a complete set. An interrupted upgrade cannot
  // evict the working player. Never clear other applications' storage.
  const previous=await cache.match(meta);
  const old=previous && await previous.json();
  await cache.put(meta,new Response(JSON.stringify(m),{headers:{'Content-Type':'application/json'}}));
  if(old){
    for(const key of parts)
      if(asset.test(old[key]) && !names.includes(old[key]))await cache.delete(address(old[key]));
    if(old.shell!==m.shell)await cache.delete(address('index.html?rev='+old.shell));
  }
  return true;
}
let chain=Promise.resolve();
self.addEventListener('message',e=>{
  if(!e.source || new URL('.',e.source.url).href!==root || e.data?.type!=='booted')return;
  chain=chain.then(()=>store(e.data.build)).catch(()=>false);
  e.waitUntil(chain.then(saved=>e.source.postMessage({type:'solo-copy',saved,version:e.data.build?.version})));
});
