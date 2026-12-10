// js/db.js - Gestión de IndexedDB con idb
// IMPORTANTE: sw.js abre la MISMA base con el MISMO nombre y versión,
// así que si cambias algo aquí, cámbialo también en sw.js.

const DB_NAME = 'devconnect-db';
const DB_VERSION = 3;               // v3: se agrega el almacén "perfil" (Entregable 13); v2 agregó "sync-posts"
const STORE_NAME = 'posts';         // publicaciones (copia local para pintar el feed)
const STORE_COLA = 'sync-posts';    // cola: publicaciones creadas sin conexión que faltan por enviar
const STORE_PERFIL = 'perfil';      // perfil del usuario (registro único con id "usuario_activo")

// "upgrade" se ejecuta solo cuando la base no existe o cambia la versión.
const dbPromise = idb.openDB(DB_NAME, DB_VERSION, {
    upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_NAME)) {
            // keyPath 'id' = el campo único que identifica cada registro
            db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            console.log('IndexedDB: Almacén "posts" creado con éxito.');
        }
        if (!db.objectStoreNames.contains(STORE_COLA)) {
            db.createObjectStore(STORE_COLA, { keyPath: 'id' });
            console.log('IndexedDB: Almacén "sync-posts" creado con éxito.');
        }
        if (!db.objectStoreNames.contains(STORE_PERFIL)) {
            db.createObjectStore(STORE_PERFIL, { keyPath: 'id' });
            console.log('IndexedDB: Almacén "perfil" creado con éxito.');
        }
    },
    // Si otra pestaña tiene abierta una versión vieja, la cerramos para no bloquear la actualización
    blocking(_actual, _nueva, evento) {
        evento.target.close();
    }
});

// Insertar o actualizar un registro (put crea, o actualiza si el id ya existe)
async function guardarEnIndexedDB(tabla, objeto) {
    const db = await dbPromise;
    const tx = db.transaction(tabla, 'readwrite'); // transacción de escritura
    const store = tx.objectStore(tabla);
    await store.put(objeto);
    await tx.done;
    console.log(`IndexedDB: Registro guardado en "${tabla}" ->`, objeto.id);
    return objeto;
}

// Obtener todos los registros de un almacén
async function obtenerDeIndexedDB(tabla) {
    const db = await dbPromise;
    return await db.getAll(tabla);
}

// Borrar un registro por su id
async function borrarDeIndexedDB(tabla, id) {
    const db = await dbPromise;
    const tx = db.transaction(tabla, 'readwrite');
    const store = tx.objectStore(tabla);
    await store.delete(id);
    await tx.done;
}

// Obtener UN registro por su id (devuelve undefined si no existe)
async function obtenerUnoDeIndexedDB(tabla, id) {
    const db = await dbPromise;
    return await db.get(tabla, id);
}