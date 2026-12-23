import { createHash } from 'node:crypto';
import { isCoHostAccountKey } from '../domain/cohost';
import type { RoomIdentity } from './protocol';

export const COHOST_EMAIL_GRANTS_HEADER = 'x-tpv-cohost-email-grants';
export const MAX_EMAIL_COHOSTS = 50;

export function coHostEmailProof(room: RoomIdentity, email: string): string {
  return createHash('sha256').update('tpv-cohost-email-v1\0' + room.roomId + '\0' + room.generation + '\0' + email).digest('hex');
}

export function parseCoHostEmailGrants(input: unknown): string[] | null {
  if (typeof input !== 'string' || input.length > MAX_EMAIL_COHOSTS * 65 - 1) return null;
  const grants = input.split(',');
  return grants.every(isCoHostAccountKey) && new Set(grants).size === grants.length ? grants : null;
}
