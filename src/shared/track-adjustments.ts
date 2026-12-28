export type TrackAdjustmentKind = 'key' | 'tempo';
export type TrackAdjustmentScope = 'track' | 'singer';
export type TrackAdjustmentState = 'empty' | 'checking' | 'unavailable' | 'ready' | 'applying' | 'unconfirmed';

export const TRACK_ADJUSTMENT_LIMITS = {
  key: { min: -6, max: 6, step: 1, original: 0 },
  tempo: { min: 75, max: 125, step: 1, original: 100 },
} as const;

export type SingerRequestAdjustments = Partial<Record<TrackAdjustmentKind, number>>;
export const GUEST_REQUEST_ADJUSTMENTS_HEADER = 'x-tpv-guest-request-adjustments';
export const GUEST_REQUEST_ADJUSTMENTS_ALL_SOURCES_HEADER = 'x-tpv-guest-request-adjustments-all-sources';

export function isTrackAdjustmentValue(kind: TrackAdjustmentKind, value: unknown): value is number {
  const { min, max, step } = TRACK_ADJUSTMENT_LIMITS[kind];
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max && (value - min) % step === 0;
}

export function isSingerRequestAdjustments(value: unknown): value is SingerRequestAdjustments {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return keys.length > 0 && keys.every(key => (key === 'key' || key === 'tempo') &&
    isTrackAdjustmentValue(key, (value as Record<string, unknown>)[key]));
}

/** These sources all play through the desktop's audio-adjustable video player. */
export function supportsSingerRequestAdjustments(source?: string, unavailable?: boolean): boolean {
  return !unavailable && (source === undefined || source === 'local' || source === 'dropbox' || source === 'youtube' || source === 'karaokenerds');
}

export type TrackAdjustmentValue = {
  state: TrackAdjustmentState;
  value: number;
  target: number | null;
  reason: string;
};

export type TrackAdjustmentSnapshot = {
  generation: string | null;
  trackTitle: string;
  artist: string;
  singer: string;
  canSaveForSinger: boolean;
  key: TrackAdjustmentValue;
  tempo: TrackAdjustmentValue;
};

export const EMPTY_TRACK_ADJUSTMENTS: TrackAdjustmentSnapshot = {
  generation: null,
  trackTitle: '',
  artist: '',
  singer: '',
  canSaveForSinger: false,
  key: { state: 'empty', value: 0, target: null, reason: 'Load a song to adjust its key.' },
  tempo: { state: 'empty', value: 100, target: null, reason: 'Load a song to adjust its tempo.' },
};

export type TrackAdjustmentSelection = { generation: string; kind: TrackAdjustmentKind };
export type TrackAdjustmentChange = TrackAdjustmentSelection & { value: number };
export type TrackAdjustmentSave = TrackAdjustmentSelection & { scope: TrackAdjustmentScope };

export type TrackAdjustmentsBridge = {
  get(): Promise<TrackAdjustmentSnapshot>;
  subscribe(callback: (state: TrackAdjustmentSnapshot) => void): () => void;
  apply(input: TrackAdjustmentChange): Promise<void>;
  save(input: TrackAdjustmentSave): Promise<void>;
  check(input: TrackAdjustmentSelection): Promise<void>;
};

export type DisplayTrackAdjustment = { generation: string; revision: number; tempo: number; key?: { revision: number; value: number } };
