import React, { useState } from 'react';
import type { Settings } from '../domain/settings';
import { parseArtistBlacklist, parseSongBlacklist } from '../domain/song-blacklist';
import { SettingsHelp } from './SettingsHelp';

/** Draft-only rules. The enclosing Preferences form saves or cancels them. */
export function BlacklistSettings({ value, onChange }: { value: Settings; onChange(value: Settings): void }) {
  const [artist, setArtist] = useState(''), [songArtist, setSongArtist] = useState(''), [songTitle, setSongTitle] = useState('');
  const [error, setError] = useState('');
  const addArtist = () => {
    try { onChange({ ...value, artistBlacklist: parseArtistBlacklist([...value.artistBlacklist, artist]) }); setArtist(''); setError(''); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not add this artist.'); }
  };
  const addSong = () => {
    try { onChange({ ...value, songBlacklist: parseSongBlacklist([...value.songBlacklist, { artist: songArtist, title: songTitle }]) }); setSongArtist(''); setSongTitle(''); setError(''); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not add this song.'); }
  };
  return <div className="blacklist-settings">
    <div className="blacklist-settings__add">
      <div className="settings-field">
        <div className="settings-control-help"><label htmlFor="blacklist-artist">Artist to blacklist</label>
          <SettingsHelp label="Artist blacklist help" text="Hide this artist from all search sources and shows on this host. Enter the complete artist name. Matching ignores case and typographic spacing." /></div>
        <input id="blacklist-artist" value={artist} maxLength={500} onChange={event => setArtist(event.target.value)} />
      </div>
      <button type="button" disabled={!artist.trim()} onClick={addArtist}>Blacklist Artist</button>
    </div>
    <ul className="blacklist-settings__list" aria-label="Blacklisted artists">{value.artistBlacklist.map((item, index) => <li key={item}><span>{item}</span><button type="button" aria-label={`Remove artist blacklist: ${item}`} onClick={() => onChange({ ...value, artistBlacklist: value.artistBlacklist.filter((_, at) => at !== index) })}>Remove</button></li>)}</ul>
    {!value.artistBlacklist.length && <p className="muted">No artists blacklisted.</p>}
    <div className="blacklist-settings__add blacklist-settings__add--song">
      <div className="settings-field">
        <div className="settings-control-help"><label htmlFor="blacklist-song-artist">Song Artist</label>
          <SettingsHelp label="Blacklisted song artist help" text="Enter the complete artist name. Leave it blank to match only songs with an unknown artist." /></div>
        <input id="blacklist-song-artist" value={songArtist} maxLength={500} onChange={event => setSongArtist(event.target.value)} />
      </div>
      <div className="settings-field">
        <div className="settings-control-help"><label htmlFor="blacklist-song-title">Song Title</label>
          <SettingsHelp label="Song blacklist help" text="Enter the complete song title. The rule hides every recording with this artist and title across sources and shows on this host." /></div>
        <input id="blacklist-song-title" value={songTitle} maxLength={500} onChange={event => setSongTitle(event.target.value)} />
      </div>
      <button type="button" disabled={!songTitle.trim()} onClick={addSong}>Blacklist Song</button>
    </div>
    <ul className="blacklist-settings__list" aria-label="Blacklisted songs">{value.songBlacklist.map((item, index) => <li key={`${item.artist}\0${item.title}`}><span>{item.artist || 'Unknown Artist'} — {item.title}</span><button type="button" aria-label={`Remove song blacklist: ${item.artist || 'Unknown Artist'} — ${item.title}`} onClick={() => onChange({ ...value, songBlacklist: value.songBlacklist.filter((_, at) => at !== index) })}>Remove</button></li>)}</ul>
    {!value.songBlacklist.length && <p className="muted">No songs blacklisted.</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
