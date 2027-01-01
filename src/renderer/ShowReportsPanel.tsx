import React, { useEffect, useMemo, useState } from 'react';
import type { HistoryEntry } from '../domain/collections';
import type { ShowReportDetails, ShowReportPage, ShowReportPeriod } from '../domain/show-reports';
import { CollectionTracks } from './CollectionTracks';
import { useNavigationField } from './workspace-history';

export type ShowReportsBridge = {
  page: (period: ShowReportPeriod, page: number) => Promise<ShowReportPage>;
  tracks: (id: string, page: number) => Promise<ShowReportDetails>;
  finish: () => Promise<void>;
};

const formats = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const minutes = (ms: number) => formats.format(ms / 60_000);

export function ShowReportsPanel({ bridge, history }: {
  bridge: ShowReportsBridge | undefined;
  history?: readonly HistoryEntry[];
}) {
  const [period, setPeriod] = useNavigationField<ShowReportPeriod>('reportPeriod','all');
  const [page, setPage] = useNavigationField('reportPage',0);
  const [data, setData] = useState<ShowReportPage | null>(null);
  const [selected, setSelected] = useNavigationField<string | null>('reportSelection',null);
  const [trackPage, setTrackPage] = useNavigationField('reportTrackPage',0);
  const [details, setDetails] = useState<ShowReportDetails | null>(null);
  const [reload, setReload] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [trackError, setTrackError] = useState(false);
  const [finishError, setFinishError] = useState(false);
  const [ending, setEnding] = useState(false);
  const versionsByGeneration = useMemo(() => new Map(history?.map(item => [item.generationId, item.versionId])), [history]);

  useEffect(() => {
    if (!bridge) return;
    let current = true;
    setLoadError(false);
    setData(null);
    void bridge.page(period, page).then(value => {
      if (current) setData(value);
    }).catch(() => { if (current) setLoadError(true); });
    return () => { current = false; };
  }, [bridge, page, period, reload]);

  useEffect(() => {
    if (!bridge || !selected) return;
    let current = true;
    setTrackError(false);
    setDetails(null);
    void bridge.tracks(selected, trackPage).then(value => {
      if (current) setDetails(value);
    }).catch(() => { if (current) setTrackError(true); });
    return () => { current = false; };
  }, [bridge, reload, selected, trackPage]);

  const refresh = () => { setReload(value => value + 1); };
  const select = (id: string | null) => { setTrackPage(0); setDetails(null); setSelected(id); };
  const finish = async () => {
    if (!bridge || ending) return;
    setFinishError(false);
    setEnding(true);
    try { await bridge.finish(); refresh(); }
    catch { setFinishError(true); }
    finally { setEnding(false); }
  };

  return <section aria-label="Show reports">
    <h3>Show Reports</h3>
    <p className="muted">Saved on this computer from the first track played. A report closes after 90 minutes without playback or when you end it below.</p>
    {!bridge ? <p role="status">Show reports are unavailable.</p> : <>
      <div className="inline-form">
        <label>Show dates<select value={period} onChange={event => {
          setPeriod(event.target.value as ShowReportPeriod); setPage(0); select(null);
        }}>
          <option value="all">All time</option><option value="90">Last 90 days</option><option value="30">Last 30 days</option>
        </select></label>
        <button type="button" onClick={refresh}>Refresh</button>
        {data?.active && <button type="button" disabled={ending} onClick={() => void finish()}>End Current Report</button>}
      </div>
      {finishError && <p role="status">Could not end the show report. Stop the current track and try again.</p>}
      {loadError ? <p role="status">Could not read the show reports. Try refreshing.</p> : !data ? <p role="status">Loading show reports…</p> : <>
        <p role="status"><strong>{formats.format(data.totals.shows)}</strong> total shows · <strong>{minutes(data.totals.durationMs)}</strong> total minutes · <strong>{formats.format(data.totals.tracks)}</strong> total tracks</p>
        {!data.rows.length && <p className="empty">No shows recorded in this period.</p>}
        {data.rows.map(row => {
          const expanded = selected === row.id;
          return <div key={row.id}>
            <div className="track-row">
              <div>
                <strong>{date.format(row.startedAt)}{row.active ? ' · Current report' : ''}</strong>
                <small>{minutes(row.durationMs)} min · {row.tracks} tracks · {row.singers} singers · {row.photos} photos · {row.applause} applause</small>
              </div>
              <button type="button" aria-expanded={expanded} aria-label={`Song IDs for ${date.format(row.startedAt)}`}
                onClick={() => select(expanded ? null : row.id)}>{expanded ? 'Hide Songs' : 'View Songs'}</button>
            </div>
            {expanded && (trackError ? <p role="status">Could not read the songs. Try refreshing.</p> :
              !details ? <p role="status">Loading songs…</p> : <>
                <CollectionTracks columns={[{label:'Song ID',width:155}]} entries={details.tracks.map(track => ({
                  key:track.id, versionId:versionsByGeneration.get(track.id), title:track.title, artist:track.artist,
                  cells:[<code key="id" title={track.songId}>{track.songId}</code>],
                }))} />
                <ReportPaging page={details.page} count={details.pageCount} change={setTrackPage} label="Songs" />
              </>)}
          </div>;
        })}
        <ReportPaging page={data.page} count={data.pageCount} change={value => { setPage(value); select(null); }} label="Shows" />
      </>}
    </>}
  </section>;
}

function ReportPaging({ page, count, change, label }: { page: number; count: number; change: (page: number) => void; label: string }) {
  if (count <= 1) return null;
  return <div className="inline-form" aria-label={`${label} pagination`}>
    <button type="button" disabled={page === 0} onClick={() => change(page - 1)}>Previous {label}</button>
    <span>{page + 1} of {count}</span>
    <button type="button" disabled={page + 1 >= count} onClick={() => change(page + 1)}>Next {label}</button>
  </div>;
}
