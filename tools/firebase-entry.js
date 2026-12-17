// Only the Firebase pieces the app uses. Bundled into js/vendor/firebase.js
// by `npm run build:firebase`, so the app loads no outside scripts.
export { initializeApp } from 'firebase/app';
export { getAuth, GoogleAuthProvider, OAuthProvider, signInWithPopup, signInWithRedirect, signInWithCredential, getRedirectResult, onAuthStateChanged, signOut, setPersistence, browserLocalPersistence } from 'firebase/auth';
export { initializeFirestore, persistentLocalCache, doc, onSnapshot, runTransaction, serverTimestamp } from 'firebase/firestore';
