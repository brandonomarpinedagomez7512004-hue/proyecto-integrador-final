// js/firebase-config.js - Credenciales de Firebase + conexión a Firestore

const firebaseConfig = {
  apiKey: "AIzaSyAxmBCE6sxRFhzvJULCb2UUupNSGD2y59k",
  authDomain: "proyecto-integrador-fina-8c3f0.firebaseapp.com",
  projectId: "proyecto-integrador-fina-8c3f0",
  storageBucket: "proyecto-integrador-fina-8c3f0.firebasestorage.app",
  messagingSenderId: "642563141867",
  appId: "1:642563141867:web:713f8c7b6a38b61d718eae"
};

// Variable global que usa app.js (queda en null si Firebase no está configurado todavía)
let dbFirestore = null;

if (typeof firebase !== 'undefined' && !firebaseConfig.apiKey.startsWith('PEGA_AQUI')) {
  firebase.initializeApp(firebaseConfig);
  dbFirestore = firebase.firestore();
  console.log('Firebase: conectado al proyecto', firebaseConfig.projectId);
} else {
  console.warn('Firebase: falta configurar js/firebase-config.js (o el SDK no cargó).');
}