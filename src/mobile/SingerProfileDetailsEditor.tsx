import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Capacitor } from '@capacitor/core';
import { IonButton, IonIcon } from '@ionic/react';
import { cameraOutline, createOutline, imagesOutline } from 'ionicons/icons';
import { EMPTY_SINGER_PROFILE, MAX_PROFILE_AVATAR_BYTES, parseSingerProfileDetails, type SingerProfileDetails } from '../domain/singer-profile-details';
import { canonicalAccountUsername } from '../domain/account-username';
import { prepareGuestPhoto } from '../remote/photo';
import type { SignedInAccount } from './account';
import { MobileHttpError, mobileJson } from './api';
import { SingerSheet } from './SingerSheet';
import './singer-profile.css';

const profilePath = '/v1/mobile/account/profile';
const usernamePath = '/v1/mobile/account/username';

function usernameFromServer(result: unknown, email: string): string {
  const value = result as { username?: unknown; custom?: unknown } | null;
  if (typeof value?.username === 'string' &&
      (value.custom === false && value.username === email ||
        value.custom === true && canonicalAccountUsername(value.username) === value.username)) return value.username;
  throw new Error('Your username could not be verified.');
}

function fromServer(result: unknown) {
  const profile = parseSingerProfileDetails((result as { profile?: unknown } | null)?.profile);
  if (!profile) throw new Error('Profile data is unavailable.');
  return profile;
}

export function SingerAccountProfile({ accountSession, displayName, editorOpen, openEditor, closeEditor }: {
  accountSession?: SignedInAccount | null;
  displayName: string;
  editorOpen: boolean;
  openEditor: () => void;
  closeEditor: () => void;
}) {
  const token = accountSession?.token;
  const email = accountSession?.account.email ?? '';
  const displayNameId = useId();
  const usernameHelpId = useId();
  const choosePhoto = useRef<HTMLInputElement>(null);
  const takePhoto = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<SingerProfileDetails>(EMPTY_SINGER_PROFILE);
  const [saved, setSaved] = useState<SingerProfileDetails>(EMPTY_SINGER_PROFILE);
  const [ready, setReady] = useState(false);
  const [usernameDraft, setUsernameDraft] = useState(email);
  const [savedUsername, setSavedUsername] = useState(email);
  const [usernameReady, setUsernameReady] = useState(false);
  const [usernameUnavailable, setUsernameUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [attempt, setAttempt] = useState(0);
  const working = useRef(false);
  const profileEdited = draft.bio.trim() !== saved.bio || draft.avatar !== saved.avatar;
  const usernameEdited = usernameReady && usernameDraft.trim() !== savedUsername;
  const edited = profileEdited || usernameEdited;
  const supportsCapture = Capacitor.isNativePlatform() && 'capture' in HTMLInputElement.prototype;

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    void mobileJson(profilePath, undefined, { token, signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      const profile = fromServer(result);
      setDraft(profile);
      setSaved(profile);
      setReady(true);
      setMessage('');
    }).catch(() => {
      if (!controller.signal.aborted) setMessage('Your profile service is unavailable. Try again.');
    });
    return () => controller.abort();
  }, [token, attempt]);

  useEffect(() => {
    setSavedUsername(email);
    setUsernameDraft(email);
    setUsernameReady(false);
    setUsernameUnavailable(false);
    if (!token) return;
    const controller = new AbortController();
    void mobileJson(usernamePath, undefined, { token, signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      const username = usernameFromServer(result, email);
      setSavedUsername(username);
      setUsernameDraft(username);
      setUsernameReady(true);
    }).catch(() => {
      if (!controller.signal.aborted) setUsernameUnavailable(true);
    });
    return () => controller.abort();
  }, [token, email, attempt]);

  async function selectPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.item(0);
    event.currentTarget.value = '';
    if (!file || working.current) return;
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
    if (!token || working.current || !ready || !edited) return;
    working.current = true;
    setBusy(true);
    setMessage('');
    let usernameSaved = false;
    try {
      if (usernameEdited) {
        const candidate = usernameDraft.trim();
        const username = candidate.toLowerCase() === email.toLowerCase() ? email : canonicalAccountUsername(candidate);
        if (!username) {
          setMessage('Use 3–30 letters, numbers, periods, hyphens or underscores. Start and end with a letter or number.');
          return;
        }
        const accepted = usernameFromServer(await mobileJson(usernamePath, { username }, { token }), email);
        setSavedUsername(accepted);
        setUsernameDraft(accepted);
        usernameSaved = true;
      }
      if (!profileEdited) {
        setMessage('Profile saved.');
        return;
      }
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
      setMessage('Profile saved.');
    } catch (error) {
      setMessage(error instanceof MobileHttpError && error.code === 'USERNAME_TAKEN'
        ? 'That username is already taken. Choose another.'
        : usernameSaved ? 'Your username was saved. Could not save your other profile changes. Try again.'
        : 'Couldn’t save your profile. Try again.');
    }
    finally {
      working.current = false;
      setBusy(false);
    }
  }

  return <>
    <section className="singer-profile-card" aria-labelledby={displayNameId}>
      <ProfilePortrait name={displayName} photo={saved.avatar} />
      <div className="singer-profile-identity">
        <h2 id={displayNameId}>{displayName}</h2>
        <p>{accountSession?.account.email ?? 'Guest profile'}</p>
        {usernameReady && savedUsername !== email && <p>@{savedUsername}</p>}
        {saved.bio && <p className="singer-profile-bio">{saved.bio}</p>}
      </div>
      {token && <button type="button" className="singer-profile-edit" aria-haspopup="dialog" onClick={openEditor}>
        <IonIcon icon={createOutline} aria-hidden="true" /> Edit Profile
      </button>}
    </section>

    {token && editorOpen && <SingerSheet title="Edit Singing Profile" dismiss={closeEditor} busy={busy} fullHeight>
      <form className="singer-profile-editor" onSubmit={event => void save(event)}>
        <ProfilePortrait name={displayName} photo={draft.avatar} preview />
        <div className="singer-profile-photo-actions" role="group" aria-label="Profile photo">
          <input ref={choosePhoto} type="file" accept="image/jpeg,image/png" hidden aria-label="Choose profile photo"
            disabled={!ready || busy} onChange={event => void selectPhoto(event)} />
          <button type="button" disabled={!ready || busy} onClick={() => choosePhoto.current?.click()}>
            <IonIcon icon={imagesOutline} aria-hidden="true" /> Choose Photo
          </button>
          {supportsCapture && <>
            <input ref={takePhoto} type="file" accept="image/*" capture="user" hidden aria-label="Take profile photo"
              disabled={!ready || busy} onChange={event => void selectPhoto(event)} />
            <button type="button" disabled={!ready || busy} onClick={() => takePhoto.current?.click()}>
              <IonIcon icon={cameraOutline} aria-hidden="true" /> Take Photo
            </button>
          </>}
        </div>
        {draft.avatar && <button type="button" className="singer-profile-text-action singer-profile-remove"
          disabled={!ready || busy} onClick={() => {
            setDraft(previous => ({ ...previous, avatar: null }));
            setMessage(saved.avatar ? 'Save to remove your photo.' : '');
          }}>Remove Photo</button>}
        <label className="singer-profile-field">Username
          <input value={usernameDraft} maxLength={254} required disabled={!usernameReady || busy}
            aria-label="Username" aria-describedby={usernameHelpId} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off"
            onChange={event => { setUsernameDraft(event.target.value); setMessage(''); }} />
          <span id={usernameHelpId} className="mobile-quiet">Your email stays private. A custom username is discoverable when your public profile is published.</span>
        </label>
        {usernameUnavailable && <p role="status">Username editing is temporarily unavailable.</p>}
        {usernameUnavailable && <button className="singer-profile-text-action" type="button" disabled={busy || edited}
          onClick={() => setAttempt(value => value + 1)}>Retry Username</button>}
        <label className="singer-profile-field">Biography
          <textarea aria-label="Biography" value={draft.bio} rows={3} maxLength={160} disabled={!ready || busy}
            placeholder="Tell other singers about yourself"
            onChange={event => {
              setDraft({ ...draft, bio: event.target.value.replace(/[\r\n]/g, ' ') });
              setMessage(!draft.avatar && saved.avatar ? 'Save to remove your photo.' : '');
            }} />
        </label>
        <div className="singer-profile-editor-actions">
          <IonButton type="submit" className="singer-ion-action" expand="block" shape="round" disabled={!ready || busy || !edited}>
            {busy ? 'Working…' : 'Save Changes'}
          </IonButton>
          {ready && edited && <button type="button" className="singer-profile-text-action" disabled={busy} onClick={() => {
            setDraft(saved);
            setUsernameDraft(savedUsername);
            setMessage('Changes discarded.');
          }}>Discard Changes</button>}
          {!ready && message && <button type="button" onClick={() => {
            setMessage('');
            setAttempt(value => value + 1);
          }}>Try Again</button>}
        </div>
        {!ready && !message && <p role="status">Loading your profile…</p>}
        {message && <p role="status">{message}</p>}
      </form>
    </SingerSheet>}
  </>;
}

function ProfilePortrait({ name, photo, preview = false }: { name: string; photo: string | null; preview?: boolean }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join('').toUpperCase();
  return <span className="singer-profile-portrait">
    {photo ? <img src={photo} alt={preview ? 'Your profile photo' : ''} /> : <span aria-hidden="true">{initials}</span>}
  </span>;
}
