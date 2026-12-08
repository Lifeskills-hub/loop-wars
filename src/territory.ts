import { GAME } from './config';
import { polygonAreaM2 } from './geo';
import { unkinkPolygon } from '@turf/unkink-polygon';
import type { Feature, Polygon } from 'geojson';
import type { Position, Territory } from './types';

const EARTH_RADIUS_M = 6_371_000;

export function isInsideTerritory(position: Position, territory: Territory): boolean {
  const ring = territory.path;
  if (ring.length < 3) return false;
  const x = position.lng;
  const y = position.lat;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    const crosses = (yi > y) !== (yj > y)
      && x < ((xj - xi) * (y - yi)) / (yj - yi || Number.EPSILON) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

function distanceToTerritoryEdgeMeters(position: Position, territory: Territory): number {
  const ring = territory.path;
  const latScale = 111_320;
  const lngScale = latScale * Math.cos(position.lat * Math.PI / 180);
  let nearest = Number.POSITIVE_INFINITY;
  for (let index = 0; index < ring.length; index += 1) {
    const [latA, lngA] = ring[index]!;
    const [latB, lngB] = ring[(index + 1) % ring.length]!;
    const ax = (lngA - position.lng) * lngScale;
    const ay = (latA - position.lat) * latScale;
    const bx = (lngB - position.lng) * lngScale;
    const by = (latB - position.lat) * latScale;
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    const ratio = lengthSquared ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSquared)) : 0;
    nearest = Math.min(nearest, Math.hypot(ax + ratio * dx, ay + ratio * dy));
  }
  return nearest;
}

export function isInsideAnyTerritory(position: Position, territories: Territory[], gpsToleranceM = 0): boolean {
  return territories.some((territory) => isInsideTerritory(position, territory)
    || (gpsToleranceM > 0 && distanceToTerritoryEdgeMeters(position, territory) <= gpsToleranceM));
}

export function findTerritoryExitPoint(inside: Position, outside: Position, territories: Territory[]): Position {
  let low = 0;
  let high = 1;
  for (let i = 0; i < 18; i += 1) {
    const ratio = (low + high) / 2;
    const midpoint: Position = {
      lat: inside.lat + (outside.lat - inside.lat) * ratio,
      lng: inside.lng + (outside.lng - inside.lng) * ratio,
      accuracy: Math.max(inside.accuracy, outside.accuracy),
      timestamp: outside.timestamp,
    };
    if (isInsideAnyTerritory(midpoint, territories)) low = ratio;
    else high = ratio;
  }
  return {
    lat: inside.lat + (outside.lat - inside.lat) * high,
    lng: inside.lng + (outside.lng - inside.lng) * high,
    accuracy: Math.max(inside.accuracy, outside.accuracy),
    timestamp: outside.timestamp,
  };
}

export function createSpawnTerritory(center: Position): Territory {
  const radius = GAME.spawnRadiusM;
  const latStep = (radius / EARTH_RADIUS_M) * (180 / Math.PI);
  const lngStep = latStep / Math.max(0.1, Math.cos((center.lat * Math.PI) / 180));
  const ring: Position[] = Array.from({ length: 24 }, (_, index) => {
    const angle = (index / 24) * Math.PI * 2;
    return {
      lat: center.lat + Math.sin(angle) * latStep,
      lng: center.lng + Math.cos(angle) * lngStep,
      accuracy: center.accuracy,
      timestamp: center.timestamp,
    };
  });
  return {
    id: `spawn-${crypto.randomUUID()}`,
    ownerId: 'local',
    areaM2: polygonAreaM2(ring),
    path: ring.map((point) => [point.lat, point.lng]),
    capturedAt: center.timestamp,
  };
}

export function createTrailTerritories(path: Position[]): Territory[] {
  if (path.length < 4) return [];
  const ring: [number, number][] = path.map((point) => [point.lng, point.lat]);
  ring.push([...ring[0]!]);
  const polygon: Feature<Polygon> = { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } };
  try {
    const capturedAt = Date.now();
    return unkinkPolygon(polygon).features.flatMap((feature, index) => {
      const coordinates = feature.geometry.coordinates[0];
      if (!coordinates || coordinates.length < 4) return [];
      const closed = coordinates.map(([lng, lat]) => [lat, lng] as [number, number]);
      const points = closed.map(([lat, lng]) => ({ lat, lng, accuracy: 0, timestamp: capturedAt }));
      const areaM2 = polygonAreaM2(points);
      if (!Number.isFinite(areaM2) || areaM2 <= 0) return [];
      return [{ id: `claim-${crypto.randomUUID()}-${index}`, ownerId: 'local', areaM2, path: closed, capturedAt }];
    });
  } catch {
    return [];
  }
}
