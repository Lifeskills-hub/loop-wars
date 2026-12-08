export interface Position {
  lat: number;
  lng: number;
  accuracy: number;
  timestamp: number;
}

export interface Territory {
  id: string;
  ownerId: string;
  ownerName?: string;
  areaM2: number;
  path: [number, number][];
  capturedAt: number;
}

export interface GameSave {
  territories: Territory[];
  totalAreaM2: number;
  loops: number;
  nickname: string;
  activeTrail: Position[];
  trailActive: boolean;
}

export type TrackerStatus = 'idle' | 'tracking' | 'unsupported' | 'error';
