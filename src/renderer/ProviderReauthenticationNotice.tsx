import React, { useEffect, useRef, useState } from 'react';
import type { KaraFunAccountStatus, KaraFunBridge } from '../domain/karafun';
import type { PartyTymeBridge, PartyTymeStatus } from '../domain/partytyme';
import { HostNotice } from './HostNotice';

type ProviderName = 'KaraFun' | 'Party Tyme';
type Provider = {
  name: ProviderName;
  enabled: boolean;
  status: KaraFunAccountStatus;
  reconnect(): Promise<KaraFunAccountStatus>;
};

export function ProviderReauthenticationNotice({ karaFun, partyTyme, karaFunStatus, partyTymeStatus, enabled }: {
  karaFun: KaraFunBridge;
  partyTyme?: PartyTymeBridge;
  karaFunStatus: KaraFunAccountStatus;
  partyTymeStatus: PartyTymeStatus;
  enabled: { karafun: boolean; partytyme: boolean };
}) {
  const [dismissed, setDismissed] = useState<Partial<Record<ProviderName, number>>>({});
  const [active, setActive] = useState<ProviderName>();
  const [failure, setFailure] = useState<ProviderName>();
  const inFlight = useRef(false);
  const karaFunNeedsSignIn = karaFunStatus.state === 'expired' || karaFunStatus.reauthenticationRequired === true;
  const partyTymeNeedsSignIn = partyTymeStatus.state === 'expired' || partyTymeStatus.reauthenticationRequired === true;
  useEffect(() => {
    setDismissed(current => {
      const next = { ...current };
      if (!karaFunNeedsSignIn) delete next.KaraFun;
      if (!partyTymeNeedsSignIn) delete next['Party Tyme'];
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
  }, [karaFunNeedsSignIn, partyTymeNeedsSignIn]);
  const providers: Provider[] = [{
    name: 'KaraFun', enabled: enabled.karafun, status: karaFunStatus, reconnect: () => karaFun.signIn()
  }];
  if (partyTyme) providers.push({
    name: 'Party Tyme', enabled: enabled.partytyme, status: partyTymeStatus,
    reconnect: () => partyTymeStatus.retrySavedSignIn ? partyTyme.retrySavedSignIn() : partyTyme.signIn()
  });
  const visible = providers.filter(provider => provider.enabled && dismissed[provider.name] !== provider.status.revision);
  // A provider still restoring its session cannot hide a confirmed expiry
  // from a different provider. An expired state also covers older snapshots.
  const needsSignIn = visible.filter(({ name, status }) => status.state === 'expired' ||
    (status.reauthenticationRequired && (status.state !== 'connecting' || name === active)));
  if (!needsSignIn.length) return null;
  const message = needsSignIn.length === 1
    ? needsSignIn[0].status.message || `${needsSignIn[0].name} needs you to sign in again.`
    : 'KaraFun and Party Tyme need you to sign in again.';

  async function reconnect(provider: Provider) {
    if (inFlight.current) return;
    inFlight.current = true; setActive(provider.name); setFailure(undefined);
    try { await provider.reconnect(); }
    catch { setFailure(provider.name); }
    finally { inFlight.current = false; setActive(undefined); }
  }

  return <div className="provider-reauthentication-notice">
    <HostNotice label="Source sign-in" tone="error" title="Source sign-in required" message={message}
      onDismiss={() => setDismissed(current => ({ ...current, ...Object.fromEntries(needsSignIn.map(({ name, status }) => [name, status.revision])) }))}>
      <div className="host-notice__actions">
        {needsSignIn.map(provider => <button type="button" key={provider.name} disabled={!!active}
          aria-label={`Re-authenticate ${provider.name}`} onClick={() => void reconnect(provider)}>
          {active === provider.name ? 'Signing in…' : needsSignIn.length === 1 ? 'Re-authenticate' : `Re-authenticate ${provider.name}`}
        </button>)}
      </div>
      {failure && needsSignIn.some(provider => provider.name === failure) && <p role="status">Could not start {failure} sign-in. Try again in Sources.</p>}
    </HostNotice>
  </div>;
}
