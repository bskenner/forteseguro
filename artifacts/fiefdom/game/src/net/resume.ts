import type { SaveGame } from '../game/save';

const KEY = 'fiefdom.multiplayer.resume.v1';
const VERSION = 1;

interface ResumeRecord {
  version: number;
  matchId: string;
  slot: number | null;
  save: SaveGame | null;
}

function storage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try { return window.sessionStorage; } catch { return null; }
}

function isSaveGame(value: unknown): value is SaveGame {
  if (!value || typeof value !== 'object') return false;
  const save = value as Partial<SaveGame>;
  return Number.isInteger(save.version)
    && !!save.map && typeof save.map.name === 'string'
    && Array.isArray(save.buildings)
    && Array.isArray(save.factions)
    && Array.isArray(save.soldiers)
    && Array.isArray(save.felled)
    && Array.isArray(save.animals)
    && Array.isArray(save.fires);
}

function readRecord(): ResumeRecord | null {
  const store = storage();
  if (!store) return null;
  const raw = store.getItem(KEY);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<ResumeRecord>;
    const slot = value.slot;
    const valid = value.version === VERSION
      && typeof value.matchId === 'string'
      && value.matchId.length > 0
      && value.matchId.length <= 128
      && (slot === null
        || (typeof slot === 'number' && Number.isInteger(slot) && slot >= 0 && slot <= 3))
      && (value.save === null || isSaveGame(value.save));
    if (!valid) {
      store.removeItem(KEY);
      return null;
    }
    return value as ResumeRecord;
  } catch {
    store.removeItem(KEY);
    return null;
  }
}

function writeRecord(record: ResumeRecord): boolean {
  const store = storage();
  if (!store) return false;
  try {
    store.setItem(KEY, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

/** The active match ID survives a page refresh in this browser tab. */
export function resumableMatchId(): string | null {
  return readRecord()?.matchId ?? null;
}

/** Remember a seat, preserving its snapshot only when it is the same match. */
export function rememberMatch(matchId: string, slot?: number): void {
  if (!matchId || matchId.length > 128) return;
  const current = readRecord();
  const nextSlot = Number.isInteger(slot) && slot! >= 0 && slot! <= 3
    ? slot! : current?.matchId === matchId ? current.slot : null;
  if (current?.matchId === matchId) {
    writeRecord({ ...current, slot: nextSlot });
    return;
  }
  writeRecord({ version: VERSION, matchId, slot: nextSlot, save: null });
}

/** Store the local player's ordinary SaveGame snapshot for a later rejoin. */
export function saveMatchResume(matchId: string, slot: number, save: SaveGame): boolean {
  if (!isSaveGame(save)) return false;
  const current = readRecord();
  if (!current || current.matchId !== matchId) return false;
  return writeRecord({ ...current, slot, save });
}

/** Return a snapshot only for the exact match and seat the server restored. */
export function readMatchResume(matchId: string, slot: number): SaveGame | null {
  const current = readRecord();
  if (!current || current.matchId !== matchId || current.slot !== slot || !current.save) {
    return null;
  }
  return current.save;
}

/** Clear on an intentional leave, a finished game, or a rejected rejoin. */
export function clearMatchResume(matchId?: string): void {
  const store = storage();
  if (!store) return;
  const current = readRecord();
  if (matchId && current && current.matchId !== matchId) return;
  try { store.removeItem(KEY); } catch { /* storage may be unavailable */ }
}
