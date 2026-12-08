import { GAME } from './config';
import { distanceMeters, formatArea } from './geo';
import { GameMap } from './map';
import { loadSave, saveGame } from './storage';
import { createSpawnTerritory, createTrailTerritories, findTerritoryExitPoint, findTrailSelfIntersection, isInsideAnyTerritory } from './territory';
import { GpsTracker } from './tracker';
import type { GameSave, Position, Territory } from './types';
import './style.css';

const root = document.querySelector<HTMLDivElement>('#app')!;
root.innerHTML = `
  <svg class="map-filter-defs" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><filter id="map-cartoon-filter" color-interpolation-filters="sRGB"><feComponentTransfer><feFuncR type="discrete" tableValues=".08 .22 .4 .58 .76 .94"/><feFuncG type="discrete" tableValues=".08 .22 .4 .58 .76 .94"/><feFuncB type="discrete" tableValues=".08 .22 .4 .58 .76 .94"/></feComponentTransfer></filter></svg>
  <main class="shell">
    <header class="topbar"><a class="brand" href="#" aria-label="Loop Wars home"><span class="brand-mark">◎</span> LOOP<span class="brand-light">WARS</span></a><div class="cloud-pill"><span class="status-dot"></span><span id="cloud-status">Local save ready</span></div><button class="google-button" id="google-login" type="button" disabled>CONNECT GOOGLE</button><button class="icon-button locate-button" id="locate" aria-label="Find my location" title="Find my location">⌖</button></header>
    <section class="game-layout" aria-label="Territory map and game controls">
      <section class="map-wrap"><div id="map" aria-label="Live territory map"></div><div class="map-chip"><span class="live-dot"></span><span id="gps-label">MAP READY</span></div><div class="players-chip" id="players-status">PLAYERS: CONNECTING</div><div class="map-legend" id="map-legend" aria-label="Map legend"></div></section>
      <aside class="panel"><div class="eyebrow">CLAIM THE GROUND YOU WALK</div><h1>Every block<br/>is <em>up for grabs.</em></h1><p class="intro">Leave your colored land to draw a trail. Return to any of your territory to claim everything inside.</p>
        <div class="stats-grid"><div class="stat-card"><span class="stat-label">GROUND CLAIMED</span><strong id="area-stat">0 <small>m²</small></strong></div><div class="stat-card"><span class="stat-label">LOOPS CLOSED</span><strong id="loop-stat">0</strong></div></div>
        <div class="session-card"><div class="session-head"><span class="stat-label">CURRENT TRAIL</span><span class="recording" id="recording"><i></i> CONNECTING</span></div><div class="session-stats"><div><small>TRAIL DISTANCE</small><strong id="distance-stat">0 m</strong></div><div><small>TRAIL POINTS</small><strong id="points-stat">0</strong></div></div><div class="progress-track"><div id="progress" class="progress-fill"></div></div><p id="hint" class="hint">GPS starts automatically. Leave your territory to open a trail.</p></div>
        <div class="microcopy"><span class="gps-icon">⌖</span> GPS starts automatically. Allow location access when asked.</div>
        <div class="panel-footer"><button id="reset" class="text-button">Reset my local game</button><span id="save-label">SAVED ON THIS DEVICE</span></div>
      </aside>
    </section>
    <section class="leaderboard" aria-labelledby="leaderboard-title"><div><div class="eyebrow">LIVE WORLD RANKINGS</div><h2 id="leaderboard-title">Leaderboard</h2></div><ol id="leaderboard-list" aria-live="polite"></ol></section>
    <footer class="site-footer"><span>BUILT FOR THE OUTSIDE.</span><span>MAP DATA &copy; OPENSTREETMAP CONTRIBUTORS</span></footer>
    <div id="toast" class="toast" role="status" aria-live="polite"></div>
  </main>`;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = {
  cloud: $('cloud-status'), gps: $('gps-label'), players: $('players-status'), area: $('area-stat'), loops: $('loop-stat'), distance: $('distance-stat'), points: $('points-stat'), progress: $('progress'), hint: $('hint'),
  recording: $('recording'),
  toast: $('toast'), save: $('save-label'),
};

let save: GameSave = loadSave();
let path: Position[] = save.activeTrail;
let toastTimer = 0;
let trailActive = save.trailActive && path.length > 0;
let spawnGrantedThisSession = false;
let lastPosition: Position | undefined;
let mapCenteredOnFix = false;
let cloudSaveTimer = 0;
const publishingTerritoryIds = new Set<string>();
const gameMap = new GameMap($('map'));
gameMap.setLegend($('map-legend'));
if (trailActive) gameMap.setRoute(path);
const isInOwnedLand = (position: Position): boolean => isInsideAnyTerritory(position, save.territories, Math.min(25, Math.max(8, position.accuracy * 0.75)));
const tracker = new GpsTracker((position) => {
  gameMap.setUser(position);
  if (!mapCenteredOnFix) { gameMap.fit([position]); mapCenteredOnFix = true; }
  if (!spawnGrantedThisSession) {
    if (!trailActive && !isInOwnedLand(position)) grantSpawnTerritory(position);
    spawnGrantedThisSession = true;
  }

  if (trailActive) {
    const returnedToLand = isInOwnedLand(position);
    const previousTrailPoint = path.at(-1);
    if (!previousTrailPoint || returnedToLand || distanceMeters(previousTrailPoint, position) >= GAME.minPointDistanceM) path.push(position);
    gameMap.setRoute(path);
    updateSession();
    if (returnedToLand) tryCaptureTrail();
    else if (previousTrailPoint) {
      const selfLoop = findTrailSelfIntersection(path);
      if (selfLoop) {
        path = selfLoop;
        gameMap.setRoute(path);
        updateSession();
        tryCaptureTrail();
      }
    }
  } else if (!isInOwnedLand(position)) {
    trailActive = true;
    const boundary = lastPosition && isInOwnedLand(lastPosition)
      ? findTerritoryExitPoint(lastPosition, position, save.territories)
      : position;
    path = distanceMeters(boundary, position) > 0.5 ? [boundary, position] : [position];
    gameMap.setRoute(path);
    updateSession();
    showToast('Trail open · return to any of your colored land to capture it.');
  } else {
    path = [];
    gameMap.clearRoute();
    updateSession();
  }
  lastPosition = position;
  persistProgress();
}, (status, message) => {
  ui.gps.textContent = status === 'tracking' ? trailActive ? 'GPS ACTIVE · TRAIL OPEN' : 'GPS ACTIVE · IN TERRITORY' : status.toUpperCase();
  ui.recording.classList.toggle('is-live', status === 'tracking');
  ui.recording.innerHTML = status === 'tracking' ? trailActive ? '<i></i> TRAIL OPEN' : '<i></i> IN YOUR LAND' : '<i></i> PAUSED';
  const waitingForFix = message?.startsWith('GPS accuracy') || message === 'Waiting for a GPS fix…';
  ui.hint.textContent = status === 'tracking'
    ? waitingForFix ? message! : trailActive ? 'Trail open · return to any of your territory to close it and claim the area.' : 'You are safe in your land. Walk outside its border to draw a trail.'
    : message ?? 'GPS starts automatically. Allow location access to play.';
});

function renderStats(): void {
  ui.area.textContent = formatArea(save.totalAreaM2);
  ui.loops.textContent = String(save.loops);
}

function renderLeaderboard(territories: Territory[]): void {
  const totals = new Map<string, { name: string; area: number }>();
  for (const territory of territories) {
    const id = territory.ownerId;
    const name = territory.ownerName || (id === 'local' ? 'You' : `Player ${id.slice(0, 6)}`);
    const entry = totals.get(id) ?? { name, area: 0 };
    entry.area += territory.areaM2;
    totals.set(id, entry);
  }
  if (!totals.size) totals.set('local', { name: 'You', area: 0 });
  const list = $('leaderboard-list');
  list.replaceChildren();
  [...totals.entries()].sort((a, b) => b[1].area - a[1].area || a[1].name.localeCompare(b[1].name)).slice(0, 10).forEach(([id, player], index) => {
    const row = document.createElement('li');
    row.className = 'leaderboard-row';
    const rank = document.createElement('span');
    rank.className = 'leaderboard-rank';
    rank.textContent = String(index + 1).padStart(2, '0');
    const swatch = document.createElement('i');
    swatch.className = 'leaderboard-swatch';
    swatch.style.backgroundColor = id === 'local' ? '#bafa65' : `hsl(${playerHue(id)} 72% 54%)`;
    const name = document.createElement('span');
    name.className = 'leaderboard-name';
    name.textContent = player.name;
    const area = document.createElement('strong');
    area.textContent = formatArea(player.area);
    row.append(rank, swatch, name, area);
    list.append(row);
  });
}

function playerHue(playerId: string): number {
  let hash = 2166136261;
  for (let i = 0; i < playerId.length; i += 1) hash = Math.imul(hash ^ playerId.charCodeAt(i), 16777619);
  return (hash >>> 0) % 360;
}

function renderGoogleAccount(user: {
  isAnonymous: boolean;
  providerData: Array<{ providerId: string; photoURL: string | null; displayName: string | null; email: string | null }>;
  photoURL: string | null;
  displayName: string | null;
  email: string | null;
}): void {
  const login = $<HTMLButtonElement>('google-login');
  login.disabled = false;
  const googleIdentity = user.providerData.find((provider) => provider.providerId === 'google.com');
  const googleConnected = Boolean(googleIdentity) || (!user.isAnonymous && Boolean(user.email));
  login.replaceChildren();
  if (!googleConnected) {
    login.textContent = 'CONNECT GOOGLE';
  } else {
    const photoURL = user.photoURL || googleIdentity?.photoURL;
    if (photoURL) {
      const avatar = document.createElement('img');
      avatar.className = 'account-avatar';
      avatar.src = photoURL;
      avatar.alt = '';
      login.append(avatar);
    }
    const accountName = document.createElement('span');
    accountName.className = 'account-name';
    accountName.textContent = user.displayName || googleIdentity?.displayName || user.email || googleIdentity?.email || 'GOOGLE ACCOUNT';
    login.append(accountName);
  }
  login.title = googleConnected
    ? user.email || googleIdentity?.email || user.displayName || 'Google account connected'
    : 'Guest account · connect Google to back up your game';
  login.classList.toggle('is-connected', googleConnected);
}

function updateSession(): void {
  const distance = path.slice(1).reduce((sum, p, index) => sum + distanceMeters(path[index]!, p), 0);
  ui.distance.textContent = distance >= 1000 ? `${(distance / 1000).toFixed(2)} km` : `${Math.round(distance)} m`;
  ui.points.textContent = String(path.length);
  ui.progress.style.width = `${Math.min(100, Math.round((distance / GAME.minLoopDistanceM) * 100))}%`;
}

function showToast(message: string): void {
  ui.toast.textContent = message;
  ui.toast.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => ui.toast.classList.remove('show'), 3400);
}

function persistProgress(syncCloud = false): void {
  save.activeTrail = trailActive ? path : [];
  save.trailActive = trailActive && path.length > 0;
  saveGame(save);
  window.clearTimeout(cloudSaveTimer);
  cloudSaveTimer = window.setTimeout(() => {
    void import('./firebase').then(({ savePlayerState }) => savePlayerState({ activeTrail: save.activeTrail, trailActive: save.trailActive, position: lastPosition }))
      .catch(() => { /* Local save remains available when cloud sync is offline. */ });
  }, syncCloud ? 0 : 4000);
}

function endWalk(clear = false): void {
  tracker.stop();
  if (clear) { path = []; trailActive = false; lastPosition = undefined; tracker.clearPath(); }
  updateSession();
  ui.recording.classList.remove('is-live');
  ui.recording.innerHTML = '<i></i> READY';
  ui.gps.textContent = 'MAP READY';
  if (!trailActive || clear) gameMap.clearRoute();
  else gameMap.setRoute(path);
}

function grantSpawnTerritory(position: Position): void {
  const territory = createSpawnTerritory(position);
  save.territories.push(territory);
  save.totalAreaM2 += territory.areaM2;
  saveGame(save);
  gameMap.upsertTerritory(territory);
  renderStats();
  renderLeaderboard(save.territories);
  ui.save.textContent = 'SAVED ON THIS DEVICE';
  showToast('Home turf established · walk beyond its edge to open a trail.');
  void publish(territory);
}

function finishTrail(): void {
  path = [];
  trailActive = false;
  gameMap.clearRoute();
  updateSession();
  persistProgress(true);
}

function tryCaptureTrail(): void {
  if (path.length < 4) { finishTrail(); showToast('Trail closed too soon. Walk farther outside your land first.'); return; }
  const territories = createTrailTerritories(path);
  const capturedArea = territories.reduce((sum, territory) => sum + territory.areaM2, 0);
  if (!Number.isFinite(capturedArea) || capturedArea < GAME.minAreaM2) {
    finishTrail();
    showToast(`Trail closed without a capture · walk farther and enclose at least ${GAME.minAreaM2} m².`);
    return;
  }
  if (capturedArea > GAME.maxAreaM2) {
    finishTrail();
    showToast('That trail encloses too much land to claim in one go.');
    return;
  }
  save.territories.push(...territories);
  save.totalAreaM2 += capturedArea;
  save.loops += 1;
  saveGame(save);
  territories.forEach((territory) => gameMap.upsertTerritory(territory));
  renderStats();
  renderLeaderboard(save.territories);
  ui.save.textContent = 'SAVED ON THIS DEVICE';
  showToast(`Ground captured · ${formatArea(capturedArea)} added. Leave your land to draw again.`);
  finishTrail();
  territories.forEach((territory) => void publish(territory));
}

async function publish(territory: Territory): Promise<void> {
  if (publishingTerritoryIds.has(territory.id)) return;
  publishingTerritoryIds.add(territory.id);
  try {
    const { publishTerritory } = await import('./firebase');
    await publishTerritory(territory);
    ui.cloud.textContent = 'Cloud connected · territory saved';
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Territory was saved locally.';
    ui.cloud.textContent = `Cloud sync unavailable · ${message}`;
    showToast(`Territory is only on this device · ${message}`);
  } finally {
    publishingTerritoryIds.delete(territory.id);
  }
}

$<HTMLButtonElement>('google-login').addEventListener('click', () => {
  void import('./firebase').then(({ signInWithGoogle }) => signInWithGoogle()).then((user) => renderGoogleAccount(user)).catch((error) => {
    const message = error instanceof Error ? error.message : 'Google sign-in could not start.';
    const code = (error as { code?: string }).code;
    const friendlyMessage = code === 'auth/popup-blocked'
      ? 'Your browser blocked the Google sign-in window. Allow popups for this site and try again.'
      : code === 'auth/operation-not-allowed'
        ? 'Google sign-in is not enabled in Firebase Authentication.'
        : message;
    showToast(friendlyMessage);
  });
});
$<HTMLButtonElement>('locate').addEventListener('click', () => gameMap.locate());
$<HTMLButtonElement>('reset').addEventListener('click', () => {
  const confirmed = window.confirm('Reset your locally saved territories and stats?');
  if (!confirmed) return;
  endWalk(true);
  save = { territories: [], totalAreaM2: 0, loops: 0, nickname: 'Wanderer', activeTrail: [], trailActive: false };
  saveGame(save);
  renderStats();
  renderLeaderboard(save.territories);
  showToast('Local game reset.');
  window.location.reload();
});

renderStats();
renderLeaderboard(save.territories);
gameMap.setTerritories(save.territories);
const firebaseEnv = import.meta.env;
if (firebaseEnv.VITE_FIREBASE_PROJECT_ID) {
  let territoriesReady = false;
  let playerStateReady = false;
  let gpsStarted = false;
  let ownershipMigrationRunning = false;
  const startGpsAfterRestore = (): void => {
    if (gpsStarted || !territoriesReady || !playerStateReady) return;
    gpsStarted = true;
    window.clearTimeout(gpsRestoreTimeout);
    tracker.start();
  };
  const gpsRestoreTimeout = window.setTimeout(() => {
    if (gpsStarted) return;
    gpsStarted = true;
    tracker.start();
  }, 5000);
  void import('./firebase').then(({ startTerritorySync, getPendingGoogleLinkUid, clearPendingGoogleLinkUid }) => startTerritorySync((cloudTerritories, userId) => {
    renderLeaderboard(cloudTerritories);
    gameMap.setCurrentUser(userId);
    gameMap.setTerritories(cloudTerritories);
    const owned = cloudTerritories.filter((t) => t.ownerId === userId);
    const known = new Set(save.territories.map((t) => t.id));
    for (const territory of owned) {
      if (!known.has(territory.id)) { save.territories.push(territory); known.add(territory.id); }
      if (!territory.ownerName) void publish(territory);
    }
    for (const territory of save.territories.filter((item) => item.ownerId === 'local' || item.ownerId === userId)) {
      const cloudCopy = cloudTerritories.find((item) => item.id === territory.id);
      if (!cloudCopy) void publish(territory);
      else if (territory.ownerId === 'local' && cloudCopy.ownerId !== userId) {
        const migratedId = `${territory.id}-migrated-${userId}`;
        if (!known.has(migratedId)) {
          const migrated = { ...territory, id: migratedId };
          save.territories.push(migrated);
          gameMap.upsertTerritory(migrated);
          void publish(migrated);
          known.add(migratedId);
        }
      }
    }
    const previousUid = getPendingGoogleLinkUid();
    if (previousUid === userId) clearPendingGoogleLinkUid();
    if (previousUid && previousUid !== userId && !ownershipMigrationRunning) {
      const migratedTerritories = cloudTerritories
        .filter((territory) => territory.ownerId === previousUid)
        .map((territory) => ({ ...territory, id: `${territory.id}-migrated-${userId}`, ownerId: userId }));
      const existingIds = new Set(cloudTerritories.map((territory) => territory.id));
      const pendingCopies = migratedTerritories.filter((territory) => !existingIds.has(territory.id));
      if (pendingCopies.length) {
        ownershipMigrationRunning = true;
        pendingCopies.forEach((territory) => {
          save.territories.push(territory);
          gameMap.upsertTerritory(territory);
        });
        save.totalAreaM2 = save.territories.reduce((sum, territory) => sum + territory.areaM2, 0);
        save.loops = save.territories.filter((territory) => !territory.id.startsWith('spawn-')).length;
        saveGame(save);
        renderStats();
        void Promise.all(pendingCopies.map((territory) => import('./firebase').then(({ publishTerritory }) => publishTerritory(territory))))
          .then(() => clearPendingGoogleLinkUid())
          .catch((error) => { ui.cloud.textContent = `Territory transfer paused · ${error instanceof Error ? error.message : 'retry after sign-in'}`; })
          .finally(() => { ownershipMigrationRunning = false; });
      } else {
        clearPendingGoogleLinkUid();
      }
    }
    if (save.territories.length) {
      save.totalAreaM2 = save.territories.reduce((sum, t) => sum + t.areaM2, 0);
      save.loops = save.territories.filter((t) => !t.id.startsWith('spawn-')).length;
      saveGame(save);
      renderStats();
      renderLeaderboard(save.territories);
    }
    territoriesReady = true;
    startGpsAfterRestore();
  }, (status) => { ui.cloud.textContent = status; }, (user) => {
    gameMap.setCurrentUser(user.uid, user.displayName || user.email?.split('@')[0]);
    renderGoogleAccount(user);
  }, (cloudState) => {
    if (cloudState && !(save.trailActive && save.activeTrail.length >= cloudState.activeTrail.length)) {
      path = cloudState.activeTrail;
      trailActive = cloudState.trailActive && path.length > 0;
      save.activeTrail = path;
      save.trailActive = trailActive;
      saveGame(save);
      if (trailActive) gameMap.setRoute(path);
      updateSession();
    }
    if (save.trailActive && (!cloudState || save.activeTrail.length > cloudState.activeTrail.length)) persistProgress(true);
    playerStateReady = true;
    startGpsAfterRestore();
  }, (players, userId) => {
    const onlinePlayers = gameMap.setLivePlayers(players, userId);
    ui.players.textContent = onlinePlayers === 0
      ? 'NO OTHER PLAYERS ONLINE'
      : `${onlinePlayers} OTHER PLAYER${onlinePlayers === 1 ? '' : 'S'} ONLINE`;
  })).then(() => { /* Firestore snapshots bootstrap GPS before tracking begins. */ })
    .catch(() => { ui.cloud.textContent = 'Local save ready'; tracker.start(); });
} else {
  ui.cloud.textContent = 'Local mode · Firebase not configured';
  $<HTMLButtonElement>('google-login').textContent = 'CLOUD NOT CONFIGURED';
  tracker.start();
}

window.addEventListener('beforeunload', () => tracker.stop());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') persistProgress(true); });

// With Firebase enabled, GPS waits briefly for cloud territories and active trail restoration.
