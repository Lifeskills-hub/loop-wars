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
import { collection, doc, getFirestore, onSnapshot, query, setDoc, type Firestore } from 'firebase/firestore';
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

async function connect(): Promise<User | null> {
  if (!connection) connection = connectOnce();
  await connection;
  // Google sign-in may replace an anonymous user when that Google credential
  // already belongs to another Firebase UID. Always use the current identity
  // for writes rather than the user object cached when the app first connected.
  return auth?.currentUser ?? null;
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
  displayName?: string;
  trail: [number, number][];
  position: [number, number] | null;
  updatedAt: number;
}

function decodeCoordinates(value: unknown): [number, number][] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((point): [number, number][] => {
    if (Array.isArray(point) && point.length === 2
      && typeof point[0] === 'number' && Number.isFinite(point[0])
      && typeof point[1] === 'number' && Number.isFinite(point[1])) {
      return [[point[0], point[1]]];
    }
    if (point && typeof point === 'object'
      && 'lat' in point && 'lng' in point
      && typeof point.lat === 'number' && Number.isFinite(point.lat)
      && typeof point.lng === 'number' && Number.isFinite(point.lng)) {
      return [[point.lat, point.lng]];
    }
    return [];
  });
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
    // Read the full shared collection. An orderBy would silently exclude older
    // territory documents that predate the capturedAt field.
    const territoryQuery = query(collection(db, 'territories'));
    const stopTerritories = onSnapshot(territoryQuery, (snapshot) => {
      const territories = snapshot.docs.flatMap((item) => {
        const data = item.data();
        if (typeof data.ownerId !== 'string' || !Array.isArray(data.path)) return [];
        const path = decodeCoordinates(data.path);
        if (path.length < 4) return [];
        return [{
          id: item.id,
          ownerId: data.ownerId,
          ownerName: typeof data.ownerName === 'string' ? data.ownerName : undefined,
          areaM2: typeof data.areaM2 === 'number' ? data.areaM2 : 0,
          path,
          capturedAt: typeof data.capturedAt === 'number' ? data.capturedAt : 0,
        } satisfies Territory];
      });
      onTerritories(territories, auth!.currentUser?.uid ?? user.uid);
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
        const trail = decodeCoordinates(data.trail);
        const position = Array.isArray(data.position) && data.position.length === 2
          && typeof data.position[0] === 'number' && typeof data.position[1] === 'number'
          && Number.isFinite(data.position[0]) && Number.isFinite(data.position[1])
          ? data.position as [number, number] : null;
        return [{ id: item.id, displayName: typeof data.displayName === 'string' ? data.displayName : undefined, trail, position, updatedAt: data.updatedAt }];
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
      displayName: (user.displayName || user.email?.split('@')[0] || `Player ${user.uid.slice(0, 6)}`).slice(0, 40),
      // Firestore arrays cannot contain nested arrays. Store each GPS point as a map.
      trail: state.trailActive ? state.activeTrail.map(({ lat, lng }) => ({ lat, lng })) : [],
      trailActive: state.trailActive,
      position: state.position ? [state.position.lat, state.position.lng] : null,
      updatedAt: timestamp,
    }),
  ]);
}

export async function publishTerritory(territory: Territory): Promise<void> {
  const user = await connect();
  if (!user || !db) throw new Error('Firebase player account is not connected');
  await setDoc(doc(db, 'territories', territory.id), {
    ownerId: user.uid,
    ownerName: (user.displayName || user.email?.split('@')[0] || `Player ${user.uid.slice(0, 6)}`).slice(0, 40),
    areaM2: territory.areaM2,
    // Keep local tuple paths, but encode each point as a map for Firestore.
    path: territory.path.map(([lat, lng]) => ({ lat, lng })),
    capturedAt: territory.capturedAt,
  });
}
