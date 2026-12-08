import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { GAME } from './config';
import type { Position, Territory } from './types';
import type { LivePlayerTrail } from './firebase';

const PLAYER_PALETTE = [
  '#F94144', '#277DA1', '#F8961E', '#43AA8B', '#9B5DE5', '#F15BB5',
  '#577590', '#90BE6D', '#F9C74F', '#00A6D6', '#B5179E', '#8D5524',
];

function ringContains(lat: number, lng: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [latI, lngI] = ring[i]!;
    const [latJ, lngJ] = ring[j]!;
    const crosses = (latI > lat) !== (latJ > lat)
      && lng < ((lngJ - lngI) * (lat - latI)) / (latJ - latI || Number.EPSILON) + lngI;
    if (crosses) inside = !inside;
  }
  return inside;
}

export class GameMap {
  readonly map: L.Map;
  private userMarker?: L.CircleMarker;
  private accuracyCircle?: L.Circle;
  private routeGlow?: L.Polyline;
  private route?: L.Polyline;
  private routeHead?: L.CircleMarker;
  private playerColor = '#bafa65';
  private territoryLayer = L.layerGroup();
  private liveTrailLayer = L.layerGroup();
  private remoteTrailPane = 'remoteTrailPane';
  private remotePlayerPane = 'remotePlayerPane';
  private territoryById = new Map<string, Territory>();
  private livePlayers = new Map<string, LivePlayerTrail>();
  private playerNames = new Map<string, string>();
  private legendElement?: HTMLElement;
  private currentUserId?: string;
  private liveTrailRefresh = window.setInterval(() => this.renderLiveTrails(), 15000);

  constructor(element: HTMLElement) {
    this.map = L.map(element, { zoomControl: false, preferCanvas: true }).setView(GAME.defaultCenter, GAME.defaultZoom);
    L.control.zoom({ position: 'bottomright' }).addTo(this.map);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(this.map);
    // A second account tested at the same physical location can share the exact
    // same coordinates as the local marker. Keep remote markers above it so they
    // remain visible instead of being hidden by Leaflet's default marker pane.
    this.map.createPane(this.remoteTrailPane).style.zIndex = '620';
    this.map.createPane(this.remotePlayerPane).style.zIndex = '650';
    this.territoryLayer.addTo(this.map);
    this.liveTrailLayer.addTo(this.map);
  }

  locate(): void {
    this.map.locate({ setView: true, maxZoom: 17, enableHighAccuracy: true });
  }

  setLegend(element: HTMLElement): void {
    this.legendElement = element;
    this.renderLegend();
  }

  setUser(position: Position): void {
    const point: L.LatLngExpression = [position.lat, position.lng];
    if (!this.userMarker) this.userMarker = L.circleMarker(point, { radius: 7, color: '#f4fff7', weight: 3, fillColor: this.playerColor, fillOpacity: 1 }).addTo(this.map);
    else this.userMarker.setLatLng(point);
    this.userMarker.setStyle({ fillColor: this.playerColor });
    if (!this.accuracyCircle) this.accuracyCircle = L.circle(point, { radius: position.accuracy, color: this.playerColor, weight: 1, fillOpacity: 0.07, interactive: false }).addTo(this.map);
    else this.accuracyCircle.setLatLng(point).setRadius(position.accuracy);
    this.accuracyCircle.setStyle({ color: this.playerColor });
  }

  setRoute(points: Position[]): void {
    const latlngs = points.map((p) => [p.lat, p.lng] as L.LatLngTuple);
    if (!this.routeGlow) this.routeGlow = L.polyline(latlngs, { color: '#101b16', weight: 12, opacity: 0.92, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(this.map);
    else this.routeGlow.setLatLngs(latlngs);
    if (!this.route) this.route = L.polyline(latlngs, { color: this.playerColor, weight: 6, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(this.map);
    else this.route.setLatLngs(latlngs);
    this.route.setStyle({ color: this.playerColor });
    const head = latlngs.at(-1);
    if (head) {
      if (!this.routeHead) this.routeHead = L.circleMarker(head, { radius: 5, color: '#102017', weight: 2, fillColor: this.playerColor, fillOpacity: 1, interactive: false }).addTo(this.map);
      else this.routeHead.setLatLng(head);
      this.routeHead.setStyle({ opacity: 1, fillOpacity: 1 });
    }
  }

  clearRoute(): void {
    this.routeGlow?.setLatLngs([]);
    this.route?.setLatLngs([]);
    this.routeHead?.setLatLng(this.map.getCenter());
    this.routeHead?.setStyle({ opacity: 0, fillOpacity: 0 });
  }

  upsertTerritory(territory: Territory): void {
    this.territoryById.set(territory.id, territory);
    this.renderTerritories();
    this.renderLegend();
  }

  setTerritories(territories: Territory[]): void {
    for (const territory of territories) this.territoryById.set(territory.id, territory);
    this.renderTerritories();
    this.renderLegend();
  }

  setCurrentUser(userId: string, displayName?: string): void {
    this.currentUserId = userId;
    if (displayName) this.playerNames.set(userId, displayName);
    this.playerColor = this.colorForPlayer(userId);
    this.syncPlayerAccent();
    this.renderTerritories();
    this.renderLegend();
  }

  setLivePlayers(players: LivePlayerTrail[], currentUserId: string): number {
    this.currentUserId = currentUserId;
    this.livePlayers = new Map(players.filter((player) => player.id !== currentUserId).map((player) => [player.id, player]));
    for (const player of players) if (player.displayName) this.playerNames.set(player.id, player.displayName);
    this.playerColor = this.colorForPlayer(currentUserId);
    this.syncPlayerAccent();
    this.renderTerritories();
    this.renderLiveTrails();
    this.renderLegend();
    return players.filter((player) => player.id !== currentUserId
      && player.position && Date.now() - player.updatedAt <= 120000).length;
  }

  private renderLiveTrails(): void {
    this.liveTrailLayer.clearLayers();
    const now = Date.now();
    for (const player of this.livePlayers.values()) {
      if (now - player.updatedAt > 120000) continue;
      const color = this.colorForPlayer(player.id);
      const playerLabel = this.playerNames.get(player.id) || `Player ${player.id.slice(0, 6)}`;
      if (player.trail.length >= 2) {
        const points = player.trail.map(([lat, lng]) => [lat, lng] as L.LatLngTuple);
        L.polyline(points, { pane: this.remoteTrailPane, color: '#101b16', weight: 10, opacity: 0.9, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(this.liveTrailLayer);
        L.polyline(points, { pane: this.remoteTrailPane, color, weight: 5, opacity: 0.95, lineCap: 'round', lineJoin: 'round', interactive: false })
          .bindTooltip(`${playerLabel} · LIVE TRAIL`).addTo(this.liveTrailLayer);
      }
      if (player.position) L.circleMarker(player.position, {
        pane: this.remotePlayerPane,
        radius: 10,
        color: '#f4fff7',
        weight: 3,
        fillColor: color,
        fillOpacity: 1,
      }).bindTooltip(`${playerLabel} · LIVE`, { direction: 'top', offset: [0, -7] }).addTo(this.liveTrailLayer);
    }
  }

  private renderTerritories(): void {
    this.territoryLayer.clearLayers();
    // Captures layer in time order: the newest owner's fill draws on top, so
    // a player can visually take over land without deleting the old record.
    const territories = [...this.territoryById.values()].sort((a, b) => a.capturedAt - b.capturedAt || a.id.localeCompare(b.id));
    for (const [index, territory] of territories.entries()) {
      if (territory.path.length < 4) continue;
      const isMine = territory.ownerId === 'local' || territory.ownerId === this.currentUserId;
      const ownerId = territory.ownerId === 'local' ? this.currentUserId ?? 'local' : territory.ownerId;
      const color = this.colorForPlayer(ownerId);
      const points = territory.path.map(([lat, lng]) => [lat, lng] as L.LatLngTuple);
      const polygon = L.polygon(points, {
        color, weight: isMine ? 3 : 4, fillColor: color, fillOpacity: 1,
      }).bindTooltip(`${Math.round(territory.areaM2).toLocaleString()} m² · ${isMine ? 'You' : 'Territory'}`).addTo(this.territoryLayer);

      // Render an always-visible owner tag near the center of every captured loop.
      // Use a text node so names from Google/Firebase are rendered as text, not HTML.
      const ownerName = territory.ownerName || this.playerNames.get(ownerId) || `Player ${ownerId.slice(0, 6)}`;
      const labelCenter = polygon.getBounds().getCenter();
      const coveredByNewerCapture = territories.slice(index + 1).some((newer) =>
        newer.path.length >= 4 && ringContains(labelCenter.lat, labelCenter.lng, newer.path));
      if (coveredByNewerCapture) continue;
      const tag = document.createElement('span');
      tag.className = 'territory-owner-tag';
      tag.style.setProperty('--owner-color', color);
      tag.textContent = ownerName;
      const label = L.marker(labelCenter, {
        icon: L.divIcon({ className: 'territory-owner-icon', html: tag, iconSize: [1, 1], iconAnchor: [0, 0] }),
        keyboard: false,
        interactive: false,
      });
      label.addTo(this.territoryLayer);
    }
  }

  private colorForPlayer(playerId: string): string {
    const owners = new Set<string>([...this.territoryById.values()].map((territory) =>
      territory.ownerId === 'local' ? this.currentUserId || 'local' : territory.ownerId));
    if (this.currentUserId) owners.add(this.currentUserId);
    for (const player of this.livePlayers.values()) owners.add(player.id);
    const sortedOwners = [...owners].sort();
    const index = Math.max(0, sortedOwners.indexOf(playerId));
    if (sortedOwners.length <= PLAYER_PALETTE.length) return PLAYER_PALETTE[index % PLAYER_PALETTE.length]!;
    return `hsl(${Math.round(index * 360 / sortedOwners.length)} 78% 48%)`;
  }

  private syncPlayerAccent(): void {
    this.route?.setStyle({ color: this.playerColor });
    this.routeHead?.setStyle({ fillColor: this.playerColor });
    this.userMarker?.setStyle({ fillColor: this.playerColor });
    this.accuracyCircle?.setStyle({ color: this.playerColor });
    const gpsDot = this.map.getContainer().parentElement?.querySelector<HTMLElement>('.map-chip .live-dot');
    if (gpsDot) {
      gpsDot.style.backgroundColor = this.playerColor;
      gpsDot.style.boxShadow = `0 0 10px ${this.playerColor}88`;
    }
  }

  private renderLegend(): void {
    if (!this.legendElement) return;
    this.legendElement.replaceChildren();
    this.legendElement.setAttribute('aria-label', 'Map legend: squares show land and lines show trails; each player has their own color.');

    const landKey = document.createElement('span');
    landKey.className = 'legend-key';
    const landShape = document.createElement('i');
    landShape.className = 'legend-land';
    landKey.append(landShape, document.createTextNode('LAND'));
    this.legendElement.append(landKey);

    const trailKey = document.createElement('span');
    trailKey.className = 'legend-key';
    const trailShape = document.createElement('i');
    trailShape.className = 'legend-route';
    trailKey.append(trailShape, document.createTextNode('TRAIL'));
    this.legendElement.append(trailKey);

    const owners = new Set<string>();
    for (const territory of this.territoryById.values()) {
      owners.add(territory.ownerId === 'local' ? this.currentUserId || 'local' : territory.ownerId);
    }
    if (this.currentUserId) owners.add(this.currentUserId);
    for (const player of this.livePlayers.values()) owners.add(player.id);

    for (const ownerId of [...owners].sort()) {
      const color = this.colorForPlayer(ownerId);
      const ownedTerritory = [...this.territoryById.values()].find((item) => item.ownerId === ownerId || (item.ownerId === 'local' && ownerId === this.currentUserId));
      const name = ownerId === this.currentUserId ? 'YOU' : this.playerNames.get(ownerId) || ownedTerritory?.ownerName || `Player ${ownerId.slice(0, 6)}`;
      const entry = document.createElement('span');
      entry.className = 'legend-owner';
      const landSwatch = document.createElement('i');
      landSwatch.className = 'legend-land';
      landSwatch.style.backgroundColor = color;
      const trailSwatch = document.createElement('i');
      trailSwatch.className = 'legend-route';
      trailSwatch.style.backgroundColor = color;
      const label = document.createElement('span');
      label.textContent = name;
      entry.append(landSwatch, trailSwatch, label);
      this.legendElement.append(entry);
    }
  }

  destroy(): void {
    window.clearInterval(this.liveTrailRefresh);
    this.map.remove();
  }

  fit(points: Position[]): void {
    if (points.length > 1) this.map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng])), { padding: [35, 35], maxZoom: 17 });
    else if (points.length === 1) this.map.setView([points[0]!.lat, points[0]!.lng], 17);
  }
}
