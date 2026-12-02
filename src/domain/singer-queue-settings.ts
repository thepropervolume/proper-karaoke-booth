export type QueueDisplayContent = 'rotation' | 'all-singers';

export type SingerQueueSettings = {
  showQueueBetweenSongs: boolean;
  showIntermissionPoints: boolean;
  showIntermissionSongsSung: boolean;
  queueDisplayContent: QueueDisplayContent;
  showQueueDisplayPoints: boolean;
  showQueueDisplaySongsSung: boolean;
  queueDisplayLargeText: boolean;
  queueDisplayAutoCycle: boolean;
};

export const DEFAULT_SINGER_QUEUE_SETTINGS: SingerQueueSettings = {
  showQueueBetweenSongs: false,
  showIntermissionPoints: false,
  showIntermissionSongsSung: false,
  queueDisplayContent: 'rotation',
  showQueueDisplayPoints: false,
  showQueueDisplaySongsSung: false,
  queueDisplayLargeText: false,
  queueDisplayAutoCycle: false,
};

export function isQueueDisplayContent(value: unknown): value is QueueDisplayContent {
  return value === 'rotation' || value === 'all-singers';
}

export function validateSingerQueueSettings(value: Record<string, unknown>): void {
  for (const [key, fallback] of Object.entries(DEFAULT_SINGER_QUEUE_SETTINGS)) {
    if (typeof fallback === 'boolean' && typeof value[key] !== 'boolean')
      throw new Error(`Invalid display setting ${key}. Use true or false.`);
  }
  if (!isQueueDisplayContent(value.queueDisplayContent))
    throw new Error('Invalid Queue Display content. Choose Upcoming queue or All Singers.');
}
