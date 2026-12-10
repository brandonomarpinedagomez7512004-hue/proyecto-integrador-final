// sw.js - Service Worker: App Shell (Cache API) + sincronización offline hacia Cloud Firestore

// librería idb dentro del Service Worker (para abrir IndexedDB igual que en la página)
importScripts('https://cdn.jsdelivr.net/npm/idb@7/build/umd.js');

// ---------------------------------------------------------------
// 0. CONFIGURACIÓN DE FIREBASE (Entregable 12)
// ---------------------------------------------------------------
// 1) Pon aquí el ID de TU proyecto (Consola de Firebase > Configuración del proyecto > ID del proyecto)
const FIREBASE_PROJECT_ID = 'proyecto-integrador-fina-8c3f0';
// 2) Opcional: tu API key. Con Firestore en modo de prueba normalmente funciona vacía.
const FIREBASE_API_KEY = '';

const FIRESTORE_URL =
  `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/posts`;

// Misma base de datos que js/db.js (nombre y versión deben coincidir)
const DB_NAME = 'devconnect-db';
const DB_VERSION = 3; // debe coincidir con js/db.js (v3: almacén "perfil")
const STORE_POSTS = 'posts';
const STORE_COLA = 'sync-posts';
const STORE_PERFIL = 'perfil';
const TAG_SYNC = 'sync-posts';

// ---------------------------------------------------------------
// 1. CACHÉ DEL APP SHELL
// ---------------------------------------------------------------
const CACHE_NAME = 'devconnect-shell-v8'; // subimos de v7 a v8 (Entregable 13)

// Recursos propios + externos con CORS (addAll)
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/css/style.css',
  '/js/app.js',
  '/js/db.js',
  '/js/firebase-config.js',
  '/manifest.json',
  '/images/icon-192x192.png',
  '/images/icon-512x512.png',
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css',
  'https://cdn.jsdelivr.net/npm/idb@7/build/umd.js'
];

// SDK de Firebase (se guardan uno por uno; si uno falla, no rompe la instalación)
const FIREBASE_SDK = [
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-compat.js'
];

// Recursos externos sin cabeceras CORS (respuesta opaca)
const EXTERNAL_NO_CORS = [
  'https://cdn.tailwindcss.com'
];

self.addEventListener('install', event => {
  console.log('SW: Guardando recursos estáticos en la caché...');

  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache =>
        cache.addAll(STATIC_ASSETS).then(() =>
          Promise.all([
            ...FIREBASE_SDK.map(url =>
              cache.add(url).catch(error => console.warn('SW: No se pudo guardar', url, error.message))
            ),
            ...EXTERNAL_NO_CORS.map(url =>
              fetch(url, { mode: 'no-cors' })
                .then(respuesta => cache.put(url, respuesta))
                .catch(error => console.warn('SW: No se pudo guardar', url, error.message))
            )
          ])
        )
      )
      .then(() => {
        console.log('SW: Todos los archivos del App Shell fueron almacenados.');
        return self.skipWaiting();
      })
      .catch(err => console.error('SW: Falló el almacenamiento en caché del App Shell:', err))
  );
});

self.addEventListener('activate', event => {
  console.log('SW: Activado y listo.');

  event.waitUntil(
    caches.keys()
      .then(nombres =>
        Promise.all(
          nombres
            .filter(nombre => nombre !== CACHE_NAME)
            .map(nombre => {
              console.log('SW: Borrando caché antigua:', nombre);
              return caches.delete(nombre);
            })
        )
      )
      .then(() => self.clients.claim())
  );
});

// Estrategia Cache First
self.addEventListener('fetch', event => {
  const peticion = event.request;

  if (peticion.method !== 'GET' || !peticion.url.startsWith('http')) {
    return;
  }

  // Las llamadas a Firebase/Firestore NUNCA se cachean (son datos en vivo y romperían el tiempo real)
  const host = new URL(peticion.url).hostname;
  if (host.endsWith('googleapis.com') || host.endsWith('firebaseio.com')) {
    return;
  }

  event.respondWith(
    caches.match(peticion, { ignoreVary: true }).then(enCache => {
      if (enCache) {
        console.log('SW: Sirviendo desde Caché ->', peticion.url);
        return enCache;
      }

      console.log('SW: No está en caché, pidiendo a la red ->', peticion.url);
      return fetch(peticion)
        .then(respuesta => {
          if (respuesta && (respuesta.ok || respuesta.type === 'opaque')) {
            const copia = respuesta.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(peticion, copia));
          }
          return respuesta;
        })
        .catch(() => {
          if (peticion.mode === 'navigate') {
            return caches.match('/index.html');
          }
          return new Response('', { status: 408, statusText: 'Sin conexión' });
        });
    })
  );
});

// ---------------------------------------------------------------
// 2. SINCRONIZACIÓN: cola "sync-posts" (IndexedDB) -> Cloud Firestore
// ---------------------------------------------------------------

// Abre la misma base de datos que usa la página
function abrirDB() {
  return idb.openDB(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(STORE_POSTS)) {
        db.createObjectStore(STORE_POSTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_COLA)) {
        db.createObjectStore(STORE_COLA, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_PERFIL)) {
        db.createObjectStore(STORE_PERFIL, { keyPath: 'id' });
      }
    }
  });
}

// Convierte un post al formato que exige la API REST de Firestore
function aFormatoFirestore(post) {
  return {
    fields: {
      autor:     { stringValue: String(post.autor || 'Anónimo') },
      texto:     { stringValue: String(post.texto || '') },
      color:     { stringValue: String(post.color || 'bg-blue-500') },
      likes:     { integerValue: String(Number(post.likes) || 0) },
      createdAt: { integerValue: String(Number(post.createdAt) || Date.now()) }
    }
  };
}

// Avisa a las pestañas abiertas para que repinten el feed
async function avisarALasPaginas(mensaje) {
  const paginas = await self.clients.matchAll({ includeUncontrolled: true });
  paginas.forEach(pagina => pagina.postMessage(mensaje));
}

// Evita que dos sincronizaciones corran al mismo tiempo
let sincronizacionEnCurso = null;

function sincronizarCola() {
  if (!sincronizacionEnCurso) {
    sincronizacionEnCurso = enviarColaAFirestore().finally(() => {
      sincronizacionEnCurso = null;
    });
  }
  return sincronizacionEnCurso;
}

async function enviarColaAFirestore() {
  if (FIREBASE_PROJECT_ID.startsWith('PEGA_AQUI')) {
    console.error('[SW-Sync] Falta configurar FIREBASE_PROJECT_ID en sw.js');
    return; // no lanzamos error para que no reintente en bucle
  }

  const db = await abrirDB();
  const pendientes = await db.getAll(STORE_COLA);
  console.log(`[SW-Sync] Publicaciones en la cola: ${pendientes.length}`);

  let fallos = 0;

  for (const post of pendientes) {
    try {
      // PATCH con el id del post como id del documento: si se reintenta, no se duplica
      const url = `${FIRESTORE_URL}/${encodeURIComponent(post.id)}` +
                  (FIREBASE_API_KEY ? `?key=${FIREBASE_API_KEY}` : '');

      const respuesta = await fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(aFormatoFirestore(post))
      });

      if (!respuesta.ok) {
        throw new Error(`Firestore respondió ${respuesta.status}`);
      }

      // Éxito: sacamos el post de la cola y lo marcamos como sincronizado en la copia local
      await db.delete(STORE_COLA, post.id);
      const local = await db.get(STORE_POSTS, post.id);
      if (local) {
        local.pendiente = false;
        await db.put(STORE_POSTS, local);
      }

      console.log('[SW-Sync] Enviado a Firestore ->', post.id);
      await avisarALasPaginas({ tipo: 'SYNC_OK', id: post.id });
    } catch (error) {
      fallos++;
      console.warn('[SW-Sync] No se pudo enviar', post.id, '->', error.message);
    }
  }

  if (fallos > 0) {
    // Lanzar error le dice al navegador que reintente la sincronización más tarde
    throw new Error(`[SW-Sync] ${fallos} publicación(es) quedaron en la cola`);
  }

  console.log('[SW-Sync] Cola vacía. Sincronización completada.');
}

// Evento "sync": el navegador lo dispara cuando vuelve la conexión
self.addEventListener('sync', event => {
  console.log('[SW-Sync] Evento sync recibido. Etiqueta:', event.tag);
  if (event.tag === TAG_SYNC) {
    event.waitUntil(sincronizarCola());
  }
});

// Plan B: la página pide sincronizar a mano (botón del Header o navegadores sin Background Sync)
self.addEventListener('message', event => {
  if (event.data && event.data.tipo === 'SYNC_AHORA') {
    console.log('[SW-Sync] Sincronización manual solicitada desde la página.');
    event.waitUntil(sincronizarCola().catch(err => console.warn(err.message)));
  }
});