import React, { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { Tooltip } from './Tooltip';
import type { DjDirectAlert, DjDirectAlertReceipt } from '../domain/singer-inbox';

export type DjDirectAlertsBridge = {
  recipients(): Promise<{ singerId: string; name: string }[]>;
  send(input: DjDirectAlert): Promise<DjDirectAlertReceipt>;
};

export function DjDirectAlertButton({ bridge }: { bridge: DjDirectAlertsBridge }) {
  const opener = useRef<HTMLButtonElement>(null), [open, setOpen] = useState(false);
  return <>
    <Tooltip text="DJ Direct Alerts"><button ref={opener} className="icon-button" aria-label="DJ Direct Alerts"
      onClick={() => setOpen(true)}><Icon name="megaphone" /></button></Tooltip>
    {open && <DjDirectAlertDialog bridge={bridge} onClose={() => { setOpen(false); opener.current?.focus(); }} />}
  </>;
}

export function DjDirectAlertDialog({ bridge, onClose }: { bridge: DjDirectAlertsBridge; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [recipients, setRecipients] = useState<{ singerId: string; name: string }[] | undefined>();
  const [target, setTarget] = useState(''), [message, setMessage] = useState('');
  const [sending, setSending] = useState(false), [receipt, setReceipt] = useState<number>();
  const [error, setError] = useState('');
  const [commandId, setCommandId] = useState(() => crypto.randomUUID());
  useEffect(() => {
    dialog.current?.showModal();
    let active = true;
    void bridge.recipients().then(value => { if (active) setRecipients(value); }).catch(() => {
      if (active) setError('Singers could not be loaded. Close and try again.');
    });
    return () => { active = false; dialog.current?.close(); };
  }, [bridge]);

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (!recipients?.length || !message.trim() || sending || receipt !== undefined) return;
    setSending(true); setError('');
    try {
      const result = await bridge.send({ commandId, target: target || null, body: message.trim() });
      setReceipt(result.recipients);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The message could not be confirmed. Try again.');
    } finally { setSending(false); }
  }

  function setDraft(body: string) {
    setMessage(body); setCommandId(crypto.randomUUID()); setError('');
  }

  return <dialog ref={dialog} className="settings-dialog dj-direct-alert-dialog" aria-labelledby="dj-direct-alert-title"
    onCancel={event => { event.preventDefault(); if (!sending) onClose(); }}>
    <form onSubmit={event => void send(event)}>
      <h2 id="dj-direct-alert-title">DJ Direct Alerts</h2>
      <p>Send a message to a singer or everyone who has joined a room.</p>
      {recipients && !recipients.length && <p role="status">No singers have joined an available room.</p>}
      <label>Send to
        <select autoFocus value={target} disabled={!recipients?.length || sending || receipt !== undefined}
          onChange={event => { setTarget(event.target.value); setCommandId(crypto.randomUUID()); setError(''); }}>
          <option value="">All joined singers</option>
          {recipients?.map(singer => <option key={singer.singerId} value={singer.singerId}>{singer.name}</option>)}
        </select>
      </label>
      <label>Message
        <textarea rows={4} maxLength={300} required value={message} placeholder="Type a message for your singers"
          disabled={sending || receipt !== undefined} onChange={event => setDraft(event.target.value.replace(/[\u0000-\u001f\u007f]/gu, ' '))} />
      </label>
      <p className="dj-alert-count">{message.length} / 300</p>
      {error && <p role="alert">{error}</p>}
      {receipt !== undefined && <p role="status">Alert saved for {receipt} room {receipt === 1 ? 'recipient' : 'recipients'}.</p>}
      <div className="settings-actions">
        <button type="button" onClick={onClose} disabled={sending}>{receipt === undefined ? 'Cancel' : 'Close'}</button>
        {receipt === undefined && <button className="primary" type="submit" disabled={sending || !recipients?.length || !message.trim()}>
          {sending ? 'Sending…' : 'Send Alert'}
        </button>}
      </div>
    </form>
  </dialog>;
}
