export const MAX_HOST_SONG_TAGS = 32;
export const MAX_HOST_SONG_TAG_LENGTH = 80;
export const MAX_HOST_SONG_NOTES_LENGTH = 3000;

export type HostSongAnnotations = { tags: string[]; notes: string };

export function songTagKey(tag: string): string {
  return tag.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase();
}

/** Tags are editable phrases. Preserve the first spelling of duplicate tags. */
export function parseHostSongAnnotations(value: unknown): HostSongAnnotations | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== 2 || !Array.isArray(record.tags) || record.tags.length > MAX_HOST_SONG_TAGS ||
      typeof record.notes !== 'string' || record.notes.length > MAX_HOST_SONG_NOTES_LENGTH ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\uFFFD]/u.test(record.notes)) return null;
  const tags = new Map<string, string>();
  for (const tag of record.tags) {
    if (typeof tag !== 'string' || tag.length > MAX_HOST_SONG_TAG_LENGTH || /[,\p{Cc}\uFFFD]/u.test(tag) || !tag.trim()) return null;
    const label = tag.normalize('NFC').trim().replace(/\s+/gu, ' ');
    const key = songTagKey(label);
    if (!tags.has(key)) tags.set(key, label);
  }
  return { tags: [...tags.values()], notes: record.notes.replace(/\r\n?/gu, '\n') };
}
