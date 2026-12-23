import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import type { CollectionSingerTarget } from './CollectionsPanel';
import type { Singer } from '../domain';
import { SINGER_ON_HOLD, timedSingerReturnAt } from '../domain/singer-availability';
import type { CoHostAccess, CoHostChange } from '../domain/cohost';
import type { SingerActivity } from './singer-activity';

/** Singer actions are tucked into a keyboard-accessible context menu. */
export function SingerAvailabilityControl({ singer, nowMs, busy, onChange, onHold, onRemove, onDelete, onRename, removeBlocked, points, credits, coHost, onCoHost, onCollection, activity }: {
  singer: Singer; nowMs: number; busy: boolean; onChange: (minutes: number) => void; onHold: () => void; onRemove: () => void;
  onDelete: () => Promise<{ ok: boolean; error?: string }>;
  onRename: (name: string) => Promise<boolean>;
  removeBlocked: boolean; points?: number; credits?: number;
  onCollection: (view: CollectionSingerTarget['view']) => void;
  coHost?: CoHostAccess['singers'][number]; onCoHost?: (change: CoHostChange) => Promise<boolean>;
  activity?: SingerActivity;
}) {
  const [minutes, setMinutes] = useState(5);
  const [menu, setMenu] = useState<{x:number;y:number} | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [coHostOpen, setCoHostOpen] = useState(false);
  const [coHostBusy, setCoHostBusy] = useState(false);
  const [coHostError, setCoHostError] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const deleteHeading = useId();
  const deleteDescription = useId();
  const deleteDialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (deleteOpen && !deleteDialog.current?.open) deleteDialog.current?.showModal();
  }, [deleteOpen]);
  const coHostHeading = useId();
  const coHostDialog = useRef<HTMLDialogElement>(null);
  const coHostButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!coHostOpen) return;
    if (coHost && coHostDialog.current && !coHostDialog.current.open) coHostDialog.current.showModal();
    else if (!coHost) {
      setCoHostOpen(false);
      menuButton.current?.focus();
    }
  }, [coHostOpen, coHost]);
  const updateCoHost = async (action: 'promote' | 'permanent' | 'revoke') => {
    if (!onCoHost || coHostBusy) return;
    setCoHostBusy(true);
    setCoHostError(false);
    try {
      if (await onCoHost({ action, singerId: singer.id })) coHostDialog.current?.close();
      else setCoHostError(true);
    } finally {
      setCoHostBusy(false);
    }
  };
  const accountHeading = useId();
  const accountDialog = useRef<HTMLDialogElement>(null);
  const menuElement = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const registered = coHost?.canMakePermanent === true;
  useEffect(() => {
    if (accountOpen && registered) accountDialog.current?.showModal();
    else if (accountOpen) {
      setAccountOpen(false);
      menuButton.current?.focus();
    }
  }, [accountOpen, registered]);
  useLayoutEffect(() => {
    if (!menu) return;
    const element = menuElement.current;
    if (!element) return;
    element.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - element.offsetHeight - 8))}px`;
    element.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [menu]);
  const [rename, setRename] = useState<string | null>(null);
  const held = singer.unavailableUntilMs === SINGER_ON_HOLD;
  const remaining = Math.ceil(Math.max(0, timedSingerReturnAt(singer.unavailableUntilMs) - nowMs) / 60000);
  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: MouseEvent) => { if (!(event.target as HTMLElement).closest(`[data-singer-menu="${CSS.escape(singer.id)}"]`)) setMenu(null); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setMenu(null); menuButton.current?.focus(); } };
    window.addEventListener('mousedown', dismiss); window.addEventListener('keydown', escape);
    return () => { window.removeEventListener('mousedown', dismiss); window.removeEventListener('keydown', escape); };
  }, [menu, singer.id]);
  const open = (x:number, y:number) => setMenu({x: Math.max(0, Math.min(x, window.innerWidth - 280)), y: Math.max(0, Math.min(y, window.innerHeight - 320))});
  const linked = singer.accountLinked || registered;
  return <div className="track-row singer-roster__row" data-account-linked={linked || undefined}
    onContextMenu={event => {event.preventDefault(); open(event.clientX, event.clientY);}}>
    <div><div className="singer-roster__name"><strong>{singer.name}</strong>
      {linked && <span className="badge singer-roster__account"><Icon name="account" />Account linked</span>}
    </div><small>{singer.archived ? 'Removed from this show' : held ? 'On hold' : remaining ? `Unavailable · back in ${remaining} min` : 'Available'}</small>
      {!singer.archived && activity?.connected && <small>Using Live Queue</small>}
      {!singer.archived && activity?.recentPerformance && <small>Sang in the last 3 hours</small>}
      {coHost?.scope && <small>{coHost.scope === 'permanent' ? 'Permanent co-host' : 'Room co-host'}</small>}
      {(points !== undefined || credits !== undefined) && <small>{points !== undefined && `${points} points`}{points !== undefined && credits !== undefined && ' · '}{credits !== undefined && `${credits} applause credits`}</small>}</div>
    <div className="singer-roster__actions">
      {!singer.archived && coHost && onCoHost && <button ref={coHostButton} type="button" aria-haspopup="dialog"
        disabled={busy || coHostBusy} onClick={() => { setCoHostError(false); setCoHostOpen(true); }}>
        {coHost.scope ? 'Manage Co-Host…' : 'Grant Co-Host…'}
      </button>}
      <button ref={menuButton} type="button" aria-label={`Actions for ${singer.name}`} aria-haspopup="menu" aria-expanded={!!menu} onClick={event => { const rect = event.currentTarget.getBoundingClientRect(); open(rect.left, rect.bottom); }}>⋯</button>
    </div>
    {rename !== null && <form className="inline-form" style={{ gridColumn: '1 / -1' }}
      onKeyDown={event => { if (event.key === 'Escape' && !busy) setRename(null); }}
      onSubmit={async event => {
        event.preventDefault();
        if (!busy && rename.trim() && await onRename(rename.trim())) setRename(null);
      }}>
      <label>New singer name<input autoFocus value={rename} onFocus={event => event.currentTarget.select()} onChange={event => setRename(event.currentTarget.value)} maxLength={100} required /></label>
      <button type="submit" disabled={busy || !rename.trim() || rename.trim() === singer.name}>Save Name</button>
      <button type="button" disabled={busy} onClick={() => setRename(null)}>Cancel</button>
    </form>}
    {menu && <div ref={menuElement} className="song-menu singer-actions-menu" role="menu" aria-label={`${singer.name} actions`} data-singer-menu={singer.id} style={{left:menu.x,top:menu.y}}>
      <button role="menuitem" onClick={() => { setMenu(null); onCollection('history'); }}>View Song History</button>
      <button role="menuitem" onClick={() => { setMenu(null); onCollection('playlists'); }}>View Playlists</button>
      <button role="menuitem" disabled={!registered} onClick={() => { setMenu(null); setAccountOpen(true); }}>View Account Details</button>
      {!singer.archived && <>
      <button role="menuitem" disabled={busy} onClick={() => { setMenu(null); setRename(singer.name); }}>Rename Singer…</button>
      {coHost && onCoHost && <>
        {!coHost.scope && <button role="menuitem" disabled={busy} onClick={() => {
          setMenu(null); onCoHost({ action: 'promote', singerId: singer.id });
        }}>Promote as Co-Host</button>}
        {coHost.canMakePermanent && coHost.scope !== 'permanent' && <button role="menuitem" disabled={busy} onClick={() => {
          setMenu(null); onCoHost({ action: 'permanent', singerId: singer.id });
        }}>Promote to Permanent Co-Host</button>}
        {coHost.scope && <button role="menuitem" disabled={busy} onClick={() => {
          setMenu(null); onCoHost({ action: 'revoke', singerId: singer.id });
        }}>Revoke Co-Host Access</button>}
      </>}
      {!held && <>
        <label className="singer-actions-menu__time">Unavailable for <input type="number" aria-label={`${singer.name} unavailable minutes`} min="1" max="60" step="1" value={minutes}
          disabled={busy} onChange={event => setMinutes(Number(event.target.value))} style={{width:'5em'}} /> min</label>
        <button role="menuitem" disabled={busy || !Number.isInteger(minutes) || minutes < 1 || minutes > 60} onClick={() => { onChange(minutes); setMenu(null); }}>Mark unavailable</button>
        <button role="menuitem" disabled={busy} onClick={() => { onHold(); setMenu(null); }}>Hold until returned</button>
      </>}
      {(held || remaining > 0) && <button role="menuitem" disabled={busy} onClick={() => { onChange(0); setMenu(null); }}>Return now</button>}
      <button role="menuitem" disabled={busy || removeBlocked} onClick={() => { setMenu(null); onRemove(); }}>Remove from show…</button>
      </>}
      {removeBlocked && <small>Remove or reassign this singer’s active and queued songs first.</small>}
      <button role="menuitem" className="singer-actions-menu__delete" disabled={busy || removeBlocked} onClick={() => {
        setMenu(null); setDeleteError(''); setDeleteOpen(true);
      }}>Delete Singer…</button>
    </div>}
    {deleteOpen && <dialog ref={deleteDialog} className="settings-dialog singer-delete-dialog"
      aria-labelledby={deleteHeading} aria-describedby={deleteDescription}
      onCancel={event => { if (deleting) event.preventDefault(); }}
      onClose={() => { setDeleteOpen(false); menuButton.current?.focus(); }}>
      <form method="dialog" onSubmit={event => { if (deleting) event.preventDefault(); }}>
        <h2 id={deleteHeading}>Delete {singer.name}?</h2>
        <p id={deleteDescription}>This permanently removes their singer record, personal song history, playlists and points from this KaraBooth. It ends their current room access. You can’t undo this.</p>
        {linked && <p className="muted">Their KaraBooth account and any permanent co-host access are managed separately.</p>}
        {removeBlocked && <p role="alert">Remove or reassign this singer’s active and queued songs first.</p>}
        {deleteError && <p role="alert">{deleteError}</p>}
        <div className="singer-roster__actions">
          <button type="submit" autoFocus disabled={deleting}>Cancel</button>
          <button type="button" className="singer-actions-menu__delete" disabled={deleting || busy || removeBlocked}
            onClick={async () => {
              setDeleting(true); setDeleteError('');
              try {
                const result = await onDelete();
                if (result.ok) deleteDialog.current?.close();
                else setDeleteError(result.error || 'Could not delete this singer.');
              } catch { setDeleteError('Could not delete this singer. Try again.'); }
              finally { setDeleting(false); }
            }}>Delete Singer</button>
        </div>
      </form>
    </dialog>}
    {coHostOpen && coHost && <dialog ref={coHostDialog} className="settings-dialog singer-account-dialog"
      aria-labelledby={coHostHeading}
      onCancel={event => { if (coHostBusy) event.preventDefault(); }}
      onClose={() => { setCoHostOpen(false); coHostButton.current?.focus(); }}>
      <form method="dialog">
        <h2 id={coHostHeading}>Co-host access for {singer.name}</h2>
        <p className="muted">Co-hosts can manage playback and the song queue from their phones.</p>
        {coHost.scope === 'session' && <p>They are a co-host for this room.</p>}
        {coHost.scope === 'permanent' && <p>Their account has permanent co-host access.</p>}
        {coHostError && <p role="alert">Could not update access. Check that the singer is still in the room.</p>}
        <div className="singer-roster__actions">
          <button type="submit" autoFocus disabled={coHostBusy}>Close</button>
          {!coHost.scope && <button type="button" className="primary" disabled={coHostBusy} onClick={() => void updateCoHost('promote')}>
            Grant for This Room
          </button>}
          {coHost.scope !== 'permanent' && coHost.canMakePermanent && <button
            type="button" disabled={coHostBusy} onClick={() => void updateCoHost('permanent')}>Grant Permanent Access</button>}
          {coHost.scope && <button type="button" disabled={coHostBusy} onClick={() => void updateCoHost('revoke')}>Revoke Access</button>}
        </div>
        {coHost.scope !== 'permanent' && <p className="muted">{coHost.canMakePermanent
          ? 'Permanent access follows this account into future rooms you host.'
          : 'For permanent access, ask the singer to sign in to their KaraBooth account and open this room.'}</p>}
      </form>
    </dialog>}
    {accountOpen && registered && <dialog ref={accountDialog} className="settings-dialog singer-account-dialog" aria-labelledby={accountHeading}
      onClose={() => { setAccountOpen(false); menuButton.current?.focus(); }}>
      <form method="dialog">
        <h2 id={accountHeading}>Account Details</h2>
        <dl>
          <dt>Singer name</dt><dd>{singer.name}</dd>
          <dt>Account</dt><dd>Registered KaraBooth account</dd>
          <dt>Email</dt><dd>{coHost.email ?? 'The singer hasn’t shared their email with this room.'}</dd>
          <dt>Room role</dt><dd>{coHost.scope === 'permanent' ? 'Permanent co-host' : coHost.scope === 'session' ? 'Room co-host' : 'Singer'}</dd>
        </dl>
        <button type="submit" autoFocus>Close</button>
      </form>
    </dialog>}
  </div>;
}
