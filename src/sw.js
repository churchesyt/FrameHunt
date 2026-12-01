const version = 'framehunt-shell-__VERSION__';
const shell = __SHELL__;
self.addEventListener('install', event => event.waitUntil(caches.open(version).then(cache => cache.addAll(shell))));
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) {
    if (key.startsWith('framehunt-shell-') && key !== version) await caches.delete(key);
  }
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  const scope = self.registration.scope;
  if (event.request.method === 'POST' && url.href === new URL('share', scope).href) {
    event.respondWith((async () => {
      const form = await event.request.formData();
      const cache = await caches.open('framehunt-inbox');
      const id = crypto.randomUUID();
      let count = 0;
      for (const file of form.getAll('media')) {
        const headers = { 'Content-Type': file.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) };
        await cache.put(new URL('inbox/' + id + '/' + count++, scope), new Response(file, { headers }));
      }
      return Response.redirect(new URL('?share=' + id + '&count=' + count, scope), 303);
    })());
  } else if (event.request.method === 'GET' && url.href.startsWith(scope)) {
    event.respondWith(caches.open(version).then(cache => event.request.mode === 'navigate'
      ? cache.match('index.html') : cache.match(event.request).then(hit => hit || fetch(event.request))));
  }
});
