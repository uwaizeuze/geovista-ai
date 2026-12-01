const cacheName = "geovista-safety-directory-v1";
const directory = "/safety/directory";
self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const response = await fetch(directory, {cache:"no-store"});
    if (!response.ok || !response.headers.has("X-GeoVista-Review-By")) throw new Error("Directory unavailable");
    await (await caches.open(cacheName)).put(directory,response);
    await self.skipWaiting();
  })());
});
self.addEventListener("fetch",event=>{
  if(event.request.method!=="GET" || event.request.url!==new URL(directory,self.location.origin).href)return;
  event.respondWith((async()=>{
    const store=await caches.open(cacheName);
    try {
      const result=await fetch(event.request);
      if(result.ok && result.headers.has("X-GeoVista-Review-By")){await store.put(directory,result.clone());return result}
    }catch{}
    const saved=await store.match(directory);
    if(saved && new Date().toISOString().slice(0,10)<saved.headers.get("X-GeoVista-Review-By"))return saved;
    return new Response("Offline directory unavailable or due for verification.",{status:503});
  })());
});
