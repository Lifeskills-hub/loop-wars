import area from '@turf/area';
import type { Feature, Polygon } from 'geojson';
import type { Position } from './types';

const R = 6_371_000;

export function distanceMeters(a: Pick<Position, 'lat' | 'lng'>, b: Pick<Position, 'lat' | 'lng'>): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function polygonAreaM2(points: Position[]): number {
  const ring = points.map((p) => [p.lng, p.lat]);
  ring.push([...ring[0]!]);
  const polygon: Feature<Polygon> = { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } };
  return area(polygon);
}

export function formatArea(m2: number): string {
  if (m2 >= 1_000_000) return `${(m2 / 1_000_000).toFixed(2)} km²`;
  if (m2 >= 10_000) return `${(m2 / 10_000).toFixed(1)} ha`;
  return `${Math.round(m2).toLocaleString()} m²`;
}
