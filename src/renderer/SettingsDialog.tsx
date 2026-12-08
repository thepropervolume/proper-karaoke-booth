import { MAX_LATEST_TRACK_DAYS } from '../domain/latest-tracks';
import React, { useEffect, useRef, useState } from 'react';
import { APPEARANCE_FONTS, isAppearanceFont } from '../domain/appearance-font';
import type { Settings } from '../domain/settings';
import { isLibraryResultSort, type LibraryColumn } from '../domain/library-result-fields';
import { LibrarySortOptions } from './LibrarySortOptions';
import { METADATA_TEMPLATE_FIELDS } from '../domain/metadata';
import { AudioOutputPicker } from './AudioOutputPicker';
import { BumperControls } from './BumperPanel';
import { SharedCatalogControls } from './SharedCatalogControls';
import { KeyboardShortcuts } from './KeyboardShortcuts';
import { RatingProfileControls } from './RatingProfileControls';
import { LocalControlSettings } from './LocalControlSettings';
import { HomeAssistantSettings } from './HomeAssistantSettings';
import { LocalShowPresenceSettings } from './LocalShowPresenceSettings';
import { RemoteHostSettings } from './RemoteHostSettings';
import { Icon } from './Icon';
import { BlacklistSettings } from './BlacklistSettings';
import { YouTubeSearchSettings } from './YouTubeSearchSettings';
import { SingerBrandingSettings } from './SingerBrandingSettings';
import { SingerIntermissionSettings, SingerQueueDisplaySettings } from './SingerQueueSettings';
import { SettingsHelp } from './SettingsHelp';
import { Tooltip } from './Tooltip';
import { MetadataPreview } from './MetadataPreview';
import { MediaToolSettings } from './MediaToolSettings';
import { CacheUsageSettings } from './CacheUsageSettings';
import { DesktopUpdateSettings } from './DesktopUpdateSettings';
import { SearchSourceCheckboxes } from './SourceToggles';
import { searchSourceChoices, sourceSearchPatch } from '../domain/source-visibility';
import { builtInHostView, DEFAULT_HOST_PANEL_SIZES, findHostWorkspaceView, isHostLayout, selectHostWorkspaceView } from '../domain/host-layout';
import type { Shortcuts } from '../domain/shortcuts';
import type { SettingsSection } from '../domain/app-action';
import { PreferenceCategory, type PreferenceTopic } from './PreferenceCategory';
import { preferenceSearchTerms, preferenceTopicMatches } from './preference-search';
import '../styles/settings.scss';

const groupForSection = { blacklist: 'library', ratings: 'library', youtube: 'library', 'karaoke-nerds-cache': 'library' } as const;


export function SettingsDialog({ value, path, shortcutsPath, shortcuts, libraryColumns, onSaveShortcuts, initialSection = 'general', focusRequest = 0, onSave, onClose }: {
  value: Settings; path: string; shortcutsPath: string; onSave: (value: Partial<Settings>) => Promise<void>; onClose: () => void;
  libraryColumns: readonly LibraryColumn[]; shortcuts: Shortcuts; onSaveShortcuts: (value: Shortcuts) => Promise<void>; initialSection?: SettingsSection; focusRequest?: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(value);
  const baseline = useRef<Settings | null>(null);
  if (!baseline.current) baseline.current = structuredClone(value);
  const templateInput = useRef<HTMLTextAreaElement>(null);
  const [templates, setTemplates] = useState(value.metadataTemplates.join('\n'));
  const [cacheBrands, setCacheBrands] = useState(value.karaokeNerdsBrands.join('\n'));
  const [cacheArtists, setCacheArtists] = useState(value.karaokeNerdsArtists.join('\n'));
  const metadataDraft = { metadataTemplates: templates.split(/\r?\n/).map(line => line.trim()).filter(Boolean),
    metadataFormat: draft.metadataFormat };
  const metadataSaved = JSON.stringify(metadataDraft.metadataTemplates) === JSON.stringify(value.metadataTemplates)
    && metadataDraft.metadataFormat === value.metadataFormat;
  const insertMetadataField = (name: string) => {
    const input = templateInput.current;
    if (!input || !name) return;
    const { selectionStart, selectionEnd } = input;
    const field = '$' + '{' + name + '}';
    setTemplates(templates.slice(0, selectionStart) + field + templates.slice(selectionEnd));
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(selectionStart + field.length, selectionStart + field.length);
    });
  };
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const terms = preferenceSearchTerms(query);
  useEffect(() => { baseline.current!.appearance = value.appearance; setDraft(current => ({ ...current, appearance: value.appearance })); }, [value.appearance]);
  useEffect(() => { baseline.current!.accentColor = value.accentColor; setDraft(current => ({ ...current, accentColor: value.accentColor })); }, [value.accentColor]);
  useEffect(() => { baseline.current!.fontFamily = value.fontFamily; setDraft(current => ({ ...current, fontFamily: value.fontFamily })); }, [value.fontFamily]);
  useEffect(() => {
    const layout = { layout: value.layout, hostWorkspaceViewName: value.hostWorkspaceViewName, hostPreviewPosition: value.hostPreviewPosition,
      hostVisiblePanels: value.hostVisiblePanels, hostPanelSizes: value.hostPanelSizes };
    Object.assign(baseline.current!, layout);
    setDraft(current => ({ ...current, ...layout }));
  }, [value.layout, value.hostWorkspaceViewName, value.hostPreviewPosition, JSON.stringify(value.hostVisiblePanels), JSON.stringify(value.hostPanelSizes)]);
  useEffect(() => { dialog.current?.showModal(); return () => dialog.current?.close(); }, []);
  useEffect(() => {
    if (initialSection === 'general') return;
    const group = initialSection in groupForSection ? groupForSection[initialSection as keyof typeof groupForSection] : initialSection;
    setQuery('');
    setOpenGroups({ [group]: true });
    const frame = requestAnimationFrame(() => {
      const section = dialog.current?.querySelector(`[data-settings-section="${initialSection}"]`);
      section?.scrollIntoView({ block: 'start' });
      section?.querySelector<HTMLElement>('summary, h3')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [initialSection, focusRequest]);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setSaving(true); setError('');
    try { const next = { ...draft, metadataTemplates: templates.split(/\r?\n/).map(line => line.trim()).filter(Boolean),
      karaokeNerdsBrands: cacheBrands.split(/\r?\n/).map(line => line.trim()).filter(Boolean),
      karaokeNerdsArtists: cacheArtists.split(/\r?\n/).map(line => line.trim()).filter(Boolean) };
      const patch = Object.fromEntries((Object.keys(next) as (keyof Settings)[]).filter(key => JSON.stringify(next[key]) !== JSON.stringify(baseline.current![key])).map(key => [key, next[key]]));
      await onSave(patch); onClose(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setSaving(false); }
  };
  const reveal = async (kind: 'settings' | 'shortcuts' | 'log') => {
    setError('');
    try { await window.tpv.revealConfigFile(kind); }
    catch (reason) { setError(`Could not show the file: ${reason instanceof Error ? reason.message : String(reason)}`); }
  };
  const savedView = findHostWorkspaceView(draft.hostWorkspaceViews, draft.hostWorkspaceViewName);
  const viewModified = savedView && (savedView.layout !== draft.layout || savedView.hostPreviewPosition !== draft.hostPreviewPosition ||
    JSON.stringify(savedView.hostVisiblePanels) !== JSON.stringify(draft.hostVisiblePanels) ||
    JSON.stringify(savedView.hostPanelSizes) !== JSON.stringify(draft.hostPanelSizes));
  const workspaceSelection = savedView ? viewModified ? 'modified' : 'saved:' + savedView.name : draft.layout;
  const groups: { id: string; title: string; topics: PreferenceTopic[] }[] = [
    { id: 'appearance', title: 'Appearance', topics: [
        { keywords: 'day night theme follow system workspace layout wider singer rotation wide library font accent color colour reset panel sizes singer preview position', controls: <>
          <label>Appearance<select value={draft.appearance} onChange={event => setDraft({ ...draft, appearance: event.target.value as Settings['appearance'] })}>
              <option value="system">Follow system</option><option value="night">Night</option><option value="day">Day</option>
            </select></label>
            <label>Accent Color<select aria-label="Accent Color" value={draft.accentColor} onChange={event => setDraft({ ...draft, accentColor: event.target.value as Settings['accentColor'] })}>
              <option value="blue">Blue</option><option value="pink">Pink</option><option value="purple">Purple</option>
            </select></label>
            <div className="settings-inline-help">
              <label>Font<select value={draft.fontFamily} onChange={event => {
                const fontFamily = event.currentTarget.value;
                if (isAppearanceFont(fontFamily)) setDraft(current => ({ ...current, fontFamily }));
              }}>
                {APPEARANCE_FONTS.map(font => <option key={font.id} value={font.id}>{font.label}</option>)}
              </select></label>
              <SettingsHelp label="Font help" text="Applies to the host workspace, singer-screen text and live lyrics. Lyrics already drawn into a video keep their original style." />
            </div>
            <div className="settings-inline-help">
              <label>Workspace layout<select aria-label="Workspace layout" value={workspaceSelection} onChange={event => {
                const selected = event.currentTarget.value;
                const saved = draft.hostWorkspaceViews.find(view => 'saved:' + view.name === selected);
                if (saved) setDraft(current => ({ ...current, ...selectHostWorkspaceView(saved) }));
                else if (isHostLayout(selected)) setDraft(current => ({ ...current, ...builtInHostView(selected, current.hostPanelSizes, window.innerWidth) }));
              }}>
                {viewModified && <option value="modified" disabled>Modified workspace</option>}
                <option value="standard">Standard</option><option value="rotation">Wider singer rotation</option><option value="library">Wide song library</option>
                {draft.hostWorkspaceViews.length > 0 && <optgroup label="Saved views">
                  {draft.hostWorkspaceViews.map(view => <option key={view.name} value={'saved:' + view.name}>{view.name}</option>)}
                </optgroup>}
              </select></label>
              <SettingsHelp label="Workspace layout help" text="Save a named view with Window → Panels → Save Current View to reuse its panel visibility, sizes and preview position." />
            </div>
            <label>Singer Preview Position<select aria-label="Singer Preview Position" value={draft.hostPreviewPosition} onChange={event => setDraft({ ...draft, hostPreviewPosition: event.target.value as Settings['hostPreviewPosition'] })}>
              <option value="above">Above Host Queue</option><option value="below">Below Host Queue</option>
            </select></label>
            <div className="settings-inline-help"><button type="button" onClick={() => setDraft({ ...draft, hostPanelSizes: { ...DEFAULT_HOST_PANEL_SIZES } })}>Reset Panel Sizes</button><SettingsHelp label="Panel resizing help" text="Drag separators to resize panels. Arrow keys move a focused separator; Shift moves farther. Double-click to reset." /></div>
          </> }
    ] },
    { id: 'library', title: 'Library & Sources', topics: [
        { title: 'Caching & Filesystem', keywords: 'video downloads directory cache folder disk usage space video count ffmpeg yt-dlp executable brands artists automatic caching', controls: <>
          <CacheUsageSettings readUsage={window.tpv.youtubeDownloads.cacheUsage} />
          <div className="settings-inline-help"><label className="settings-check"><input type="checkbox" checked={draft.retainRemoteMedia}
              onChange={event => setDraft({ ...draft, retainRemoteMedia: event.target.checked })} /> Keep downloaded tracks between sessions</label>
              <SettingsHelp label="Remote media caching help" text="Controls retention for new YouTube, Karaoke Nerds, KaraFun and Party Tyme downloads. Turn it off to prepare tracks in a temporary folder for this run. Commercial playback still requires current provider access." /></div>
            <label>Remote media cache folder<input type="text" value={draft.karaokeNerdsCacheDirectory} onChange={event => setDraft({ ...draft, karaokeNerdsCacheDirectory: event.target.value })} placeholder="Choose an absolute directory path" /></label>
            <div className="settings-inline-help"><button type="button" onClick={() => { void window.tpv.chooseVideoCacheDirectory().then(directory => { if (directory) setDraft({ ...draft, karaokeNerdsCacheDirectory: directory }); }).catch(() => setError('Could not choose a download folder.')); }}>Choose cache folder…</button> <button type="button" onClick={() => { void window.tpv.revealVideoCacheDirectory().catch(() => setError('The saved download folder is not available yet.')); }}>Open saved cache folder</button><SettingsHelp info label="Cache folder buttons help" text="Choose a cache location and save preferences to use it. Open Saved Cache Folder opens the saved location in the file manager." /></div>
            <SettingsHelp label="Cache folder help" text="Without a custom folder, Karaoke Nerds and YouTube use The Proper Volume Karaoke in Videos. Commercial services use account-specific folders inside the app profile. Setting a folder applies to new downloads; existing files stay where they are." />
            <MediaToolSettings channel={draft.ytDlpChannel} customExecutable={draft.ytDlpExecutable} changeChannel={ytDlpChannel => setDraft(current => ({ ...current, ytDlpChannel }))} />
            <label>Custom yt-dlp executable<input type="text" value={draft.ytDlpExecutable} onChange={event => setDraft({ ...draft, ytDlpExecutable: event.target.value })} placeholder="Leave blank to use the managed build" /></label>
            <div className="settings-inline-help">
              <label className="settings-check" data-settings-section="karaoke-nerds-cache"><input type="checkbox" checked={draft.karaokeNerdsAutoCache} disabled={!draft.retainRemoteMedia} onChange={event => setDraft({ ...draft, karaokeNerdsAutoCache: event.target.checked })} /> Automatically cache selected Karaoke Nerds brands and artists</label>
              <SettingsHelp label="Automatic video caching help" text="Enable downloaded-track retention first. The batch begins after saving or launching. Queued songs take priority. View progress or stop the batch in Sources." />
            </div>
            <div className="settings-inline-help"><label htmlFor="kn-cache-brands">Brands to cache (1-per-line)</label>
              <SettingsHelp label="Brands to cache help" text="Use a full brand name, catalog code, or Karaoke Nerds page slug. KaraBooth caches eligible recordings for each matching brand." /></div>
            <textarea id="kn-cache-brands" rows={3} value={cacheBrands} onChange={event => setCacheBrands(event.target.value)} />
            <div className="settings-inline-help"><label htmlFor="kn-cache-artists">Artists to cache (1-per-line)</label>
              <SettingsHelp label="Artists to cache help" text="Use the full catalog artist name. KaraBooth selects the newest known recording of each song, using its upload date when the catalog has no publication date." /></div>
            <textarea id="kn-cache-artists" rows={3} value={cacheArtists} onChange={event => setCacheArtists(event.target.value)} />
          </> },
        { title: 'Latest Tracks', keywords: 'new release days recent new badge playlist library file date created import', controls: <div className="settings-field">
          <div className="settings-control-help"><label htmlFor="latest-track-days">Days a track stays new</label>
            <SettingsHelp label="Latest Tracks help" text="Counts from the track’s release date or the best available source date. Played tracks and tracks added to a playlist stop appearing as new. Use 0 to turn off the badge and Latest Tracks items." /></div>
          <input id="latest-track-days" type="number" min={0} max={MAX_LATEST_TRACK_DAYS} step={1} required
            value={Number.isFinite(draft.latestTrackDays) ? draft.latestTrackDays : ''} onChange={event => {
              const latestTrackDays = event.currentTarget.valueAsNumber;
              setDraft(current => ({ ...current, latestTrackDays }));
            }} />
          </div> },
        { title: 'Imported Song Metadata', keywords: 'filename folder templates metadata embedded tag artist track title dj code import extension preview', controls: <>
          <label>Filename and folder templates (1-per-line)<textarea ref={templateInput} rows={4} value={templates} onChange={event => setTemplates(event.target.value)} placeholder={'${DJ Code} - ${Artist} - ${Track Name}\n${Artist}/${Title}.mp4'} /></label>
            <div className="settings-control-help"><select aria-label="Insert metadata field" value="" onChange={event => insertMetadataField(event.currentTarget.value)}>
              <option value="">Insert metadata field…</option>
              {METADATA_TEMPLATE_FIELDS.map(name => <option key={name} value={name}>{name}</option>)}
            </select><SettingsHelp label="Filename templates help" text={'Use ${Artist}, ${Title} (or ${Track Name}), ${DJ Code}, ${Track Number} and / for folders. Repeated fields must agree; name extra fields as variables. Put specific patterns first. Use the preview to check existing songs before applying changes.'} /></div>
            <label>When no template matches<select value={draft.metadataFormat} onChange={event => setDraft({ ...draft, metadataFormat: event.target.value as Settings['metadataFormat'] })}>
              <option value="artist-title">Artist - Title</option><option value="title-artist">Title - Artist</option><option value="filename">Full filename as title</option>
            </select></label>
            <MetadataPreview draft={metadataDraft} canApply={metadataSaved} />
          </> },
        { title: 'Search Sources', keywords: 'KaraFun Party Tyme Stingray Sunfly YouTube Karaoke Nerds services source filters search only include provider catalogs', controls: <>
          <SearchSourceCheckboxes value={searchSourceChoices(draft)} showCatalogOnly={draft.showUnavailableSources} onChange={(id, checked) => setDraft(current => ({
              ...current, ...sourceSearchPatch(current, { ...searchSourceChoices(current), [id]: checked }),
            }))} />
          </> },
        { title: 'Search Results', keywords: 'unavailable disconnected playback search catalog default library sorting date added', controls: <>
            <div className="settings-inline-help"><label>Default song sort<select value={draft.libraryDefaultSort} onChange={event => {
              const libraryDefaultSort = event.currentTarget.value;
              if (isLibraryResultSort(libraryDefaultSort)) setDraft(current => ({ ...current, libraryDefaultSort }));
            }}>
              <LibrarySortOptions columns={libraryColumns} value={draft.libraryDefaultSort} />
            </select></label><SettingsHelp label="Default song sort help" text="Used when you launch KaraBooth or reset the library. Date Added ↓ puts the newest dated results first." /></div>
            <div className="settings-inline-help"><label className="settings-check"><input type="checkbox" checked={draft.showUnavailableSources} onChange={event => { const showUnavailableSources = event.currentTarget.checked; setDraft({ ...draft, showUnavailableSources, providerCatalogEnabled: draft.providerCatalogEnabled || showUnavailableSources }); }} /> Show results from unavailable sources</label><SettingsHelp label="Unavailable sources help" text="By default, KaraBooth shows free sources and services connected for playback. Turn this on to browse catalog entries you may need to obtain or play elsewhere." /></div>
          </> },
        { id: 'youtube', title: 'YouTube Search', keywords: 'channels approved blocked allowlist blacklist subscriptions import Google Takeout', controls: <>
          <YouTubeSearchSettings value={draft} onChange={setDraft} bridge={window.tpv.youtubeSearch} />
          </> },
        { title: 'Shared Karaoke Nerds Catalog', keywords: 'shared public private catalog connection configuration profile offline KaraokeNerds', controls: <>
          <SharedCatalogControls value={draft} onChange={setDraft} />
          </> },
        { id: 'blacklist', title: 'Song and Artist Blacklist', keywords: 'blocked song artist exclude restriction ban blacklist', controls: <>
          <BlacklistSettings value={draft} onChange={setDraft} />
          </> },
        { id: 'ratings', title: 'Song Ratings', keywords: 'rate rating vote stars recording connection private writer profile', controls: <>
          <RatingProfileControls configFile={draft.ratingProfileConfigFile} onChange={ratingProfileConfigFile => setDraft({ ...draft, ratingProfileConfigFile })} />
          </> }
    ] },
    { id: 'queue', title: 'Queue & Rooms', topics: [
        { title: 'Queue Management', keywords: 'rotation rotate singers fairly FIFO automatic automatically approve new requests play next song future limits enable singer points scoring moderation', controls: <>
          <div className="settings-control-help">
            <label className="settings-check"><input type="checkbox" checked={draft.rotationMode === 'singer'} onChange={event => setDraft({ ...draft, rotationMode: event.target.checked ? 'singer' : 'fifo' })} /> Rotate singers fairly</label>
            <SettingsHelp label="Singer rotation help" text="Give each singer a turn before their next song. Turn this off to use request order. The next song stays first when changing modes." />
          </div>
            <div className="settings-control-help"><label className="settings-check"><input type="checkbox" checked={draft.autoApprove} onChange={event => setDraft({ ...draft, autoApprove: event.target.checked })} /> Automatically approve new requests</label><SettingsHelp label="Request approval help" text="Approved requests prepare automatically. Turn this off to review new singer requests before they enter the rotation. Existing pending requests stay pending." /></div>
            <div className="settings-control-help"><label className="settings-check"><input type="checkbox" checked={draft.autoStartQueued} onChange={event => setDraft({ ...draft, autoStartQueued: event.target.checked })} /> Automatically play queued requests</label><SettingsHelp label="Queued request playback help" text="When the player is idle, a newly approved request can start as soon as the next song and singer are ready. A paused song stays paused. Press Stop to cancel a pending start." /></div>
            <div className="settings-control-help"><label className="settings-check"><input type="checkbox" checked={draft.autoAdvance} onChange={event => setDraft({ ...draft, autoAdvance: event.target.checked })} /> Automatically play the next song</label><SettingsHelp label="Automatic playback help" text="When a song ends or is skipped, start the next ready song after the configured pause. Press Stop to cancel automatic advance." /></div>
            <div className="settings-inline-help"><label className="settings-check"><input type="checkbox" checked={draft.pointsEnabled} onChange={event => setDraft({ ...draft, pointsEnabled: event.target.checked })} /> Enable singer points</label><SettingsHelp label="Singer points help" text="Award points for show participation such as queuing songs and sending applause." /></div>
            <div className="settings-field">
              <div className="settings-control-help"><label htmlFor="future-requests-limit">Future requests per singer</label>
                <SettingsHelp label="Future request limits help" text="Counts pending, accepted and prepared songs after the current song. Zero means unlimited. Lowering the limit keeps existing requests." /></div>
              <input id="future-requests-limit" type="number" min="0" max="50" step="1" required value={draft.maxFutureRequestsPerSinger} onChange={event => setDraft({ ...draft, maxFutureRequestsPerSinger: event.target.valueAsNumber })} />
            </div>
          </> },
        { title: 'Live Queue', keywords: 'remote queueing internet room discover nearby mobile private local network guest LAN TLS certificates invitation access', controls: <>
          <label>Host handle<input value={draft.hostHandle} maxLength={48} placeholder="your-brand" onChange={event => setDraft({ ...draft, hostHandle: event.target.value.toLowerCase() })} /></label>
          <div className="settings-inline-help"><label className="settings-check"><input type="checkbox" checked={draft.showRoomQr} onChange={event => setDraft({ ...draft, showRoomQr: event.target.checked })} /> Show Live Queue QR code while online</label><SettingsHelp label="Room QR code help" text="Shows the join code while remote queueing is active. Guests can still use a copied link when this is off." /></div>
          <div className="settings-field">
            <div className="settings-control-help"><label htmlFor="room-qr-destination">Custom QR destination</label>
              <SettingsHelp label="Custom QR destination help" text="Leave this blank to open the active room. Use an address that singers can access." /></div>
            <input id="room-qr-destination" type="url" value={draft.roomQrUrl} maxLength={500} placeholder="Use the current room link" onChange={event => setDraft({ ...draft, roomQrUrl: event.target.value })} />
          </div>
          <div className="settings-control-help">
            <label className="settings-check"><input type="checkbox" checked={draft.mobileRoomDiscovery} onChange={event => setDraft({ ...draft, mobileRoomDiscovery: event.target.checked })} /> Suggest my active internet room to nearby mobile singers</label>
            <SettingsHelp label="Nearby room discovery help" text="Lets singers on the same internet connection discover the active room. Use the Live Queue button in the toolbar to start or stop accepting requests." />
          </div>
          </> },
        { id: 'remote-host', title: 'Remote Host Controller', keywords: 'KJ remote browser controller host username password private network TLS transport approve queue',
          controls: <RemoteHostSettings bridge={window.tpv.remoteHostController} /> },
    ] },
    { id: 'audio-display', title: 'Audio & Display', topics: [
        { title: 'Audio Controls', keywords: 'output device speaker headphones sink playback volume gain pause interval seconds gap between songs enable applause clap', controls: <>
          <AudioOutputPicker value={draft.audioOutputId} onChange={audioOutputId => setDraft({ ...draft, audioOutputId })} />
            <div className="settings-inline-help"><label className="settings-check"><input type="checkbox" checked={draft.applauseEnabled} onChange={event => setDraft({ ...draft, applauseEnabled: event.target.checked })} /> Enable applause</label><SettingsHelp label="Applause help" text="Allows the host and singers to send applause during the show." /></div>
            <div className="settings-field">
              <div className="settings-control-help"><label htmlFor="applause-volume">Applause Volume</label>
                <SettingsHelp label="Applause volume help" text="65% matches the previous level. Playback Volume still controls the overall loudness and can mute applause." /></div>
              <div className="settings-range">
                <input id="applause-volume" type="range" min="0" max="100" step="1" disabled={!draft.applauseEnabled}
                  aria-valuetext={Math.round(draft.applauseVolume * 100) + '%'} value={Math.round(draft.applauseVolume * 100)}
                  onChange={event => setDraft({ ...draft, applauseVolume: Number(event.target.value) / 100 })} />
                <output htmlFor="applause-volume">{Math.round(draft.applauseVolume * 100)}%</output>
              </div>
            </div>
            <label>Playback Volume <input type="range" aria-label="Playback Volume" min="0" max="100" step="1" value={Math.round(draft.masterVolume * 100)} onChange={event => setDraft({ ...draft, masterVolume: Number(event.target.value) / 100 })} /><span>{Math.round(draft.masterVolume * 100)}%</span></label>
            <div className="settings-field">
              <div className="settings-control-help"><label htmlFor="pause-interval">Pause Interval (seconds)</label>
                <SettingsHelp label="Pause interval help" text="Sets the gap before the next song starts when automatic playback is enabled in Queue & Rooms." /></div>
              <input id="pause-interval" type="number" min="0" max="300" step="1" value={draft.pauseIntervalSeconds} onChange={event => setDraft({ ...draft, pauseIntervalSeconds: Number(event.target.value) })} />
            </div>
          </> },
        { title: 'Bumper Music', keywords: 'play music bumper interlude filler auto automatic between songs when app opens launch fade in include built in background soundtrack next track preview add custom audio', controls: <>
          <div className="settings-inline-help"><label className="settings-check"><input type="checkbox" checked={draft.bumperOnLaunch} onChange={event => setDraft({ ...draft, bumperOnLaunch: event.target.checked })} /> Play bumper music when the app opens</label><SettingsHelp label="Startup music help" text="Starts the selected bumper after your audio output and workspace are ready." /></div>
            <label>Bumper Fade-In<span className="settings-range"><input aria-label="Bumper Fade-In" type="range" min="500" max="1700" step="50" value={draft.bumperFadeMs} onChange={event => setDraft({ ...draft, bumperFadeMs: Number(event.target.value) })} /><output>{draft.bumperFadeMs} ms</output></span></label>
            <BumperControls autoBumper={draft.autoBumper} autoBumperTrackId={draft.autoBumperTrackId}
              includeBuiltIn={draft.includeBuiltInBumpers}
              onBuiltInChange={(includeBuiltInBumpers, autoBumperTrackId) => setDraft({ ...draft, includeBuiltInBumpers, autoBumperTrackId })}
              onAutoChange={(autoBumper, autoBumperTrackId) => setDraft({ ...draft, autoBumper, autoBumperTrackId })} />
          </> },
        { id: 'singer-display', title: 'Singer Display', keywords: 'open fullscreen full screen singer display screen port browsers LAN local network share show next singers lyrics backdrop CDG LRC MP4 video booth name logo banner size overlay between songs intermission full queue totals points songs sung', controls: <>
          <div className="settings-control-help">
            <label className="settings-check"><input type="checkbox" checked={draft.singerScreenEnabled} onChange={event => setDraft({ ...draft, singerScreenEnabled: event.target.checked })} /> Share the singer screen with browsers on the local network</label>
            <SettingsHelp label="Singer screen sharing help" text="Shares a read-only visual screen in the browser. Sound stays with the host. On Windows, start sharing in Live Queue after each launch." />
          </div>
            <label>Singer Screen Port<input aria-label="Singer Screen Port" type="number" min="1024" max="65535" step="1" required value={draft.singerScreenPort} onChange={event => setDraft({ ...draft, singerScreenPort: event.target.valueAsNumber })} /></label>
            <div className="settings-field">
              <div className="settings-control-help"><label htmlFor="lyric-backdrop">Lyric Backdrop</label>
                <SettingsHelp label="Lyric backdrop help" text="Loops silently behind new CD+G and LRC imports. Save before importing. Reimport an existing pair to update its backdrop." /></div>
              <select id="lyric-backdrop" value={draft.lyricBackdrop} onChange={event => setDraft({ ...draft, lyricBackdrop: event.target.value as Settings['lyricBackdrop'] })}>
                <option value="default">TPV Animated Backdrop (Version 3)</option><option value="none">Solid Background</option><option value="custom">Custom Video</option>
              </select>
            </div>
            {draft.lyricBackdrop === 'custom' && <>
              <label>Custom Backdrop MP4<input type="text" value={draft.lyricBackdropFile} onChange={event => setDraft({ ...draft, lyricBackdropFile: event.target.value })} placeholder="Choose an MP4 video" /></label>
              <button type="button" onClick={() => { void window.tpv.chooseLyricBackdrop().then(file => { if (file) setDraft(current => ({ ...current, lyricBackdrop: 'custom', lyricBackdropFile: file })); }).catch(reason => setError(String(reason))); }}>Choose Backdrop Video…</button>
            </>}
            <div className="settings-inline-help"><label className="settings-check"><input type="checkbox" checked={draft.showNextSingers} onChange={event => setDraft({ ...draft, showNextSingers: event.target.checked })} /> Show the next singers</label><SettingsHelp label="Next singers help" text="Add upcoming performers to the bottom of the singer display." /></div>
            <SingerIntermissionSettings value={draft} onChange={patch => setDraft(current => ({ ...current, ...patch }))} />
            <div className="settings-inline-help"><label className="settings-check"><input type="checkbox" checked={draft.singerDisplayFullscreen} onChange={event => setDraft({ ...draft, singerDisplayFullscreen: event.target.checked })} /> Open singer display fullscreen</label><SettingsHelp label="Fullscreen singer display help" text="Open the separate singer window fullscreen on its saved display." /></div>
            <SingerBrandingSettings value={draft} onChange={setDraft} />
          </> },
        { id: 'queue-display', title: 'Queue Display', keywords: 'singer venue TV separate window monitor upcoming queue all singers totals show points songs sung larger text cycle pages',
          controls: <SingerQueueDisplaySettings value={draft} onChange={patch => setDraft(current => ({ ...current, ...patch }))} /> }
    ] },
    { id: 'keyboard-shortcuts', title: 'Keyboard Shortcuts', topics: [
        { keywords: 'hotkeys keybindings custom shortcut keyboard binding reset restore defaults edit keys space play pause', controls: <>
          <KeyboardShortcuts value={shortcuts} onSave={onSaveShortcuts} onEditFile={() => window.tpv.editShortcutsFile()} />
          </> }
    ] },
    { id: 'updates', title: 'Updates & Support', topics: [
        { keywords: 'available updates mechanism upgrade current version download install quit remind notify check now auto software', controls: <>
          <DesktopUpdateSettings mode={draft.desktopUpdateMode} onChange={desktopUpdateMode => setDraft({ ...draft, desktopUpdateMode })} />
          </> },
        { id: 'analytics', title: 'Analytics', keywords: 'local show activity share report privacy consent telemetry private dashboard',
          controls: <LocalShowPresenceSettings bridge={window.tpv.localShowPresence} learnMore={() => window.tpv.showAnalyticsDocumentation()} /> },
    ] },
    { id: 'local-control', title: 'Local API and CLI', topics: [
        { keywords: 'command line local control queue control install CLI PATH documentation tpv karaoke booth shell API localhost port', controls: <>
          <LocalControlSettings enabled={draft.localControlEnabled} queueEnabled={draft.localQueueControlEnabled} playbackEnabled={draft.localPlaybackControlEnabled}
            onChange={localControlEnabled => setDraft({ ...draft, localControlEnabled, localQueueControlEnabled: localControlEnabled && draft.localQueueControlEnabled, localPlaybackControlEnabled: localControlEnabled && draft.localPlaybackControlEnabled })}
            onQueueChange={localQueueControlEnabled => setDraft({ ...draft, localQueueControlEnabled })}
            onPlaybackChange={localPlaybackControlEnabled => setDraft({ ...draft, localPlaybackControlEnabled })} />
          </> }
    ] },
    { id: 'home-assistant', title: 'Home Assistant', topics: [
        { keywords: 'MQTT automation smart home discovery broker Mosquitto host port TLS username password bridge URL token device name connectivity live queue control key',
          controls: <HomeAssistantSettings active={!!openGroups['home-assistant']} /> },
    ] },
    { id: 'configuration-files', title: 'Configuration Files', topics: [
        { keywords: 'settings json keybindings json file manager configuration path edit files restart diagnostics log crash errors', controls: <>
          <div className="settings-control-help">
            <Tooltip text={path}><button className="settings-file" type="button" onClick={() => void reveal('settings')}>Show settings.json in file manager</button></Tooltip>
            <SettingsHelp label="Editing preferences file help" text="Close KaraBooth before editing settings.json. Restart the app to apply your edits." />
          </div>
          <Tooltip text={shortcutsPath}><button className="settings-file" type="button" onClick={() => void reveal('shortcuts')}>Show keybindings.json in file manager</button></Tooltip>
          <div className="settings-control-help">
            <button className="settings-file" type="button" onClick={() => void reveal('log')}>Show Diagnostic Log in File Manager</button>
            <SettingsHelp label="Diagnostic log help" text="The log records timestamped KaraBooth events and stays on this computer." />
          </div>
          </> }
    ] },
  ];
  const hasMatches = groups.some(group => group.topics.some(topic => preferenceTopicMatches(terms, group.title, topic.title ?? '', topic.keywords)));

  return <dialog ref={dialog} className="settings-dialog settings-dialog--preferences" aria-labelledby="settings-title" onCancel={onClose}>
    <form onSubmit={event => void submit(event)} onInvalid={event => {
      const field = event.target;
      if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement)) return;
      const group = field.closest<HTMLDetailsElement>('details.settings-group');
      const id = group?.dataset.settingsSection;
      if (!group || !id || group.open && !field.closest('[hidden]')) return;
      event.preventDefault();
      setQuery('');
      setOpenGroups({ [id]: true });
      requestAnimationFrame(() => { field.focus(); field.reportValidity(); });
    }}>
      <div className="settings-dialog__header">
        <div className="settings-inline-help"><h2 id="settings-title">Preferences</h2><SettingsHelp label="Saving preferences help" text="Expand one section or hold Alt or Option while opening another. Save to apply preferences. Logo selection, keyboard shortcuts and Home Assistant save separately." /></div>
        <button type="button" className="icon-button settings-dialog__close" aria-label="Close preferences" onClick={onClose} disabled={saving}><Icon name="close" /></button>
      </div>
      <div className="settings-search">
        <div className="search-field">
          <Icon name="search" />
          <input type="search" aria-label="Search preferences" placeholder="Search preferences" value={query}
            onChange={event => {
              const nextQuery = event.currentTarget.value;
              const nextTerms = preferenceSearchTerms(nextQuery);
              const matches = nextTerms.length ? groups.filter(group => group.topics.some(topic =>
                preferenceTopicMatches(nextTerms, group.title, topic.title ?? '', topic.keywords))) : [];
              setQuery(nextQuery);
              setOpenGroups(matches.length === 1 ? { [matches[0].id]: true } : {});
            }} onKeyDown={event => {
              if (event.key === 'Enter') event.preventDefault();
              if (event.key === 'Escape' && query) { event.preventDefault(); setQuery(''); setOpenGroups({}); }
            }} />
        </div>
        <button type="button" disabled={!Object.values(openGroups).some(Boolean)} onClick={() => setOpenGroups({})}>Collapse all</button>
      </div>
      <div className="settings-groups" data-expanded={Object.values(openGroups).some(Boolean)}>
        {groups.map(group => <PreferenceCategory key={group.id} {...group} terms={terms} open={!!openGroups[group.id]}
          onToggle={keepOthers => setOpenGroups(current => current[group.id]
            ? { ...current, [group.id]: false }
            : { ...(keepOthers ? current : {}), [group.id]: true })} />)}
        {!hasMatches && <p role="status">No preferences match your search.</p>}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="settings-actions"><button type="button" onClick={onClose} disabled={saving}>Cancel</button><button className="primary" type="submit" disabled={saving}>Save preferences</button></div>
    </form>
  </dialog>;
}
