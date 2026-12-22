import { useEffect, useRef, useState } from 'react';
import { ROOM_REPORT_REASONS, type RoomModerationReport } from '../domain/room-moderation';
import './room-reports.css';

export type RoomReportsBridge = {
  list(showId: string): Promise<RoomModerationReport[]>;
  resolve(showId: string, reportId: string): Promise<RoomModerationReport[]>;
};

const targetLabels = { singer: 'Singer', offer: 'Song offer', photo: 'Photo' } as const;
const reportTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

type ReportState = { showId: string; reports?: RoomModerationReport[]; loading: boolean; error: string };

export function useHostRoomReports(showId: string | undefined, bridge: RoomReportsBridge | undefined, active: boolean) {
  const [state, setState] = useState<ReportState>();
  const actions = useRef<{ update(reportId?: string): void } | null>(null);

  useEffect(() => {
    if (!showId || !bridge || !active) return;
    let alive = true, revision = 0, inFlight = false;
    const publish = (patch: Partial<Omit<ReportState, 'showId'>>) => {
      if (alive) setState(current => ({ showId, loading: false, error: '',
        ...(current?.showId === showId ? current : {}), ...patch }));
    };
    const update = async (reportId?: string, background = false) => {
      if (background && inFlight) return;
      const request = ++revision;
      inFlight = true;
      if (!background) publish({ loading: true, error: '' });
      try {
        const reports = reportId === undefined ? await bridge.list(showId) : await bridge.resolve(showId, reportId);
        if (alive && request === revision) publish({ reports, error: '' });
      } catch {
        if (alive && request === revision) publish({ error: reportId === undefined
          ? 'Could not load reports. Try Refresh.'
          : 'Could not resolve this report. Refresh the inbox and try again.' });
      } finally {
        if (request === revision) { inFlight = false; publish({ loading: false }); }
      }
    };
    actions.current = { update: reportId => void update(reportId) };
    // The existing private list IPC already fences the show. Refresh only
    // while the Live Queue workspace is visible, including when its inbox is hidden.
    void update();
    const timer = window.setInterval(() => void update(undefined, true), 3000);
    return () => { alive = false; actions.current = null; window.clearInterval(timer); };
  }, [bridge, showId, active]);

  return {
    state: state?.showId === showId ? state : undefined,
    update: (reportId?: string) => actions.current?.update(reportId),
  };
}

export function RoomReportsInbox({ controller }: { controller: ReturnType<typeof useHostRoomReports> }) {
  const { reports, loading, error } = controller.state ?? {};
  const { update } = controller;
  const heading = useRef<HTMLHeadingElement>(null);
  const openCount = reports?.filter(report => report.status === 'open').length ?? 0;
  return <section className="room-reports" aria-labelledby="room-reports-heading">
    <header className="room-reports__header">
      <h2 id="room-reports-heading" tabIndex={-1} ref={heading}>Reports</h2>
      <button type="button" disabled={loading} onClick={() => void update()}>Refresh</button>
    </header>
    {error && <p role="alert">{error}</p>}
    <p role="status" className="muted">{loading ? 'Loading reports…' : reports?.length
      ? openCount + ' open' : error ? '' : 'No reports for this show.'}</p>
    {!!reports?.length && <ul className="room-reports__list" aria-label="Reports for this show">
      {reports.map(report => <li className="room-report" key={report.id}>
        <div>
          <h3>{targetLabels[report.target.kind]} · {report.subjectName}</h3>
          <p>{ROOM_REPORT_REASONS[report.reason]}</p>
          <p className="muted">Reported by {report.reporterName} · <time dateTime={new Date(report.createdAt).toISOString()}>
            {reportTime.format(report.createdAt)}
          </time></p>
        </div>
        <div className="room-report__actions">
          <span className="room-report__status" data-status={report.status}>{report.status === 'open' ? 'Open' : 'Resolved'}</span>
          {report.status === 'open' && <button type="button" disabled={loading}
            aria-label={`Mark resolved: ${targetLabels[report.target.kind]} · ${report.subjectName}`}
            onClick={() => {
              heading.current?.focus();
              void update(report.id);
            }}>Mark Resolved</button>}
        </div>
      </li>)}
    </ul>}
  </section>;
}
