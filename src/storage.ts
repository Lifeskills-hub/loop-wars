import { GAME } from './config';
import type { GameSave } from './types';

const emptySave = (): GameSave => ({ territories: [], totalAreaM2: 0, loops: 0, nickname: 'Wanderer', activeTrail: [], trailActive: false });

export function loadSave(): GameSave {
  try {
    const raw = localStorage.getItem(GAME.storageKey);
    if (!raw) return emptySave();
    const parsed = JSON.parse(raw) as Partial<GameSave>;
    return {
      territories: Array.isArray(parsed.territories) ? parsed.territories : [],
      totalAreaM2: Number(parsed.totalAreaM2) || 0,
      loops: Number(parsed.loops) || 0,
      nickname: typeof parsed.nickname === 'string' ? parsed.nickname : 'Wanderer',
      activeTrail: Array.isArray(parsed.activeTrail) ? parsed.activeTrail : [],
      trailActive: parsed.trailActive === true,
    };
  } catch {
    return emptySave();
  }
}

export function saveGame(save: GameSave): void {
  localStorage.setItem(GAME.storageKey, JSON.stringify(save));
}
