import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { Tooltip } from './Tooltip';
import type { DjDirectAlertContext, DjDirectAlertDispatch, DjDirectAlertReceipt } from '../domain/singer-inbox';

export type DjDirectAlertsBridge = {
  recipients(): Promise<DjDirectAlertContext>;
  send(input: DjDirectAlertDispatch): Promise<DjDirectAlertReceipt>;
};

export function DjDirectAlertButton({ bridge }: { bridge: DjDirectAlertsBridge }) {
  const opener = useRef<HTMLButtonElement>(null), [open, setOpen] = useState(false);
  return <>
    <Tooltip text="DJ Direct Alerts"><button ref={opener} className="icon-button" aria-label="DJ Direct Alerts"
      onClick={() => setOpen(true)}><Icon name="megaphone" /></button></Tooltip>
    {open && <DjDirectAlertDialog bridge={bridge} onClose={() => {
      setOpen(false);
      opener.current?.focus();
    }} />}
  </>;
}

export function DjDirectAlertDialog({ bridge, onClose }: { bridge: DjDirectAlertsBridge; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), picker = useRef<HTMLSelectElement>(null), interacted = useRef(false);
  const [context, setContext] = useState<DjDirectAlertContext>();
  const [target, setTarget] = useState(''), [message, setMessage] = useState('');
  const [sending, setSending] = useState(false), [attempted, setAttempted] = useState(false);
  const [receipt, setReceipt] = useState<DjDirectAlertReceipt>();
  const [error, setError] = useState('');
  const [commandId, setCommandId] = useState(() => crypto.randomUUID());
  useEffect(() => {
    dialog.current?.showModal();
    let active = true;
    void bridge.recipients().then(value => { if (active) setContext(value); }).catch(() => {
      if (active) setError('Singers could not be loaded. Close and try again.');
    });
    return () => { active = false; if (dialog.current?.open) dialog.current.close(); };
  }, [bridge]);

  useLayoutEffect(() => {
    // Native dialog focus runs before asynchronous recipients arrive. Move to the
    // enabled picker only if the host hasn't already started typing or navigating.
    if (context?.recipients.length && !interacted.current && dialog.current?.open) picker.current?.focus();
  }, [context]);

  const recipients = context?.recipients;
  const canRetry = attempted && (!receipt || receipt.rooms.some(room => room.status === 'failed' && room.retryable));
  const savedCount = receipt?.rooms.reduce((sum, room) => sum + (room.status === 'persisted' ? room.recipients : 0), 0) ?? 0;
  const allSaved = receipt?.rooms.every(room => room.status === 'persisted') ?? false;

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (!context || !recipients?.length || !message.trim() || sending || (attempted && !canRetry)) return;
    setAttempted(true); setSending(true); setError('');
    try {
      const result = await bridge.send({ contextId: context.contextId, commandId, target: target || null, body: message.trim() });
      setReceipt(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The message could not be confirmed. Retry this same alert.');
    } finally { setSending(false); }
  }

  function setDraft(body: string) {
    interacted.current = true;
    setMessage(body); setCommandId(crypto.randomUUID()); setError('');
  }

  function close() {
    if (!sending) dialog.current?.close();
  }

  const labels = (recipients ?? []).map(singer => {
    const duplicates = recipients?.filter(other => other.name.trim().toLowerCase() === singer.name.trim().toLowerCase()) ?? [];
    if (duplicates.length < 2) return singer.name;
    const sameRoom = duplicates.filter(other => other.roomLabel === singer.roomLabel).sort((a, b) => a.singerId.localeCompare(b.singerId));
    return singer.name + ' · ' + singer.roomLabel + (sameRoom.length > 1 ? ' #' + (sameRoom.findIndex(other => other.singerId === singer.singerId) + 1) : '');
  });
  return <dialog ref={dialog} className="settings-dialog dj-direct-alert-dialog" aria-labelledby="dj-direct-alert-title"
    onClose={onClose} onPointerDownCapture={() => { interacted.current = true; }} onKeyDownCapture={() => { interacted.current = true; }}
    onCancel={event => { event.preventDefault(); close(); }}>
    <form onSubmit={event => void send(event)}>
      <h2 id="dj-direct-alert-title">DJ Direct Alerts</h2>
      <p>Send a message to a singer or everyone who has joined the rooms available when you opened this alert.</p>
      {recipients && !recipients.length && <p role="status">No singers have joined an available room.</p>}
      <label>Send to
        <select ref={picker} value={target} disabled={!recipients?.length || attempted}
          onChange={event => { setTarget(event.target.value); setCommandId(crypto.randomUUID()); setError(''); }}>
          <option value="">All joined singers</option>
          {recipients?.map((singer, index) => <option key={singer.singerId} value={singer.singerId}>{labels[index]}</option>)}
        </select>
      </label>
      <label>Message
        <textarea rows={4} maxLength={300} required value={message} placeholder="Type a message for your singers"
          disabled={attempted} onChange={event => setDraft(event.target.value.replace(/[\u0000-\u001f\u007f]/gu, ' '))} />
      </label>
      <p className="dj-alert-count">{message.length} / 300</p>
      {error && <p role="alert">{error}</p>}
      {receipt && <section className="dj-alert-receipts" aria-label="Room delivery results" aria-live="polite">
        {allSaved ? <p role="status">Alert saved for {savedCount} room {savedCount === 1 ? 'recipient' : 'recipients'}.</p> :
          <p role="status">{savedCount ? 'Alert saved for ' + savedCount + ' room ' + (savedCount === 1 ? 'recipient.' : 'recipients.') : 'No room receipt has been confirmed.'}</p>}
        <ul>{receipt.rooms.map((room, index) => <li key={index}>
          <strong>{room.roomLabel}</strong>
          {room.status === 'persisted' ? <span> Saved for {room.recipients} {room.recipients === 1 ? 'recipient' : 'recipients'}.</span> :
            <span className="dj-alert-failed"> {room.message}</span>}
        </li>)}</ul>
      </section>}
      <div className="settings-actions">
        <button type="button" onClick={close} disabled={sending}>{attempted ? 'Close' : 'Cancel'}</button>
        {(!attempted || canRetry) && <button className="primary" type="submit" disabled={sending || !recipients?.length || !message.trim()}>
          {sending ? 'Sending…' : attempted ? receipt ? 'Retry Failed Rooms' : 'Retry Alert' : 'Send Alert'}
        </button>}
      </div>
    </form>
  </dialog>;
}
