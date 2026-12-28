import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { GuestSessionRejected, JoinIdentityRejected, JoinRevisionConflict, SingerClient, takeInvitation, type GuestJoinIdentity, type GuestSnapshot, type GuestTransport, type GuestView, type Song } from '../../src/remote/client';
import { httpsGuestTransport } from '../../src/remote/transport';
import { SINGER_ON_HOLD } from '../../src/domain/singer-availability';

const show = (): GuestSnapshot => ({ showId: 'show-123', hostEpoch: 'epoch-123', revision: 4, singerId: 'singer-123', singerName: 'Sam',
  catalog: [{ id: 'song-123', title: 'Popular', artist: 'Nada Surf' }], catalogNextOffset: null, requests: [] });
const secrets = () => { let i = 0; return () => `secret-${++i}`; };
function fake(): GuestTransport {
  return { admission: async () => ({ showId: 'show-123', hostEpoch: 'epoch-123', revision: 4 }),
    join: async () => ({ session: 'private-session', singerId: 'singer-123' }), resume: async () => ({ session: 'fresh-session', singerId: 'singer-123' }),
    snapshot: async () => show(), catalog: async () => ({ revision: 4, items: [], nextOffset: null }),
    submit: async () => ({ ok: true, revision: 5 }), withdraw: async () => ({ ok: true, revision: 5 }), submitMissing: async () => ({ ok: true, revision: 4 }), outcome: async () => null };
}
const listen = () => {};

test('the same browser keeps a private proof for the same show and normalized name', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value)
  } });
  const transport = fake();
  let showId = 'show-123', identity: GuestJoinIdentity | undefined;
  transport.admission = async () => ({ showId, hostEpoch: 'epoch-123', revision: 4, singerIdentity: true });
  transport.join = async (_invitation, _joinId, _resumeSecret, _name, _revision, proof) => {
    identity = proof;
    return { session: 'private-session', singerId: 'singer-123' };
  };
  async function join(name: string, options?: Parameters<SingerClient['join']>[2]) {
    const client = new SingerClient(transport, 'invite', secrets());
    await client.join(name, listen, options);
    assert.equal(client.state().joined, true);
    assert.doesNotMatch(JSON.stringify(client.state()), /private-session|secret-/);
    return identity;
  }
  try {
    const first = (await join('  Sam Lee  '))?.deviceProof ?? '';
    assert.match(first, /^[A-Za-z0-9_-]{43}$/);
    assert.equal((await join('Ｓａｍ     LEE'))?.deviceProof, first);
    assert.notEqual((await join('Alex Lee'))?.deviceProof, first);
    showId = 'show-456';
    assert.notEqual((await join('Sam Lee'))?.deviceProof, first);
    assert.equal(values.size, 1);
    assert.doesNotMatch(JSON.stringify([...values]), /Sam Lee|show-123|show-456/);
    showId = 'show-123';
    values.clear();
    assert.notEqual((await join('Sam Lee'))?.deviceProof, first);
    const guest = await join('Sam Lee');
    assert.deepEqual(await join('Sam Lee', { accountToken: 'A'.repeat(43) }), { deviceProof: guest?.deviceProof, accountToken: 'A'.repeat(43) });
    assert.deepEqual(await join('Sam Lee', { accountToken: 'A'.repeat(43), sharedDevice: true }), {});
  } finally {
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('a name conflict preserves no pending session and lets the singer choose another name', async () => {
  const transport = fake(), names: string[] = [];
  transport.admission = async () => ({ showId: 'show-123', hostEpoch: 'epoch-123', revision: 4, singerIdentity: true });
  transport.join = async (_invite, _id, _secret, name) => {
    names.push(name);
    if (name === 'Sam') throw new JoinIdentityRejected('NAME_TAKEN');
    return { session: 'private-session', singerId: 'singer-123' };
  };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen, { sharedDevice: true });
  assert.equal(client.state().joinUncertain, false);
  assert.equal(client.state().message, 'That singer name is already in use. Choose a different name to join.');
  await client.join('Morgan', listen, { sharedDevice: true });
  assert.deepEqual(names, ['Sam', 'Morgan']);
  assert.equal(client.state().joined, true);
});

test('LAN sends the negotiated device proof in a join header without sending an account token', async () => {
  const received: { url: string; headers: Headers; body: string }[] = [];
  const deviceProof = 'B'.repeat(43), accountToken = 'A'.repeat(43);
  const transport = httpsGuestTransport('https://example.test', async (url, init) => {
    received.push({ url: String(url), headers: new Headers(init?.headers), body: String(init?.body) });
    const payload = String(url).endsWith('/admission')
      ? { showId: 'show-123', hostEpoch: 'epoch-123', revision: 4, singerIdentity: true }
      : { session: 'C'.repeat(43), singerId: 'singer-123' };
    return Response.json(payload);
  });
  assert.equal((await transport.admission('invite')).singerIdentity, true);
  await transport.join('invite', 'join-id', 'resume-secret', 'Sam', 4, { deviceProof, accountToken });
  assert.equal(received[0].headers.get('x-tpv-singer-identity'), '1');
  assert.equal(received[0].headers.get('x-tpv-singer-device'), null);
  assert.equal(received[1].headers.get('x-tpv-singer-identity'), '1');
  assert.equal(received[1].headers.get('x-tpv-singer-device'), deviceProof);
  assert.ok(received.every(entry => !entry.headers.has('x-tpv-cohost-account') && !entry.url.includes(deviceProof) && !entry.body.includes(deviceProof)));
});

test('a held guest sees how to return and does not submit a timed availability call', async () => {
  const transport = fake();
  transport.snapshot = async () => ({ ...show(), unavailableUntilMs: SINGER_ON_HOLD });
  transport.setAvailability = async () => assert.fail('Only the host can return a held guest');
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  await client.setAvailability(0, listen);
  assert.match(client.state().message, /Ask the host/);
  assert.equal(client.state().uncertain, false);
});

test('an uncertain applause checks its original receipt before another applause', async () => {
  const transport = fake();
  let sent: unknown, calls = 0, outcomeId = '';
  transport.applaud = async (_session, command) => { sent = command; calls++; throw new Error('lost response'); };
  transport.outcome = async (_session, id) => { outcomeId = id; return { ok: true, revision: 5 }; };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  await client.applaud(listen);
  await client.applaud(listen);
  assert.equal(calls, 1);
  assert.deepEqual(Object.keys(sent as object).sort(), ['commandId', 'expectedRevision', 'hostEpoch', 'showId']);
  assert.equal(client.state().uncertain, true);
  await client.checkOutcome(listen);
  assert.equal(outcomeId, 'secret-3');
  assert.equal(client.state().uncertain, false);
  assert.deepEqual(client.state().confirmedInteraction, { sequence: 1, kind: 'applause' });
  await client.refresh(listen);
  assert.deepEqual(client.state().confirmedInteraction, { sequence: 1, kind: 'applause' });
});

test('join retries a lost response with exactly the same identity and never exposes secrets in view', async () => {
  const transport = fake(), calls: unknown[][] = [];
  transport.join = async (...args) => { calls.push(args); if (calls.length === 1) throw new Error('disconnected'); return { session: 'private-session', singerId: 'singer-123' }; };
  const client = new SingerClient(transport, 'private-invite', secrets());
  await client.join('Sam', listen);
  assert.equal(client.state().joinUncertain, true);
  await client.join('Other', listen);
  assert.equal(calls.length, 1);
  await client.join('Sam', listen);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(client.state().snapshot?.singerName, 'Sam');
  assert.doesNotMatch(JSON.stringify(client.state()), /private-(invite|session)|secret-/);
});

test('uncertain request is never replayed; outcome lookup and reconnect retain the original command', async () => {
  const transport = fake(); let submits = 0, outcomeId = '', resume = '';
  transport.submit = async () => { submits++; throw new Error('lost response'); };
  transport.outcome = async (_session, id) => { outcomeId = id; return { ok: true, revision: 5 }; };
  transport.resume = async secret => { resume = secret; return { session: 'new-session', singerId: 'singer-123' }; };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  await client.request('song-123', listen);
  assert.equal(client.state().uncertain, true);
  await client.request('song-123', listen);
  assert.equal(submits, 1);
  await client.reconnect(listen);
  await client.checkOutcome(listen);
  assert.equal(resume, 'secret-2');
  assert.equal(outcomeId, 'secret-3');
  assert.equal(client.state().uncertain, false);
  assert.deepEqual(client.state().confirmedInteraction, { sequence: 1, kind: 'song' });
  await client.refresh(listen);
  assert.deepEqual(client.state().confirmedInteraction, { sequence: 1, kind: 'song' });
});

test('a proven rolled-back join conflict can acquire a fresh revision and retry', async () => {
  const transport = fake(); const revisions: number[] = []; let admission = 0;
  transport.admission = async () => ({ showId: 'show-123', hostEpoch: 'epoch-123', revision: ++admission, singerIdentity: true });
  transport.join = async (_invite, _id, _secret, _name, revision) => { revisions.push(revision); if (revisions.length === 1) throw new JoinRevisionConflict(); return { session: 'private-session', singerId: 'singer-123' }; };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  assert.equal(client.state().joinUncertain, false);
  assert.equal(client.state().message, 'The show changed while you joined. Please try again.');
  await client.join('Sam', listen);
  assert.deepEqual(revisions, [1, 2]); assert.equal(client.state().joined, true);
});

test('an older room conflict lets singers retry with another name without guessing the cause', async () => {
  const transport = fake();
  transport.join = async (_invite, _id, _secret, name) => {
    if (name === 'Sam') throw new JoinRevisionConflict();
    return { session: 'private-session', singerId: 'singer-123' };
  };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  assert.equal(client.state().message, 'Could not join under that name. Try again or choose a different name.');
  assert.equal(client.state().joinUncertain, false);
  await client.join('Sam #2', listen);
  assert.equal(client.state().joined, true);
});

test('missing-song request sends no singer identity and resolves uncertain delivery using its original receipt', async () => {
  const transport = fake(); let sent: unknown, outcomeId = '', calls = 0;
  transport.submitMissing = async (_session, command) => { sent = command; calls++; throw new Error('lost response'); };
  transport.outcome = async (_session, id) => { outcomeId = id; return { ok: true, revision: 4 }; };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen); await client.requestMissing('  Popular  ', '  Nada Surf ', listen);
  assert.deepEqual(sent, { commandId: 'secret-3', title: 'Popular', artist: 'Nada Surf' });
  await client.requestMissing('Other', '', listen); assert.equal(calls, 1);
  await client.checkOutcome(listen); assert.equal(outcomeId, 'secret-3');
  assert.equal(client.state().message, 'Missing-song request sent to the host.');
});

test('a changed catalog revision restarts the visible list instead of appending a stale page', async () => {
  const transport = fake(); let loads = 0;
  transport.snapshot = async () => { loads++; return { ...show(), revision: loads === 1 ? 4 : 5, catalogNextOffset: loads === 1 ? 50 : null }; };
  transport.catalog = async () => ({ revision: 5, items: [{ id: 'stale', title: 'Stale', artist: '' }], nextOffset: null });
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen); await client.more(listen);
  assert.equal(client.state().snapshot?.revision, 5);
  assert.deepEqual(client.state().songs.map(song => song.id), ['song-123']);
});

test('a new library order at the same show revision refreshes before appending another page', async () => {
  const transport = fake();
  const firstOrder = 'a'.repeat(64), updatedOrder = 'b'.repeat(64);
  const oldFirst = { id: 'old-first', title: 'Old first result', artist: '' };
  const newFirst = { id: 'new-first', title: 'New first result', artist: '' };
  let snapshots = 0;
  transport.snapshot = async () => {
    const first = snapshots++ === 0;
    return { ...show(), catalog: [first ? oldFirst : newFirst], catalogNextOffset: 50, catalogVersion: first ? firstOrder : updatedOrder };
  };
  transport.catalog = async () => ({ revision: 4, items: [oldFirst], nextOffset: null, catalogVersion: updatedOrder });
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  await client.more(listen);
  assert.equal(snapshots, 2);
  assert.equal(client.state().snapshot?.catalogVersion, updatedOrder);
  assert.deepEqual(client.state().songs.map(song => song.id), [newFirst.id, oldFirst.id]);
});

test('invitation fragment is erased and HTTPS transport keeps bearer credentials out of URLs', async () => {
  let replaced = '';
  const invite = takeInvitation({ hash: '#invite=abc', pathname: '/join', search: '?x=1' } as Location,
    { replaceState: (_data: unknown, _unused: string, url?: string | URL | null) => { replaced = String(url); } } as History);
  assert.equal(invite, 'abc'); assert.equal(replaced, '/join?x=1');
  assert.throws(() => httpsGuestTransport('http://example.test'), /HTTPS/);
  let url = '', options: RequestInit | undefined;
  const transport = httpsGuestTransport('https://example.test', async (input, init) => { url = String(input); options = init; return new Response(JSON.stringify(show()), { status: 200 }); });
  await transport.snapshot('private-session');
  assert.equal(url, 'https://example.test/api/v1/snapshot');
  assert.equal((options?.headers as Record<string, string>).Authorization, 'Bearer private-session');
  assert.equal(options?.referrerPolicy, 'strict-origin'); assert.equal(options?.credentials, 'omit');
  const conflict = httpsGuestTransport('https://example.test', async () => new Response(JSON.stringify({ error: 'REVISION_CONFLICT' }), { status: 409 }));
  await assert.rejects(conflict.join('invite', 'join', 'resume', 'Sam', 1), JoinRevisionConflict);
  const unknown = httpsGuestTransport('https://example.test', async () => new Response(JSON.stringify({ error: 'other' }), { status: 409 }));
  await assert.rejects(unknown.join('invite', 'join', 'resume', 'Sam', 1), error => !(error instanceof JoinRevisionConflict));
});

test('uncertain withdrawal recovers its receipt without resending or a singer identity', async () => {
  const transport = fake(); let sent: unknown, calls = 0, outcomeId = '';
  transport.snapshot = async () => ({ ...show(), requests: [{ id: 'request-123', versionId: 'song-123', status: 'accepted' }] });
  transport.withdraw = async (_session, command) => { sent = command; calls++; throw new Error('lost response'); };
  transport.outcome = async (_session, id) => { outcomeId = id; return { ok: true, revision: 5 }; };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen); await client.withdraw('request-123', listen);
  assert.deepEqual(sent, { commandId: 'secret-3', showId: 'show-123', hostEpoch: 'epoch-123', expectedRevision: 4, requestId: 'request-123' });
  await client.withdraw('request-123', listen); assert.equal(calls, 1);
  await client.checkOutcome(listen); assert.equal(outcomeId, 'secret-3'); assert.equal(client.state().message, 'Request withdrawn.');
});

test('the singer client sends withdrawal for the prepared request and refuses an active performance', async () => {
  const transport = fake();
  let status: GuestSnapshot['requests'][number]['status'] = 'staged';
  transport.snapshot = async () => ({ ...show(), requests: [
    { id: 'request-123', versionId: 'song-123', status },
    { id: 'request-playing', versionId: 'song-123', status: 'playing' },
  ] });
  const calls: string[] = [];
  transport.withdraw = async (_session, command) => { calls.push(command.requestId); status = 'withdrawn'; return { ok: true, revision: 5 }; };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  await client.withdraw('request-playing', listen);
  await client.withdraw('request-123', listen);
  assert.deepEqual(calls, ['request-123']);
  assert.equal(client.state().message, 'Request withdrawn.');
});


test('availability uses its own outcome receipt and never repeats an uncertain deadline update', async () => {
  const transport = fake(); let calls = 0, sent: unknown, outcomeId = '';
  transport.setAvailability = async (_session, command) => { calls++; sent = command; throw new Error('lost response'); };
  transport.outcome = async (_session, id) => { outcomeId = id; return { ok: true, revision: 5 }; };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  await client.setAvailability(0.5, listen); assert.equal(calls, 0);
  await client.setAvailability(60, listen);
  assert.deepEqual(sent, { commandId: 'secret-3', showId: 'show-123', hostEpoch: 'epoch-123', expectedRevision: 4, minutes: 60 });
  assert.equal(client.state().uncertain, true);
  await client.setAvailability(0, listen); await client.request('song-123', listen); assert.equal(calls, 1);
  await client.checkOutcome(listen); assert.equal(outcomeId, 'secret-3');
  assert.equal(client.state().message, 'Availability updated.'); assert.equal(client.state().uncertain, false);
});


test('server search ignores stale responses, pages current results, and survives refresh', async () => {
  const transport = fake(); const pending = new Map<string,(value: {revision:number;items:{id:string;title:string;artist:string}[];nextOffset:number|null})=>void>();
  let revision = 4, catalogCalls = 0;
  transport.snapshot = async () => ({ ...show(), revision });
  transport.catalog = async (_session, offset, _limit, query) => {
    catalogCalls++;
    if (query === 'older') return new Promise(resolve => pending.set('older', resolve));
    const items = [{id: offset ? 'next-song' : 'new-song', title: query ?? '', artist:'Artist'}];
    return { revision, items, nextOffset: offset ? null : 50 };
  };
  const client = new SingerClient(transport, 'invite', secrets()); await client.join('Sam', listen);
  const old = client.search('older', listen); await new Promise(resolve => setTimeout(resolve, 280));
  const recent = client.search('newer.', listen); await recent;
  pending.get('older')!({revision:4,items:[{id:'old-song',title:'old',artist:''}],nextOffset:null}); await old;
  assert.deepEqual(client.state().songs.map(s=>s.id),['new-song']);
  await client.more(listen); assert.deepEqual(client.state().songs.map(s=>s.id),['new-song','next-song']);
  revision++;
  const pages = catalogCalls;
  const views: GuestView[] = [];
  await client.refresh(view => views.push(view));
  assert.equal(catalogCalls, pages, 'A queue-only revision should not query the search provider again.');
  assert.equal(client.state().snapshot?.revision, 5);
  assert.ok(views.length && views.every(view => view.songs.length === 2 && !view.busy && !view.searching));
  assert.deepEqual(client.state().songs.map(s=>s.id), ['new-song','next-song']);
  assert.equal(client.state().songs[0].title,'newer');
  const submitted: { versionId: string; expectedRevision: number }[] = [];
  transport.submit = async (_session, command) => { submitted.push(command); return { ok: true, revision }; };
  assert.equal(await client.request('next-song', listen), true);
  assert.equal(submitted[0].expectedRevision, 5);
  assert.equal(submitted[0].versionId, 'next-song');
});


test('a failed snapshot preserves the last view and disables new commands until recovery', async () => {
  const transport = fake(); let fail = false, submits = 0;
  transport.snapshot = async () => {
    if (fail) throw new Error('Offline');
    return show();
  };
  transport.catalog = async () => ({ revision: 4, items: show().catalog, nextOffset: null });
  transport.submit = async () => { submits++; return { ok: true, revision: 5 }; };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  await client.search('popular', listen);
  const updatedAt = client.state().lastUpdatedAt;
  assert.ok(updatedAt);
  fail = true;
  await client.refresh(listen);
  assert.equal(client.state().joined, true);
  assert.equal(client.state().connection, 'stale');
  assert.equal(client.state().lastUpdatedAt, updatedAt);
  assert.equal(client.state().searching, false);
  assert.deepEqual(client.state().songs, show().catalog);
  assert.match(client.state().message, /connection unavailable/i);
  assert.equal(await client.request('song-123', listen), false);
  assert.equal(submits, 0);
  fail = false;
  await client.refresh(listen);
  assert.equal(client.state().connection, 'live');
  assert.equal(client.state().message, '');
  assert.equal(await client.request('song-123', listen), true);
  assert.equal(submits, 1);
});

test('load more renews an older host continuation without blanking the visible pages', async () => {
  const transport = fake(); let revision = 4;
  transport.snapshot = async () => ({ ...show(), revision });
  const offsets: number[] = [];
  transport.catalog = async (_session, offset) => {
    offsets.push(offset);
    return { revision, items: [{ id: `catalog-${offset}`, title: `Song ${offset}`, artist: 'Artist' }], nextOffset: offset < 100 ? offset + 50 : null };
  };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  await client.search('song', listen);
  await client.more(listen);
  revision++;
  await client.refresh(listen);
  const views: GuestView[] = [];
  await client.more(view => views.push(view));
  assert.deepEqual(offsets, [0, 50, 0, 50, 100]);
  assert.ok(views.every(view => view.songs.length >= 2));
  assert.deepEqual(client.state().songs.map(song => song.id), ['catalog-0', 'catalog-50', 'catalog-100']);
});

test('source changes and definitive unavailability renew the list without resubmitting', async () => {
  const transport = fake(); let sources: GuestSnapshot['sources'] = ['local', 'karaokenerds'], submits = 0;
  const provider = { id: 'provider-song', title: 'Provider', artist: 'Artist', source: 'karaokenerds' as const };
  const local = { ...show().catalog[0], source: 'local' as const };
  let catalog = [local, provider];
  transport.snapshot = async () => ({ ...show(), sources });
  transport.catalog = async () => ({ revision: 4, items: catalog, nextOffset: null });
  transport.submit = async () => {
    submits++;
    return { ok: false, code: 'NOT_AVAILABLE', message: 'Version is not available', revision: 4 };
  };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  await client.search('song', listen);
  sources = ['local']; catalog = [local];
  await client.refresh(listen);
  assert.deepEqual(client.state().songs, [local]);
  assert.equal(await client.request(provider.id, listen), false);
  assert.equal(submits, 0);
  catalog = [];
  assert.equal(await client.request(local.id, listen), false);
  assert.deepEqual(client.state().songs, []);
  assert.match(client.state().message, /recording is no longer available/i);
  assert.equal(submits, 1);
});


test('refresh renews a rejected bearer for the same admitted singer without replaying an uncertain write', async () => {
  const transport = fake();
  let rejected = false, resumes = 0, writes = 0;
  transport.snapshot = async session => {
    if (rejected && session === 'private-session') throw new GuestSessionRejected();
    return show();
  };
  transport.resume = async secret => {
    assert.equal(secret, 'secret-2');
    resumes++;
    return { session: 'fresh-session', singerId: 'singer-123' };
  };
  transport.submit = async () => { writes++; throw new Error('Lost reply'); };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  await client.request('song-123', listen);
  rejected = true;
  await client.refresh(listen);
  assert.equal(resumes, 1);
  assert.equal(writes, 1);
  assert.equal(client.state().uncertain, true);
  assert.equal(client.state().joined, true);
  assert.equal(client.state().connection, 'live');
  assert.equal(client.state().snapshot?.singerId, 'singer-123');
});

test('automatic resume rejects a different identity and is bounded during repeated refusal', async () => {
  const transport = fake();
  let rejected = false, resumes = 0;
  transport.snapshot = async session => {
    assert.equal(session, 'private-session');
    if (rejected) throw new GuestSessionRejected();
    return show();
  };
  transport.resume = async () => { resumes++; return { session: 'different', singerId: 'other-singer' }; };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  const lastUpdatedAt = client.state().lastUpdatedAt;
  rejected = true;
  await client.refresh(listen);
  await client.refresh(listen);
  assert.equal(resumes, 1);
  assert.equal(client.state().joined, true);
  assert.equal(client.state().connection, 'stale');
  assert.equal(client.state().lastUpdatedAt, lastUpdatedAt);
  assert.equal(client.state().snapshot?.singerId, 'singer-123');
});

test('ordinary polling stays live while a slow catalog refresh is outstanding', async () => {
  const transport = fake();
  let revision = 4, changed = false, defer = false;
  let release!: (page: Awaited<ReturnType<GuestTransport['catalog']>>) => void, started!: () => void;
  const loading = new Promise<void>(resolve => { started = resolve; });
  transport.snapshot = async () => ({ ...show(), revision, catalogVersion: (changed ? 'b' : 'a').repeat(64) });
  transport.catalog = async () => {
    if (!defer) return { revision, items: show().catalog, nextOffset: null };
    started();
    return new Promise(resolve => { release = resolve; });
  };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  await client.search('song', listen);
  changed = true; defer = true;
  const pending = client.refresh(listen);
  await loading;
  revision = 5;
  // Before the fix this refresh was skipped while catalog work held the polling lock.
  await client.refresh(listen);
  assert.equal(client.state().snapshot?.revision, 5);
  assert.equal(client.state().connection, 'live');
  assert.deepEqual(client.state().songs, show().catalog);
  release({ revision: 4, items: show().catalog, nextOffset: null });
  await pending;
});

test('load more does not suspend snapshots, and late pages cannot cross a host catalog change', async () => {
  const transport = fake();
  let changed = false;
  const local = { ...show().catalog[0], source: 'local' as const };
  const removed = { id: 'provider-song', title: 'Provider', artist: 'Artist', source: 'karafun' as const };
  transport.snapshot = async () => ({ ...show(), sources: changed ? ['local'] : ['local', 'karafun'],
    subscribedSources: changed ? [] : ['karafun'], catalogNextOffset: 50, catalogVersion: (changed ? 'b' : 'a').repeat(64) });
  let release!: (page: Awaited<ReturnType<GuestTransport['catalog']>>) => void, started!: () => void;
  const loading = new Promise<void>(resolve => { started = resolve; });
  transport.catalog = async () => {
    if (changed) return { revision: 4, items: [local], nextOffset: null, catalogVersion: 'b'.repeat(64) };
    started();
    return new Promise(resolve => { release = resolve; });
  };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  const pending = client.more(listen);
  await loading;
  changed = true;
  await client.refresh(listen);
  assert.deepEqual(client.state().snapshot?.sources, ['local']);
  release({ revision: 4, items: [removed], nextOffset: null, catalogVersion: 'a'.repeat(64) });
  await pending;
  assert.ok(!client.state().songs.some(song => song.id === removed.id));
});

test('source-scoped search and pagination are negotiated, and clearing invalidates a slow result', async () => {
  const transport = fake();
  let supported = false, delayed = false;
  transport.snapshot = async () => ({ ...show(), sources: ['local', 'karafun'], subscribedSources: ['karafun'],
    ...(supported ? { catalogSourceFilter: true as const } : {}) });
  const calls: Array<{ query?: string; source?: string; offset: number }> = [];
  let release!: (page: Awaited<ReturnType<GuestTransport['catalog']>>) => void, started!: () => void;
  const loading = new Promise<void>(resolve => { started = resolve; });
  transport.catalog = async (_session, offset, _limit, query, source) => {
    calls.push({ offset, query, source });
    if (delayed) { started(); return new Promise(resolve => { release = resolve; }); }
    return { revision: 4, items: [{ ...show().catalog[0], id: offset ? 'song-next' : 'song-123' }], nextOffset: offset ? null : 50 };
  };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  await client.search('  popular  ', listen, 'karafun');
  assert.equal(calls.at(-1)?.source, undefined, 'Old hosts must not receive a new wire field.');
  assert.equal(client.state().catalogSource, undefined);
  supported = true;
  await client.refresh(listen);
  assert.equal(client.state().catalogSource, 'karafun');
  assert.equal(calls.at(-1)?.source, 'karafun');
  await client.more(listen);
  assert.deepEqual(calls.at(-1), { offset: 50, query: 'popular', source: 'karafun' });
  delayed = true;
  const pending = client.search('different', listen, 'local');
  await loading;
  client.clearSearch(listen);
  release({ revision: 4, items: [{ ...show().catalog[0], id: 'late-song' }], nextOffset: null });
  await pending;
  assert.equal(client.state().catalogQuery, '');
  assert.equal(client.state().catalogSource, undefined);
  assert.deepEqual(client.state().songs, show().catalog);
});


test('a foreground wake supersedes a suspended read and ignores its late failure', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 10_000 });
  const transport = fake();
  let snapshots = 0, failOld!: (reason: Error) => void, started!: () => void;
  const loading = new Promise<void>(resolve => { started = resolve; });
  transport.snapshot = async () => {
    snapshots++;
    if (snapshots === 2) { started(); return new Promise((_, reject) => { failOld = reject; }); }
    return { ...show(), revision: snapshots === 1 ? 4 : 5 };
  };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  const old = client.refresh(listen);
  await loading;
  t.mock.timers.tick(60_000);
  await client.refresh(listen, { wake: true });
  assert.equal(client.state().lastUpdatedAt, 70_000);
  assert.equal(client.state().snapshot?.revision, 5);
  assert.equal(client.state().connection, 'live');
  failOld(new Error('Read cancelled while backgrounded'));
  await old;
  assert.equal(client.state().connection, 'live');
  assert.equal(client.state().joined, true);
});

test('a resumed snapshot checks the original uncertain command receipt automatically', async () => {
  const transport = fake();
  let commandId = '', writes = 0, checks = 0;
  transport.submit = async (_session, command) => { commandId = command.commandId; writes++; throw new Error('Response lost'); };
  transport.outcome = async (_session, id) => { assert.equal(id, commandId); checks++; return { ok: true, revision: 5 }; };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  await client.request('song-123', listen);
  assert.equal(client.state().uncertain, true);
  await client.refresh(listen, { wake: true });
  assert.equal(checks, 1);
  assert.equal(writes, 1, 'Receipt recovery must never repeat the command.');
  assert.equal(client.state().uncertain, false);
  assert.equal(client.state().connection, 'live');
});


test('explicit reconnect supersedes a suspended read and keeps the restored singer live', async () => {
  const transport = fake();
  let snapshots = 0, failOld!: (reason: Error) => void, started!: () => void, resumed = 0;
  const loading = new Promise<void>(resolve => { started = resolve; });
  transport.snapshot = async session => {
    snapshots++;
    if (snapshots === 2) { started(); return new Promise((_, reject) => { failOld = reject; }); }
    if (snapshots > 2) assert.equal(session, 'fresh-session');
    return show();
  };
  transport.resume = async () => { resumed++; return { session: 'fresh-session', singerId: 'singer-123' }; };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  const old = client.refresh(listen);
  await loading;
  await client.reconnect(listen);
  assert.equal(resumed, 1);
  assert.equal(client.state().connection, 'live');
  failOld(new Error('Old request failed'));
  await old;
  assert.equal(client.state().connection, 'live');
  assert.equal(client.state().joined, true);
});


test('a buffered snapshot finishing just after a short foreground wake retains its original read start', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000 });
  const transport = fake();
  let snapshots = 0, release!: (value: GuestSnapshot) => void, started!: () => void;
  const loading = new Promise<void>(resolve => { started = resolve; });
  transport.snapshot = async () => {
    snapshots++;
    if (snapshots === 2) { started(); return new Promise(resolve => { release = resolve; }); }
    return show();
  };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  t.mock.timers.tick(4_000);
  const pending = client.refresh(listen);
  await loading;
  t.mock.timers.tick(16_000);
  const resumedAt = Date.now();
  // The existing read is still within its bounded timeout.
  await client.refresh(listen, { wake: true });
  release(show());
  await pending;
  assert.equal(client.state().lastUpdatedAt, resumedAt);
  assert.ok(client.state().lastReadStartedAt! < resumedAt, 'A buffered background response cannot authorize foreground actions.');
  t.mock.timers.tick(1_000);
  await client.refresh(listen);
  assert.ok(client.state().lastReadStartedAt! >= resumedAt);
});


test('requiring a foreground snapshot fences the old read immediately, protects writes, and retains the original receipt', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 10_000 });
  const transport = fake();
  let snapshots = 0, writes = 0, commandId = '', committed = false;
  let release!: (snapshot: GuestSnapshot) => void, started!: () => void;
  const loading = new Promise<void>(resolve => { started = resolve; });
  transport.snapshot = async () => {
    snapshots++;
    if (snapshots === 2) { started(); return new Promise(resolve => { release = resolve; }); }
    return { ...show(), revision: committed ? 5 : 4 };
  };
  transport.submit = async (_session, command) => { commandId = command.commandId; writes++; throw new Error('lost response'); };
  transport.outcome = async (_session, id) => { assert.equal(id, commandId); return committed ? { ok: true, revision: 5 } : null; };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  await client.request('song-123', listen);
  await client.checkOutcome(listen);
  assert.equal(client.state().retryAvailable, true);
  const pending = client.refresh(listen);
  await loading;
  t.mock.timers.tick(16_000);
  client.requireFreshSnapshot(listen);
  assert.equal(client.state().connection, 'stale');
  await client.retryPending(listen);
  assert.equal(writes, 1);
  assert.equal(client.state().uncertain, true);
  committed = true;
  await client.refresh(listen, { wake: true });
  assert.equal(client.state().connection, 'live');
  assert.equal(client.state().snapshot?.revision, 5);
  assert.equal(client.state().uncertain, false);
  release({ ...show(), revision: 6 });
  await pending;
  assert.equal(client.state().snapshot?.revision, 5, 'Pre-foreground data cannot overwrite the new snapshot.');
  assert.equal(writes, 1);
});

test('an outstanding request cannot block a foreground snapshot; receipt resolves after delayed command failure', async () => {
  const transport = fake();
  let finishWrite!: (error: Error) => void, sends = 0, seenCommand = '';
  transport.submit = async (_session, command) => {
    sends++;
    seenCommand = command.commandId;
    return new Promise((_, reject) => { finishWrite = reject; });
  };
  transport.outcome = async (_session, id) => { assert.equal(id, seenCommand); return { ok: true, revision: 5 }; };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  const pending = client.request('song-123', listen);
  client.requireFreshSnapshot(listen);
  await client.refresh(listen, { wake: true });
  assert.equal(client.state().connection, 'live');
  assert.equal(client.state().busy, true);
  assert.equal(await client.request('song-123', listen), false);
  finishWrite(new Error('Buffered write reply lost'));
  await pending;
  assert.equal(client.state().uncertain, true);
  await client.refresh(listen);
  assert.equal(client.state().uncertain, false);
  assert.equal(sends, 1);
});


test('a fenced empty search stays pending until its foreground catalog rebuild settles', async () => {
  const transport = fake();
  const replies: Array<(page: Awaited<ReturnType<GuestTransport['catalog']>>) => void> = [];
  let startOld!: () => void, startNew!: () => void;
  const oldLoading = new Promise<void>(resolve => { startOld = resolve; });
  const newLoading = new Promise<void>(resolve => { startNew = resolve; });
  transport.catalog = async () => new Promise(resolve => {
    replies.push(resolve);
    if (replies.length === 1) startOld();
    if (replies.length === 2) startNew();
  });
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  const beforeWake = client.search('popular', listen);
  await oldLoading;
  client.requireFreshSnapshot(listen);
  const resumed = client.refresh(listen, { wake: true });
  await newLoading;
  assert.equal(client.state().connection, 'live');
  assert.equal(client.state().searching, true);
  assert.equal(client.state().songs.length, 0);
  replies[0]({ revision: 4, items: [], nextOffset: null });
  await beforeWake;
  assert.equal(client.state().searching, true, "The old query cannot clear the new read’s pending state.");
  replies[1]({ revision: 4, items: show().catalog, nextOffset: null });
  await resumed;
  assert.equal(client.state().searching, false);
  assert.deepEqual(client.state().songs, show().catalog);
});


test('foreground freshness gates new email sharing while preserving read and revocation', async () => {
  const transport = fake();
  const actions: string[] = [];
  transport.roomEmail = async (_session, _accountToken, action) => { actions.push(action); return action === 'share'; };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  client.requireFreshSnapshot(listen);
  await assert.rejects(client.roomEmail('account-token', 'share'), /Reconnect/);
  assert.equal(await client.roomEmail('account-token', 'read'), false);
  assert.equal(await client.roomEmail('account-token', 'clear'), false);
  await client.refresh(listen, { wake: true });
  assert.equal(await client.roomEmail('account-token', 'share'), true);
  assert.deepEqual(actions, ['read', 'clear', 'share']);
});

test('independent song reference lookup preserves the visible search and enables only catalog-issued request and offer IDs', async () => {
  const transport = fake();
  const visible: Song = { id: 'song-visible', title: 'Current Search', artist: 'Other Artist', source: 'local' };
  const first: Song = { id: 'grant-first', title: 'Saved Song', artist: 'Saved Artist', source: 'karafun', recordingId: 'karafun:catalog:123' };
  const second: Song = { id: 'grant-second', title: 'Saved Song', artist: 'Saved Artist', source: 'local' };
  transport.snapshot = async () => ({ ...show(), sources: ['local', 'karafun'], subscribedSources: ['karafun'],
    catalogSourceFilter: true, songOffersEnabled: true });
  transport.songOffers = async () => ({ revision: 4, pointsEnabled: false, singers: [{ id: 'target-singer', name: 'Other Singer' }], offers: [] });
  const calls: Array<{ offset: number; query?: string; source?: string }> = [];
  transport.catalog = async (session, offset, limit, query, source) => {
    assert.equal(session, 'private-session');
    assert.equal(limit, 50);
    calls.push({ offset, query, source });
    if (query === 'Current Search') return { revision: 4, items: [visible], nextOffset: 50 };
    assert.equal(query, 'Saved Song');
    return { revision: 4, items: [offset ? second : first], nextOffset: offset ? null : 50 };
  };
  const requests: Array<Parameters<GuestTransport['submit']>[1]> = [];
  const offers: Array<Parameters<NonNullable<GuestTransport['changeSongOffer']>>[1]> = [];
  transport.submit = async (_session, command) => { requests.push(command); return { ok: true, revision: 4 }; };
  transport.changeSongOffer = async (_session, command) => { offers.push(command); return { ok: true, revision: 4 }; };

  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  await client.search('Current Search', listen, 'local');
  assert.equal(await client.request('old-saved-handle', listen), false);
  assert.equal(await client.offerSong('old-saved-handle', 'target-singer', listen), false);
  const before = client.state();
  assert.deepEqual(await client.lookupReferenceSongs('  Saved Song  '), { songs: [first], nextOffset: 50 });
  await assert.rejects(client.lookupReferenceSongs('A Different Song', 50));
  await assert.rejects(client.lookupReferenceSongs('Saved Song', 100));
  assert.deepEqual(await client.lookupReferenceSongs('Saved Song', 50), { songs: [first, second], nextOffset: null });
  assert.deepEqual(client.state(), before);
  assert.deepEqual(calls, [
    { offset: 0, query: 'Current Search', source: 'local' },
    { offset: 0, query: 'Saved Song', source: undefined },
    { offset: 50, query: 'Saved Song', source: undefined }
  ]);
  assert.equal(await client.request(first.id, listen), true);
  assert.equal(await client.offerSong(second.id, 'target-singer', listen), true);
  assert.deepEqual(requests.map(command => command.versionId), [first.id]);
  assert.deepEqual(offers.map(command => command.action === 'offer' ? [command.versionId, command.targetId] : null),
    [[second.id, 'target-singer']]);
  assert.equal(client.state().catalogQuery, 'Current Search');
  assert.equal(client.state().catalogSource, 'local');
  assert.deepEqual(client.state().songs, [visible]);

  client.clearReferenceCatalog();
  assert.equal(await client.request(first.id, listen), false);
  assert.equal(await client.offerSong(second.id, 'target-singer', listen), false);
  assert.equal(requests.length, 1);
  assert.equal(offers.length, 1);
  assert.equal(await client.request(visible.id, listen), true, 'The ordinary visible search is still actionable.');
});

test('queue requests respect all-source capability changes and per-recording limits', async () => {
  const transport = fake();
  let allSources: true | undefined;
  const local: Song = { id: 'song-local', title: 'Local track', artist: 'Fixture', source: 'local' };
  const karaFun: Song = { id: 'song-kf', title: 'KaraFun track', artist: 'Fixture', source: 'karafun' };
  const partyTyme: Song = { id: 'song-pt', title: 'Party Tyme track', artist: 'Fixture', source: 'partytyme' };
  const restricted: Song = { id: 'song-restricted', title: 'Restricted track', artist: 'Fixture', source: 'local',
    metadata: { requestAdjustmentsUnavailable: true } };
  transport.snapshot = async () => ({ ...show(), requestAdjustments: true, requestAdjustmentsAllSources: allSources,
    sources: ['local', 'karafun', 'partytyme'], subscribedSources: ['karafun', 'partytyme'], catalog: [local, karaFun, partyTyme, restricted] });
  const sent: { versionId: string; adjustments?: unknown }[] = [];
  transport.submit = async (_, { versionId, adjustments }) => {
    sent.push({ versionId, adjustments });
    return { ok: true, revision: 4 };
  };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  const adjustments = { key: -2, tempo: 105 };
  assert.equal(await client.request(karaFun.id, listen, adjustments), false);
  assert.equal(await client.request(local.id, listen, adjustments), true);
  allSources = true;
  await client.refresh(listen);
  assert.equal(await client.request(karaFun.id, listen, adjustments), true);
  assert.equal(await client.request(partyTyme.id, listen, adjustments), true);
  assert.equal(await client.request(restricted.id, listen, adjustments), false);
  allSources = undefined;
  await client.refresh(listen);
  assert.equal(await client.request(partyTyme.id, listen, adjustments), false);
  assert.equal(await client.request(partyTyme.id, listen), true);
  assert.deepEqual(sent, [
    { versionId: local.id, adjustments }, { versionId: karaFun.id, adjustments },
    { versionId: partyTyme.id, adjustments }, { versionId: partyTyme.id, adjustments: undefined },
  ]);
});

test('a reference lookup filters unsubscribed providers and revocation fences previously granted and late results', async () => {
  const transport = fake();
  let subscribedSources: GuestSnapshot['subscribedSources'] = ['karafun'];
  const paid: Song = { id: 'grant-paid', title: 'Known Song', artist: 'Artist', source: 'karafun', recordingId: 'karafun:catalog:123' };
  const unsubscribed: Song = { id: 'grant-unsubscribed', title: 'Known Song', artist: 'Artist', source: 'partytyme', recordingId: 'partytyme:consumer:456' };
  const local: Song = { id: 'grant-local', title: 'Known Song', artist: 'Artist', source: 'local' };
  transport.snapshot = async () => ({ ...show(), sources: ['local', 'karafun', 'partytyme'], subscribedSources, songOffersEnabled: true });
  transport.songOffers = async () => ({ revision: 4, pointsEnabled: false, singers: [{ id: 'target-singer', name: 'Target' }], offers: [] });
  let release!: (page: Awaited<ReturnType<GuestTransport['catalog']>>) => void;
  transport.catalog = async (_session, offset) => offset > 0 ? new Promise(resolve => { release = resolve; })
    : { revision: 4, items: [paid, unsubscribed, local], nextOffset: 50 };
  const sent: string[] = [];
  transport.submit = async (_session, command) => { sent.push(command.versionId); return { ok: true, revision: 4 }; };
  transport.changeSongOffer = async (_session, command) => {
    if (command.action === 'offer') sent.push(command.versionId);
    return { ok: true, revision: 4 };
  };

  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  assert.deepEqual(await client.lookupReferenceSongs('Known Song'), { songs: [paid, local], nextOffset: 50 });
  assert.equal(await client.request(unsubscribed.id, listen), false);
  const pending = client.lookupReferenceSongs('Known Song', 50);
  const rejected = assert.rejects(pending, /room changed/i);
  subscribedSources = [];
  await client.refresh(listen);
  release({ revision: 4, items: [paid], nextOffset: null });
  await rejected;
  assert.equal(await client.request(paid.id, listen), false);
  assert.equal(await client.offerSong(paid.id, 'target-singer', listen), false);
  assert.deepEqual(sent, []);
  assert.deepEqual(await client.lookupReferenceSongs('Known Song'), { songs: [local], nextOffset: 50 });
  assert.equal(await client.request(local.id, listen), true);
  assert.deepEqual(sent, [local.id]);
});

test('closing song details and a background wake invalidate a suspended reference lookup and its grants', async () => {
  const transport = fake();
  const song: Song = { id: 'lookup-song', title: 'Known Song', artist: 'Artist', source: 'local' };
  let release!: (page: Awaited<ReturnType<GuestTransport['catalog']>>) => void;
  let delayed = true;
  transport.catalog = async () => delayed ? new Promise(resolve => { release = resolve; })
    : { revision: 4, items: [song], nextOffset: null };
  const page = { revision: 4, items: [song], nextOffset: null };
  let submits = 0;
  transport.submit = async () => { submits++; return { ok: true, revision: 4 }; };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);

  const closing = client.lookupReferenceSongs('Known Song');
  const closed = assert.rejects(closing, /room changed/i);
  client.clearReferenceCatalog();
  release(page);
  await closed;
  assert.equal(await client.request(song.id, listen), false);

  const background = client.lookupReferenceSongs('Known Song');
  const fenced = assert.rejects(background, /room changed/i);
  client.requireFreshSnapshot(listen);
  await assert.rejects(client.lookupReferenceSongs('Known Song'), /reconnect/i);
  await client.refresh(listen, { wake: true });
  release(page);
  await fenced;
  assert.equal(client.state().connection, 'live');
  assert.equal(await client.request(song.id, listen), false);
  assert.equal(submits, 0);
  delayed = false;
  assert.deepEqual(await client.lookupReferenceSongs('Known Song'), { songs: [song], nextOffset: null });
  assert.equal(await client.request(song.id, listen), true);
  assert.equal(submits, 1);
});

test('reading a continuation never extends old reference grants beyond their lookup lifetime', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 10_000 });
  const transport = fake();
  const first: Song = { id: 'old-grant', title: 'Known Song', artist: 'Artist', source: 'local' };
  const second: Song = { id: 'new-grant', title: 'Known Song', artist: 'Artist', source: 'local' };
  const renewed = { ...first, id: 'renewed-grant' };
  let renew = false;
  transport.catalog = async (_session, offset) => ({
    revision: 4, items: [offset ? second : renew ? renewed : first], nextOffset: offset ? null : 50
  });
  const sent: string[] = [];
  transport.submit = async (_session, command) => { sent.push(command.versionId); return { ok: true, revision: 4 }; };
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  await client.lookupReferenceSongs('Known Song');
  t.mock.timers.tick(8 * 60_000 - 1);
  await client.lookupReferenceSongs('Known Song', 50);
  t.mock.timers.tick(1);
  assert.equal(await client.request(first.id, listen), false);
  assert.deepEqual(sent, []);
  renew = true;
  await client.lookupReferenceSongs('Known Song');
  assert.equal(await client.request(first.id, listen), false);
  assert.equal(await client.request(renewed.id, listen), true);
  assert.deepEqual(sent, [renewed.id]);
});

test('only confirmed successful interactions advance the native feedback sequence', async () => {
  const transport = fake();
  const client = new SingerClient(transport, 'invite', secrets());
  await client.join('Sam', listen);
  assert.equal(client.state().confirmedInteraction, undefined);
  assert.equal(await client.request('song-123', listen), true);
  assert.deepEqual(client.state().confirmedInteraction, { sequence: 1, kind: 'song' });
  transport.submit = async () => ({ ok: false, code: 'NOT_AVAILABLE', message: 'Unavailable', revision: 5 });
  assert.equal(await client.request('song-123', listen), false);
  assert.deepEqual(client.state().confirmedInteraction, { sequence: 1, kind: 'song' });
  transport.applaud = async () => ({ ok: true, revision: 6 });
  await client.applaud(listen);
  assert.deepEqual(client.state().confirmedInteraction, { sequence: 2, kind: 'applause' });
  await client.refresh(listen);
  assert.deepEqual(client.state().confirmedInteraction, { sequence: 2, kind: 'applause' });
});
