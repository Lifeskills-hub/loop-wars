import { GAME } from './config';
import { distanceMeters, formatArea, polygonAreaM2 } from './geo';
import { GameMap } from './map';
import { loadSave, saveGame } from './storage';
import { GpsTracker } from './tracker';
import type { GameSave, Position, Territory } from './types';
import './style.css';

const root = document.querySelector<HTMLDivElement>('#app')!;
root.innerHTML = `
  <main class="shell">
    <header class="topbar"><a class="brand" href="#" aria-label="Loop Wars home"><span class="brand-mark">◎</span> LOOP<span class="brand-light">WARS</span></a><div class="cloud-pill"><span class="status-dot"></span><span id="cloud-status">Local save ready</span></div><button class="icon-button locate-button" id="locate" aria-label="Find my location" title="Find my location">⌖</button></header>
    <section class="game-layout" aria-label="Territory map and game controls">
      <section class="map-wrap"><div id="map" aria-label="Live territory map"></div><div class="map-chip"><span class="live-dot"></span><span id="gps-label">MAP READY</span></div><div class="map-legend"><i></i> YOUR TERRITORY <i class="legend-route"></i> YOUR ROUTE</div><button class="mobile-start" id="mobile-start">START A LOOP <span>↗</span></button></section>
      <aside class="panel"><div class="eyebrow">CLAIM THE GROUND YOU WALK</div><h1>Every block<br/>is <em>up for grabs.</em></h1><p class="intro">Walk a loop. Close it where you started. Everything inside becomes yours.</p>
        <div class="stats-grid"><div class="stat-card"><span class="stat-label">GROUND CLAIMED</span><strong id="area-stat">0 <small>m²</small></strong></div><div class="stat-card"><span class="stat-label">LOOPS CLOSED</span><strong id="loop-stat">0</strong></div></div>
        <div class="session-card"><div class="session-head"><span class="stat-label">CURRENT WALK</span><span class="recording" id="recording"><i></i> READY</span></div><div class="session-stats"><div><small>DISTANCE</small><strong id="distance-stat">0 m</strong></div><div><small>TRACK POINTS</small><strong id="points-stat">0</strong></div></div><div class="progress-track"><div id="progress" class="progress-fill"></div></div><p id="hint" class="hint">GPS starts automatically. Walk a loop and return near your start to claim it.</p></div>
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
let tooSmallLoop = false;
const gameMap = new GameMap($('map'), (position) => {
  gameMap.setUser(position);
  gameMap.map.setView([position.lat, position.lng], 17);
  if (path.length === 0) showToast('Map centered. Enable GPS to start your loop.');
});
const tracker = new GpsTracker((position, newPath) => {
  path = newPath;
  gameMap.setUser(position);
  gameMap.setRoute(path);
  if (path.length === 1) gameMap.fit(path);
  updateSession();
  tryCapture(position);
}, (status, message) => {
  ui.gps.textContent = status === 'tracking' ? 'GPS ACTIVE' : status.toUpperCase();
  ui.recording.classList.toggle('is-live', status === 'tracking');
  ui.recording.innerHTML = status === 'tracking' ? '<i></i> RECORDING' : '<i></i> READY';
  ui.hint.textContent = tooSmallLoop
    ? `Loop is too small so far. Keep walking to make the captured area at least ${GAME.minAreaM2} m².`
    : message ?? `GPS starts automatically. Return within ${GAME.closeRadiusM} m of your start to capture.`;
  const actionLabel = status === 'tracking' ? 'PAUSE GPS' : status === 'error' || status === 'unsupported' ? 'RETRY GPS' : tracker.path.length ? 'RESUME GPS' : 'START GPS';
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
  const proximity = path.length >= 4 && distance >= GAME.minLoopDistanceM
    ? Math.max(0, 1 - distanceMeters(path[0]!, path.at(-1)!) / GAME.closeRadiusM)
    : 0;
  ui.progress.style.width = `${Math.round(proximity * 100)}%`;
}

function showToast(message: string): void {
  ui.toast.textContent = message;
  ui.toast.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => ui.toast.classList.remove('show'), 3400);
}

function endWalk(clear = false): void {
  tracker.stop();
  if (clear) { path = []; tracker.clearPath(); }
  tooSmallLoop = false;
  updateSession();
  ui.startLabel.textContent = path.length ? 'RESUME GPS' : 'START GPS';
  ui.start.classList.remove('is-stop');
  ui.recording.classList.remove('is-live');
  ui.recording.innerHTML = '<i></i> READY';
  ui.gps.textContent = 'MAP READY';
  ui.mobileStart.textContent = path.length ? 'RESUME GPS ↗' : 'START GPS ↗';
  gameMap.clearRoute();
  if (!clear && path.length > 1) gameMap.setRoute(path);
}

function tryCapture(current: Position): void {
  if (path.length < 4) return;
  const walkedMeters = path.slice(1).reduce((sum, point, index) => sum + distanceMeters(path[index]!, point), 0);
  if (walkedMeters < GAME.minLoopDistanceM) return;
  const start = path[0]!;
  if (distanceMeters(start, current) > GAME.closeRadiusM) { tooSmallLoop = false; return; }
  const closedPath = [...path, { ...start, timestamp: current.timestamp }];
  const areaM2 = polygonAreaM2(closedPath);
  if (!Number.isFinite(areaM2) || areaM2 < GAME.minAreaM2) {
    tooSmallLoop = true;
    ui.hint.textContent = `Loop is too small so far. Keep walking to make the captured area at least ${GAME.minAreaM2} m².`;
    return;
  }
  tooSmallLoop = false;
  if (areaM2 > GAME.maxAreaM2) {
    showToast('That loop is too large to claim in one go.');
    endWalk(true);
    return;
  }
  const pathPoints = closedPath.map((p) => [p.lat, p.lng] as [number, number]);
  const territory: Territory = { id: `${Date.now()}-${crypto.randomUUID()}`, ownerId: 'local', areaM2, path: pathPoints, capturedAt: Date.now() };
  save.territories.push(territory);
  save.totalAreaM2 += areaM2;
  save.loops += 1;
  saveGame(save);
  gameMap.upsertTerritory(territory);
  renderStats();
  ui.save.textContent = 'SAVED ON THIS DEVICE';
  showToast(`Ground captured · ${formatArea(areaM2)} added. GPS is ready for another loop.`);
  tracker.reanchor(current);
  path = [current];
  gameMap.setRoute(path);
  updateSession();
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
  else { path = tracker.path; if (path.length) gameMap.setRoute(path); updateSession(); tracker.start(); }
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
    gameMap.setTerritories(cloudTerritories);
    const owned = cloudTerritories.filter((t) => t.ownerId === userId);
    const known = new Set(save.territories.map((t) => t.id));
    for (const territory of owned) if (!known.has(territory.id)) save.territories.push(territory);
    const localOnly = save.territories.filter((t) => t.ownerId === 'local' && !cloudTerritories.some((cloud) => cloud.id === t.id));
    for (const territory of localOnly) void publishTerritory(territory).catch(() => {});
    if (save.territories.length) { save.totalAreaM2 = save.territories.reduce((sum, t) => sum + t.areaM2, 0); save.loops = save.territories.length; saveGame(save); renderStats(); }
  }, (status) => { ui.cloud.textContent = status; })).catch(() => { ui.cloud.textContent = 'Local save ready'; });
} else {
  ui.cloud.textContent = 'Local mode · Firebase not configured';
}

window.addEventListener('beforeunload', () => tracker.stop());

// The browser prompts for location on first visit. Once allowed, tracking starts
// automatically on every visit without an extra start action.
tracker.start();
