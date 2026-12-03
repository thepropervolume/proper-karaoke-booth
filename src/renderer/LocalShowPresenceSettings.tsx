import React, { useEffect, useId, useState } from 'react';

export type LocalShowPresenceBridge = {
  get(): Promise<boolean>;
  set(enabled: boolean): Promise<boolean>;
};

export function LocalShowPresenceSettings({ bridge, learnMore }: { bridge?: LocalShowPresenceBridge; learnMore?: () => Promise<void> }) {
  const description = useId();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!bridge) return;
    let current = true;
    setError('');
    void bridge.get().then(value => { if (current) setEnabled(value); }).catch(() => {
      if (current) setError('Could not read this device’s preference.');
    });
    return () => { current = false; };
  }, [bridge, attempt]);

  async function update(checked: boolean) {
    if (!bridge || saving || enabled === null) return;
    setSaving(true);
    setSaved(false);
    setError('');
    try {
      setEnabled(await bridge.set(checked));
      setSaved(true);
    } catch {
      setError(checked ? 'Could not save this device’s preference. Try again.' :
        'Reporting stopped for this run. The preference could not be saved. Try again before restarting.');
    } finally {
      setSaving(false);
    }
  }

  return <>
    <label className="settings-check">
      <input type="checkbox" checked={enabled === true} disabled={!bridge || enabled === null} aria-disabled={saving || undefined}
        aria-describedby={description} onChange={event => { void update(event.currentTarget.checked); }} />
      Share local show activity
    </label>
    <p id={description} className="muted">Share when a local show is active to help The Proper Volume understand how KaraBooth is used and improve it. While this computer is online, the private dashboard receives an activity signal without song titles, singer names or room links. Hosted Live Queue rooms are counted separately. Your choice applies immediately on this device.</p>
    {learnMore && <button type="button" onClick={() => void learnMore().catch(() => setError('Could not open the analytics documentation.'))}>Learn how we process your data</button>}
    {error && <p role="alert">{error}</p>}
    {error && enabled === null && <button type="button" onClick={() => setAttempt(value => value + 1)}>Try again</button>}
    {!bridge && <p className="muted">Activity sharing is unavailable in this build.</p>}
    {bridge && !error && (saving || enabled === null || saved) &&
      <p className="muted" role="status">{saving ? 'Saving…' : enabled === null ? 'Checking this device…' : 'Saved on this device.'}</p>}
  </>;
}
