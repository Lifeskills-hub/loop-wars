import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { GAME } from './config';
import type { Position, Territory } from './types';

export class GameMap {
  readonly map: L.Map;
  private userMarker?: L.CircleMarker;
  private accuracyCircle?: L.Circle;
  private routeGlow?: L.Polyline;
  private route?: L.Polyline;
  private routeHead?: L.CircleMarker;
  private territoryLayer = L.layerGroup();
  private territoryById = new Map<string, Territory>();
  private currentUserId?: string;

  constructor(element: HTMLElement) {
    this.map = L.map(element, { zoomControl: false, preferCanvas: true }).setView(GAME.defaultCenter, GAME.defaultZoom);
    L.control.zoom({ position: 'bottomright' }).addTo(this.map);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(this.map);
    this.territoryLayer.addTo(this.map);
  }

  locate(): void {
    this.map.locate({ setView: true, maxZoom: 17, enableHighAccuracy: true });
  }

  setUser(position: Position): void {
    const point: L.LatLngExpression = [position.lat, position.lng];
    if (!this.userMarker) this.userMarker = L.circleMarker(point, { radius: 7, color: '#f4fff7', weight: 3, fillColor: '#bafa65', fillOpacity: 1 }).addTo(this.map);
    else this.userMarker.setLatLng(point);
    if (!this.accuracyCircle) this.accuracyCircle = L.circle(point, { radius: position.accuracy, color: '#bafa65', weight: 1, fillOpacity: 0.07, interactive: false }).addTo(this.map);
    else this.accuracyCircle.setLatLng(point).setRadius(position.accuracy);
  }

  setRoute(points: Position[]): void {
    const latlngs = points.map((p) => [p.lat, p.lng] as L.LatLngTuple);
    if (!this.routeGlow) this.routeGlow = L.polyline(latlngs, { color: '#101b16', weight: 12, opacity: 0.92, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(this.map);
    else this.routeGlow.setLatLngs(latlngs);
    if (!this.route) this.route = L.polyline(latlngs, { color: '#d2fa77', weight: 6, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(this.map);
    else this.route.setLatLngs(latlngs);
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
    this.renderTerritories();
  }

  private renderTerritories(): void {
    this.territoryLayer.clearLayers();
    for (const territory of this.territoryById.values()) {
      if (territory.path.length < 4) continue;
      const isMine = territory.ownerId === 'local' || territory.ownerId === this.currentUserId;
      const hue = isMine ? 82 : Number.parseInt(territory.ownerId.slice(0, 6).replace(/[^0-9a-f]/gi, '0').padEnd(6, '0'), 16) % 360;
      L.polygon(territory.path.map(([lat, lng]) => [lat, lng] as L.LatLngTuple), {
        color: `hsl(${hue} 75% 58%)`, weight: 2, fillColor: `hsl(${hue} 78% 52%)`, fillOpacity: 0.48,
      }).bindTooltip(`${Math.round(territory.areaM2).toLocaleString()} m² · ${isMine ? 'You' : 'Territory'}`).addTo(this.territoryLayer);
    }
  }

  fit(points: Position[]): void {
    if (points.length > 1) this.map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng])), { padding: [35, 35], maxZoom: 17 });
    else if (points.length === 1) this.map.setView([points[0]!.lat, points[0]!.lng], 17);
  }
}
