import { MAX_LATEST_TRACK_DAYS } from '../domain/latest-tracks';
import React, { useEffect, useRef, useState } from 'react';
import { useNavigationField, WorkspaceNavigation } from './workspace-history';
import { APPEARANCE_FONTS, isAppearanceFont } from '../domain/appearance-font';
import type { Settings } from '../domain/settings';
import { isLibraryResultSort, type LibraryColumn } from '../domain/library-result-fields';
import { LibrarySortOptions } from './LibrarySortOptions';
import { BUILTIN_IMPORT_TEMPLATES, METADATA_TEMPLATE_FIELDS } from '../domain/metadata';
import { AudioOutputPicker } from './AudioOutputPicker';
import { BumperControls } from './BumperPanel';
import { SharedCatalogControls } from './SharedCatalogControls';
import { KeyboardShortcuts } from './KeyboardShortcuts';
import { RatingProfileControls } from './RatingProfileControls';
import { LocalApiSettings, LocalCliSettings } from './LocalControlSettings';
import { HomeAssistantSettings } from './HomeAssistantSettings';
import { LocalShowPresenceSettings } from './LocalShowPresenceSettings';
import { RemoteHostSettings } from './RemoteHostSettings';
import { Icon } from './Icon';
import { BlacklistSettings } from './BlacklistSettings';
import { YouTubeSearchSettings } from './YouTubeSearchSettings';
import { SingerBrandingSettings } from './SingerBrandingSettings';
import { QueueDisplayActions, SingerDisplayActions, SingerIntermissionSettings, SingerQueueDisplaySettings } from './SingerQueueSettings';
import { SettingsHelp } from './SettingsHelp';
import { LiveQueuePreferenceActions } from './LiveQueuePreferenceActions';
import { LiveQueueAdvancedOptions } from './LiveQueueAdvancedOptions';
import { Tooltip } from './Tooltip';
import { MetadataPreview } from './MetadataPreview';
import { MediaToolSettings } from './MediaToolSettings';
import { YouTubeCookieSettings } from './YouTubeCookieSettings';
import { CacheUsageSettings } from './CacheUsageSettings';
import { DesktopUpdateSettings } from './DesktopUpdateSettings';
import { DropboxCloudSettings } from './DropboxCloudSettings';
import type { ManagedLibraryStatus } from '../domain/managed-library';
import type { DropboxStatus } from '../domain/dropbox-cloud';
import { SearchSourceCheckboxes } from './SourceToggles';
import { searchSourceChoices, sourceSearchPatch } from '../domain/source-visibility';
import { builtInHostView, DEFAULT_HOST_PANEL_SIZES, DEFAULT_HOST_VISIBLE_PANELS, findHostWorkspaceView, HOST_PANELS, isHostLayout, selectHostWorkspaceView } from '../domain/host-layout';
import { HOST_ZOOM_LEVELS, type HostZoom } from '../domain/booth-workspace-settings';
import type { Shortcuts } from '../domain/shortcuts';
import type { PreferenceAction, SettingsSection } from '../domain/app-action';
import { PreferenceCategory, type PreferenceTopic } from './PreferenceCategory';
import { preferenceSearchTerms, preferenceTopicMatches } from './preference-search';
import '../styles/settings.scss';

const settingsSectionAliases: Partial<Record<SettingsSection, SettingsSection>> = {
  'audio-display': 'audio', 'local-control': 'api', 'configuration-files': 'external-configuration',
};
const groupForSection: Partial<Record<SettingsSection, SettingsSection>> = {
  blacklist: 'library', ratings: 'library', youtube: 'library', 'karaoke-nerds-cache': 'library',
  'remote-host': 'queue', 'singer-display': 'displays', 'queue-display': 'displays',
  'home-assistant': 'integrations', api: 'advanced', cli: 'advanced', 'external-configuration': 'advanced',
};
export function preferenceGroupsFor(section: SettingsSection): Record<string, boolean> {
  const target = settingsSectionAliases[section] ?? section;
  return target === 'general' ? {} : { [groupForSection[target] ?? target]: true };
}
const homeAssistantKeywords = 'MQTT automation smart home discovery broker Mosquitto host port TLS username password bridge URL token device name connectivity live queue control key';


export function SettingsDialog({ value, path, shortcutsPath, shortcuts, libraryColumns, onSaveShortcuts, initialSection = 'general', focusRequest = 0, searchInput, dropboxStatus, managedSources, onManageLiveQueue, onManageCoHosts, onSave, onClose }: {
  value: Settings; path: string; shortcutsPath: string; onSave: (value: Partial<Settings>) => Promise<void>; onClose: () => void;
  libraryColumns: readonly LibraryColumn[]; shortcuts: Shortcuts; onSaveShortcuts: (value: Shortcuts) => Promise<void>; initialSection?: SettingsSection; focusRequest?: number;
  searchInput: React.Ref<HTMLInputElement>; dropboxStatus?: DropboxStatus; managedSources?: ManagedLibraryStatus['sources'];
  onManageLiveQueue(): void; onManageCoHosts(): void;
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
  const [savingMetadata, setSavingMetadata] = useState(false);
  const [metadataSaveError, setMetadataSaveError] = useState('');
  const [metadataSaveConfirmed, setMetadataSaveConfirmed] = useState(false);
  const editMetadataTemplates = (text: string) => {
    setTemplates(text);
    setMetadataSaveError('');
    setMetadataSaveConfirmed(false);
  };
  const insertMetadataField = (name: string) => {
    const input = templateInput.current;
    if (!input || !name) return;
    const { selectionStart, selectionEnd } = input;
    const field = '$' + '{' + name + '}';
    editMetadataTemplates(templates.slice(0, selectionStart) + field + templates.slice(selectionEnd));
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(selectionStart + field.length, selectionStart + field.length);
    });
  };
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savePending = saving || savingMetadata;
  const saveMetadataPatterns = async () => {
    if (savePending || metadataSaved) return;
    setSavingMetadata(true);
    setMetadataSaveError('');
    try {
      await onSave(metadataDraft);
      Object.assign(baseline.current!, metadataDraft);
      setMetadataSaveConfirmed(true);
    } catch (reason) {
      const detail = reason instanceof Error
        ? reason.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : '';
      setMetadataSaveError(detail ? `Could not save metadata patterns. ${detail}` : 'Could not save metadata patterns. Try again.');
    } finally {
      setSavingMetadata(false);
    }
  };
  const navigation = React.useContext(WorkspaceNavigation);
  const [query, setQuery] = useNavigationField('preferenceSearch', '');
  const [openGroups, setOpenGroups] = useNavigationField<Record<string, boolean>>('preferenceGroups', {});
  const terms = preferenceSearchTerms(query);
  useEffect(() => { baseline.current!.appearance = value.appearance; setDraft(current => ({ ...current, appearance: value.appearance })); }, [value.appearance]);
  useEffect(() => { baseline.current!.hostZoom = value.hostZoom; setDraft(current => ({ ...current, hostZoom: value.hostZoom })); }, [value.hostZoom]);
  useEffect(() => { baseline.current!.accentColor = value.accentColor; setDraft(current => ({ ...current, accentColor: value.accentColor })); }, [value.accentColor]);
  useEffect(() => {
    const previous = baseline.current!.photoReviewRequired;
    baseline.current!.photoReviewRequired = value.photoReviewRequired;
    setDraft(current => current.photoReviewRequired === previous ? { ...current, photoReviewRequired: value.photoReviewRequired } : current);
  }, [value.photoReviewRequired]);
  useEffect(() => { baseline.current!.fontFamily = value.fontFamily; setDraft(current => ({ ...current, fontFamily: value.fontFamily })); }, [value.fontFamily]);
  useEffect(() => {
    const layout = { layout: value.layout, hostWorkspaceViewName: value.hostWorkspaceViewName, hostPreviewPosition: value.hostPreviewPosition,
      hostVisiblePanels: value.hostVisiblePanels, hostPanelSizes: value.hostPanelSizes };
    Object.assign(baseline.current!, layout);
    setDraft(current => ({ ...current, ...layout }));
  }, [value.layout, value.hostWorkspaceViewName, value.hostPreviewPosition, JSON.stringify(value.hostVisiblePanels), JSON.stringify(value.hostPanelSizes)]);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    element?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
    return () => element?.close();
  }, []);
  useEffect(() => {
    if (initialSection === 'general' || navigation?.restoring.current) return;
    const target = settingsSectionAliases[initialSection] ?? initialSection;
    // Workspace links update both fields atomically with the dialog route.
    if (!navigation) {
      setQuery('');
      setOpenGroups(preferenceGroupsFor(initialSection));
    }
    const frame = requestAnimationFrame(() => {
      const section = dialog.current?.querySelector(`[data-settings-section="${target}"]`);
      section?.scrollIntoView({ block: 'start' });
      section?.querySelector<HTMLElement>('summary, h3, input')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [initialSection, focusRequest]);
  const draftPatch = (): Partial<Settings> => {
    const next = { ...draft, ...metadataDraft,
      karaokeNerdsBrands: cacheBrands.split(/\r?\n/).map(line => line.trim()).filter(Boolean),
      karaokeNerdsArtists: cacheArtists.split(/\r?\n/).map(line => line.trim()).filter(Boolean) };
    return Object.fromEntries((Object.keys(next) as (keyof Settings)[])
      .filter(key => JSON.stringify(next[key]) !== JSON.stringify(baseline.current![key])).map(key => [key, next[key]]));
  };
  const canLeave = () => !savePending &&
    (!Object.keys(draftPatch()).length || window.confirm('Leave Preferences and discard unsaved changes?'));
  React.useLayoutEffect(() => {
    if (!navigation) return;
    navigation.leavingPreferences.current = canLeave;
    return () => { navigation.leavingPreferences.current = null; };
  });
  const leavePreferences = (navigate: () => void) => { if (canLeave()) navigate(); };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (savePending) return;
    setSaving(true); setError('');
    try { await onSave(draftPatch()); onClose(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setSaving(false); }
  };
  const reveal = async (kind: 'settings' | 'shortcuts' | 'log') => {
    setError('');
    try { await window.tpv.revealConfigFile(kind); }
    catch (reason) { setError(`Could not show the file: ${reason instanceof Error ? reason.message : String(reason)}`); }
  };
  const runWindowAction = async (action: () => Promise<void>) => {
    setError('');
    try { await action(); }
    catch { setError('Could not complete this action. Try again from the corresponding menu.'); }
  };
  const runPreferenceAction = (action: PreferenceAction) => void runWindowAction(() => window.tpv.runPreferenceAction(action));
  const savedView = findHostWorkspaceView(draft.hostWorkspaceViews, draft.hostWorkspaceViewName);
  const viewModified = savedView && (savedView.layout !== draft.layout || savedView.hostPreviewPosition !== draft.hostPreviewPosition ||
    JSON.stringify(savedView.hostVisiblePanels) !== JSON.stringify(draft.hostVisiblePanels) ||
    JSON.stringify(savedView.hostPanelSizes) !== JSON.stringify(draft.hostPanelSizes));
  const workspaceSelection = savedView ? viewModified ? 'modified' : 'saved:' + savedView.name : draft.layout;
  const groups: { id: string; title: string; topics: PreferenceTopic[] }[] = [
    { id: 'appearance', title: 'Appearance', topics: [
        { title: 'Theme & Font', keywords: 'day night theme follow system zoom text interface size accessibility font accent color colour', controls: <>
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
            <label>Interface zoom<select value={draft.hostZoom} onChange={event => setDraft(current => ({ ...current, hostZoom: Number(event.target.value) as HostZoom }))}>
              {HOST_ZOOM_LEVELS.map(zoom => <option key={zoom} value={zoom}>{zoom}%</option>)}
            </select></label>
          </> },
        { title: 'Workspace & Panels', keywords: 'workspace layout wider singer rotation wide library choose visible panels sidebar navigation library explorer preview container song queue playback controls reset panel sizes singer preview position host window full screen fullscreen', controls: <>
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
            <fieldset className="settings-visible-panels">
              <legend>Visible Panels</legend>
              {HOST_PANELS.map(({ id, label }) => <label key={id} className="settings-check">
                <input type="checkbox" checked={draft.hostVisiblePanels[id]} onChange={event => {
                  const checked = event.currentTarget.checked;
                  setDraft(current => ({ ...current, hostVisiblePanels: { ...current.hostVisiblePanels, [id]: checked } }));
                }} /> {label}
              </label>)}
            </fieldset>
            <div className="settings-inline-help">
              <button type="button" onClick={() => void runWindowAction(() => window.tpv.toggleHostFullscreen())}>Toggle Host Full Screen</button>
              <button type="button" onClick={() => setDraft(current => ({ ...current, hostVisiblePanels: { ...DEFAULT_HOST_VISIBLE_PANELS } }))}>Reset Visible Panels</button>
              <button type="button" onClick={() => setDraft({ ...draft, hostPanelSizes: { ...DEFAULT_HOST_PANEL_SIZES } })}>Reset Panel Sizes</button><SettingsHelp label="Panel resizing help" text="Drag separators to resize panels. Arrow keys move a focused separator; Shift moves farther. Double-click to reset." /></div>
          </> }
    ] },
    { id: 'library', title: 'Library & Sources', topics: [
        { title: 'Caching & Filesystem', keywords: 'video downloads directory cache folder disk usage space video count ffmpeg yt-dlp executable youtube cookies cookies.txt sign in account brands artists automatic caching', controls: <>
          <CacheUsageSettings readUsage={window.tpv.youtubeDownloads.cacheUsage} />
          <div className="settings-inline-help"><label className="settings-check"><input type="checkbox" checked={draft.retainRemoteMedia}
              onChange={event => setDraft({ ...draft, retainRemoteMedia: event.target.checked })} /> Keep downloaded tracks between sessions</label>
              <SettingsHelp label="Remote media caching help" text="Controls retention for new YouTube, Karaoke Nerds, KaraFun and Party Tyme downloads. Turn it off to prepare tracks in a temporary folder for this run. Commercial playback still requires current provider access." /></div>
            <label>Remote media cache folder<input type="text" value={draft.karaokeNerdsCacheDirectory} onChange={event => setDraft({ ...draft, karaokeNerdsCacheDirectory: event.target.value })} placeholder="Choose an absolute directory path" /></label>
            <div className="settings-inline-help"><button type="button" onClick={() => { void window.tpv.chooseVideoCacheDirectory().then(directory => { if (directory) setDraft({ ...draft, karaokeNerdsCacheDirectory: directory }); }).catch(() => setError('Could not choose a download folder.')); }}>Choose cache folder…</button> <button type="button" onClick={() => { void window.tpv.revealVideoCacheDirectory().catch(() => setError('The saved download folder is not available yet.')); }}>Open saved cache folder</button><SettingsHelp info label="Cache folder buttons help" text="Choose a cache location and save preferences to use it. Open Saved Cache Folder opens the saved location in the file manager." /></div>
            <SettingsHelp label="Cache folder help" text="Without a custom folder, Karaoke Nerds and YouTube use The Proper Volume Karaoke in Videos. Commercial services use account-specific folders inside the app profile. Setting a folder applies to new downloads; existing files stay where they are." />
            <MediaToolSettings channel={draft.ytDlpChannel} customExecutable={draft.ytDlpExecutable} changeChannel={ytDlpChannel => setDraft(current => ({ ...current, ytDlpChannel }))} />
            <label>Custom yt-dlp executable<input type="text" value={draft.ytDlpExecutable} onChange={event => setDraft({ ...draft, ytDlpExecutable: event.target.value })} placeholder="Leave blank to use the managed build" /></label>
            <YouTubeCookieSettings enabled={draft.ytDlpCookiesEnabled} file={draft.ytDlpCookiesFile}
              onEnabled={ytDlpCookiesEnabled => setDraft(current => ({ ...current, ytDlpCookiesEnabled }))}
              onFile={ytDlpCookiesFile => setDraft(current => ({ ...current, ytDlpCookiesFile }))} />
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
          <label>Filename and folder templates (1-per-line)<textarea ref={templateInput} rows={4} value={templates} disabled={savePending} onChange={event => editMetadataTemplates(event.target.value)} placeholder={BUILTIN_IMPORT_TEMPLATES.join('\n')} /></label>
            <p className="muted">New imports use the rules above. Leave them blank in Artist – Title mode to use the built-in patterns. Preview changes to update existing songs.</p>
            <button type="button" disabled={savePending} onClick={() => editMetadataTemplates(BUILTIN_IMPORT_TEMPLATES.join('\n'))}>Use built-in templates</button>
            <div className="settings-control-help"><select aria-label="Insert metadata field" value="" disabled={savePending} onChange={event => insertMetadataField(event.currentTarget.value)}>
              <option value="">Insert metadata field…</option>
              {METADATA_TEMPLATE_FIELDS.map(name => <option key={name} value={name}>{name}</option>)}
            </select><SettingsHelp label="Filename templates help" text={'Use ${Artist}, ${Title} (or ${Track Name}), ${DJ Code}, ${Track Number} and / for folders. Repeated fields must agree; name extra fields as variables. Put specific patterns first. Use the preview to check existing songs before applying changes.'} /></div>
            <label>When no template matches<select value={draft.metadataFormat} disabled={savePending} onChange={event => {
              const metadataFormat = event.currentTarget.value as Settings['metadataFormat'];
              setDraft(current => ({ ...current, metadataFormat }));
              setMetadataSaveError('');
              setMetadataSaveConfirmed(false);
            }}>
              <option value="artist-title">Artist - Title</option><option value="title-artist">Title - Artist</option><option value="filename">Full filename as title</option>
            </select></label>
            {!metadataSaved && <p role="status">Save the metadata patterns before previewing changes to imported songs.</p>}
            <button type="button" disabled={savePending || metadataSaved} onClick={() => void saveMetadataPatterns()}>
              {savingMetadata ? 'Saving metadata patterns…' : 'Save metadata patterns'}
            </button>
            {metadataSaveError && <p role="alert">{metadataSaveError}</p>}
            {metadataSaved && metadataSaveConfirmed && <p role="status">Metadata patterns saved.</p>}
            <MetadataPreview draft={metadataDraft} enabled={metadataSaved && !savePending} />
          </> },
        { title: 'Search Sources', keywords: 'My Sources Filesystem Dropbox cloud folder Google Drive FTP SFTP FTPS KaraFun Party Tyme YouTube Karaoke Nerds services source filters', controls: <>
          <SearchSourceCheckboxes value={searchSourceChoices(draft)} managedSources={managedSources} dropboxConfigured={!!dropboxStatus && dropboxStatus.state !== 'unconfigured'}
            dropboxControls={window.tpv.dropboxCloud && dropboxStatus && <DropboxCloudSettings bridge={window.tpv.dropboxCloud} status={dropboxStatus} />} onChange={(id, checked) => setDraft(current => ({
              ...current, ...sourceSearchPatch(current, { ...searchSourceChoices(current), [id]: checked }),
            }))} />
          </> },
        { title: 'Search Results', keywords: 'default library sorting date added', controls: <>
            <div className="settings-inline-help"><label>Default song sort<select value={draft.libraryDefaultSort} onChange={event => {
              const libraryDefaultSort = event.currentTarget.value;
              if (isLibraryResultSort(libraryDefaultSort)) setDraft(current => ({ ...current, libraryDefaultSort }));
            }}>
              <LibrarySortOptions columns={libraryColumns} value={draft.libraryDefaultSort} />
            </select></label><SettingsHelp label="Default song sort help" text="Used when you launch KaraBooth or reset the library. Date Added ↓ puts the newest dated results first." /></div>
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
        { title: 'Live Queue', keywords: 'enable live queue remote queueing internet room discover nearby mobile guest invitation access QR code image auto startup launch smart recovery reconnect crash restart advanced', controls: <>
          <LiveQueuePreferenceActions bridge={window.tpv.internetSessions} />
          <div className="settings-inline-help"><label className="settings-check">
            <input type="checkbox" checked={draft.allowEveryoneQueueManagement}
              onChange={event => setDraft({ ...draft, allowEveryoneQueueManagement: event.target.checked })} />
            Let Guests Manage Queue
          </label><SettingsHelp label="Guest queue management help"
            text="Joined singers can reorder, approve, decline or remove waiting requests. Playback and room controls still require a co-host." /></div>
          <label>Host handle<input value={draft.hostHandle} maxLength={48} placeholder="your-brand" autoCapitalize="none" spellCheck={false}
            aria-describedby="host-handle-help" onChange={event => setDraft({ ...draft, hostHandle: event.target.value.toLowerCase() })} /></label>
          <p id="host-handle-help" className="muted">Use this code for your next internet room. An open room keeps its current address. Availability is checked when the room opens. Your DJ or brand display name can be shared by multiple computers.</p>
          <LiveQueueAdvancedOptions value={draft} onChange={patch => setDraft({ ...draft, ...patch })} />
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
        { title: 'Photo Display', keywords: 'live photos photo review approval cast singer screen', controls: <>
          <fieldset className="settings-field" aria-describedby="photo-display-preference-help">
            <legend>Guest photo approval</legend>
            <label className="settings-check"><input type="radio" name="photo-display-preference" checked={draft.photoReviewRequired}
              onChange={() => setDraft({ ...draft, photoReviewRequired: true })} /> Review before display</label>
            <label className="settings-check"><input type="radio" name="photo-display-preference" checked={!draft.photoReviewRequired}
              onChange={() => setDraft({ ...draft, photoReviewRequired: false })} /> Allow live photos</label>
            <p id="photo-display-preference-help" className="muted">Applies to this and future shows. Compatible guests can choose live display when allowed. Photos already waiting still require review.</p>
          </fieldset>
          </> },
        { id: 'remote-host', title: 'Remote Host Controller', keywords: 'remote browser playback mobile phone co-host link KJ username password private network TLS approve queue permanent co-host account email grant revoke',
          controls: <RemoteHostSettings bridge={window.tpv.remoteHostController} room={window.tpv.internetSessions}
            onManageLiveQueue={() => leavePreferences(onManageLiveQueue)}
            onManageCoHosts={() => leavePreferences(onManageCoHosts)} /> },
    ] },
    { id: 'audio', title: 'Audio', topics: [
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
        { title: 'Bumper Music', keywords: 'play music bumper interlude filler auto automatic between songs when app opens launch fade in include built in background soundtrack next track preview add custom audio volume mute silence resume interrupted saved position', controls: <>
          <div className="settings-inline-help"><label className="settings-check"><input type="checkbox" checked={draft.bumperOnLaunch} onChange={event => setDraft({ ...draft, bumperOnLaunch: event.target.checked })} /> Play bumper music when the app opens</label><SettingsHelp label="Startup music help" text="Starts the selected bumper after your audio output and workspace are ready." /></div>
            <label>Bumper Fade-In<span className="settings-range"><input aria-label="Bumper Fade-In" type="range" min="500" max="1700" step="50" value={draft.bumperFadeMs} onChange={event => setDraft({ ...draft, bumperFadeMs: Number(event.target.value) })} /><output>{draft.bumperFadeMs} ms</output></span></label>
            <label>Bumper Fade-Out<span className="settings-range"><input aria-label="Bumper Fade-Out" type="range" min="0" max="1700" step="50" value={draft.bumperFadeOutMs} onChange={event => setDraft({ ...draft, bumperFadeOutMs: Number(event.target.value) })} /><output>{draft.bumperFadeOutMs === 0 ? 'instant' : `${draft.bumperFadeOutMs} ms`}</output></span></label>
            <div className="settings-inline-help"><label className="settings-check"><input type="checkbox" checked={draft.bumperResumeEnabled} onChange={event => setDraft({ ...draft, bumperResumeEnabled: event.target.checked })} /> Resume bumper from last played position</label><SettingsHelp label="Bumper resume help" text="Continue the interrupted track at its last position in this session. Turn off to restart the selected track each time." /></div>
            <div className="settings-field">
              <div className="settings-control-help"><label htmlFor="bumper-volume-preference">Bumper Volume</label>
                <SettingsHelp label="Bumper volume help" text="Adjusts only bumper music, including launch and between-song playback." /></div>
              <div className="settings-range">
                <input id="bumper-volume-preference" type="range" min="0" max="100" step="1"
                  aria-valuetext={Math.round(draft.bumperVolume * 100) + '%'} value={Math.round(draft.bumperVolume * 100)}
                  onChange={event => setDraft({ ...draft, bumperVolume: Number(event.target.value) / 100 })} />
                <output htmlFor="bumper-volume-preference">{Math.round(draft.bumperVolume * 100)}%</output>
              </div>
            </div>
            <label className="settings-check"><input type="checkbox" checked={draft.bumperMuted}
              onChange={event => setDraft({ ...draft, bumperMuted: event.currentTarget.checked })} /> Mute bumper music</label>
            <BumperControls autoBumper={draft.autoBumper} autoBumperTrackId={draft.autoBumperTrackId}
              includeBuiltIn={draft.includeBuiltInBumpers}
              onBuiltInChange={(includeBuiltInBumpers, autoBumperTrackId) => setDraft({ ...draft, includeBuiltInBumpers, autoBumperTrackId })}
              onAutoChange={(autoBumper, autoBumperTrackId) => setDraft({ ...draft, autoBumper, autoBumperTrackId })} />
          </> },
    ] },
    { id: 'displays', title: 'Displays', topics: [
        { id: 'singer-display', title: 'Singer Display', keywords: 'open fullscreen full screen singer display screen port browsers LAN local network share show next singers lyrics backdrop CDG smoothing pixels blocky xBR LRC MP4 video booth name logo banner size overlay between songs intermission full queue totals points songs sung', controls: <>
          <SingerDisplayActions bridge={window.tpv.queueDisplay} />
          <div className="settings-control-help">
            <label className="settings-check"><input type="checkbox" checked={draft.singerScreenEnabled} onChange={event => setDraft({ ...draft, singerScreenEnabled: event.target.checked })} /> Share the singer screen with browsers on the local network</label>
            <SettingsHelp label="Singer screen sharing help" text="Shares a read-only visual screen in the browser. Sound stays with the host. On Windows, start sharing in Live Queue after each launch." />
          </div>
            <label>Singer Screen Port<input aria-label="Singer Screen Port" type="number" min="1024" max="65535" step="1" required value={draft.singerScreenPort} onChange={event => setDraft({ ...draft, singerScreenPort: event.target.valueAsNumber })} /></label>
            <div className="settings-field">
              <div className="settings-control-help"><label htmlFor="lyric-backdrop">Lyric Backdrop</label>
                <SettingsHelp label="Lyric backdrop help" text="Loops silently behind CD+G songs when they play. For LRC, it is added during import: save before importing, and reimport a pair to change it." /></div>
              <select id="lyric-backdrop" value={draft.lyricBackdrop} onChange={event => setDraft({ ...draft, lyricBackdrop: event.target.value as Settings['lyricBackdrop'] })}>
                <option value="default">TPV Animated Backdrop (Version 3)</option><option value="none">Solid Background</option><option value="custom">Custom Video</option>
              </select>
            </div>
            <div className="settings-field">
              <div className="settings-control-help"><label htmlFor="cdg-smoothing">CD+G Smoothing</label>
                <SettingsHelp label="CD+G smoothing help" text="Rounds off the large pixels in CD+G lyrics. Smooth suits most songs and computers. xBR draws rounder curves and takes more processing. Converted songs keep their own picture." /></div>
              <select id="cdg-smoothing" value={draft.cdgSmoothing} onChange={event => setDraft({ ...draft, cdgSmoothing: event.target.value as Settings['cdgSmoothing'] })}>
                <option value="none">None (Original Pixels)</option><option value="smooth">Smooth</option><option value="xbr">xBR</option>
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
        { id: 'queue-display', title: 'Queue Display', keywords: 'queue screen singer venue TV separate window monitor upcoming audience queue all singers totals show points songs sung larger text cycle pages countdown next singer turn move fullscreen full screen',
          controls: <>
            <QueueDisplayActions bridge={window.tpv.queueDisplay} />
            <SingerQueueDisplaySettings value={draft} onChange={patch => setDraft(current => ({ ...current, ...patch }))} />
          </> }
    ] },
    { id: 'integrations', title: 'Integrations', topics: [
        { id: 'home-assistant', title: 'Home Assistant', keywords: homeAssistantKeywords,
          controls: <HomeAssistantSettings active={!!openGroups.integrations && preferenceTopicMatches(terms, 'Integrations', 'Home Assistant', homeAssistantKeywords)} /> },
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
        { id: 'analytics', title: 'Analytics', keywords: 'incidents crash diagnostics local show activity share report privacy consent telemetry private dashboard',
          controls: <>
            <LocalShowPresenceSettings bridge={window.tpv.localShowPresence} learnMore={() => window.tpv.showAnalyticsDocumentation()} />
            <label className="settings-check"><input type="checkbox" checked={draft.shareIncidents}
              onChange={event => setDraft({ ...draft, shareIncidents: event.target.checked })} /> Share incident summaries with the developer</label>
            <p>Only category, app version and platform are sent for new incidents. Song, room, account, error details and feedback stay private. Open Window → Show Incident Logs to review them.</p>
          </> },
    ] },
    { id: 'advanced', title: 'Advanced Settings', topics: [
        { id: 'api', title: 'API', keywords: 'local API and CLI control queue playback connection localhost authentication port', controls:
          <LocalApiSettings enabled={draft.localControlEnabled} queueEnabled={draft.localQueueControlEnabled} playbackEnabled={draft.localPlaybackControlEnabled}
            onChange={localControlEnabled => setDraft({ ...draft, localControlEnabled, localQueueControlEnabled: localControlEnabled && draft.localQueueControlEnabled, localPlaybackControlEnabled: localControlEnabled && draft.localPlaybackControlEnabled })}
            onQueueChange={localQueueControlEnabled => setDraft({ ...draft, localQueueControlEnabled })}
            onPlaybackChange={localPlaybackControlEnabled => setDraft({ ...draft, localPlaybackControlEnabled })} /> },
        { id: 'cli', title: 'CLI', keywords: 'command line local API and CLI control install CLI PATH documentation tpv karaoke booth shell terminal',
          controls: <LocalCliSettings /> },
        { id: 'external-configuration', title: 'External Configuration', keywords: 'configuration files settings.json keybindings.json file manager path edit files import export restart diagnostics event log crash errors', controls: <>
          <div className="settings-inline-help">
            <button type="button" onClick={() => runPreferenceAction('importConfiguration')}>Import Configuration…</button>
            <button type="button" onClick={() => runPreferenceAction('exportConfiguration')}>Export Current Configuration…</button>
            <button type="button" onClick={() => runPreferenceAction('viewEventLogs')}>View Logs</button>
          </div>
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

  return <dialog ref={dialog} className="settings-dialog settings-dialog--preferences" aria-labelledby="settings-title" onCancel={event => {
    if (savePending) event.preventDefault();
    else onClose();
  }}>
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
        <div className="settings-inline-help"><h2 id="settings-title">Preferences</h2><SettingsHelp label="Saving preferences help" hoverOnly text="Hold Alt or Option to open multiple sections. Select Save preferences to apply changes. Logo selection, keyboard shortcuts and Home Assistant save separately." /></div>
        <button type="button" className="icon-button settings-dialog__close" aria-label="Close preferences" onClick={onClose} disabled={savePending}><Icon name="close" /></button>
      </div>
      <div className="settings-search">
        <div className="search-field">
          <Icon name="search" />
          <input ref={searchInput} type="search" aria-label="Search preferences" placeholder="Search preferences" value={query}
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
      <div className="settings-actions"><button type="button" onClick={onClose} disabled={savePending}>Cancel</button><button className="primary" type="submit" disabled={savePending}>Save preferences</button></div>
    </form>
  </dialog>;
}
