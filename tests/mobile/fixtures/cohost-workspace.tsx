import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { IonApp, setupIonicReact } from '@ionic/react';
import '@ionic/react/css/core.css';
import { MobileApp } from '../../../src/mobile/MobileApp';
import type { SubscribedCatalogSource } from '../../../src/domain/guest-sources';
import type {
  CohostAction, CohostConnection, CohostRoomIdentity, CohostSnapshot, CohostSong, CohostState,
} from '../../../src/mobile/cohost-connection';
import '../../../src/mobile/typography.css';

type Command = { action: CohostAction; revision: number };
const singers = ['Marin', 'Riley', 'Devon', 'Sam', 'Lee', 'Avery', 'Charlie']
  .map((name, index) => ({ id: 'singer-' + index, name }));
const songs: readonly CohostSong[] = [
  { id: 'first-song', title: 'First Song', artist: 'The Practice Band', source: 'local' },
  { id: 'second-song', title: 'Second Song', artist: 'The Practice Band', source: 'local' },
  { id: 'replacement-song', title: 'Replacement Song', artist: 'Another Practice Band', source: 'local' },
  { id: 'karafun-replacement', title: 'KaraFun Replacement', artist: 'Another Practice Band', source: 'karafun' },
  { id: 'partytyme-replacement', title: 'Party Tyme Replacement', artist: 'Another Practice Band', source: 'partytyme' },
  { id: 'unknown-replacement', title: 'Unknown Replacement', artist: 'Another Practice Band' },
];
let snapshot: CohostSnapshot = {
  revision: 10, volume: .8, canPlayNext: true, liveQueueEnabled: false,
  subscribedSources: ['karafun'],
  playback: {
    requestId: 'playing-request', title: 'On the Stage', artist: 'The Practice Band',
    source: 'karafun', singers: ['Marin'], status: 'playing', positionSeconds: 30, durationSeconds: 180,
    stems: [{ id: 'guide-vocal', label: 'Guide vocal', volume: .5 }],
  },
  queue: songs.slice(0, 2).map((song, index) => ({
    id: 'request-' + index, song, status: 'accepted', leadSingerId: singers[index].id, partnerIds: [],
    singers: [singers[index]], canMove: true, canEdit: true, canRemove: true,
  })),
  singers,
};
let state: CohostState = { kind: 'unavailable' };
const listeners = new Set<() => void>();
const commands: Command[] = [];
const rooms: CohostRoomIdentity[] = [];

function publish(kind: CohostState['kind']) {
  state = kind === 'unavailable' ? { kind } : { kind, snapshot };
  for (const listener of listeners) listener();
}

function restartPerformance(requestId: string) {
  if (!snapshot.playback) throw new Error('There is no active performance to restart.');
  snapshot = {
    ...snapshot, revision: snapshot.revision + 1,
    playback: { ...snapshot.playback, requestId, positionSeconds: 0 },
  };
  publish('ready');
}

function setSubscribedSources(subscribedSources?: SubscribedCatalogSource[]) {
  snapshot = { ...snapshot, subscribedSources };
  publish('ready');
}

const connection: CohostConnection = {
  getState: () => state,
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  async searchSongs(query, signal) {
    if (signal.aborted) throw signal.reason;
    return songs.filter(song => song.title.toLowerCase().includes(query.toLowerCase()));
  },
  async command(action, expectedRevision) {
    if (state.kind !== 'ready' || expectedRevision !== snapshot.revision) throw new Error('The show changed. Try again.');
    commands.push({ action, revision: expectedRevision });
    const { playback } = snapshot;
    switch (action.type) {
      case 'play':
        if (playback) throw new Error('A song is already playing.');
        snapshot = { ...snapshot, playback: {
          requestId: 'next-request', title: 'Next on Stage', artist: 'The Practice Band', singers: ['Riley'],
          status: 'playing', positionSeconds: 0, durationSeconds: 240, stems: [],
        } };
        break;
      case 'pause':
      case 'resume':
        if (playback?.requestId !== action.requestId) throw new Error('Playback changed.');
        snapshot = { ...snapshot, playback: { ...playback, status: action.type === 'pause' ? 'paused' : 'playing' } };
        break;
      case 'skip':
        if (playback?.requestId !== action.requestId) throw new Error('Playback changed.');
        snapshot = { ...snapshot, playback: null };
        break;
      case 'seek':
        if (playback?.requestId !== action.requestId) throw new Error('Playback changed.');
        snapshot = { ...snapshot, playback: { ...playback, positionSeconds: action.seconds } };
        break;
      case 'volume':
        snapshot = { ...snapshot, volume: action.volume };
        break;
      case 'stem-volume':
        if (playback?.requestId !== action.requestId) throw new Error('Playback changed.');
        snapshot = { ...snapshot, playback: {
          ...playback, stems: playback.stems.map(stem => stem.id === action.stemId ? { ...stem, volume: action.volume } : stem),
        } };
        break;
      case 'move-request': {
        const entry = snapshot.queue.find(row => row.id === action.requestId);
        const queue = snapshot.queue.filter(row => row.id !== action.requestId);
        const anchor = queue.findIndex(row => row.id === action.anchorId);
        if (!entry || anchor < 0) throw new Error('The queue changed.');
        queue.splice(anchor + Number(action.position === 'after'), 0, entry);
        snapshot = { ...snapshot, queue };
        break;
      }
      case 'remove-request':
        snapshot = { ...snapshot, queue: snapshot.queue.filter(row => row.id !== action.requestId) };
        break;
      case 'edit-request': {
        const song = songs.find(row => row.id === action.versionId);
        if (!song) throw new Error('The song is no longer available.');
        snapshot = { ...snapshot, queue: snapshot.queue.map(row => row.id === action.requestId ? {
          ...row, song, partnerIds: action.partnerIds, singers: snapshot.singers.filter(singer =>
            singer.id === row.leadSingerId || action.partnerIds.includes(singer.id)),
        } : row) };
        break;
      }
      case 'rename-singer': {
        const renamed = { id: action.singerId, name: action.name };
        const update = (singer: { id: string; name: string }) => singer.id === renamed.id ? renamed : singer;
        snapshot = { ...snapshot, singers: snapshot.singers.map(update),
          queue: snapshot.queue.map(row => ({ ...row, singers: row.singers.map(update) })) };
        break;
      }
      case 'live-queue':
        snapshot = { ...snapshot, liveQueueEnabled: action.enabled };
        break;
    }
    snapshot = { ...snapshot, revision: expectedRevision + 1 };
    publish('ready');
  },
};

// The fixture bundle is built separately and never included in mobile releases.
export type CohostFixture = {
  publish: typeof publish;
  restartPerformance: typeof restartPerformance;
  setSubscribedSources: typeof setSubscribedSources;
  readonly revision: number;
  commands: readonly Command[];
  rooms: readonly CohostRoomIdentity[];
  platform: string;
};
declare global {
  interface Window { cohostFixture: CohostFixture }
}
window.cohostFixture = {
  publish, restartPerformance, setSubscribedSources, get revision() { return snapshot.revision; }, commands, rooms, platform: Capacitor.getPlatform(),
};
setupIonicReact({ animated: false });
createRoot(document.getElementById('root')!).render(<IonApp>
  <MobileApp connectCohost={room => { rooms.push(room); return connection; }} />
</IonApp>);
