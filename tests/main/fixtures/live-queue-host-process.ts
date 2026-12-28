/** Owned subprocess fixture. It cannot contact a public service or start media. */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createInitialState, type ShowState } from '../../../src/domain';
import { DEFAULT_SETTINGS } from '../../../src/domain/settings';
import { InternetQueueClient } from '../../../src/main/internet-queue-client';
import { RemoteAuthorityCoordinator } from '../../../src/main/remote-authority-coordinator';
import { Store } from '../../../src/main/store';
import { recoveryLoopbackFetch } from '../../helpers/recovery-loopback-fetch';

const [profile, rawPort, mode] = process.argv.slice(2);
if (!profile || !['start', 'startup'].includes(mode)) throw new Error('Invalid fixture arguments.');
const store = new Store<ShowState>(join(profile, 'show.sqlite'));
let state = store.load() ?? createInitialState('recovery-process-show', randomUUID());
state = { ...state, hostEpoch: randomUUID(), playback: null };
if (!state.versions.length) state.versions.push({ id: 'synthetic-recording', title: 'Original Test Song', artist: 'Fictional Artist', rating: 'clean' });
store.save(state);
const coordinator = new RemoteAuthorityCoordinator(store, () => DEFAULT_SETTINGS, next => { state = next; });
const client = new InternetQueueClient({ coordinator,
  configurationFile: join(profile, 'connection.json'), suggestedSlug: () => 'crash-recovery-fixture',
  fetch: recoveryLoopbackFetch(Number(rawPort)),
  recovery: { file: join(profile, 'recovery.json'), showIdentity: () => state.showId,
    preferences: () => ({ autoEnableLiveQueue: true, smartLiveQueueRecovery: true }) },
});
process.on('message', value => {
  if (!value || typeof value !== 'object' || !('action' in value)) return;
  if (value.action === 'inspect') process.send?.({ type: 'inspection', requests: state.requests.length, playback: state.playback ?? null });
  if (value.action === 'alert' && 'singerId' in value && typeof value.singerId === 'string') {
    const count = client.sendDjAlert({ commandId: 'synthetic-pre-crash-alert', body: 'Synthetic pre-crash alert', target: value.singerId });
    process.send?.({ type: 'alerted', count });
  }
  if (value.action === 'stop') void client.stop().then(() => {
    process.send?.({ type: 'stopped', state: client.status().state });
    return client.shutdown();
  }).then(() => { store.close(); process.disconnect(); }, () => process.exit(1));
});
void (mode === 'start' ? client.start({ slug: 'crash-recovery-fixture' }) : client.startup()).then(() => {
  const status = client.status();
  process.send?.({ type: 'ready', state: status.state, message: status.message });
}, () => { process.send?.({ type: 'failed' }); process.exit(1); });
