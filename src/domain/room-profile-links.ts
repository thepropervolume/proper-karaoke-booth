/** Negotiated room metadata. Only the relay resolves private participant digests to public profile slugs. */
export const ROOM_PROFILE_LINKS_HOST_HEADER = 'x-tpv-room-profile-links-host';
export const ROOM_PROFILE_LINKS_HEADER = 'x-tpv-room-profile-links';
export type ProfilePerformer = { name: string; profileSlug?: string };
export type PrivateProfilePerformer = { name: string; participant?: string };
export type RoomProfileMetadata = {
  viewer?: string;
  boothName?: string;
  playing?: PrivateProfilePerformer[];
  queue?: PrivateProfilePerformer[][];
  singers?: (string | null)[];
  offers?: { requester?: string; target?: string }[];
  members?: (string | null)[];
  roster?: { id: string; participant: string }[];
  own?: string;
  inboxActors?: { eventId: string; participant: string; name: string; message: string }[];
};
export const isProfileSlug = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
export const isProfileParticipant = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const isBoothName = (value: unknown): value is string => typeof value === 'string' && value.length <= 120 &&
  !!value.trim() && !/[\x00-\x1f\x7f\ufffd]/u.test(value);
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const name = (value: unknown): value is string => typeof value === 'string' && value.length <= 100 &&
  !!value.trim() && !/[\x00-\x1f\x7f\ufffd]/u.test(value);
export function parseProfilePerformers(value: unknown): ProfilePerformer[] | null {
  if (!Array.isArray(value) || value.length > 6) return null;
  const rows: ProfilePerformer[] = [];
  for (const item of value) {
    if (!record(item) || Object.keys(item).some(key => key !== 'name' && key !== 'profileSlug') || !name(item.name) ||
        item.profileSlug !== undefined && !isProfileSlug(item.profileSlug)) return null;
    rows.push({ name: item.name, ...(item.profileSlug && { profileSlug: item.profileSlug }) });
  }
  return rows;
}
function privatePerformers(value: unknown): PrivateProfilePerformer[] | null {
  if (!Array.isArray(value) || value.length > 6) return null;
  const rows: PrivateProfilePerformer[] = [];
  for (const item of value) {
    if (!record(item) || Object.keys(item).some(key => key !== 'name' && key !== 'participant') || !name(item.name) ||
        item.participant !== undefined && !isProfileParticipant(item.participant)) return null;
    rows.push({ name: item.name, ...(item.participant && { participant: item.participant }) });
  }
  return rows;
}
export function parseRoomProfileMetadata(value: unknown): RoomProfileMetadata | null {
  if (!record(value) || Object.keys(value).some(key => !['viewer','boothName','playing','queue','singers','offers','members','roster','own','inboxActors'].includes(key))) return null;
  if (value.viewer !== undefined && !isProfileParticipant(value.viewer) || value.own !== undefined && !isProfileParticipant(value.own) ||
      value.boothName !== undefined && !isBoothName(value.boothName)) return null;
  const output: RoomProfileMetadata = { ...(value.viewer && { viewer: value.viewer }), ...(value.own && { own: value.own }),
    ...(value.boothName && { boothName: value.boothName }) };
  if (value.playing !== undefined) {
    const rows = privatePerformers(value.playing); if (!rows) return null; output.playing = rows;
  }
  if (value.queue !== undefined) {
    if (!Array.isArray(value.queue) || value.queue.length > 30) return null;
    const rows = value.queue.map(privatePerformers);
    if (rows.some(row => !row)) return null;
    output.queue = rows as PrivateProfilePerformer[][];
  }
  for (const field of ['singers','members'] as const) {
    const rows = value[field];
    if (rows !== undefined) {
      if (!Array.isArray(rows) || rows.length > 200 || !rows.every(row => row === null || isProfileParticipant(row))) return null;
      output[field] = rows;
    }
  }
  if (value.offers !== undefined) {
    if (!Array.isArray(value.offers) || value.offers.length > 200) return null;
    output.offers = [];
    for (const row of value.offers) {
      if (!record(row) || Object.keys(row).some(key => key !== 'requester' && key !== 'target') ||
          row.requester !== undefined && !isProfileParticipant(row.requester) || row.target !== undefined && !isProfileParticipant(row.target)) return null;
      output.offers.push({ ...(row.requester && { requester: row.requester }), ...(row.target && { target: row.target }) });
    }
  }
  if (value.roster !== undefined) {
    if (!Array.isArray(value.roster) || value.roster.length > 200) return null;
    const seen = new Set<string>();
    output.roster = [];
    for (const row of value.roster) {
      if (!record(row) || Object.keys(row).length !== 2 || typeof row.id !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(row.id) ||
          seen.has(row.id) || !isProfileParticipant(row.participant)) return null;
      seen.add(row.id); output.roster.push({ id: row.id, participant: row.participant });
    }
  }
  if (value.inboxActors !== undefined) {
    if (!Array.isArray(value.inboxActors) || value.inboxActors.length > 60) return null;
    const seen = new Set<string>();
    output.inboxActors = [];
    for (const row of value.inboxActors) {
      if (!record(row) || Object.keys(row).sort().join(',') !== 'eventId,message,name,participant' ||
          !isProfileParticipant(row.eventId) || seen.has(row.eventId) || !isProfileParticipant(row.participant) ||
          !name(row.name) || typeof row.message !== 'string' || !row.message.trim() || row.message.length > 300 ||
          /[\x00-\x1f\x7f\ufffd]/u.test(row.message)) return null;
      seen.add(row.eventId);
      output.inboxActors.push({ eventId: row.eventId, participant: row.participant, name: row.name, message: row.message });
    }
  }
  return output;
}
