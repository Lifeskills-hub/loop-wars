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

/** Return the polygon made when the newest GPS segment crosses this trail again. */
export function findTrailSelfIntersection(path: Position[]): Position[] | null {
  if (path.length < 4) return null;
  const lastSegment = path.length - 2;
  const a = path[lastSegment]!;
  const b = path[lastSegment + 1]!;
  const latScale = 111_320;
  const lngScale = latScale * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180);
  const project = (point: Position): [number, number] => [point.lng * lngScale, point.lat * latScale];
  const [ax, ay] = project(a);
  const [bx, by] = project(b);
  const rx = bx - ax;
  const ry = by - ay;
  const cross = (x1: number, y1: number, x2: number, y2: number): number => x1 * y2 - y1 * x2;
  let earliestCrossing: { t: number; segment: number } | undefined;

  for (let segment = 0; segment < lastSegment - 1; segment += 1) {
    const previousA = path[segment]!;
    const previousB = path[segment + 1]!;
    const [cx, cy] = project(previousA);
    const [dx, dy] = project(previousB);
    const sx = dx - cx;
    const sy = dy - cy;
    const denominator = cross(rx, ry, sx, sy);
    if (Math.abs(denominator) < 0.01) continue;
    const qx = cx - ax;
    const qy = cy - ay;
    const t = cross(qx, qy, sx, sy) / denominator;
    const u = cross(qx, qy, rx, ry) / denominator;
    if (t <= 0 || t > 1 || u < 0 || u > 1) continue;
    if (!earliestCrossing || t < earliestCrossing.t) earliestCrossing = { t, segment };
  }
  if (!earliestCrossing) return null;
  const intersection: Position = {
    lat: a.lat + (b.lat - a.lat) * earliestCrossing.t,
    lng: a.lng + (b.lng - a.lng) * earliestCrossing.t,
    accuracy: Math.max(a.accuracy, b.accuracy),
    timestamp: b.timestamp,
  };
  return [intersection, ...path.slice(earliestCrossing.segment + 1, lastSegment + 1), intersection];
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
