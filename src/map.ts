import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { GAME } from './config';
import type { Position, Territory } from './types';
import type { LivePlayerTrail } from './firebase';

function playerHue(playerId: string): number {
  let hash = 2166136261;
  for (let index = 0; index < playerId.length; index += 1) {
    hash = Math.imul(hash ^ playerId.charCodeAt(index), 16777619);
  }
  return (hash >>> 0) % 360;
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

  setUser(position: Position): void {
    const point: L.LatLngExpression = [position.lat, position.lng];
    if (!this.userMarker) this.userMarker = L.circleMarker(point, { radius: 7, color: '#f4fff7', weight: 3, fillColor: this.playerColor, fillOpacity: 1 }).addTo(this.map);
    else this.userMarker.setLatLng(point);
    this.userMarker.setStyle({ fillColor: this.playerColor });
    if (!this.accuracyCircle) this.accuracyCircle = L.circle(point, { radius: position.accuracy, color: '#bafa65', weight: 1, fillOpacity: 0.07, interactive: false }).addTo(this.map);
    else this.accuracyCircle.setLatLng(point).setRadius(position.accuracy);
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
      if (!this.routeHead) this.routeHead = L.circleMarker(head, { radius: 5, color: '#102017', weight: 2, fillColor: '#f4fff7', fillOpacity: 1, interactive: false }).addTo(this.map);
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
  }

  setTerritories(territories: Territory[]): void {
    for (const territory of territories) this.territoryById.set(territory.id, territory);
    this.renderTerritories();
  }

  setCurrentUser(userId: string): void {
    this.currentUserId = userId;
    this.playerColor = `hsl(${playerHue(userId)} 82% 52%)`;
    this.route?.setStyle({ color: this.playerColor });
    this.userMarker?.setStyle({ fillColor: this.playerColor });
    this.renderTerritories();
  }

  setLivePlayers(players: LivePlayerTrail[], currentUserId: string): number {
    this.currentUserId = currentUserId;
    this.livePlayers = new Map(players.filter((player) => player.id !== currentUserId).map((player) => [player.id, player]));
    this.renderLiveTrails();
    return players.filter((player) => player.id !== currentUserId
      && player.position && Date.now() - player.updatedAt <= 120000).length;
  }

  private renderLiveTrails(): void {
    this.liveTrailLayer.clearLayers();
    const now = Date.now();
    for (const player of this.livePlayers.values()) {
      if (now - player.updatedAt > 120000) continue;
      const color = `hsl(${playerHue(player.id)} 82% 52%)`;
      const playerLabel = `Player ${player.id.slice(0, 6)}`;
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
    // Draw the local player's land first so remote owners' borders stay visible
    // when two accounts capture the same starter area from one device.
    const territories = [...this.territoryById.values()].sort((a, b) => {
      const aIsMine = a.ownerId === 'local' || a.ownerId === this.currentUserId;
      const bIsMine = b.ownerId === 'local' || b.ownerId === this.currentUserId;
      return Number(aIsMine) - Number(bIsMine) || a.capturedAt - b.capturedAt;
    });
    for (const territory of territories) {
      if (territory.path.length < 4) continue;
      const isMine = territory.ownerId === 'local' || territory.ownerId === this.currentUserId;
      const ownerId = territory.ownerId === 'local' ? this.currentUserId ?? 'local' : territory.ownerId;
      const hue = playerHue(ownerId);
      L.polygon(territory.path.map(([lat, lng]) => [lat, lng] as L.LatLngTuple), {
        color: `hsl(${hue} 82% 42%)`, weight: isMine ? 2 : 3.5, fillColor: `hsl(${hue} 82% 52%)`, fillOpacity: isMine ? 0.42 : 0.32,
      }).bindTooltip(`${Math.round(territory.areaM2).toLocaleString()} m² · ${isMine ? 'You' : 'Territory'}`).addTo(this.territoryLayer);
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
