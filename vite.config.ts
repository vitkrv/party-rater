import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

const manifest: { icons: { src: string }[] } = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'))
const icons = manifest.icons.map(({ src }) => {
  const source = readFileSync('public' + src)
  const hash = createHash('sha256').update(source).digest('hex').slice(0, 12)
  return { src, source, path: '/assets' + src.replace('.png', '-' + hash + '.png') }
})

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
    apply: 'build',
    enforce: 'post',
    transformIndexHtml(html) {
      for (const icon of icons) html = html.replace(icon.src, icon.path)
      return html
    },
    buildStart() {
      for (const icon of icons) {
        this.emitFile({ type: 'asset', fileName: icon.path.slice(1), source: icon.source })
      }
      // Keep the manifest URL stable so installed apps can discover new icons.
      const builtIcons = manifest.icons.map((icon, index) => ({ ...icon, src: icons[index].path }))
      const source = JSON.stringify({ ...manifest, icons: builtIcons })
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source })
    },
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle).map(name => '/' + name)
      const hash = createHash('sha256')
      for (const file of Object.values(bundle)) {
        hash.update(file.fileName).update(file.type === 'asset' ? file.source : file.code)
      }
      const version = hash.digest('hex')
      this.emitFile({type: 'asset', fileName: 'sw.js', source: `
const cacheName = 'party-rater:' + ${JSON.stringify(version)};
const assets = ${JSON.stringify(files)};
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(cacheName);
  await cache.addAll(assets.map(path => new Request(path, { cache: 'reload' })));
  await self.skipWaiting();
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  await self.clients.claim();
  const keys = await caches.keys();
  await Promise.all(keys.filter(key => key.startsWith('party-rater:') && key !== cacheName).map(key => caches.delete(key)));
})()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== 'GET') return;
  const navigation = event.request.mode === 'navigate' && !url.pathname.startsWith('/__/');
  if (navigation || url.pathname === '/manifest.webmanifest') {
    const fallback = navigation ? '/index.html' : url.pathname;
    event.respondWith(fetch(event.request, { cache: 'no-cache' }).catch(() => caches.open(cacheName).then(cache => cache.match(fallback))));
  } else if (assets.includes(url.pathname)) {
    event.respondWith(caches.open(cacheName).then(cache => cache.match(url.pathname)).then(response => response || fetch(event.request)));
  }
});
`})
    }
  }]
})
