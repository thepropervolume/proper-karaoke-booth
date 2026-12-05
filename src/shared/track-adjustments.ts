export type TrackAdjustmentKind = 'key' | 'tempo';
export type TrackAdjustmentScope = 'track' | 'singer';
export type TrackAdjustmentState = 'empty' | 'checking' | 'unavailable' | 'ready' | 'applying' | 'unconfirmed';

export const TRACK_ADJUSTMENT_LIMITS = {
  key: { min: -6, max: 6, step: 1, original: 0 },
  tempo: { min: 75, max: 125, step: 1, original: 100 },
} as const;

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
