import { initializeApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, signInAnonymously, type Auth, type User } from 'firebase/auth';
import { collection, getFirestore, onSnapshot, orderBy, query, setDoc, doc, type Firestore } from 'firebase/firestore';
import type { Territory } from './types';

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const firebaseReady = Object.values(config).every(Boolean);
let auth: Auth | undefined;
let db: Firestore | undefined;
let connection: Promise<User | null> | undefined;

function connect(): Promise<User | null> {
  if (connection) return connection;
  connection = connectOnce();
  return connection;
}

async function connectOnce(): Promise<User | null> {
  if (!firebaseReady) return null;
  const app = initializeApp(config);
  auth = getAuth(app);
  db = getFirestore(app);
  if (auth.currentUser) return auth.currentUser;
  return new Promise((resolve, reject) => {
    let unsubscribe = () => {};
    unsubscribe = onAuthStateChanged(auth!, async (user) => {
      unsubscribe();
      if (user) resolve(user);
      else {
        try { resolve((await signInAnonymously(auth!)).user); } catch (error) { reject(error); }
      }
    }, reject);
  });
}

export async function startTerritorySync(onTerritories: (territories: Territory[], userId: string) => void, onStatus: (status: string) => void): Promise<() => void> {
  try {
    const user = await connect();
    if (!user || !db) { onStatus('Offline mode · saved on this device'); return () => {}; }
    onStatus('Cloud connected');
    const q = query(collection(db, 'territories'), orderBy('capturedAt', 'desc'));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      onTerritories(snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as Territory), user.uid);
    }, (error) => onStatus(`Cloud sync paused · ${error.message}`));
    return unsubscribe;
  } catch (error) {
    onStatus(`Offline mode · ${error instanceof Error ? error.message : 'Firebase unavailable'}`);
    return () => {};
  }
}

export async function publishTerritory(territory: Territory): Promise<void> {
  const user = await connect();
  if (!user || !db) return;
  await setDoc(doc(db, 'territories', territory.id), {
    ownerId: user.uid,
    areaM2: territory.areaM2,
    path: territory.path,
    capturedAt: territory.capturedAt,
  });
}
