import { DISCOVER_MAX_BYTES, parseDiscoverSnapshot, type DiscoverResult } from '../domain/discover';

const SNAPSHOT = 'https://apps.thepropervolume.com/v1/catalog/discover-v1.json';

export async function loadDiscoverSnapshot(fetcher: typeof fetch = fetch): Promise<DiscoverResult> {
  try {
    const response = await fetcher(SNAPSHOT, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(12000),
      headers: { Accept: 'application/json' } });
    if (!response.ok || !response.body || Number(response.headers.get('content-length') ?? 0) > DISCOVER_MAX_BYTES) return { status: 'unavailable' };
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const text: string[] = [];
    let size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > DISCOVER_MAX_BYTES) { await reader.cancel(); return { status: 'unavailable' }; }
        text.push(decoder.decode(value, { stream: true }));
      }
      text.push(decoder.decode());
    } finally { reader.releaseLock(); }
    const snapshot = parseDiscoverSnapshot(JSON.parse(text.join('')));
    return snapshot ? { status: 'ready', snapshot } : { status: 'unavailable' };
  } catch { return { status: 'unavailable' }; }
}
