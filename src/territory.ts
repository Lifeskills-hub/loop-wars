import { GAME } from './config';
import { polygonAreaM2 } from './geo';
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

export function isInsideAnyTerritory(position: Position, territories: Territory[]): boolean {
  return territories.some((territory) => isInsideTerritory(position, territory));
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

export function createTrailTerritory(path: Position[]): Territory {
  const closed = [...path, path[0]!];
  return {
    id: `claim-${crypto.randomUUID()}`,
    ownerId: 'local',
    areaM2: polygonAreaM2(closed),
    path: closed.map((point) => [point.lat, point.lng]),
    capturedAt: Date.now(),
  };
}
