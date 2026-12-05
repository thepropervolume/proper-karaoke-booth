import React, { useEffect, useState } from 'react';
import type { BulkCacheStatus } from '../main/karaokenerds-desktop-cache';
import type { YouTubeDownloadProgress } from '../main/youtube-download';
import type { CacheUsage } from '../domain/media-cache';
import { HostNotice } from './HostNotice';

export type YouTubeDownloadStatus = {
  job: (YouTubeDownloadProgress & { title?: string }) | null;
  preparing: boolean;
  bulk?: BulkCacheStatus | null;
  bulkAvailable?: boolean;
  cachedVersionIds: string[];
  readyVersionIds?: string[];
  cleanupReview?: { id: string; message: string } | null;
  queue?: {
    pendingVersionIds: string[];
    waitingVideos?: { versionId: string; title: string }[];
    activeVersionId: string | null;
    failures: { versionId: string; message: string; title?: string }[];
    blocked: boolean;
  };
};
export type YouTubeDownloadBridge = {
  status(): Promise<YouTubeDownloadStatus>;
  start(versionId: string): Promise<YouTubeDownloadProgress | null>;
  cancel(id: string): Promise<boolean>;
  startBulk(): Promise<boolean>;
  stopBulk(): Promise<boolean>;
  revealFolder(scope: 'downloads' | 'karaokenerds'): Promise<void>;
  viewCleanupDirectory(id: string): Promise<void>;
  cacheUsage(): Promise<CacheUsage>;
};

export function YouTubeDownloadsPanel({ bridge, onCached, onStatus, hiddenBulkId, onHideBulk, onViewCacheSettings, onViewCacheDetails }: {
  bridge: YouTubeDownloadBridge;
  onCached(ids: string[]): void;
  onStatus?(value: YouTubeDownloadStatus | null): void;
  hiddenBulkId: number | null;
  onHideBulk(id: number): void;
  onViewCacheSettings(): void;
  onViewCacheDetails(context: string): Promise<void>;
}) {
  const [state, setState] = useState<YouTubeDownloadStatus | null>(null);
  const [requestError, setRequestError] = useState('');
  const [offline, setOffline] = useState(false);
  const [dismissed, setDismissed] = useState('');
  const [dismissedCleanup, setDismissedCleanup] = useState('');
  const [dismissedFailure, setDismissedFailure] = useState('');
  useEffect(() => {
    let alive = true, pending = false, cached = '';
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const value = await bridge.status();
        if (!alive) return;
        setState(value);
        onStatus?.(value);
        setOffline(false);
        const key = JSON.stringify(value.cachedVersionIds);
        if (cached !== key) { cached = key; onCached(value.cachedVersionIds); }
      } catch {
        if (alive) { setOffline(true); onStatus?.(null); }
      } finally { pending = false; }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 500);
    return () => { alive = false; clearInterval(timer); };
  }, [bridge, onCached, onStatus]);

  function act(work: () => Promise<unknown>, message: string) {
    setRequestError('');
    void work().catch(() => setRequestError(message));
  }

  const job = state?.job;
  const jobVisible = job && job.id !== dismissed;
  const jobActive = job && ['preparing', 'downloading', 'verifying', 'cancelling'].includes(job.phase);
  const bulk = state?.bulk?.id === hiddenBulkId ? null : state?.bulk;
  const bulkActive = bulk && ['planning', 'caching', 'stopping'].includes(bulk.phase);
  const bulkHasIssues = bulk && (bulk.phase === 'failed' || bulk.failed || bulk.skipped || bulk.unresolved || bulk.unmatched);
  const queue = state?.queue;
  const latestFailures = queue?.failures.slice(-5) ?? [];
  const failureKey = JSON.stringify(latestFailures);
  const failures = dismissedFailure === failureKey ? [] : latestFailures;
  const cleanup = state?.cleanupReview?.id === dismissedCleanup ? null : state?.cleanupReview;
  const waiting = queue?.pendingVersionIds.length ?? 0;
  const openDownloads = { label: 'Open Downloads Folder', run: () => act(() => bridge.revealFolder('downloads'), 'Could not open the downloads folder.') };
  const openCache = { label: 'Show Files', run: () => act(() => bridge.revealFolder('karaokenerds'), 'Could not open the Karaoke Nerds cache directory.') };
  const showJob = state?.preparing || waiting > 0 || jobVisible && (job?.phase !== 'failed' || !latestFailures.length);
  const jobMessage = jobVisible && !(job.phase === 'failed' && latestFailures.length)
    ? [job.title, job.message].filter(Boolean).join(' · ') : undefined;

  return <>
    {bulk && <HostNotice title="Karaoke Nerds Cache" tone={bulk.phase === 'failed' ? 'error' : 'info'} message={bulk.message}
      action={bulkActive ? openCache : undefined} onDismiss={() => onHideBulk(bulk.id)}>
      {!!bulk.selected && <p>{bulk.processed} of {bulk.selected} checked · {bulk.saved} saved · {bulk.reused} reused</p>}
      {!!(bulk.failed || bulk.skipped || bulk.unresolved) && <p>{bulk.failed} failed · {bulk.skipped} skipped · {bulk.unresolved} without dates</p>}
      <div className="host-notice__actions cache-notice-actions">
        {bulkActive
          ? <button type="button" disabled={bulk.phase === 'stopping'} onClick={() => act(() => bridge.stopBulk(), 'Could not stop the cache batch.')}>Stop batch</button>
          : <>
            <button type="button" onClick={openCache.run}>Show Files</button>
            <button type="button" onClick={onViewCacheSettings}>View In Settings</button>
          </>}
        {!bulkActive && !!bulkHasIssues && <button type="button"
          onClick={() => act(() => onViewCacheDetails(bulk.logContext), 'Could not open Event Logs.')}>View Details</button>}
        {bulkActive && <button type="button" onClick={() => onHideBulk(bulk.id)}>Run in Background</button>}
      </div>
    </HostNotice>}
    {showJob && <HostNotice title={state?.preparing || jobActive ? 'Preparing Video' : 'Video Downloads'}
      tone={jobVisible && job?.phase === 'failed' && !latestFailures.length ? 'error' : 'info'}
      message={state?.preparing ? 'Preparing yt-dlp…' : jobMessage}
      action={openDownloads} onDismiss={jobVisible && !jobActive ? () => setDismissed(job.id) : undefined}>
      {jobActive && job && <>
        <progress aria-label="Video download" value={job.percent ?? undefined} max={100} />
        <div className="host-notice__actions"><button type="button" disabled={job.phase === 'cancelling'}
          onClick={() => act(() => bridge.cancel(job.id), 'Could not cancel the video download.')}>Cancel download</button></div>
      </>}
      {waiting > 0 && <details>
        <summary>{waiting} video{waiting === 1 ? '' : 's'} waiting</summary>
        <ul>{queue?.waitingVideos?.slice(0, 5).map(video => <li key={video.versionId}>{video.title}
          <div className="host-notice__actions"><button className="link" type="button" aria-label={'Cancel download for ' + video.title}
            onClick={() => act(() => bridge.cancel(video.versionId), 'Could not cancel the waiting download.')}>Cancel download</button></div>
        </li>)}</ul>
      </details>}
    </HostNotice>}
    {failures.length > 0 && <HostNotice title="Video Download Failed" tone="error"
      message={failures.length === 1 ? (failures[0].title || 'Video') + ' · ' + failures[0].message : failures.length + ' recent downloads could not finish.'}
      action={openDownloads} onDismiss={() => setDismissedFailure(failureKey)}>
      {failures.length === 1 ? <div className="host-notice__actions"><button type="button" className="link" disabled={queue?.blocked}
        onClick={() => act(() => bridge.start(failures[0].versionId), 'Could not retry the download.')}>Retry download</button></div> :
        <details><summary>View failed downloads</summary><ul>{failures.map(failure => <li key={failure.versionId}>
          {failure.title || 'Video'} · {failure.message}
          <div className="host-notice__actions"><button type="button" className="link" disabled={queue?.blocked}
            aria-label={'Retry download for ' + (failure.title || 'video')}
            onClick={() => act(() => bridge.start(failure.versionId), 'Could not retry the download.')}>Retry download</button></div>
        </li>)}</ul></details>}
    </HostNotice>}
    {cleanup && <HostNotice title="Review Temporary Download Files" message={cleanup.message} tone="warning"
      action={{ label: 'View Temporary Download Files', run: () => act(() => bridge.viewCleanupDirectory(cleanup.id), 'Could not open the download folder.') }}
      onDismiss={() => setDismissedCleanup(cleanup.id)} />}
    {requestError && <HostNotice tone="error" message={requestError} onDismiss={() => setRequestError('')} />}
    {offline && <HostNotice tone="warning" message="Video download status is temporarily unavailable." onDismiss={() => setOffline(false)} />}
  </>;
}
