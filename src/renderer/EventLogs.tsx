import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { EVENT_LEVELS, type EventLevel, type EventLogsBridge, type EventLogView } from '../shared/event-logs';
import '../styles/event-logs.scss';

const timestamps = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'medium' });

export function EventLogs({ bridge }: { bridge: EventLogsBridge }) {
  const [view, setView] = useState<EventLogView | null>(null);
  const [failed, setFailed] = useState(false);
  const [levels, setLevels] = useState<readonly EventLevel[]>(EVENT_LEVELS);
  const [query, setQuery] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [allEvents, setAllEvents] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let current = true, updated = false;
    const unsubscribe = bridge.subscribe(value => { updated = true; setView(value); });
    void bridge.current().then(value => { if (current && !updated) setView(value); },
      () => { if (current && !updated) setFailed(true); });
    return () => { current = false; unsubscribe(); };
  }, [bridge]);
  useEffect(() => {
    setAllEvents(false);
    setLevels(EVENT_LEVELS);
    setQuery('');
  }, [view?.focus]);
  useLayoutEffect(() => {
    if (view) {
      document.documentElement.dataset.theme = view.theme;
      document.documentElement.dataset.accent = view.accent;
    }
  }, [view?.theme, view?.accent]);
  useLayoutEffect(() => {
    if (autoScroll && viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [view, autoScroll, levels, query, allEvents]);
  const term = query.trim().toLocaleLowerCase();
  const entries = view?.events.filter(row => levels.includes(row.level) &&
    (allEvents || !view.context || row.context === view.context) &&
    (!term || [row.category, row.source, row.message].join(' ').toLocaleLowerCase().includes(term))) ?? [];

  return <main className="event-logs" aria-labelledby="event-logs-heading">
    <header><h1 id="event-logs-heading">Event Logs</h1>
      <p>Recent activity saved on this computer.</p>
    </header>
    <div className="event-logs__tools">
      <label>Search logs <input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
      {view?.context && <div className="event-logs__scope">
        <span>{allEvents ? 'All events' : 'This cache batch'}</span>
        <button type="button" onClick={() => setAllEvents(!allEvents)}>{allEvents ? 'Show This Cache Batch' : 'Show All Events'}</button>
      </div>}
      <label><input type="checkbox" checked={autoScroll} onChange={event => setAutoScroll(event.target.checked)} /> Follow latest</label>
    </div>
    <fieldset>
      <legend>Severity</legend>
      {EVENT_LEVELS.map(level => <label className={`event-logs__${level}`} key={level}>
        <input type="checkbox" checked={levels.includes(level)} onChange={event =>
          setLevels(event.target.checked ? [...levels, level] : levels.filter(item => item !== level))} /> {level}
      </label>)}
    </fieldset>
    <div className="event-logs__viewport" ref={viewport} tabIndex={0} aria-label="Log entries" onScroll={event => {
      const panel = event.currentTarget;
      if (autoScroll && panel.scrollHeight - panel.scrollTop - panel.clientHeight > 16) setAutoScroll(false);
    }}>
      {entries.length ? <table aria-label="Events">
        <thead><tr><th scope="col">Time</th><th scope="col">Severity</th><th scope="col">Source</th><th scope="col">Event</th></tr></thead>
        <tbody>{entries.map((row, index) => <tr key={row.time + ':' + index}>
          <td><time dateTime={row.time}>{timestamps.format(new Date(row.time))}</time></td>
          <td className={`event-logs__${row.level}`}>{row.level}</td>
          <td>{row.source || '—'}</td>
          <td className="event-logs__message"><strong>{row.category}</strong> {row.message}</td>
        </tr>)}</tbody>
      </table> : <p>{failed ? 'The event log could not be loaded.' : view ? 'No events match these filters.' : 'Loading event logs…'}</p>}
    </div>
    <p className="event-logs__count">{entries.length} {entries.length === 1 ? 'event' : 'events'}{view?.context && !allEvents ? ' in this cache batch' : ''}</p>
  </main>;
}
