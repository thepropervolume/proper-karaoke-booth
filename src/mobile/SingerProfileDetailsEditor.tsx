import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { IonIcon } from '@ionic/react';
import { personCircleOutline } from 'ionicons/icons';
import { EMPTY_SINGER_PROFILE, MAX_PROFILE_AVATAR_BYTES, parseSingerProfileDetails, type SingerProfileDetails } from '../domain/singer-profile-details';
import { prepareGuestPhoto } from '../remote/photo';
import { MobileHttpError, mobileJson } from './api';

const profilePath = '/v1/mobile/account/profile';

function fromServer(result: unknown) {
  const profile = parseSingerProfileDetails((result as { profile?: unknown } | null)?.profile);
  if (!profile) throw new Error('Profile data is unavailable.');
  return profile;
}

export function SingerProfileDetailsEditor({ token, onAvatarChange }: {
  token: string;
  onAvatarChange?: (avatar: string | null) => void;
}) {
  const formId = useId();
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState<SingerProfileDetails>(EMPTY_SINGER_PROFILE);
  const [saved, setSaved] = useState<SingerProfileDetails>(EMPTY_SINGER_PROFILE);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [attempt, setAttempt] = useState(0);
  const working = useRef(false);
  const edited = draft.bio.trim() !== saved.bio || draft.avatar !== saved.avatar;

  useEffect(() => {
    const controller = new AbortController();
    void mobileJson(profilePath, undefined, { token, signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      const profile = fromServer(result);
      setDraft(profile);
      setSaved(profile);
      onAvatarChange?.(profile.avatar);
      setReady(true);
      setMessage('');
    }).catch(() => {
      if (!controller.signal.aborted) setMessage('Your profile service is unavailable. Try again.');
    });
    return () => controller.abort();
  }, [token, attempt, onAvatarChange]);

  async function selectPhoto(file: File) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setMessage('');
    try {
      const avatar = await prepareGuestPhoto(file, { maxDimension: 320, maxBytes: MAX_PROFILE_AVATAR_BYTES });
      setDraft(previous => ({ ...previous, avatar }));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Couldn’t prepare your profile photo.');
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (working.current || !ready || !edited) return;
    working.current = true;
    setBusy(true);
    setMessage('');
    try {
      const changes = {
        ...(draft.bio.trim() !== saved.bio && { bio: draft.bio }),
        ...(draft.avatar !== saved.avatar && { avatar: draft.avatar }),
      };
      let profile: SingerProfileDetails;
      try {
        profile = fromServer(await mobileJson(profilePath, { changes }, { token }));
      } catch (error) {
        if (!(error instanceof MobileHttpError) ||
            (error.code !== 'INVALID_PROFILE' || error.status !== 400) &&
            (error.code !== 'PROFILE_PATCH_UNAVAILABLE' || error.status !== 501)) throw error;
        // Older relays accept only a full profile. Read their current values
        // so fields untouched in this editor survive the compatibility write.
        const latest = fromServer(await mobileJson(profilePath, undefined, { token }));
        profile = fromServer(await mobileJson(profilePath, { ...latest, ...changes }, { token }));
      }
      setDraft(profile);
      setSaved(profile);
      onAvatarChange?.(profile.avatar);
      setMessage('Profile saved.');
    } catch { setMessage('Couldn’t save your profile. Try again.'); }
    finally {
      working.current = false;
      setBusy(false);
    }
  }

  return <section className="singer-profile-details">
    <button type="button" className="singer-profile-toggle" aria-expanded={expanded} aria-controls={formId}
      onClick={() => setExpanded(open => !open)}>
      <span aria-hidden="true">{expanded ? '▾' : '▸'}</span> Singing Profile
    </button>
    <div id={formId} hidden={!expanded} className="singer-profile-fields">
      <form onSubmit={event => void save(event)}>
        <div className="singer-profile-photo">
          {draft.avatar ? <img src={draft.avatar} alt="Your profile photo" width="64" height="64" /> : <IonIcon icon={personCircleOutline} aria-hidden="true" />}
          <label>Profile photo<input type="file" accept="image/jpeg,image/png" disabled={!ready || busy} onChange={event => {
            const file = event.target.files?.item(0);
            event.target.value = '';
            if (file) void selectPhoto(file);
          }} /></label>
        </div>
        {draft.avatar && <button type="button" className="singer-profile-photo-remove" disabled={busy || !ready} onClick={() => {
          setDraft(previous => ({ ...previous, avatar: null }));
          setMessage(saved.avatar ? 'Save to remove your photo.' : '');
        }}>Remove Photo</button>}
        <label>Bio<input value={draft.bio} maxLength={160} disabled={busy || !ready}
          onChange={event => {
            setDraft({ ...draft, bio: event.target.value });
            setMessage(!draft.avatar && saved.avatar ? 'Save to remove your photo.' : '');
          }} /></label>
        {ready && <button type="submit" className="mobile-primary" disabled={busy || !edited}>Save Singing Profile</button>}
        {ready && edited && <button type="button" className="singer-profile-photo-remove" disabled={busy} onClick={() => {
          setDraft(saved);
          setMessage('Changes discarded.');
        }}>Discard Changes</button>}
        {!ready && message && <button type="button" onClick={() => {
          setMessage('');
          setAttempt(value => value + 1);
        }}>Try Again</button>}
        {message && <p role="status">{message}</p>}
      </form>
    </div>
  </section>;
}
