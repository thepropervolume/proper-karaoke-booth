import { useEffect, useRef, useState } from 'react';
import { IonButton } from '@ionic/react';
import { deleteBoothAccount, supportsBoothAccountDeletion, type SignedInAccount } from './account';
import { MobileHttpError } from './api';
import { SingerSheet } from './SingerSheet';
import { SingerSettingsDisclosure } from './SingerSettingsDisclosure';

export function SingerAccountDeletion({ session, onFinished }: {
  session: SignedInAccount;
  onFinished: (token: string, outcome: 'deleted' | 'invalid-session') => void;
}) {
  const [available, setAvailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void supportsBoothAccountDeletion(controller.signal).then(supported => {
      if (!controller.signal.aborted) setAvailable(supported);
    }).catch(() => {});
    return () => controller.abort();
  }, []);

  async function remove() {
    if (pending.current || confirmation !== 'DELETE') return;
    pending.current = true;
    setWorking(true);
    setError('');
    try {
      await deleteBoothAccount(session.token, confirmation);
      onFinished(session.token, 'deleted');
    } catch (failure) {
      if (failure instanceof MobileHttpError && failure.status === 401) {
        onFinished(session.token, 'invalid-session');
      } else {
        setError(failure instanceof MobileHttpError && failure.status === 429
          ? 'Too many attempts. Wait a moment and try again.'
          : 'Booth could not confirm deletion. Check your connection and try again.');
      }
    } finally {
      pending.current = false;
      setWorking(false);
    }
  }

  if (!available) return null;
  return <>
    <SingerSettingsDisclosure title="Manage Account">
      <IonButton type="button" className="singer-ion-action" color="danger" fill="clear" shape="round" onClick={() => {
        setConfirmation('');
        setError('');
        setOpen(true);
      }}>Delete Booth Account</IonButton>
    </SingerSettingsDisclosure>
    {open && <SingerSheet title="Delete Booth Account" busy={working} dismiss={() => setOpen(false)}>
      <form onSubmit={event => { event.preventDefault(); void remove(); }}>
        <p>Permanently delete the Booth account for <strong>{session.account.email}</strong>, including its profile, synced Songbook, shared profile links and sign-in sessions. Manage your website account separately. Guest playlists saved independently on devices remain on those devices.</p>
        <label>Type DELETE to confirm
          <input type="text" value={confirmation} onChange={event => setConfirmation(event.currentTarget.value)}
            autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={6} disabled={working} />
        </label>
        {error && <p role="alert">{error}</p>}
        <IonButton type="submit" className="singer-ion-action" color="danger" expand="block" shape="round"
          disabled={working || confirmation !== 'DELETE'}>{working ? 'Deleting…' : 'Permanently Delete'}</IonButton>
      </form>
    </SingerSheet>}
  </>;
}
