/** Host-only view of an internet session. Owner credentials never cross this bridge. */
export const INTERNET_QUEUE_ORIGIN = 'https://queue.thepropervolume.com';
export type InternetSessionStatus = {
  available: boolean;
  state: 'stopped' | 'starting' | 'online' | 'reconnecting' | 'stopping' | 'failed';
  suggestedSlug: string;
  slug: string | null;
  joinUrl: string | null;
  guests: { singerId: string; name: string }[];
  message: string;
  screenActive?: boolean;
  screenUrl?: string | null;
  canImportConnection?: boolean;
  admissionsOpen?: boolean;
  recoveryAvailable?: boolean;
  recoveryExpiresAt?: number | null;
  coHosts?: import('../domain/cohost').CoHostAccess;
};
export type InternetSessionBridge = {
  status(): Promise<InternetSessionStatus>;
  subscribe(callback: (status: InternetSessionStatus) => void): () => void;
  start(input: { slug: string }): Promise<void>;
  toggle?(): Promise<void>;
  resume?(): Promise<void>;
  chooseConnectionFile?(): Promise<void>;
  stop(): Promise<void>;
  copyLink(): Promise<void>;
  openShareLink?(): Promise<void>;
  useCoHostLink?(action: 'open' | 'copy'): Promise<void>;
  openShareMenu?(source: 'mouse' | 'keyboard'): Promise<void>;
  revokeGuest(singerId: string): Promise<void>;
  changeCoHost?(input: import('../domain/cohost').CoHostChange): Promise<void>;
  startScreen?(): Promise<void>;
  stopScreen?(): Promise<void>;
  copyScreenLink?(): Promise<void>;
};

export function validateSessionSlug(value: unknown): string | null {
  if (typeof value !== 'string' || value.length < 3 || value.length > 48 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(value))
    return 'Use 3–48 lowercase letters, numbers or hyphens, with a letter or number at each end.';
  if (new Set(['api', 'v1', 'assets', 'singer', 'healthz', 'admin', 'host', 'login', 'logout', 'account', 'settings', 'status', 'help', 'support', 'robots', 'favicon', 'app', 'mobile']).has(value))
    return 'That session name is reserved. Choose another name.';
  return null;
}

export function validSessionLink(value: unknown, slug: string | null): value is string {
  return typeof value === 'string' && typeof slug === 'string' && !validateSessionSlug(slug) && value === `${INTERNET_QUEUE_ORIGIN}/${slug}`;
}

export function mobileRoomInvitePath(path: string): string | null {
  const invite = /^\/join\/([a-z0-9-]{3,48})$/.exec(path);
  return invite?.[0] === path && !validateSessionSlug(invite[1]) ? invite[1] : null;
}

/** Public join URL shared with phone cameras and browsers. */
export function mobileRoomInviteUrl(slug: string | null): string | null {
  if (!slug) return null;
  const path = '/join/' + slug;
  return mobileRoomInvitePath(path) ? INTERNET_QUEUE_ORIGIN + path : null;
}

export function mobileRoomInviteSlug(value: string): string | null {
  if (!value.startsWith(INTERNET_QUEUE_ORIGIN + '/')) return null;
  return mobileRoomInvitePath(value.slice(INTERNET_QUEUE_ORIGIN.length));
}

/** Enter the mobile workspace even before the first singer receives co-host access. */
export function mobileCoHostRoomLink(status: InternetSessionStatus | null): string | null {
  if (status?.state !== 'online' || !status.available || status.admissionsOpen === false ||
      !status.coHosts || !validSessionLink(status.joinUrl, status.slug)) return null;
  return INTERNET_QUEUE_ORIGIN + '/app/?room=' + status.slug;
}
