import { SingerProfileName, type OpenSingerProfile } from './SingerProfileName';
import React, { useEffect, useId, useRef, useState } from 'react';
import { isRoomReportReason, ROOM_REPORT_REASONS, type RoomModerationCommand, type RoomModerationMember,
  type RoomModerationView, type RoomReportReason } from '../domain/room-moderation';
import type { GuestView, SingerClient } from './client';
import './singer-room-moderation.css';

export type SingerOfferReport = { id: string; title: string };
type Action = { kind: 'report-singer' | 'report-photo' | 'block' }
  | { kind: 'report-offer'; offer: SingerOfferReport }
  | { kind: 'unblock'; singer: RoomModerationMember };

const titles = {
  'report-singer': 'Report a Singer', 'report-photo': 'Report a Photo', 'report-offer': 'Report Song Request',
  block: 'Block a Singer', unblock: 'Unblock Singer',
};

export function SingerRoomModeration({ client, view, offer, listen, onOpenProfile }: {
  client: SingerClient; view: GuestView; offer?: SingerOfferReport; listen: (view: GuestView) => void; onOpenProfile?: OpenSingerProfile;
}) {
  const [data, setData] = useState<RoomModerationView | null | undefined>();
  const [refresh, setRefresh] = useState(0);
  const [action, setAction] = useState<Action | null>(() => offer ? { kind: 'report-offer', offer } : null);
  const [targetId, setTargetId] = useState('');
  const [reason, setReason] = useState<RoomReportReason | ''>('');
  const [command, setCommand] = useState<RoomModerationCommand | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const operationId = useId();
  const { showId, hostEpoch } = view.snapshot ?? {};
  const live = view.joined && view.connection === 'live' && !!view.snapshot;
  const locked = !live || view.busy || view.uncertain;

  useEffect(() => {
    if (!live) return;
    let canceled = false;
    setData(undefined);
    void client.roomModeration().then(reply => {
      if (!canceled) setData(reply?.view ?? null);
    }).catch(() => { if (!canceled) setData(null); });
    return () => { canceled = true; };
  }, [client, live, showId, hostEpoch, refresh]);

  const panelReady = !!data;
  useEffect(() => {
    if (action && panelReady) heading.current?.focus();
  }, [action, panelReady]);

  function choose(next: Action, button: HTMLButtonElement) {
    opener.current = button;
    setAction(next);
    setMessage('');
  }

  function reset() {
    setAction(null);
    setTargetId('');
    setReason('');
    setCommand(null);
    setError('');
  }

  const blocked = data?.blocked ?? [];
  const members = data?.members ?? [];
  const blockable = members.filter(member => !blocked.some(singer => singer.id === member.id));
  const candidates = action?.kind === 'report-photo' ? data?.photos ?? [] : action?.kind === 'block' ? blockable : members;
  const picked = candidates.find(member => member.id === targetId);
  const reporting = action?.kind === 'report-singer' || action?.kind === 'report-photo' || action?.kind === 'report-offer';
  const ready = action?.kind === 'unblock' || (action?.kind === 'report-offer' || !!picked) && (!reporting || !!reason);
  const submitLabel = reporting ? 'Send Report' : action?.kind === 'block' ? 'Block Singer' : 'Unblock Singer';

  async function submit() {
    if (!action || !showId || !hostEpoch || locked || submitting.current || (!command && !ready)) return;
    const identity = { showId, hostEpoch };
    let request = command;
    if (!request) {
      const commandId = crypto.randomUUID();
      if (action.kind === 'unblock') request = { ...identity, commandId, action: 'unblock', singerId: action.singer.id };
      else if (action.kind === 'block' && picked) request = { ...identity, commandId, action: 'block', singerId: picked.id };
      else if (action.kind === 'report-offer' && reason) request = { ...identity, commandId, action: 'report', reason,
        target: { kind: 'offer', id: action.offer.id } };
      else if (reason && picked) request = { ...identity, commandId, action: 'report', reason,
        target: { kind: action.kind === 'report-photo' ? 'photo' : 'singer', id: picked.id } };
    }
    if (!request || request.showId !== showId || request.hostEpoch !== hostEpoch) return;
    setCommand(request);
    setPending(true);
    submitting.current = true;
    setError('');
    try {
      const reply = await client.roomModeration(request, listen);
      if (!reply) throw new Error('The room did not confirm this action.');
      if (request.action === 'report' && !reply.receipt) throw new Error('Report receipt unavailable.');
      if (request.action !== 'report') {
        const { singerId, action: operation } = request;
        if (reply.view.blocked.some(singer => singer.id === singerId) !== (operation === 'block')) {
          throw new Error('Block status unavailable.');
        }
      }
      setData(reply.view);
      setMessage(request.action === 'report' ? 'Report sent to the room host.'
        : request.action === 'block' ? 'Singer blocked in this room.' : 'Singer unblocked in this room.');
      reset();
      requestAnimationFrame(() => status.current?.focus());
    } catch {
      setError('The room didn’t confirm this action. Retry to check the same action.');
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return <div className="room-moderation">
    <p>Reports go to the room host for review. Blocking prevents song offers between you and that singer in this room.</p>
    <p className="room-moderation-status" ref={status} tabIndex={-1} role="status">{message}</p>
    {!live && <p role="status">Reconnect to use Room Safety.</p>}
    {live && data === undefined && <p role="status">Loading Room Safety…</p>}
    {live && data === null && <div className="room-moderation-group">
      <p role="status">Room Safety isn’t available from this host right now.</p>
      <button type="button" onClick={() => setRefresh(value => value + 1)}>Try Again</button>
    </div>}
    {data && <>
      <div hidden={!!action} className="room-moderation-home">
        <div className="room-moderation-actions" ref={actions} tabIndex={-1}>
          <button type="button" disabled={locked || !members.length}
            onClick={event => choose({ kind: 'report-singer' }, event.currentTarget)}>Report a Singer</button>
          <button type="button" disabled={locked || !blockable.length}
            onClick={event => choose({ kind: 'block' }, event.currentTarget)}>Block a Singer</button>
          {data.photos.length > 0 && <button type="button" disabled={locked}
            onClick={event => choose({ kind: 'report-photo' }, event.currentTarget)}>Report a Photo</button>}
          {!members.length && <p>Other singers appear here after they join.</p>}
        </div>
        {members.some(member => member.profileSlug) && <div className="room-moderation-group">
          <h3>Room Members</h3>
          <ul className="singer-room-profile-roster">{members.map(member => <li key={member.id}>
            <SingerProfileName name={member.name} profileSlug={member.profileSlug} onOpen={onOpenProfile} />
          </li>)}</ul>
        </div>}
        <div className="room-moderation-group" aria-labelledby={titleId}>
          <h3 id={titleId}>Blocked Singers</h3>
          {blocked.length ? <ul>{blocked.map(singer => <li key={singer.id}>
            <span>{singer.name}</span>
            <button type="button" disabled={locked} aria-label={'Unblock ' + singer.name}
              onClick={event => choose({ kind: 'unblock', singer }, event.currentTarget)}>Unblock</button>
          </li>)}</ul> : <p>You haven’t blocked anyone in this room.</p>}
        </div>
      </div>
      {action && <form className="room-moderation-group" aria-labelledby={operationId} onSubmit={event => { event.preventDefault(); void submit(); }}>
        <h3 id={operationId} ref={heading} tabIndex={-1}>{titles[action.kind]}</h3>
        {action.kind === 'report-offer' ? <p>{action.offer.title}</p> : action.kind === 'unblock'
          ? <p>Allow song offers between you and {action.singer.name} in this room?</p> : <div className="room-moderation-field">
            <label htmlFor={operationId + '-target'}>{action.kind === 'report-photo' ? 'Photo' : 'Singer'}</label>
            <select id={operationId + '-target'} required value={targetId} disabled={locked || !!command}
              onChange={event => setTargetId(event.currentTarget.value)}>
              <option value="">{action.kind === 'report-photo' ? 'Choose a photo' : 'Choose a singer'}</option>
              {candidates.map(member => <option key={member.id} value={member.id}>
                {'displayedAt' in member && typeof member.displayedAt === 'number' ? new Date(member.displayedAt).toLocaleString(undefined, {
                  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit',
                }) + ' · ' : ''}{member.name}
              </option>)}
            </select>
          </div>}
        {reporting && <div className="room-moderation-field">
          <label htmlFor={operationId + '-reason'}>Reason</label>
          <select id={operationId + '-reason'} required value={reason} disabled={locked || !!command}
            onChange={event => setReason(isRoomReportReason(event.currentTarget.value) ? event.currentTarget.value : '')}>
            <option value="">Choose a reason</option>
            {Object.entries(ROOM_REPORT_REASONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>}
        <button className="room-moderation-submit" type="submit" disabled={locked || pending || (!command && !ready)}>
          {pending ? 'Waiting for the host…' : command ? 'Retry' : submitLabel}
        </button>
        <button type="button" className="room-moderation-cancel" disabled={pending} onClick={() => {
          reset();
          requestAnimationFrame(() => (opener.current?.isConnected ? opener.current : actions.current)?.focus());
        }}>Cancel</button>
        {error && <p role="alert" className="room-moderation-error">{error}</p>}
      </form>}
    </>}
  </div>;
}
