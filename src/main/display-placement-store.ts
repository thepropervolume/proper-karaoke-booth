import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** This owner-local window state is independent of the editable preferences. */
export type DisplayPlacement = { displayId: number; fullscreen?: boolean };

export function readDisplayPlacement(path: string): DisplayPlacement | null {
  try {
    if (statSync(path).size > 1024) return null;
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    if (record.version !== 1 || !Number.isSafeInteger(record.displayId) ||
        (record.fullscreen !== undefined && typeof record.fullscreen !== 'boolean')) return null;
    return { displayId: record.displayId as number, ...(record.fullscreen === undefined ? {} : { fullscreen: record.fullscreen }) };
  } catch { return null; }
}

export function writeDisplayPlacement(path: string, placement: DisplayPlacement): void {
  if (!Number.isSafeInteger(placement.displayId)) throw new Error('Invalid singer display identity.');
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify({ version: 1, ...placement }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    renameSync(temporary, path);
  } finally {
    try { unlinkSync(temporary); } catch { /* Successful rename leaves no temporary file. */ }
  }
}

export function readSingerDisplayId(path: string): number | null {
  return readDisplayPlacement(path)?.displayId ?? null;
}

export function writeSingerDisplayId(path: string, displayId: number): void {
  writeDisplayPlacement(path, { displayId });
}
