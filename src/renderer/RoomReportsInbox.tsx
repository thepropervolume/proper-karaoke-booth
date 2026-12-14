import { useCallback, useEffect, useRef, useState } from 'react';
import { ROOM_REPORT_REASONS, type RoomModerationReport } from '../domain/room-moderation';
import './room-reports.css';

export type RoomReportsBridge = {
  list(showId: string): Promise<RoomModerationReport[]>;
  resolve(showId: string, reportId: string): Promise<RoomModerationReport[]>;
};

const targetLabels = { singer: 'Singer', offer: 'Song offer', photo: 'Photo' } as const;
const reportTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function RoomReportsInbox({ bridge, showId }: { bridge: RoomReportsBridge; showId: string }) {
  const [reports, setReports] = useState<RoomModerationReport[]>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const revision = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);

  const update = useCallback(async (reportId?: string) => {
    const request = ++revision.current;
    setLoading(true);
    setError('');
    try {
      const current = reportId === undefined ? await bridge.list(showId) : await bridge.resolve(showId, reportId);
      if (request === revision.current) setReports(current);
    } catch {
      if (request === revision.current) setError(reportId === undefined
        ? 'Could not load reports. Try Refresh.'
        : 'Could not resolve this report. Refresh the inbox and try again.');
    } finally {
      if (request === revision.current) setLoading(false);
    }
  }, [bridge, showId]);

  useEffect(() => {
    void update();
    return () => { revision.current++; };
  }, [update]);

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
