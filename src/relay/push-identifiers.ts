import { createHash } from 'node:crypto';

export const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
/** Matches the existing private account identity binding on the show authority. */
export function accountPushHash(accountId: number): string {
  return sha256('remote-singer-account:' + sha256('tpv-cohost-account-v1:' + accountId));
}
export function generationParticipant(accountHash: string, generation: string): string {
  return sha256('tpv-push-participant-v1:' + generation + ':' + accountHash);
}
export function requestPushEvent(hostEpoch: string, requestId: string, generation: string): string {
  return sha256('tpv-push-turn-v1:' + generation + ':' + hostEpoch + ':' + requestId);
}
export function favoritePushEvent(roomId: string, generation: string): string {
  return sha256('tpv-push-favorite-v1:' + roomId + ':' + generation);
}

export function pushConsentOwner(accountKey: string): string {
  return sha256('tpv-private-push-consent-owner-v1:' + accountKey);
}
