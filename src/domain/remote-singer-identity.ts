export const REMOTE_SINGER_IDENTITY_HEADER = 'x-tpv-singer-identity';
export const REMOTE_SINGER_DEVICE_HEADER = 'x-tpv-singer-device';

export type RemoteSingerIdentity = { deviceProof?: string; accountKey?: string; roomRulesVersion?: string };

export function cleanRemoteSingerName(value: string): string {
  return value.trim().replace(/\s+/gu, ' ');
}

export function remoteSingerNameKey(value: string): string {
  return cleanRemoteSingerName(value.normalize('NFKC')).toLowerCase();
}
