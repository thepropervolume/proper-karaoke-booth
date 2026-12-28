/** Test-only transport: production-shaped URLs can reach only this disposable listener. */
import { request } from 'node:http';
import { INTERNET_QUEUE_ORIGIN } from '../../src/remote/internet-session-control';

export function recoveryLoopbackFetch(port: number): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (url.origin !== INTERNET_QUEUE_ORIGIN || !Number.isInteger(port) || port < 1 || port > 65535 ||
        init?.body !== undefined && typeof init.body !== 'string') throw new Error('Invalid isolated relay request.');
    const headers = Object.fromEntries(new Headers(init?.headers));
    headers.host = url.host;
    if (url.pathname.includes('/guest/')) headers.origin = INTERNET_QUEUE_ORIGIN;
    return new Promise((resolve, reject) => {
      const call = request({ hostname: '127.0.0.1', port, path: url.pathname + url.search,
        method: init?.method ?? 'GET', headers, signal: init?.signal ?? undefined }, response => {
        const chunks: Buffer[] = []; let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > 2 * 1024 * 1024) { response.destroy(); reject(new Error('Isolated response exceeded limit.')); }
          else chunks.push(chunk);
        });
        response.on('error', reject);
        response.on('end', () => resolve(new Response(Buffer.concat(chunks), {
          status: response.statusCode ?? 500,
          headers: Object.fromEntries(Object.entries(response.headers).flatMap(([key, value]) =>
            value === undefined ? [] : [[key, Array.isArray(value) ? value.join(', ') : value]])),
        })));
      });
      call.on('error', reject);
      call.end(init?.body);
    });
  }) as typeof fetch;
}
