import React, { useEffect, useId, useState } from 'react';
import { DEFAULT_YOUTUBE_COOKIES_FILENAME } from '../domain/media-tools';
import { SettingsHelp } from './SettingsHelp';

export function YouTubeCookieSettings({ enabled, file, onEnabled, onFile }: {
  enabled: boolean;
  file: string;
  onEnabled(value: boolean): void;
  onFile(value: string): void;
}) {
  const statusId = useId();
  const [defaultStatus, setDefaultStatus] = useState<Awaited<ReturnType<typeof window.tpv.youtubeCookiesDefaultStatus>>>();
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const refresh = () => void window.tpv.youtubeCookiesDefaultStatus().then(status => {
      if (active) setDefaultStatus(status);
    }).catch(() => { if (active) setDefaultStatus(undefined); });
    refresh();
    window.addEventListener('focus', refresh);
    return () => { active = false; window.removeEventListener('focus', refresh); };
  }, []);

  async function chooseFile() {
    setChoosing(true);
    setError('');
    try {
      const selected = await window.tpv.chooseYouTubeCookiesFile();
      if (selected) onFile(selected);
    } catch { setError('Could not choose the YouTube cookies file.'); }
    finally { setChoosing(false); }
  }

  const source = file ? `Custom file (${file.split(/[\\/]/).pop()})`
    : defaultStatus ? defaultStatus.available ? 'Default cookies.txt found' : 'No default cookies.txt found' : 'Default location';
  return <div className="settings-field">
    <div className="settings-inline-help">
      <label className="settings-check"><input type="checkbox" checked={enabled} onChange={event => onEnabled(event.target.checked)}
        aria-describedby={statusId} /> Use YouTube cookies for downloads</label>
      <SettingsHelp label="YouTube cookies help" text="Use a Netscape-format export from your own signed-in YouTube session. Keep the file private. KaraBooth uses it only for YouTube downloads." />
    </div>
    <div id={statusId} className="settings-cookie-source">{source}{!enabled && ' · Disabled'}</div>
    <div className="settings-inline-help">
      <button type="button" disabled={choosing} onClick={() => void chooseFile()}>Choose cookies.txt…</button>
      {file && <button type="button" disabled={choosing} onClick={() => { onFile(''); setError(''); }}>Use Default Location</button>}
      <button type="button" onClick={() => {
        setError('');
        void window.tpv.revealConfigFile('settings').catch(() => setError('Could not show the app data folder.'));
      }}>Open App Data Folder</button>
    </div>
    <small title={defaultStatus?.path}>With the default location selected, KaraBooth uses {DEFAULT_YOUTUBE_COOKIES_FILENAME} from the app data folder if the file is present.</small>
    {error && <small role="alert">{error}</small>}
  </div>;
}
