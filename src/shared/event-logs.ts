import type { BoothTheme } from '../domain/booth-workspace-settings';
import type { AccentColor } from '../domain/settings';

export const EVENT_LEVELS = ['debug', 'info', 'success', 'warning', 'error'] as const;
export type EventLevel = typeof EVENT_LEVELS[number];
export type BoothEvent = {
  time: string;
  level: EventLevel;
  category: string;
  message: string;
  context?: string;
  source?: string;
};
export type EventLogAppearance = { theme: BoothTheme; accent: AccentColor };
export type EventLogView = EventLogAppearance & { events: BoothEvent[]; context: string | null; focus: number };
export type EventLogsBridge = {
  current(): Promise<EventLogView>;
  subscribe(callback: (value: EventLogView) => void): () => void;
};
