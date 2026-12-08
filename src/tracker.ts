import { GAME } from './config';
import { distanceMeters } from './geo';
import type { Position, TrackerStatus } from './types';

export class GpsTracker {
  private watchId: number | null = null;
  private positions: Position[] = [];
  status: TrackerStatus = 'idle';

  constructor(private readonly onPosition: (position: Position, path: Position[]) => void, private readonly onStatus: (status: TrackerStatus, message?: string) => void) {}

  get path(): Position[] { return [...this.positions]; }

  start(): void {
    if (!('geolocation' in navigator)) { this.status = 'unsupported'; this.onStatus(this.status, 'This browser does not support GPS.'); return; }
    if (this.watchId !== null) return;
    this.status = 'tracking';
    this.onStatus(this.status, 'Waiting for a GPS fix…');
    this.watchId = navigator.geolocation.watchPosition((fix) => {
      const position: Position = { lat: fix.coords.latitude, lng: fix.coords.longitude, accuracy: fix.coords.accuracy, timestamp: fix.timestamp };
      if (!Number.isFinite(position.lat) || !Number.isFinite(position.lng) || position.accuracy > GAME.maxAccuracyM) {
        this.onStatus('tracking', `GPS accuracy ${Math.round(position.accuracy)} m · waiting for a clearer fix`);
        return;
      }
      const previous = this.positions.at(-1);
      if (previous && distanceMeters(previous, position) < GAME.minPointDistanceM) return;
      this.positions.push(position);
      if (this.positions.length > GAME.maxSavedPoints) this.positions.shift();
      this.onPosition(position, this.path);
      this.onStatus('tracking', `GPS locked · ±${Math.round(position.accuracy)} m`);
    }, (error) => {
      this.status = 'error';
      this.onStatus(this.status, error.code === error.PERMISSION_DENIED ? 'Location permission denied. Allow location access and try again.' : error.message);
      this.stop();
    }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  }

  reanchor(position: Position): void { this.positions = [position]; }
  clearPath(): void { this.positions = []; }

  stop(): Position[] {
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
    if (this.status === 'tracking') { this.status = 'idle'; this.onStatus(this.status, 'Tracking paused'); }
    return this.path;
  }
}
