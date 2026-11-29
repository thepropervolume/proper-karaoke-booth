export type CacheUsage = {
  bytes: number;
  videos: number;
  lyricKits: number;
  partial: boolean;
};

export type CacheCleanupNotice = { id: string; message: string };
