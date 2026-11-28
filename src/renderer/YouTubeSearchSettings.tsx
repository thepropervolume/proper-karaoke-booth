import React, { useState } from 'react';
import { SettingsHelp } from './SettingsHelp';
import type { Settings } from '../domain/settings';
import type { YouTubeSearchBridge } from '../domain/youtube-search';

export function YouTubeSearchSettings({ value, onChange, bridge }: { value: Settings; onChange(next: Settings): void; bridge: YouTubeSearchBridge }) {
  const [message, setMessage] = useState(''), [importing, setImporting] = useState(false);
  const lines = (text: string) => text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  return <>
    <div className="settings-inline-help"><label htmlFor="youtube-search-mode">Channels to search</label><SettingsHelp label="YouTube channel filtering help" text="KaraBooth always looks for karaoke videos. Search recognized karaoke channels plus your trusted channels, or restrict results to your own list." /></div>
    <select id="youtube-search-mode" value={value.youtubeSearchMode} onChange={event => onChange({ ...value, youtubeSearchMode: event.target.value as Settings['youtubeSearchMode'] })}><option value="karaoke-channels">Recognized karaoke channels and trusted channels</option><option value="approved-channels">Trusted channels only</option></select>
    <div className="settings-inline-help"><label htmlFor="youtube-trusted-channels">Trusted YouTube channels (1-per-line)</label><SettingsHelp label="Trusted YouTube channels help" text="List channels you trust for karaoke. Use a stable channel ID, @handle or channel URL. KaraBooth still checks video titles and skips live, restricted and unusually short or long videos." /></div>
    <textarea id="youtube-trusted-channels" rows={4} value={value.youtubeApprovedChannels.join('\n')} onChange={event => onChange({ ...value, youtubeApprovedChannels: lines(event.target.value) })} placeholder={'UC channel ID, @handle, or canonical channel URL'} />
    <div className="settings-inline-help"><label htmlFor="youtube-blocked-channels">Blocked YouTube channels (1-per-line)</label><SettingsHelp label="Blocked YouTube channels help" text="Blocked channels override your trusted list. Prefer stable UC channel IDs or enter @handles. Live and restricted videos and videos outside 45 seconds to 30 minutes are omitted." /></div>
    <textarea id="youtube-blocked-channels" rows={4} value={value.youtubeBlockedChannels.join('\n')} onChange={event => onChange({ ...value, youtubeBlockedChannels: lines(event.target.value) })} placeholder={'UC channel ID or @handle'} />
    <div className="settings-inline-help"><button type="button" disabled={importing} onClick={() => { setImporting(true); setMessage(''); void bridge.importSubscriptions().then(result => { if (!result) return; const channels = [...new Set([...value.youtubeApprovedChannels, ...result.channels])]; onChange({ ...value, youtubeApprovedChannels: channels }); setMessage(`${result.channels.length} subscription channel IDs imported; ${result.ignored} unsupported rows ignored. Save preferences to apply.`); }).catch(error => setMessage(error instanceof Error ? error.message : 'Could not import subscriptions.')).finally(() => setImporting(false)); }}>Import Google Takeout Subscriptions…</button>
    <SettingsHelp info label="Import subscriptions help" text="Export your YouTube subscriptions as CSV or JSON from Google Takeout. The imported channels are added to your trusted list when you save." /></div>
    {message && <p role="status">{message}</p>}
  </>;
}
