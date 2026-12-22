import { useEffect, useId, useRef, useState, type FormEvent, type Ref } from 'react';
import { IonButton, IonIcon } from '@ionic/react';
import { chevronBackOutline, eyeOffOutline, eyeOutline } from 'ionicons/icons';
import { MobileHttpError } from './api';
import { accountError, createAccount, redeemAccountLink, signIn, type SignedInAccount } from './account';
import './onboarding.css';

const boothMark = new URL('../../assets/branding/mobile/adaptive-foreground.png', import.meta.url).href;

type AuthStep = 'sign-in' | 'create-account';
type LinkPassword = 'verify' | 'reset';

function PasswordField({ label, inputRef, autoComplete = 'current-password', minLength, errorId }: {
  label: string;
  inputRef?: Ref<HTMLInputElement>;
  autoComplete?: 'new-password' | 'current-password';
  minLength?: number;
  errorId?: string;
}) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return <div className="intro-field intro-password">
    <label className="intro-field-label" htmlFor={id}>{label}</label>
    <input ref={inputRef} id={id} name="password" type={shown ? 'text' : 'password'} required aria-describedby={errorId}
      minLength={minLength} maxLength={128} placeholder={label}
      autoComplete={autoComplete} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
    <button type="button" aria-controls={id} aria-label={shown ? 'Hide password' : 'Show password'}
      onClick={() => setShown(value => !value)}>
      <IonIcon icon={shown ? eyeOffOutline : eyeOutline} aria-hidden="true" />
    </button>
  </div>;
}

export function Welcome({ onGuest, onSignIn }: { onGuest: () => void; onSignIn: () => void }) {
  return <main className="intro-shell intro-welcome" aria-labelledby="welcome-heading">
    <div className="intro-brand">
      <img src={boothMark} alt="" />
      <h1 id="welcome-heading">KaraBooth</h1>
      <p>Find a song. Take the mic.</p>
    </div>
    <div className="intro-actions">
      <IonButton shape="round" className="intro-primary" type="button" onClick={onGuest}>Continue as Guest</IonButton>
      <IonButton shape="round" className="intro-secondary" type="button" onClick={onSignIn}>Sign In / Create Account</IonButton>
    </div>
  </main>;
}

export function AccountAccess({ onBack, onGuest, onSignedIn, initialLink }: {
  onBack: () => void;
  onGuest: () => void;
  onSignedIn: (session: SignedInAccount, intent?: 'registered') => void;
  initialLink?: string;
}) {
  const [step, setStep] = useState<AuthStep>('sign-in');
  const [priorLink, setPriorLink] = useState(initialLink);
  const [linkPassword, setLinkPassword] = useState<LinkPassword>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [signInRetry, setSignInRetry] = useState(0);
  const emailId = useId();
  const nameId = useId();
  const messageId = useId();
  const nextField = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  const mounted = useRef(true);
  const attemptedLink = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (linkPassword || step === 'create-account' || signInRetry) nextField.current?.focus();
  }, [step, linkPassword, signInRetry]);

  async function complete(action: () => Promise<void>, failure: string, onFailure?: () => void) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setMessage('');
    try { await action(); }
    catch (error) {
      if (mounted.current) {
        onFailure?.();
        setMessage(accountError(error, failure));
      }
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function finishIssuedLink(token: string, password?: string) {
    try {
      const session = await redeemAccountLink(token, password);
      if (mounted.current) onSignedIn(session, linkPassword === 'verify' ? 'registered' : undefined);
    } catch (error) {
      if (!mounted.current) return;
      if (error instanceof MobileHttpError && (error.code === 'PASSWORD_REQUIRED' || error.code === 'VERIFY_PASSWORD_REQUIRED')) {
        setLinkPassword(error.code === 'PASSWORD_REQUIRED' ? 'reset' : 'verify');
        return;
      }
      if (!password) setPriorLink(undefined);
      throw error;
    }
  }

  useEffect(() => {
    // Older clients can still send links. A direct web visit may finish an already issued link.
    if (!priorLink || attemptedLink.current) return;
    attemptedLink.current = true;
    void complete(() => finishIssuedLink(priorLink), 'This earlier account link could not be opened. Sign in with your email and password.');
  // The incoming link is handled once by this form instance.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [priorLink]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password') ?? '');
    const address = String(form.get('email') ?? '').trim();
    if (priorLink) {
      if (linkPassword) void complete(() => finishIssuedLink(priorLink, password), 'Couldn’t finish this account update. Check the password and try again.');
    } else if (step === 'sign-in') {
      void complete(async () => {
        const session = await signIn(address, password);
        if (mounted.current) onSignedIn(session);
      // Remount just the password field to discard its value and restore masking on failure.
      }, 'Couldn’t sign in. Try again.', () => setSignInRetry(attempt => attempt + 1));
    } else {
      const name = String(form.get('name') ?? '').trim();
      if (!name) { setMessage('Enter the name you sing under.'); return; }
      void complete(async () => {
        try {
          const session = await createAccount(address, name, password);
          if (mounted.current) onSignedIn(session, 'registered');
        } catch (error) {
          if (mounted.current && error instanceof MobileHttpError && error.code === 'EMAIL_REGISTERED') setStep('sign-in');
          throw error;
        }
      }, 'Couldn’t create your account. Try again.');
    }
  }

  function goBack() {
    setMessage('');
    if (priorLink) { setPriorLink(undefined); setLinkPassword(undefined); }
    else if (step === 'create-account') setStep('sign-in');
    else onBack();
  }

  const creating = step === 'create-account';
  const heading = priorLink ? (linkPassword === 'reset' ? 'Set Your Password' : linkPassword === 'verify' ? 'Confirm Your Account' : 'Opening Account') :
    creating ? 'Create Account' : 'Sign In';
  const description = priorLink ? (linkPassword === 'reset' ? 'Choose a password with at least 12 characters.' :
    linkPassword === 'verify' ? 'Enter the password you chose to finish creating your account.' : 'Checking your account…') :
    creating ? 'Use at least 12 characters for your password. Your email is your initial username.' : 'Sign in with your username or email address and password.';

  return <main className="intro-shell intro-auth" aria-labelledby="auth-heading">
    <IonButton shape="round" className="intro-back" type="button" aria-label="Back" disabled={busy} onClick={goBack}>
      <IonIcon icon={chevronBackOutline} aria-hidden="true" />
    </IonButton>
    <h1 id="auth-heading">{heading}</h1>
    <p>{description}</p>
    <form className="intro-form" autoComplete="on" onSubmit={submit} aria-busy={busy}>
      {priorLink ? linkPassword && <>
        <PasswordField key={linkPassword} label={linkPassword === 'reset' ? 'New password' : 'Password'}
          inputRef={nextField} autoComplete={linkPassword === 'reset' ? 'new-password' : 'current-password'}
          minLength={12} />
        <IonButton shape="round" className="intro-primary" type="submit" disabled={busy}>Continue</IonButton>
      </> : <>
        <div className="intro-field">
          <label className="intro-field-label" htmlFor={emailId}>{creating ? 'Email address' : 'Username or email address'}</label>
          <input id={emailId} name="email" type={creating ? 'email' : 'text'} inputMode={creating ? 'email' : 'text'} autoComplete="username"
            autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder={creating ? 'Email address' : 'Username or email address'} maxLength={254}
            required disabled={busy} onChange={() => setMessage('')} />
        </div>
        {creating && <div className="intro-field">
          <label className="intro-field-label" htmlFor={nameId}>Singer name</label>
          <input ref={nextField} id={nameId} name="name" maxLength={60} autoComplete="nickname"
            placeholder="Singer name" required />
        </div>}
        <PasswordField key={step + ':' + signInRetry} label={creating ? 'Create a password' : 'Password'}
          inputRef={creating ? undefined : nextField} autoComplete={creating ? 'new-password' : 'current-password'}
          minLength={creating ? 12 : undefined} errorId={!creating && message ? messageId : undefined} />
        <IonButton shape="round" className="intro-primary" type="submit" disabled={busy}>
          {creating ? 'Create Account' : 'Sign In'}
        </IonButton>
      </>}
      {message && <p id={messageId} className="intro-status" role="alert">{message}</p>}
    </form>
    <div className="intro-actions">
      {!priorLink && <IonButton fill="clear" shape="round" className="intro-link" type="button" disabled={busy}
        onClick={() => {
          setMessage('');
          setStep(creating ? 'sign-in' : 'create-account');
        }}>{creating ? 'Back to Sign In' : 'Create an Account'}</IonButton>}
      <IonButton fill="clear" shape="round" className="intro-link" type="button" onClick={onGuest}>Continue as Guest</IonButton>
    </div>
  </main>;
}
