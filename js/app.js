// app.js - Lógica del cliente de DevConnect
// Incluye: feed (CSR) desde IndexedDB, modal para publicar, cola de sincronización
// offline (sync-posts), lectura en tiempo real de Firestore (onSnapshot) y registro del Service Worker.

console.log('App Shell de DevConnect inicializado correctamente.');

// ---------------------------------------------------------------
// 1. DATOS DE EJEMPLO (se muestran debajo de las publicaciones reales)
// ---------------------------------------------------------------
const publicaciones = [
  {
    autor: 'Profesor Web',
    tiempo: 'Hace 2 minutos',
    texto: '¡Bienvenidos a nuestra red social de la clase! Pronto esta app funcionará 100% sin conexión.',
    color: 'bg-blue-400',
    likes: 12
  },
  {
    autor: 'Brandon Pineda',
    tiempo: 'Hace 15 minutos',
    texto: 'Ya tengo mi PWA con Service Worker y caché. Ahora toca la Splash Screen y el renderizado con JavaScript.',
    color: 'bg-green-500',
    likes: 8
  },
  {
    autor: 'Equipo UTM',
    tiempo: 'Hace 1 hora',
    texto: 'Recuerden entregar sus avances del integrador. El manifest.json es lo que permite instalar la app en el celular.',
    color: 'bg-purple-500',
    likes: 5
  },
  {
    autor: 'Dev Anónimo',
    tiempo: 'Hace 3 horas',
    texto: 'Tip: con la estrategia Cache First, tu app abre al instante aunque no haya internet.',
    color: 'bg-orange-500',
    likes: 21
  }
];

const COLORES = ['bg-blue-500', 'bg-green-500', 'bg-purple-500', 'bg-orange-500', 'bg-pink-500', 'bg-teal-500'];

// ---------------------------------------------------------------
// 2. UTILIDADES
// ---------------------------------------------------------------
// Escapa texto para que nunca se interprete como HTML (seguridad contra XSS)
function escaparHTML(texto) {
  const div = document.createElement('div');
  div.textContent = texto;
  return div.innerHTML;
}

// Convierte una fecha en milisegundos a "Hace 5 minutos"
function tiempoRelativo(ms) {
  if (!ms) return 'Hace un momento';
  const minutos = Math.floor((Date.now() - ms) / 60000);
  if (minutos < 1) return 'Hace un momento';
  if (minutos < 60) return `Hace ${minutos} minuto${minutos === 1 ? '' : 's'}`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `Hace ${horas} hora${horas === 1 ? '' : 's'}`;
  const dias = Math.floor(horas / 24);
  return `Hace ${dias} día${dias === 1 ? '' : 's'}`;
}

// ---------------------------------------------------------------
// 3. PLANTILLA: HTML de UNA tarjeta (con insignia si está pendiente)
// ---------------------------------------------------------------
function crearTarjeta(post) {
  const autor = post.autor || 'Anónimo';
  const texto = post.texto || '';
  const color = post.color || 'bg-blue-500';
  const tiempo = post.tiempo || tiempoRelativo(post.createdAt);
  const inicial = escaparHTML(autor.charAt(0).toUpperCase());

  const insignia = post.pendiente
    ? `<span class="ml-auto text-xs bg-yellow-100 text-yellow-800 px-2 py-1 rounded-full font-semibold">
         <i class="fa-solid fa-clock"></i> Pendiente de red
       </span>`
    : '';

  return `
    <article class="bg-white p-4 rounded-lg shadow mb-4">
      <div class="flex items-center mb-3">
        <div class="w-10 h-10 rounded-full ${escaparHTML(color)} flex items-center justify-center text-white font-bold mr-3">
          ${inicial}
        </div>
        <div>
          <h2 class="font-bold text-gray-800">${escaparHTML(autor)}</h2>
          <p class="text-xs text-gray-500">${escaparHTML(tiempo)}</p>
        </div>
        ${insignia}
      </div>
      <p class="text-gray-700">${escaparHTML(texto)}</p>
      <div class="mt-3 text-sm text-gray-500">
        <i class="fa-regular fa-heart"></i> ${Number(post.likes) || 0} Me gusta
      </div>
    </article>
  `;
}

// ---------------------------------------------------------------
// 4. RENDERIZADO CSR: pinta las tarjetas dentro del <main id="feed">
// ---------------------------------------------------------------
function renderizarFeed(lista) {
  const feed = document.getElementById('feed');
  if (!feed) {
    console.error('No se encontró el contenedor #feed.');
    return;
  }
  feed.innerHTML = lista.map(crearTarjeta).join('');
  console.log(`CSR: se renderizaron ${lista.length} tarjetas dinámicas.`);
}

// Lee IndexedDB (lo más nuevo primero) y pinta el feed
async function cargarFeed() {
  try {
    const guardadas = await obtenerDeIndexedDB('posts');
    guardadas.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    renderizarFeed([...guardadas, ...publicaciones]);
  } catch (error) {
    console.error('No se pudo leer IndexedDB:', error);
    renderizarFeed(publicaciones);
  }
}

// ---------------------------------------------------------------
// 5. MODAL + PUBLICAR (guarda local, encola y pide sincronizar)
// ---------------------------------------------------------------
const modal = document.getElementById('modal-post');
const formulario = document.getElementById('form-post');

function abrirModal() {
  modal.classList.remove('hidden');
  document.getElementById('input-texto').focus();
}

function cerrarModal() {
  modal.classList.add('hidden');
  formulario.reset();
  document.getElementById('input-autor').value = 'Brandon Pineda';
}

document.getElementById('btn-nuevo').addEventListener('click', abrirModal);
document.getElementById('btn-cancelar').addEventListener('click', cerrarModal);
modal.addEventListener('click', e => { if (e.target === modal) cerrarModal(); });

formulario.addEventListener('submit', async e => {
  e.preventDefault();

  const texto = document.getElementById('input-texto').value.trim();
  const autor = document.getElementById('input-autor').value.trim() || 'Brandon Pineda';
  if (!texto) return;

  const post = {
    id: `post-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    autor,
    texto,
    color: COLORES[Math.floor(Math.random() * COLORES.length)],
    likes: 0,
    createdAt: Date.now(),
    pendiente: true // se pone en false cuando el Service Worker lo envía a Firestore
  };

  try {
    await guardarEnIndexedDB('posts', post);      // copia local para pintar el feed
    await guardarEnIndexedDB('sync-posts', post); // cola: lo que falta por enviar a Firestore
    cerrarModal();
    await cargarFeed();                           // aparece con la insignia "Pendiente de red"
    await solicitarSincronizacion();              // si hay internet se envía de inmediato
  } catch (error) {
    console.error('No se pudo guardar la publicación:', error);
  }
});

// ---------------------------------------------------------------
// 6. SINCRONIZACIÓN (Background Sync + plan B manual)
// ---------------------------------------------------------------
// Registra la etiqueta "sync-posts": el navegador disparará el evento "sync" del
// Service Worker en cuanto haya internet. Si el navegador no soporta Background Sync,
// se le pide al Service Worker que sincronice por mensaje.
async function solicitarSincronizacion() {
  if (!('serviceWorker' in navigator)) return;
  const registro = await navigator.serviceWorker.ready;

  if ('SyncManager' in window) {
    try {
      await registro.sync.register('sync-posts');
      console.log('App: sincronización registrada (sync-posts).');
      return;
    } catch (error) {
      console.warn('App: no se pudo registrar el sync, usando plan B.', error);
    }
  }
  pedirSincronizacionManual(registro);
}

function pedirSincronizacionManual(registro) {
  const sw = registro.active || navigator.serviceWorker.controller;
  if (sw) sw.postMessage({ tipo: 'SYNC_AHORA' });
}

// Botón de sincronizar del Header
document.getElementById('btn-sync').addEventListener('click', async () => {
  console.log('App: sincronización manual desde el Header.');
  const registro = await navigator.serviceWorker.ready;
  pedirSincronizacionManual(registro);
});

// El Service Worker avisa cuando termina de enviar un post: repintamos para quitar la insignia
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data && e.data.tipo === 'SYNC_OK') {
      console.log('App: post sincronizado ->', e.data.id);
      cargarFeed();
    }
  });
}

// Indicador de conexión en el Header
function actualizarEstadoRed() {
  document.getElementById('estado-red').classList.toggle('hidden', navigator.onLine);
}
window.addEventListener('online', () => {
  actualizarEstadoRed();
  solicitarSincronizacion();
});
window.addEventListener('offline', actualizarEstadoRed);
actualizarEstadoRed();

// ---------------------------------------------------------------
// 7. TIEMPO REAL: Firestore (onSnapshot) -> IndexedDB -> feed
// ---------------------------------------------------------------
function iniciarTiempoReal() {
  if (!dbFirestore) {
    console.warn('Firestore no está configurado; el feed usa solo datos locales.');
    return;
  }

  dbFirestore.collection('posts').orderBy('createdAt', 'desc').onSnapshot(
    async snapshot => {
      for (const cambio of snapshot.docChanges()) {
        if (cambio.type === 'removed') {
          await borrarDeIndexedDB('posts', cambio.doc.id);
        } else {
          const d = cambio.doc.data();
          await guardarEnIndexedDB('posts', {
            id: cambio.doc.id,
            autor: d.autor,
            texto: d.texto,
            color: d.color,
            likes: d.likes,
            createdAt: d.createdAt,
            pendiente: false
          });
        }
      }
      await cargarFeed();
    },
    error => console.error('Firestore (onSnapshot) falló:', error)
  );
}

// ---------------------------------------------------------------
// 8. ARRANQUE
// ---------------------------------------------------------------
cargarFeed();
iniciarTiempoReal();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js')
    .then(registro => {
      console.log('¡Éxito! Service Worker registrado correctamente.', registro);
    })
    .catch(error => {
      console.warn('Error al registrar el Service Worker:', error);
    });
} else {
  console.error('Este navegador no soporta Service Workers.');
}
