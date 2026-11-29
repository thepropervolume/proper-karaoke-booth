import React, { useEffect, useState } from 'react';
import type { CacheUsage } from '../domain/media-cache';
import { SettingsHelp } from './SettingsHelp';

function byteLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  const unit = Math.min(units.length, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bytes / 1024 ** unit)} ${units[unit - 1]}`;
}

export function CacheUsageSettings({ readUsage }: { readUsage(): Promise<CacheUsage> }) {
  const [revision, refresh] = useState(0);
  const [usage, setUsage] = useState<CacheUsage | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setFailed(false);
    void readUsage().then(value => { if (live) setUsage(value); }, () => { if (live) setFailed(true); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [readUsage, revision]);
  return <>
    <div className="settings-inline-help">
      <strong>Saved media cache</strong>
      <SettingsHelp label="Saved media cache usage help" text="Includes saved YouTube and Karaoke Nerds videos, Party Tyme videos, and KaraFun lyric kits at the current cache locations. Temporary files and imported library files are excluded." />
    </div>
    <div className="settings-inline-help">
      <span role="status">{loading ? 'Checking cache usage…' : failed ? 'Cache usage is unavailable.' : usage &&
        <><strong>{byteLabel(usage.bytes)}</strong> · {usage.videos.toLocaleString()} {usage.videos === 1 ? 'video' : 'videos'}
          {usage.lyricKits > 0 && ` · ${usage.lyricKits.toLocaleString()} KaraFun ${usage.lyricKits === 1 ? 'kit' : 'kits'}`}
          {usage.partial && ' · Partial count'}</>}</span>
      <button type="button" disabled={loading} onClick={() => refresh(value => value + 1)}>Refresh usage</button>
    </div>
  </>;
}
