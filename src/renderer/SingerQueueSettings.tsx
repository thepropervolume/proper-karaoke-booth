import React from 'react';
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
      <SettingsHelp label="Queue Display content help" text="Open the separate audience window from Window → Queue Display. All Singers includes active singers with nothing queued." />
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
