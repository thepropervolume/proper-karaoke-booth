import type { AppearanceFont } from '../domain/appearance-font';
import type { BoothTheme } from '../domain/booth-workspace-settings';

export type SingerQueuePerson = { name: string; points?: number; songsSung?: number };
export type SingerQueueTurn = { singers: SingerQueuePerson[]; title: string; artist: string };
export type SingerQueueUpcoming = SingerQueueTurn & { position: number; status: 'queued' | 'preparing' | 'waiting' };
export type QueuePageDirection = -1 | 1;

/** Projection for a public screen. Credentials, local paths and internal IDs stay in main. */
export type SingerQueueDisplayState = {
  content: 'rotation' | 'all-singers';
  now: (SingerQueueTurn & { status: 'playing' | 'paused' }) | null;
  next: (SingerQueueTurn & { status: 'ready' | 'preparing' }) | null;
  upcoming: SingerQueueUpcoming[];
  upcomingCount: number;
  roster: SingerQueuePerson[];
  showPoints: boolean;
  showSongsSung: boolean;
  largeText: boolean;
  autoCycle: boolean;
  resetKey: number;
  boothName: string;
  logo: string | null;
  banner: { text: string; position: 'top' | 'bottom'; expiresAt: string } | null;
  roomQrUrl: string | null;
  theme: BoothTheme;
  fontFamily: AppearanceFont;
};
