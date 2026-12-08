import { getApp, getApps, initializeApp, type FirebaseError } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  linkWithPopup,
  onIdTokenChanged,
  onAuthStateChanged,
  setPersistence,
  signInAnonymously,
  signInWithCredential,
  signInWithPopup,
  type Auth,
  type User,
} from 'firebase/auth';
import { collection, doc, getFirestore, onSnapshot, orderBy, query, setDoc, type Firestore } from 'firebase/firestore';
import type { Position, Territory } from './types';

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
const pendingAnonymousUidKey = 'loop-wars-pending-google-link-uid';

export function getPendingGoogleLinkUid(): string | null {
  return localStorage.getItem(pendingAnonymousUidKey);
}

export function clearPendingGoogleLinkUid(): void {
  localStorage.removeItem(pendingAnonymousUidKey);
}

function connect(): Promise<User | null> {
  if (connection) return connection;
  connection = connectOnce();
  return connection;
}

async function connectOnce(): Promise<User | null> {
  if (!firebaseReady) return null;
  const app = getApps().length ? getApp() : initializeApp(config);
  auth = getAuth(app);
  db = getFirestore(app);
  await setPersistence(auth, browserLocalPersistence);
  // Resolves the Google account-link redirect after returning to the game.
  let redirectUser: User | null = null;
  try {
    redirectUser = (await getRedirectResult(auth))?.user ?? null;
  } catch (error) {
    const code = (error as { code?: string }).code;
    const credential = GoogleAuthProvider.credentialFromError(error as FirebaseError);
    if (credential && (code === 'auth/credential-already-in-use' || code === 'auth/email-already-in-use')) {
      // If this Google identity already exists, sign into it; local game state is merged by the sync layer.
      redirectUser = (await signInWithCredential(auth, credential)).user;
    } else {
      throw error;
    }
  }
  if (redirectUser) return redirectUser;
  if (auth.currentUser) return auth.currentUser;
  return new Promise((resolve, reject) => {
    let unsubscribe = () => {};
    unsubscribe = onAuthStateChanged(auth!, async (user) => {
      unsubscribe();
      if (user) resolve(user);
      else {
        try { resolve((await signInAnonymously(auth!)).user); }
        catch (error) { reject(error); }
      }
    }, reject);
  });
}

export function accountLabel(user: User): string {
  return user.isAnonymous ? 'Guest · not backed up to Google' : user.displayName || user.email || 'Google account connected';
}

export async function signInWithGoogle(): Promise<User> {
  if (!auth?.currentUser) throw new Error('Game account is still connecting. Try again in a moment.');
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  if (auth.currentUser.isAnonymous) {
    const anonymousUid = auth.currentUser.uid;
    localStorage.setItem(pendingAnonymousUidKey, anonymousUid);
    try {
      // Popup linking avoids third-party storage restrictions and keeps this player's UID and territory ownership.
      const result = await linkWithPopup(auth.currentUser, provider);
      clearPendingGoogleLinkUid();
      return result.user;
    } catch (error) {
      const code = (error as { code?: string }).code;
      const credential = GoogleAuthProvider.credentialFromError(error as FirebaseError);
      if (credential && (code === 'auth/credential-already-in-use' || code === 'auth/email-already-in-use')) {
        // Keep the old UID so the game can copy its owned territories to the existing Google account.
        return (await signInWithCredential(auth, credential)).user;
      }
      throw error;
    }
  }
  return (await signInWithPopup(auth, provider)).user;
}

export interface CloudPlayerState {
  activeTrail: Position[];
  trailActive: boolean;
  position?: Position;
}

export interface LivePlayerTrail {
  id: string;
  trail: [number, number][];
  position: [number, number] | null;
  updatedAt: number;
}

export async function startTerritorySync(
  onTerritories: (territories: Territory[], userId: string) => void,
  onStatus: (status: string) => void,
  onAccount: (user: User) => void,
  onPlayerState: (state: CloudPlayerState | null) => void,
  onLivePlayers: (players: LivePlayerTrail[], currentUserId: string) => void,
): Promise<() => void> {
  try {
    const user = await connect();
    if (!user || !db || !auth) { onStatus('Offline mode · saved on this device'); return () => {}; }
    onAccount(user);
    onStatus('Cloud connected');
    const territoryQuery = query(collection(db, 'territories'), orderBy('capturedAt', 'desc'));
    const stopTerritories = onSnapshot(territoryQuery, (snapshot) => {
      onTerritories(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as Territory), auth!.currentUser?.uid ?? user.uid);
    }, (error) => onStatus(`Cloud sync paused · ${error.message}`));
    const stopPlayer = onSnapshot(doc(db, 'players', user.uid), (snapshot) => {
      const data = snapshot.data();
      onPlayerState(data && Array.isArray(data.activeTrail)
        ? { activeTrail: data.activeTrail as Position[], trailActive: data.trailActive === true }
        : null);
    }, (error) => onStatus(`Cloud save paused · ${error.message}`));
    const livePlayerQuery = query(collection(db, 'livePlayers'));
    const stopLivePlayers = onSnapshot(livePlayerQuery, (snapshot) => {
      const players = snapshot.docs.flatMap((item) => {
        const data = item.data();
        if (!Array.isArray(data.trail) || typeof data.updatedAt !== 'number') return [];
        const trail = data.trail.filter((point): point is [number, number] => Array.isArray(point)
          && point.length === 2 && typeof point[0] === 'number' && typeof point[1] === 'number'
          && Number.isFinite(point[0]) && Number.isFinite(point[1]));
        const position = Array.isArray(data.position) && data.position.length === 2
          && typeof data.position[0] === 'number' && typeof data.position[1] === 'number'
          && Number.isFinite(data.position[0]) && Number.isFinite(data.position[1])
          ? data.position as [number, number] : null;
        return [{ id: item.id, trail, position, updatedAt: data.updatedAt }];
      });
      onLivePlayers(players, auth!.currentUser?.uid ?? user.uid);
    }, (error) => onStatus(`Live player sync paused · ${error.message}`));
    const stopAuth = onIdTokenChanged(auth, (currentUser) => { if (currentUser) onAccount(currentUser); });
    return () => { stopTerritories(); stopPlayer(); stopLivePlayers(); stopAuth(); };
  } catch (error) {
    onStatus(`Offline mode · ${error instanceof Error ? error.message : 'Firebase unavailable'}`);
    return () => {};
  }
}

export async function savePlayerState(state: CloudPlayerState): Promise<void> {
  const user = await connect();
  if (!user || !db) return;
  const timestamp = Date.now();
  await Promise.all([
    setDoc(doc(db, 'players', user.uid), {
      activeTrail: state.activeTrail,
      trailActive: state.trailActive,
      updatedAt: timestamp,
    }),
    setDoc(doc(db, 'livePlayers', user.uid), {
      trail: state.trailActive ? state.activeTrail.map(({ lat, lng }) => [lat, lng]) : [],
      trailActive: state.trailActive,
      position: state.position ? [state.position.lat, state.position.lng] : null,
      updatedAt: timestamp,
    }),
  ]);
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
