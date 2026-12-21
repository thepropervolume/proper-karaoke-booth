import { useCallback, useEffect, useRef, useState } from 'react';
import { parsePublicProfileSafetyStatus, type PublicProfileSafetyAction, type PublicProfileSafetyStatus } from '../domain/public-profile-safety';
import { mobileJson } from './api';

export const PUBLIC_SAFETY_PATH = '/v1/mobile/account/public-safety';

export function usePublicProfileSafety(token: string | undefined, revision?: number) {
  const [result, setResult] = useState<{ token: string; revision?: number; status?: PublicProfileSafetyStatus; unavailable?: true }>();
  const [sequence, setSequence] = useState(0);
  const currentToken = useRef(token);
  currentToken.current = token;
  const refresh = useCallback(() => setSequence(value => value + 1), []);
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    let reading = false;
    const read = async () => {
      if (reading || controller.signal.aborted) return;
      reading = true;
      try {
        const status = parsePublicProfileSafetyStatus(await mobileJson(PUBLIC_SAFETY_PATH, undefined, { token, signal: controller.signal }));
        if (!status) throw new Error('Invalid safety response.');
        if (!controller.signal.aborted && currentToken.current === token) setResult({ token, revision, status });
      } catch {
        if (!controller.signal.aborted && currentToken.current === token) setResult({ token, revision, unavailable: true });
      } finally { reading = false; }
    };
    void read();
    const timer = setInterval(() => { if (!document.hidden) void read(); }, 20_000);
    const visible = () => { if (!document.hidden) void read(); };
    document.addEventListener('visibilitychange', visible);
    return () => { controller.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', visible); };
  }, [token, revision, sequence]);
  const mutate = async (action: PublicProfileSafetyAction) => {
    if (!token || currentToken.current !== token) throw new Error('Sign in again to continue.');
    const response = await mobileJson(PUBLIC_SAFETY_PATH, action, { token });
    if (currentToken.current !== token || !(response as { ok?: unknown })?.ok) throw new Error('The safety service could not confirm your changes.');
    refresh();
  };
  const visible = token && result?.token === token && result.revision === revision ? result : undefined;
  return { status: visible?.status, unavailable: visible?.unavailable === true, refresh, mutate };
}
export type PublicProfileSafetyView = ReturnType<typeof usePublicProfileSafety>;

