const CACHE_NAME = 'tree-count-app-v1.0.0';
const MODEL_CACHE_NAME = 'tree-count-ai-models-v1';

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json'
];

// インストール時：HTTPキャッシュを完全バイパスして最新アセットを取得し即座に待機解除
self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      for (const url of CORE_ASSETS) {
        try {
          const res = await fetch(url, { cache: 'no-store' });
          if (res && res.ok) {
            await cache.put(url, res);
          }
        } catch (err) {
          console.warn('[SW] Precache skipped:', url, err);
        }
      }
    })
  );
});

// アクティベート時：現行キャッシュ以外の全古いキャッシュを強制削除し全タブを即時制御
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME && key !== MODEL_CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
      await self.clients.claim();
    })()
  );
});

// フェッチ戦略：
// 1. AIモデル・WASM等の外部大容量リソース -> Cache-First（山林オフライン動作用）
// 2. アプリ本体HTML/JS/JSON等 -> 超強力 Network-First（cache: 'no-store' で絶対最新取得）
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  const isAIResource =
    url.hostname.includes('huggingface.co') ||
    url.hostname.includes('cdn.jsdelivr.net') ||
    url.pathname.endsWith('.onnx') ||
    url.pathname.endsWith('.wasm');

  if (isAIResource) {
    event.respondWith(
      caches.open(MODEL_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        const fresh = await fetch(req);
        if (fresh && fresh.ok) {
          cache.put(req, fresh.clone());
        }
        return fresh;
      })
    );
    return;
  }

  // アプリ本体は常にネットワークから最新を強制取得し、オフライン時のみキャッシュへフォールバック
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const networkResponse = await fetch(req, { cache: 'no-store' });
        if (networkResponse && networkResponse.ok && url.origin === self.location.origin) {
          cache.put(req, networkResponse.clone());
        }
        return networkResponse;
      } catch (err) {
        const cached = await cache.match(req, { ignoreSearch: true });
        if (cached) return cached;
        if (req.mode === 'navigate') {
          const fallback = await cache.match('./index.html');
          if (fallback) return fallback;
        }
        throw err;
      }
    })()
  );
});

// アプリ側からの即時更新・キャッシュ全消去メッセージ応答
self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (event.data.type === 'CLEAR_ALL_CACHES') {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
    );
  }
});