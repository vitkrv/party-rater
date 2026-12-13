import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/@firebase/firestore/')) return 'firestore'
          if (id.includes('/@firebase/auth/')) return 'firebase-auth'
        }
      }
    }
  },
  plugins: [{
    name: 'offline-shell',
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle).map(name => '/' + name)
      const logoHash = createHash('sha256').update(readFileSync('public/mark.svg')).digest('hex')
      const version = [...files, logoHash].join('|')
      this.emitFile({type: 'asset', fileName: 'sw.js', source: `
const cacheName = 'party-rater:' + ${JSON.stringify(version)};
const assets = ${JSON.stringify([...new Set(['/index.html', '/manifest.webmanifest', '/mark.svg', '/icon-192.png', '/icon-512.png', ...files])])};
self.addEventListener('install', event => event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(assets))));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('party-rater:') && key !== cacheName).map(key => caches.delete(key))))));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== 'GET') return;
  if (event.request.mode === 'navigate' && !url.pathname.startsWith('/__/')) {
    event.respondWith(fetch(event.request).catch(() => caches.open(cacheName).then(cache => cache.match('/index.html'))));
  } else if (assets.includes(url.pathname)) {
    event.respondWith(caches.open(cacheName).then(cache => cache.match(url.pathname)).then(response => response || fetch(event.request)));
  }
});
`})
    }
  }]
})
