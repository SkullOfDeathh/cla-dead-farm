// DEAD FARM — service worker do PWA.
// Estratégia: rede primeiro pra tudo (dados do Supabase nunca ficam velhos);
// cache só como reserva offline pros arquivos do app.
const CACHE = "deadfarm-v64";
const ARQUIVOS = ["/", "/index.html", "/styles.css?v=64", "/app.js?v=64", "/config.js?v=2", "/logo.png", "/icon-192.png", "/icon-512.png", "/manifest.json",
  "/icone-gasolina.png",
  "/icone-sulfur.png",
  "/icone-madeira.png", "/fonts/rajdhani-latin-600-normal.woff2", "/fonts/rajdhani-latin-700-normal.woff2"];

self.addEventListener("install", (ev) => {
  ev.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (ev) => {
  ev.waitUntil(
    caches.keys()
      .then((chaves) => Promise.all(chaves.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (ev) => {
  const url = new URL(ev.request.url);
  // Nunca cachear chamadas ao Supabase nem métodos que alteram dados.
  if (ev.request.method !== "GET" || url.hostname.endsWith("supabase.co")) return;
  ev.respondWith(
    fetch(ev.request)
      .then((resp) => {
        if (resp.ok && url.origin === self.location.origin) {
          const copia = resp.clone();
          caches.open(CACHE).then((c) => c.put(ev.request, copia));
        }
        return resp;
      })
      .catch(() => caches.match(ev.request).then((r) => r || caches.match("/index.html")))
  );
});
