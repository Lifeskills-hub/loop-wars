import { GAME } from './config';
import { distanceMeters, formatArea } from './geo';
import { GameMap } from './map';
import { loadSave, saveGame } from './storage';
import { createSpawnTerritory, createTrailTerritory, findTerritoryExitPoint, isInsideAnyTerritory } from './territory';
import { GpsTracker } from './tracker';
import type { GameSave, Position, Territory } from './types';
import './style.css';

const root = document.querySelector<HTMLDivElement>('#app')!;
root.innerHTML = `
  <main class="shell">
    <header class="topbar"><a class="brand" href="#" aria-label="Loop Wars home"><span class="brand-mark">◎</span> LOOP<span class="brand-light">WARS</span></a><div class="cloud-pill"><span class="status-dot"></span><span id="cloud-status">Local save ready</span></div><button class="icon-button locate-button" id="locate" aria-label="Find my location" title="Find my location">⌖</button></header>
    <section class="game-layout" aria-label="Territory map and game controls">
      <section class="map-wrap"><div id="map" aria-label="Live territory map"></div><div class="map-chip"><span class="live-dot"></span><span id="gps-label">MAP READY</span></div><div class="map-legend"><i></i> YOUR TERRITORY <i class="legend-route"></i> YOUR ROUTE</div><button class="mobile-start" id="mobile-start">START A LOOP <span>↗</span></button></section>
      <aside class="panel"><div class="eyebrow">CLAIM THE GROUND YOU WALK</div><h1>Every block<br/>is <em>up for grabs.</em></h1><p class="intro">Leave your colored land to draw a trail. Return to any of your territory to claim everything inside.</p>
        <div class="stats-grid"><div class="stat-card"><span class="stat-label">GROUND CLAIMED</span><strong id="area-stat">0 <small>m²</small></strong></div><div class="stat-card"><span class="stat-label">LOOPS CLOSED</span><strong id="loop-stat">0</strong></div></div>
        <div class="session-card"><div class="session-head"><span class="stat-label">CURRENT TRAIL</span><span class="recording" id="recording"><i></i> CONNECTING</span></div><div class="session-stats"><div><small>TRAIL DISTANCE</small><strong id="distance-stat">0 m</strong></div><div><small>TRAIL POINTS</small><strong id="points-stat">0</strong></div></div><div class="progress-track"><div id="progress" class="progress-fill"></div></div><p id="hint" class="hint">GPS starts automatically. Leave your territory to open a trail.</p></div>
        <button class="start-button" id="start"><span class="play">▶</span><span id="start-label">CONNECTING GPS…</span><span class="button-arrow">↗</span></button>
        <div class="microcopy"><span class="gps-icon">⌖</span> Allow location access when your browser asks.</div>
        <div class="panel-footer"><button id="reset" class="text-button">Reset my local game</button><span id="save-label">SAVED ON THIS DEVICE</span></div>
      </aside>
    </section>
    <footer class="site-footer"><span>BUILT FOR THE OUTSIDE.</span><span>MAP DATA &copy; OPENSTREETMAP CONTRIBUTORS</span></footer>
    <div id="toast" class="toast" role="status" aria-live="polite"></div>
  </main>`;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = {
  cloud: $('cloud-status'), gps: $('gps-label'), area: $('area-stat'), loops: $('loop-stat'), distance: $('distance-stat'), points: $('points-stat'), progress: $('progress'), hint: $('hint'),
  recording: $('recording'), start: $('start') as HTMLButtonElement, startLabel: $('start-label'), mobileStart: $('mobile-start') as HTMLButtonElement,
  toast: $('toast'), save: $('save-label'),
};

let save: GameSave = loadSave();
let path: Position[] = [];
let toastTimer = 0;
let trailActive = false;
let spawnGrantedThisSession = false;
let lastPosition: Position | undefined;
let mapCenteredOnFix = false;
const gameMap = new GameMap($('map'));
const tracker = new GpsTracker((position) => {
  gameMap.setUser(position);
  if (!mapCenteredOnFix) { gameMap.fit([position]); mapCenteredOnFix = true; }
  if (!spawnGrantedThisSession) {
    if (!isInsideAnyTerritory(position, save.territories)) grantSpawnTerritory(position);
    spawnGrantedThisSession = true;
  }

  if (trailActive) {
    const returnedToLand = isInsideAnyTerritory(position, save.territories);
    const previousTrailPoint = path.at(-1);
    if (!previousTrailPoint || returnedToLand || distanceMeters(previousTrailPoint, position) >= GAME.minPointDistanceM) path.push(position);
    gameMap.setRoute(path);
    updateSession();
    if (returnedToLand) tryCaptureTrail();
  } else if (!isInsideAnyTerritory(position, save.territories)) {
    trailActive = true;
    const boundary = lastPosition && isInsideAnyTerritory(lastPosition, save.territories)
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
}, (status, message) => {
  ui.gps.textContent = status === 'tracking' ? 'GPS ACTIVE' : status.toUpperCase();
  ui.recording.classList.toggle('is-live', status === 'tracking');
  ui.recording.innerHTML = status === 'tracking' ? trailActive ? '<i></i> TRAIL OPEN' : '<i></i> IN YOUR LAND' : '<i></i> PAUSED';
  const waitingForFix = message?.startsWith('GPS accuracy') || message === 'Waiting for a GPS fix…';
  ui.hint.textContent = status === 'tracking'
    ? waitingForFix ? message! : trailActive ? 'Trail open · return to any of your territory to close it and claim the area.' : 'You are safe in your land. Walk outside its border to draw a trail.'
    : message ?? 'GPS starts automatically. Allow location access to play.';
  const actionLabel = status === 'tracking' ? 'PAUSE GPS' : status === 'error' || status === 'unsupported' ? 'RETRY GPS' : path.length ? 'RESUME GPS' : 'START GPS';
  ui.startLabel.textContent = actionLabel;
  ui.start.classList.toggle('is-stop', status === 'tracking');
  ui.mobileStart.textContent = `${actionLabel}${status === 'tracking' ? '' : ' ↗'}`;
});

function renderStats(): void {
  ui.area.textContent = formatArea(save.totalAreaM2);
  ui.loops.textContent = String(save.loops);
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

function endWalk(clear = false): void {
  tracker.stop();
  if (clear) { path = []; trailActive = false; lastPosition = undefined; tracker.clearPath(); }
  updateSession();
  ui.startLabel.textContent = path.length ? 'RESUME GPS' : 'START GPS';
  ui.start.classList.remove('is-stop');
  ui.recording.classList.remove('is-live');
  ui.recording.innerHTML = '<i></i> READY';
  ui.gps.textContent = 'MAP READY';
  ui.mobileStart.textContent = path.length ? 'RESUME GPS ↗' : 'START GPS ↗';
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
  ui.save.textContent = 'SAVED ON THIS DEVICE';
  showToast('Home turf established · walk beyond its edge to open a trail.');
  void publish(territory);
}

function finishTrail(): void {
  path = [];
  trailActive = false;
  gameMap.clearRoute();
  updateSession();
}

function tryCaptureTrail(): void {
  if (path.length < 4) { finishTrail(); showToast('Trail closed too soon. Walk farther outside your land first.'); return; }
  const walkedMeters = path.slice(1).reduce((sum, point, index) => sum + distanceMeters(path[index]!, point), 0);
  const territory = createTrailTerritory(path);
  if (walkedMeters < GAME.minLoopDistanceM || !Number.isFinite(territory.areaM2) || territory.areaM2 < GAME.minAreaM2) {
    finishTrail();
    showToast(`Trail closed without a capture · walk farther and enclose at least ${GAME.minAreaM2} m².`);
    return;
  }
  if (territory.areaM2 > GAME.maxAreaM2) {
    finishTrail();
    showToast('That trail encloses too much land to claim in one go.');
    return;
  }
  save.territories.push(territory);
  save.totalAreaM2 += territory.areaM2;
  save.loops += 1;
  saveGame(save);
  gameMap.upsertTerritory(territory);
  renderStats();
  ui.save.textContent = 'SAVED ON THIS DEVICE';
  showToast(`Ground captured · ${formatArea(territory.areaM2)} added. Leave your land to draw again.`);
  finishTrail();
  void publish(territory);
}

async function publish(territory: Territory): Promise<void> {
  try {
    const { publishTerritory } = await import('./firebase');
    await publishTerritory(territory);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Territory was saved locally.';
    ui.cloud.textContent = `Cloud sync unavailable · ${message}`;
  }
}

ui.start.addEventListener('click', () => {
  if (tracker.status === 'tracking') endWalk();
  else { updateSession(); tracker.start(); }
});
ui.mobileStart.addEventListener('click', () => ui.start.click());
$<HTMLButtonElement>('locate').addEventListener('click', () => gameMap.locate());
$<HTMLButtonElement>('reset').addEventListener('click', () => {
  const confirmed = window.confirm('Reset your locally saved territories and stats?');
  if (!confirmed) return;
  endWalk(true);
  save = { territories: [], totalAreaM2: 0, loops: 0, nickname: 'Wanderer' };
  saveGame(save);
  renderStats();
  showToast('Local game reset.');
  window.location.reload();
});

renderStats();
gameMap.setTerritories(save.territories);
const firebaseEnv = import.meta.env;
if (firebaseEnv.VITE_FIREBASE_PROJECT_ID) {
  void import('./firebase').then(({ startTerritorySync, publishTerritory }) => startTerritorySync((cloudTerritories, userId) => {
    gameMap.setCurrentUser(userId);
    gameMap.setTerritories(cloudTerritories);
    const owned = cloudTerritories.filter((t) => t.ownerId === userId);
    const known = new Set(save.territories.map((t) => t.id));
    for (const territory of owned) if (!known.has(territory.id)) save.territories.push(territory);
    const localOnly = save.territories.filter((t) => t.ownerId === 'local' && !cloudTerritories.some((cloud) => cloud.id === t.id));
    for (const territory of localOnly) void publishTerritory(territory).catch(() => {});
    if (save.territories.length) {
      save.totalAreaM2 = save.territories.reduce((sum, t) => sum + t.areaM2, 0);
      save.loops = save.territories.filter((t) => !t.id.startsWith('spawn-')).length;
      saveGame(save);
      renderStats();
    }
  }, (status) => { ui.cloud.textContent = status; })).catch(() => { ui.cloud.textContent = 'Local save ready'; });
} else {
  ui.cloud.textContent = 'Local mode · Firebase not configured';
}

window.addEventListener('beforeunload', () => tracker.stop());

// The browser prompts for location on first visit. Once allowed, tracking starts
// automatically on every visit without an extra start action.
tracker.start();
