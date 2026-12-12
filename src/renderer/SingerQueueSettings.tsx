import React, { useEffect, useState } from 'react';
import { isQueueDisplayContent, type SingerQueueSettings } from '../domain/singer-queue-settings';
import { SettingsHelp } from './SettingsHelp';

type QueueSettingsProps = {
  value: SingerQueueSettings;
  onChange: (patch: Partial<SingerQueueSettings>) => void;
};

export function SingerIntermissionSettings({ value, onChange }: QueueSettingsProps) {
  return <div className="settings-singer-intermission" role="group" aria-labelledby="singer-intermission-title">
    <h4 id="singer-intermission-title">Between songs</h4>
    <div className="settings-control-help">
      <label className="settings-check">
        <input type="checkbox" checked={value.showQueueBetweenSongs} onChange={event => onChange({ showQueueBetweenSongs: event.currentTarget.checked })} />
        Show the full queue between songs
      </label>
      <SettingsHelp label="Between songs help" text="Browse pages with the Left and Right arrow keys while the Singer Display has focus." />
    </div>
    <div className="settings-inline-help">
      <label className="settings-check">
        <input type="checkbox" checked={value.showIntermissionPoints} disabled={!value.showQueueBetweenSongs}
          onChange={event => onChange({ showIntermissionPoints: event.currentTarget.checked })} /> Show points
      </label>
      <label className="settings-check">
        <input type="checkbox" checked={value.showIntermissionSongsSung} disabled={!value.showQueueBetweenSongs}
          onChange={event => onChange({ showIntermissionSongsSung: event.currentTarget.checked })} /> Show songs sung
      </label>
    </div>
    <p>Singer-screen sharing mirrors this view, including any totals you enable here.</p>
  </div>;
}

export function SingerQueueDisplaySettings({ value, onChange }: QueueSettingsProps) {
  return <>
    <div className="settings-inline-help">
      <label>Content<select value={value.queueDisplayContent} onChange={event => {
        const queueDisplayContent = event.currentTarget.value;
        if (isQueueDisplayContent(queueDisplayContent)) onChange({ queueDisplayContent });
      }}>
        <option value="rotation">Upcoming queue</option>
        <option value="all-singers">All Singers</option>
      </select></label>
      <SettingsHelp label="Queue Display content help" text="Open a separate audience window from here, the toolbar, or Window → Queue Display. All Singers can show singers with nothing queued." />
    </div>
    <div className="settings-inline-help">
      <label className="settings-check">
        <input type="checkbox" checked={value.showQueueDisplayPoints}
          onChange={event => onChange({ showQueueDisplayPoints: event.currentTarget.checked })} /> Show points
      </label>
      <label className="settings-check">
        <input type="checkbox" checked={value.showQueueDisplaySongsSung}
          onChange={event => onChange({ showQueueDisplaySongsSung: event.currentTarget.checked })} /> Show songs sung
      </label>
    </div>
    <div className="settings-inline-help">
      <label className="settings-check">
        <input type="checkbox" checked={value.queueDisplayLargeText}
          onChange={event => onChange({ queueDisplayLargeText: event.currentTarget.checked })} /> Larger TV text
      </label>
      <SettingsHelp label="Larger TV text help" text="Shows fewer turns on each page so the audience can read the names at a distance." />
    </div>
    <div className="settings-inline-help">
      <label className="settings-check">
        <input type="checkbox" checked={value.queueDisplayAutoCycle}
          onChange={event => onChange({ queueDisplayAutoCycle: event.currentTarget.checked })} /> Cycle pages automatically
      </label>
      <SettingsHelp label="Queue Display paging help" text="Cycles both queue views every 15 seconds and respects reduced motion. Use Window → Queue Display to browse pages manually." />
    </div>
  </>;
}


type QueueDisplayBridge = Window['tpv']['queueDisplay'];
type QueueDisplayStatus = Awaited<ReturnType<QueueDisplayBridge['status']>>;
type QueueDisplayAction = Parameters<QueueDisplayBridge['command']>[0];

function useDisplayStatus(bridge: QueueDisplayBridge) {
  const [status, setStatus] = useState<QueueDisplayStatus>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!bridge) return;
    let active = true;
    let received = false;
    const unsubscribe = bridge.onStatus(value => {
      received = true;
      if (active) { setStatus(value); setFailed(false); }
    });
    void bridge.status().then(value => {
      if (active && !received) setStatus(value);
    }).catch(() => { if (active && !received) setFailed(true); });
    return () => { active = false; unsubscribe(); };
  }, [bridge]);
  return { status, failed };
}

export function SingerDisplayActions({ bridge }: { bridge: QueueDisplayBridge }) {
  const { status, failed } = useDisplayStatus(bridge);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await operation(); }
    catch {
      setError('Could not change the Singer Display. Check that the display is available.');
    } finally { setBusy(false); }
  };
  return <>
    <div className="settings-inline-help" role="group" aria-label="Singer Display window actions">
      <button type="button" disabled={busy || !status}
        onClick={() => void run(() => window.tpv.toggleDisplay())}>
        {status?.singerVisible ? 'Hide Singer Display' : 'Open Singer Display'}
      </button>
      <button type="button" disabled={busy || !status?.singerVisible}
        onClick={() => void run(() => window.tpv.toggleDisplayFullscreen())}>Toggle Singer Display Full Screen</button>
    </div>
    {(error || failed) && <p role="alert">{error || 'Could not read Singer Display status.'}</p>}
  </>;
}

export function QueueDisplayActions({ bridge }: { bridge: QueueDisplayBridge }) {
  const { status, failed } = useDisplayStatus(bridge);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (action: QueueDisplayAction) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await bridge.command(action); }
    catch (error) {
      setError(error instanceof Error
        ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
        : 'Could not complete the Queue Display action.');
    } finally { setBusy(false); }
  };
  const visible = !!status?.visible;

  return <>
    <div className="settings-inline-help" role="group" aria-label="Queue Display window actions">
      <button type="button" disabled={busy || !status} onClick={() => void run(visible ? 'close' : 'open')}>
        {visible ? 'Close Queue Display' : 'Open Queue Display'}
      </button>
      <button type="button" disabled={busy || !status?.canMove} onClick={() => void run('move')}>Move to Display…</button>
      <button type="button" aria-pressed={status?.fullscreen ?? false} disabled={busy || !visible}
        onClick={() => void run('toggleFullscreen')}>Toggle Full Screen</button>
      <button type="button" disabled={busy || !status?.canPage} onClick={() => void run('previousPage')}>Previous Page</button>
      <button type="button" disabled={busy || !status?.canPage} onClick={() => void run('nextPage')}>Next Page</button>
    </div>
    {(error || failed) && <p role="alert">{error || 'Could not read Queue Display status.'}</p>}
  </>;
}
