/** One optional aggregate worker. No raw events queue, retry worker, eval or relay authority. */
import { isAbsolute } from 'node:path';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { DailyIncidentCounts, parseIncident, type Incident, type IncidentRecorder } from './incident-reporting';

export const INCIDENT_WORKER_MODE = 'tpv-incident-aggregate-v1';
const INIT_MS = 5000, COMMIT_MS = 2000;
type Deadlines = { initTimeoutMs?: number; commitTimeoutMs?: number };
const exact = (value: unknown, keys: string[]): value is Record<string, unknown> => !!value && typeof value === 'object' &&
  !Array.isArray(value) && Object.keys(value).sort().join(',') === [...keys].sort().join(',');

/** Called exclusively by the fixed worker-mode branch of the same trusted bundle. */
export function runIncidentAggregateWorker(data: unknown): void {
  if (isMainThread || !parentPort) throw new Error('Incident worker mode required.');
  const port = parentPort;
  let store: DailyIncidentCounts | undefined;
  let ended = false, previous = 0;
  const fail = () => {
    if (ended) return; ended = true;
    try { store?.close(); } catch {}
    port.postMessage({ version: 1, type: 'unavailable' }); port.close();
  };
  try {
    if (!exact(data, ['mode', 'file']) || data.mode !== INCIDENT_WORKER_MODE || typeof data.file !== 'string') throw new Error();
    store = new DailyIncidentCounts(data.file, Date.now, fail);
    port.on('message', (message: unknown) => {
      if (ended) return;
      if (exact(message, ['version', 'type']) && message.version === 1 && message.type === 'close') {
        ended = true; store!.close(); port.close(); return;
      }
      if (!exact(message, ['version', 'type', 'sequence', 'incident']) || message.version !== 1 || message.type !== 'record' ||
          !Number.isSafeInteger(message.sequence) || Number(message.sequence) !== previous + 1) { fail(); return; }
      const incident = parseIncident(message.incident);
      if (!incident) { fail(); return; }
      previous = Number(message.sequence);
      const accepted = store!.record(incident);
      if (!ended) port.postMessage({ version: 1, type: 'recorded', sequence: previous, accepted });
    });
    port.on('messageerror', fail);
    port.postMessage({ version: 1, type: 'ready' });
  } catch { fail(); }
}

/** At most one live worker and one bounded pending write; BUSY is rejected rather than queued. */
export class WorkerIncidentReporter implements IncidentRecorder {
  private worker: Worker | undefined;
  private failed = false;
  private sequence = 0;
  private termination: Promise<void> = Promise.resolve();
  private pending: { sequence: number; resolve: (accepted: boolean) => void; timer: ReturnType<typeof setTimeout> } | undefined;
  private constructor(private readonly onFailure: () => void, private readonly commitMs: number) {}

  static open(entry: string, file: string, onFailure: () => void = () => {}, deadlines: Deadlines = {}): Promise<WorkerIncidentReporter | undefined> {
    const initMs = deadlines.initTimeoutMs ?? INIT_MS, commitMs = deadlines.commitTimeoutMs ?? COMMIT_MS;
    if (!isMainThread || !isAbsolute(entry) || !entry.endsWith('.cjs') || !isAbsolute(file) || /[\x00-\x1f\x7f]/.test(file) ||
        !Number.isInteger(initMs) || initMs < 1 || initMs > INIT_MS || !Number.isInteger(commitMs) || commitMs < 1 || commitMs > COMMIT_MS) {
      try { onFailure(); } catch {} return Promise.resolve(undefined);
    }
    return new Promise(resolve => {
      const reporter = new WorkerIncidentReporter(onFailure, commitMs);
      let settled = false;
      const finish = (ready: boolean) => {
        if (settled) return; settled = true; clearTimeout(timer);
        if (!ready) reporter.disable(); else reporter.worker?.unref();
        resolve(ready ? reporter : undefined);
      };
      const timer = setTimeout(() => finish(false), initMs);
      try {
        const worker = new Worker(entry, { workerData: { mode: INCIDENT_WORKER_MODE, file }, execArgv: [], env: {},
          stdout: true, stderr: true, resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8, stackSizeMb: 2 } });
        reporter.worker = worker;
        // The fixed worker returns closed status packets; its output is never copied to logs.
        worker.stdout?.resume(); worker.stderr?.resume();
        worker.on('message', (message: unknown) => {
          if (!settled) {
            if (exact(message, ['version', 'type']) && message.version === 1 && message.type === 'ready') finish(true);
            else finish(false);
          } else reporter.message(message);
        });
        worker.on('error', () => { if (!settled) finish(false); else reporter.disable(); });
        worker.on('messageerror', () => { if (!settled) finish(false); else reporter.disable(); });
        worker.on('exit', () => { if (!settled) finish(false); else reporter.disable(); });
      } catch { finish(false); }
    });
  }
  private message(message: unknown): void {
    if (this.failed) return;
    const pending = this.pending;
    if (!pending || !exact(message, ['version', 'type', 'sequence', 'accepted']) || message.version !== 1 ||
        message.type !== 'recorded' || message.sequence !== pending.sequence || typeof message.accepted !== 'boolean') { this.disable(); return; }
    this.pending = undefined; clearTimeout(pending.timer); pending.resolve(message.accepted);
  }
  private disable(notify = true): void {
    if (this.failed) return; this.failed = true;
    if (this.pending) { const pending = this.pending; this.pending = undefined; clearTimeout(pending.timer); pending.resolve(false); }
    const worker = this.worker; this.worker = undefined;
    if (worker) this.termination = worker.terminate().then(() => {}, () => {});
    if (notify) try { this.onFailure(); } catch { /* Optional diagnostics never controls relay liveness. */ }
  }
  record(value: Incident): Promise<boolean> {
    const incident = parseIncident(value);
    if (!incident || this.failed || !this.worker || this.pending) return Promise.resolve(false);
    const sequence = ++this.sequence;
    return new Promise(resolve => {
      const timer = setTimeout(() => this.disable(), this.commitMs);
      this.pending = { sequence, resolve, timer };
      try { this.worker!.postMessage({ version: 1, type: 'record', sequence, incident }); }
      catch { this.disable(); }
    });
  }
  close(): Promise<void> {
    this.disable(false);
    return new Promise(resolve => {
      const timer = setTimeout(resolve, 2000);
      void this.termination.then(() => { clearTimeout(timer); resolve(); });
    });
  }
}

/** Missing opt-in creates no worker and opens no file. Partial/malformed setup is isolated. */
export function configureIncidentReporter(entry: string, env: NodeJS.ProcessEnv = process.env,
  onUnavailable: () => void = () => {}): Promise<WorkerIncidentReporter | undefined> {
  const file = env.TPV_QUEUE_INCIDENT_AGGREGATE_FILE;
  return file === undefined ? Promise.resolve(undefined) : WorkerIncidentReporter.open(entry, file, onUnavailable);
}
