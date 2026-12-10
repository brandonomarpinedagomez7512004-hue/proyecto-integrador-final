// app.js - Lógica del cliente de DevConnect
// Incluye: feed (CSR) desde IndexedDB, modal para publicar, cola de sincronización
// offline (sync-posts), lectura en tiempo real de Firestore (onSnapshot) y registro del Service Worker.
// Entregable 13: botón Recargar, búsqueda reactiva y modal de perfil (IndexedDB + Firestore).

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

// Estado compartido por los módulos del Entregable 13
let autorPorDefecto = 'Brandon Pineda'; // se actualiza con el nombre del perfil guardado
let feedCompleto = [];                  // todas las publicaciones (sin filtrar)
let terminoBusqueda = '';               // lo que el usuario escribe en el buscador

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
    feedCompleto = [...guardadas, ...publicaciones];
  } catch (error) {
    console.error('No se pudo leer IndexedDB:', error);
    feedCompleto = [...publicaciones];
  }
  aplicarFiltro(); // pinta todo, o solo lo que coincide si hay una búsqueda activa
}

// ---------------------------------------------------------------
// 5. MODAL + PUBLICAR (guarda local, encola y pide sincronizar)
// ---------------------------------------------------------------
const modal = document.getElementById('modal-post');
const formulario = document.getElementById('form-post');

function abrirModal() {
  document.getElementById('input-autor').value = autorPorDefecto;
  modal.classList.remove('hidden');
  document.getElementById('input-texto').focus();
}

function cerrarModal() {
  modal.classList.add('hidden');
  formulario.reset();
  document.getElementById('input-autor').value = autorPorDefecto;
}

document.getElementById('btn-nuevo').addEventListener('click', abrirModal);
document.getElementById('btn-cancelar').addEventListener('click', cerrarModal);
modal.addEventListener('click', e => { if (e.target === modal) cerrarModal(); });

formulario.addEventListener('submit', async e => {
  e.preventDefault();

  const texto = document.getElementById('input-texto').value.trim();
  const autor = document.getElementById('input-autor').value.trim() || autorPorDefecto;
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
// 8. MÓDULO 1 — RECARGAR (icono que gira + refresca el contenido)
// ---------------------------------------------------------------
const btnRecargar = document.getElementById('btn-recargar');
const iconoRecargar = document.getElementById('icono-recargar');
let recargando = false; // evita clics repetidos mientras ya está recargando

function esperar(ms) {
  return new Promise(resolver => setTimeout(resolver, ms));
}

async function recargarContenido() {
  if (recargando) return;
  recargando = true;
  btnRecargar.disabled = true;
  iconoRecargar.classList.add('fa-spin'); // animación de estado: el icono gira
  console.log('Recargar: actualizando contenido...');

  try {
    const inicio = Date.now();
    await cargarFeed(); // vuelve a leer IndexedDB y repinta el feed

    // Con internet, también se vacía la cola de sincronización hacia Firestore
    if (navigator.onLine && 'serviceWorker' in navigator) {
      const registro = await navigator.serviceWorker.ready;
      pedirSincronizacionManual(registro);
    }

    // El giro dura al menos 800 ms para que se note la animación
    await esperar(Math.max(0, 800 - (Date.now() - inicio)));
    console.log('Recargar: contenido actualizado.');
  } catch (error) {
    console.error('Recargar: no se pudo actualizar.', error);
  } finally {
    iconoRecargar.classList.remove('fa-spin');
    btnRecargar.disabled = false;
    recargando = false;
  }
}

btnRecargar.addEventListener('click', recargarContenido);

// ---------------------------------------------------------------
// 9. MÓDULO 2 — BÚSQUEDA REACTIVA (filtra el feed en vivo al escribir)
// ---------------------------------------------------------------
const barraBusqueda = document.getElementById('barra-busqueda');
const inputBusqueda = document.getElementById('input-busqueda');
const resumenBusqueda = document.getElementById('resumen-busqueda');
const navInicio = document.getElementById('nav-inicio');
const navBuscar = document.getElementById('nav-buscar');

// Minúsculas y sin acentos, para que "tecnologia" encuentre "tecnología"
function normalizarTexto(texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

// Devuelve solo las publicaciones cuyo autor o texto contienen el término
function filtrarPublicaciones(lista, termino) {
  const buscado = normalizarTexto(termino);
  if (!buscado) return lista;
  return lista.filter(post =>
    normalizarTexto(post.autor).includes(buscado) ||
    normalizarTexto(post.texto).includes(buscado)
  );
}

// Aplica el filtro actual y pinta el resultado
function aplicarFiltro() {
  const feed = document.getElementById('feed');
  const resultado = filtrarPublicaciones(feedCompleto, terminoBusqueda);

  if (terminoBusqueda.trim() && resultado.length === 0) {
    feed.innerHTML = `
      <div class="text-center text-gray-500 mt-10">
        <i class="fa-regular fa-face-frown text-3xl mb-2"></i>
        <p>Sin resultados para "${escaparHTML(terminoBusqueda)}"</p>
      </div>`;
  } else {
    renderizarFeed(resultado);
  }

  resumenBusqueda.textContent = terminoBusqueda.trim()
    ? `${resultado.length} de ${feedCompleto.length} publicaciones`
    : '';
}

function marcarNavegacion(activo) {
  navInicio.classList.toggle('text-blue-600', activo === 'inicio');
  navBuscar.classList.toggle('text-blue-600', activo === 'buscar');
}

function abrirBusqueda() {
  barraBusqueda.classList.remove('hidden');
  marcarNavegacion('buscar');
  inputBusqueda.focus();
}

function cerrarBusqueda() {
  barraBusqueda.classList.add('hidden');
  inputBusqueda.value = '';
  terminoBusqueda = '';
  marcarNavegacion('inicio');
  aplicarFiltro(); // vuelve a mostrar todo el feed
}

// Evento "input": se dispara con CADA letra, por eso el filtrado es en vivo
inputBusqueda.addEventListener('input', () => {
  terminoBusqueda = inputBusqueda.value;
  aplicarFiltro();
});

inputBusqueda.addEventListener('keydown', e => {
  if (e.key === 'Escape') cerrarBusqueda();
});

document.getElementById('btn-limpiar-busqueda').addEventListener('click', () => {
  inputBusqueda.value = '';
  terminoBusqueda = '';
  aplicarFiltro();
  inputBusqueda.focus();
});

navBuscar.addEventListener('click', () => {
  if (barraBusqueda.classList.contains('hidden')) abrirBusqueda();
  else inputBusqueda.focus();
});
navInicio.addEventListener('click', cerrarBusqueda);

// ---------------------------------------------------------------
// 10. MÓDULO 3 — PERFIL (modal; IndexedDB "perfil" + Firestore "perfiles")
// ---------------------------------------------------------------
const ID_PERFIL = 'usuario_activo'; // id del único registro de perfil
const modalPerfil = document.getElementById('modal-perfil');
const formPerfil = document.getElementById('form-perfil');
const estadoPerfil = document.getElementById('estado-perfil');

function mostrarEstadoPerfil(texto) {
  estadoPerfil.textContent = texto;
}

// Muestra el nombre en la barra inferior y lo usa como autor por defecto al publicar
function aplicarPerfilEnPantalla(perfil) {
  const texto = document.getElementById('nav-perfil-texto');
  if (perfil && perfil.nombre) {
    texto.textContent = perfil.nombre.split(' ')[0];
    autorPorDefecto = perfil.nombre;
  } else {
    texto.textContent = 'Perfil';
  }
}

// Rellena el formulario con lo guardado en IndexedDB
async function abrirModalPerfil() {
  const perfil = await obtenerUnoDeIndexedDB('perfil', ID_PERFIL);
  document.getElementById('perfil-nombre').value = perfil ? perfil.nombre : '';
  document.getElementById('perfil-usuario').value = perfil ? perfil.usuario : '';
  document.getElementById('perfil-correo').value = perfil ? perfil.correo : '';
  document.getElementById('perfil-bio').value = perfil ? perfil.bio : '';
  mostrarEstadoPerfil(perfil
    ? (perfil.sincronizado ? 'Perfil guardado y sincronizado con la nube.' : 'Perfil guardado en este dispositivo.')
    : '');
  modalPerfil.classList.remove('hidden');
  document.getElementById('perfil-nombre').focus();
}

function cerrarModalPerfil() {
  modalPerfil.classList.add('hidden');
}

// Envía el perfil a Cloud Firestore (colección "perfiles", documento "usuario_activo").
// Devuelve true si Firestore lo confirmó. Sin internet no se confirma: queda pendiente.
async function enviarPerfilAFirestore(perfil) {
  if (!dbFirestore || !navigator.onLine) return false;

  const { sincronizado, ...datos } = perfil; // "sincronizado" es solo un dato local
  const envio = dbFirestore.collection('perfiles').doc(perfil.id).set(datos);
  const limite = new Promise((_, rechazar) => setTimeout(() => rechazar(new Error('tiempo agotado')), 8000));

  try {
    await Promise.race([envio, limite]);
    perfil.sincronizado = true;
    await guardarEnIndexedDB('perfil', perfil); // anotamos que ya está en la nube
    console.log('Perfil: sincronizado con Firestore (perfiles/' + perfil.id + ').');
    return true;
  } catch (error) {
    console.warn('Perfil: no se pudo sincronizar con Firestore.', error);
    return false;
  }
}

// Si el perfil quedó pendiente (sin internet), se reintenta al volver la conexión o al abrir la app
async function sincronizarPerfilPendiente() {
  const perfil = await obtenerUnoDeIndexedDB('perfil', ID_PERFIL);
  if (perfil && !perfil.sincronizado) await enviarPerfilAFirestore(perfil);
}

formPerfil.addEventListener('submit', async e => {
  e.preventDefault();

  const perfil = {
    id: ID_PERFIL,
    nombre: document.getElementById('perfil-nombre').value.trim(),
    usuario: document.getElementById('perfil-usuario').value.trim(),
    correo: document.getElementById('perfil-correo').value.trim(),
    bio: document.getElementById('perfil-bio').value.trim(),
    actualizadoEn: Date.now(),
    sincronizado: false
  };
  if (!perfil.nombre) return;

  try {
    await guardarEnIndexedDB('perfil', perfil); // 1) primero local: funciona sin internet
    aplicarPerfilEnPantalla(perfil);
    mostrarEstadoPerfil('Guardado en este dispositivo. Sincronizando con la nube...');

    const enNube = await enviarPerfilAFirestore(perfil); // 2) luego la nube
    mostrarEstadoPerfil(enNube
      ? 'Perfil guardado y sincronizado con la nube.'
      : 'Guardado en este dispositivo. Se enviará a la nube cuando haya conexión.');
  } catch (error) {
    console.error('No se pudo guardar el perfil:', error);
    mostrarEstadoPerfil('No se pudo guardar el perfil.');
  }
});

document.getElementById('nav-perfil').addEventListener('click', abrirModalPerfil);
document.getElementById('btn-cancelar-perfil').addEventListener('click', cerrarModalPerfil);
modalPerfil.addEventListener('click', e => { if (e.target === modalPerfil) cerrarModalPerfil(); });
window.addEventListener('online', sincronizarPerfilPendiente);

// Al abrir la app: recupera el perfil guardado (así se mantiene tras F5)
async function iniciarPerfil() {
  try {
    const perfil = await obtenerUnoDeIndexedDB('perfil', ID_PERFIL);
    aplicarPerfilEnPantalla(perfil);
    if (perfil && !perfil.sincronizado) sincronizarPerfilPendiente();
  } catch (error) {
    console.error('No se pudo leer el perfil:', error);
  }
}

// ---------------------------------------------------------------
// 11. ARRANQUE
// ---------------------------------------------------------------
cargarFeed();
iniciarTiempoReal();
iniciarPerfil();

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