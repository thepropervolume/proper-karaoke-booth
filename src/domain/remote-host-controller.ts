import { performerIds } from './performers';
import { orderedFuture, type ShowState, type SongRequest } from './index';
import type { RotationMode } from './settings';

export const MIN_CONTROLLER_PASSWORD_LENGTH = 4;
export type RemoteHostSettingsStatus = { username: string; url: string | null; interfaces: string[]; certificate: string; privateKey: string; canRevealPassword?: true };
export type RemoteHostStart = { address: string; hostname: string; port: number };
export type RemoteHostSettingsBridge = {
  status(): Promise<RemoteHostSettingsStatus>;
  setCredentials(input: { username: string; password: string }): Promise<RemoteHostSettingsStatus>;
  revealPassword(): Promise<string>;
  chooseFile(kind: 'certificate' | 'privateKey'): Promise<RemoteHostSettingsStatus>;
  start(input: RemoteHostStart): Promise<RemoteHostSettingsStatus>;
  stop(): Promise<RemoteHostSettingsStatus>;
  open(): Promise<void>;
  copyUrl(): Promise<void>;
};

export type HostControllerAction = 'play-pause' | 'stop' | 'skip' | 'approve' | 'decline';
export type HostControllerCommand = {
  action: HostControllerAction; revision: number; showId: string; epoch: string; requestId?: string;
};
type HostControllerTrack = { id: string; title: string; artist: string; singer: string };
export type HostControllerShow = {
  showId: string; epoch: string; revision: number;
  playback: (HostControllerTrack & { status: 'playing' | 'paused' }) | null;
  upcoming: HostControllerTrack[]; pending: HostControllerTrack[];
};

export function projectHostControllerShow(state: ShowState, rotation: RotationMode, now: number): HostControllerShow {
  const versions = new Map(state.versions.map(version => [version.id, version]));
  const names = new Map(state.singers.map(singer => [singer.id, singer.name]));
  const request = (value: SongRequest) => {
    const version = versions.get(value.versionId);
    const singer = performerIds(value).map(id => id ? names.get(id) : undefined).filter(Boolean).join(' & ');
    return { id: value.id, title: version?.title.slice(0, 500) ?? 'Unavailable song', artist: version?.artist.slice(0, 500) ?? '',
      singer: singer.slice(0, 250) };
  };
  const requestPlaying = state.requests.find(value => value.id === state.playback?.requestId);
  const staged = state.requests.find(value => value.id === state.stagedRequestId && value.status === 'staged');
  const next = orderedFuture(state, rotation, now).filter(value => value.status === 'accepted');
  return { showId: state.showId, epoch: state.hostEpoch, revision: state.revision,
    playback: requestPlaying && state.playback ? { ...request(requestPlaying), status: state.playback.status } : null,
    upcoming: (staged ? [staged, ...next] : next).slice(0, 50).map(request),
    pending: state.requests.filter(value => value.status === 'pending').slice(0, 50).map(request) };
}
