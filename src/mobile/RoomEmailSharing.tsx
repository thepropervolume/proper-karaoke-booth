import React, { useState } from 'react';
import type { RoomEmailAction } from '../domain/cohost';
import type { SingerClient } from '../remote/client';
import { SingerSettingsDisclosure } from './SingerSettingsDisclosure';

export function RoomEmailSharing({ client, accountToken, canShare }: { client: SingerClient; accountToken: string; canShare: boolean }) {
  const [shared, setShared] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  const update = async (action: RoomEmailAction) => {
    if (busy || action === 'share' && !canShare) return;
    setBusy(true);
    setUnavailable(false);
    try { setShared(await client.roomEmail(accountToken, action)); }
    catch { setUnavailable(true); }
    finally { setBusy(false); }
  };

  return <SingerSettingsDisclosure title="Share email with room host" onOpen={() => void update('read')}>
    <p className="mobile-quiet">Only the host of this room can see the email on your KaraBooth account. You can stop sharing it here at any time.</p>
    {busy && <p role="status">Checking with the host…</p>}
    {unavailable && <><p role="status">The room couldn’t confirm email sharing. Try again or ask your host to update KaraBooth.</p>
      <button type="button" className="singer-secondary-action" onClick={() => void update('read')}>Check sharing status</button></>}
    {!unavailable && !busy && shared !== undefined && <>
      <p role="status">{shared ? 'Your email is shared with this room’s host.' : 'Your email is private.'}</p>
      <button type="button" className={shared ? 'singer-secondary-action' : 'singer-primary-action'}
        disabled={!shared && !canShare} onClick={() => void update(shared ? 'clear' : 'share')}>{shared ? 'Stop Sharing' : 'Share Email'}</button>
    </>}
  </SingerSettingsDisclosure>;
}
