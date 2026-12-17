import { appendFileSync, lstatSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { EVENT_LEVELS, type BoothEvent, type EventLevel } from '../shared/event-logs';

const MAX_EVENTS = 1000;
const MAX_FILE_BYTES = 512 * 1024;
const scrub = (value: string, limit: number) => value.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, limit);

function readableSize(path: string): number | null {
  try {
    const file = lstatSync(path);
    return file.isFile() ? file.size : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0;
    throw error;
  }
}

/** Only explicitly selected event fields are recorded. No provider responses or raw exceptions. */
export class EventLog {
  private readonly path: string;
  private readonly events: BoothEvent[] = [];

  constructor(directory: string, private readonly changed: () => void) {
    this.path = join(directory, 'events.jsonl');
    for (const path of [this.path + '.1', this.path]) {
      try {
        const bytes = readableSize(path);
        if (!bytes || bytes > MAX_FILE_BYTES) continue;
        for (const line of readFileSync(path, 'utf8').split('\n')) {
          if (!line) continue;
          try {
            const row: BoothEvent = JSON.parse(line);
            if (Number.isFinite(Date.parse(row?.time)) && EVENT_LEVELS.includes(row?.level) &&
                typeof row.category === 'string' && typeof row.message === 'string' &&
                (row.context === undefined || typeof row.context === 'string') &&
                (row.source === undefined || typeof row.source === 'string')) this.push(row);
          } catch { /* Ignore a damaged record and keep the rest of the history. */ }
        }
      } catch { /* The current session can still record events in memory. */ }
    }
  }

  snapshot(): BoothEvent[] { return [...this.events]; }

  record(level: EventLevel, category: string, message: string, context?: string, source?: string): void {
    const event: BoothEvent = { time: new Date().toISOString(), level, category: scrub(category, 60), message: scrub(message, 600),
      ...(context ? { context: scrub(context, 80) } : {}),
      ...(source ? { source: scrub(source, 48) } : {}) };
    this.push(event);
    try {
      const bytes = readableSize(this.path);
      const line = JSON.stringify(event) + '\n';
      if (bytes === null) return;
      if (bytes + Buffer.byteLength(line) > MAX_FILE_BYTES) renameSync(this.path, this.path + '.1');
      appendFileSync(this.path, line, { mode: 0o600 });
    } catch { /* Diagnostics must never interrupt a show. */ }
    finally { this.changed(); }
  }

  private push(event: BoothEvent): void {
    this.events.push(event);
    if (this.events.length > MAX_EVENTS) this.events.shift();
  }
}
