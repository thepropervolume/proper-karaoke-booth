import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { EMPTY_TRACK_ADJUSTMENTS, TRACK_ADJUSTMENT_LIMITS, type TrackAdjustmentKind, type TrackAdjustmentScope, type TrackAdjustmentSnapshot, type TrackAdjustmentValue, type TrackAdjustmentsBridge } from '../shared/track-adjustments';
import { AdjustmentInfo, positionAdjustmentPopup, useAdjustmentLayers, type AdjustmentLayers } from './track-adjustment-popovers';
import '../styles/track-adjustments.scss';

const kinds: readonly TrackAdjustmentKind[] = ['key', 'tempo'];
const definition = {
  key: { label: 'Key', unit: 'Semitones', step: 'one semitone' },
  tempo: { label: 'Tempo', unit: '% of original tempo', step: 'five percentage points' },
};
const waiting: TrackAdjustmentValue = { state: 'checking', value: 0, target: null, reason: 'Checking what this recording supports…' };
const signed = (value: number) => value > 0 ? '+' + value : value < 0 ? '−' + Math.abs(value) : '0';
const semitoneLabel = (value: number) => Math.abs(value) === 1 ? 'semitone' : 'semitones';
const displayValue = (kind: TrackAdjustmentKind, value: number) =>
  kind === 'key' ? signed(value) + ' ' + semitoneLabel(value) : value + '%';

function direction(kind: TrackAdjustmentKind, value: TrackAdjustmentValue) {
  if (value.state !== 'ready' && value.state !== 'applying') return 'neutral';
  const change = value.value - TRACK_ADJUSTMENT_LIMITS[kind].original;
  return change < 0 ? 'negative' : change > 0 ? 'positive' : 'neutral';
}

function relativeValue(kind: TrackAdjustmentKind, value: number) {
  const change = value - TRACK_ADJUSTMENT_LIMITS[kind].original;
  if (!change) return 'Original ' + kind;
  const amount = Math.abs(change);
  return kind === 'key' ? amount + ' ' + semitoneLabel(change) + (change < 0 ? ' lower' : ' higher') :
    amount + (change < 0 ? '% slower' : '% faster') + ' than original';
}

export function useTrackAdjustmentsStatus(bridge: TrackAdjustmentsBridge | undefined, generation: string | null): TrackAdjustmentSnapshot {
  const [snapshot, setSnapshot] = useState<TrackAdjustmentSnapshot | null>(null);
  useEffect(() => {
    if (!bridge) return;
    let active = true, published = false;
    const unsubscribe = bridge.subscribe(value => { if (active) { published = true; setSnapshot(value); } });
    void bridge.get().then(value => { if (active && !published) setSnapshot(value); }).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, [bridge]);
  return snapshot && snapshot.generation === generation ? snapshot :
    generation && bridge ? { ...EMPTY_TRACK_ADJUSTMENTS, key: waiting, tempo: { ...waiting, value: 100 } } : EMPTY_TRACK_ADJUSTMENTS;
}

export function TrackAdjustmentsControl({ bridge, generation, current }: {
  bridge?: TrackAdjustmentsBridge;
  generation: string | null;
  current: TrackAdjustmentSnapshot;
}) {
  const [open, setOpen] = useState(false);
  const access = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const lastGeneration = useRef(generation);
  const focusedInside = useRef(false);
  const id = useId();
  const layers = useAdjustmentLayers(open);

  function position() {
    if (access.current && popup.current) positionAdjustmentPopup(access.current, popup.current, 360, 'end', true);
  }

  function closePanel(returnFocus: boolean) {
    layers.hide();
    if (popup.current?.matches(':popover-open')) popup.current.hidePopover();
    setOpen(false);
    if (returnFocus) access.current?.focus();
  }

  useLayoutEffect(() => {
    if (lastGeneration.current !== generation) {
      lastGeneration.current = generation;
      closePanel(focusedInside.current);
    }
  }, [generation]);

  useEffect(() => {
    const panel = popup.current;
    if (!panel) return;
    const onToggle = () => {
      const visible = panel.matches(':popover-open');
      setOpen(visible);
      if (visible) {
        position();
        if (!panel.contains(document.activeElement)) close.current?.focus();
      } else layers.hide();
    };
    const reposition = () => { if (panel.matches(':popover-open')) position(); };
    panel.addEventListener('toggle', onToggle);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      panel.removeEventListener('toggle', onToggle);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, []);

  const summary = new Set(kinds.map(kind => direction(kind, current[kind])).filter(value => value !== 'neutral'));
  const summaryDirection = summary.size === 2 ? 'mixed' : [...summary][0] ?? 'neutral';
  const readyLabel = (kind: TrackAdjustmentKind) => {
    const value = current[kind];
    switch (value.state) {
      case 'ready': case 'applying': return displayValue(kind, value.value);
      case 'checking': return kind + ' availability checking';
      case 'unconfirmed': return kind + ' unconfirmed';
      default: return kind + ' unavailable';
    }
  };
  const track = [current.trackTitle, current.artist, current.singer].filter(Boolean).join(' · ') || 'No current performance.';
  const noSong = generation === null;
  const checking = current.key.state === 'checking' && current.tempo.state === 'checking';
  return <>
    <button ref={access} type="button" className="track-adjust-trigger" data-direction={summaryDirection}
      aria-label={'Key and Tempo, ' + (noSong ? 'no song loaded' : kinds.map(readyLabel).join(', '))}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={id} popoverTarget={id} onClick={position}>
      <span>Key &amp; Tempo</span>
      <small aria-hidden="true">{noSong ? 'No song loaded' : checking ? 'Checking…' : <>
        <AdjustmentSummary kind="key" value={current.key} /> <span>·</span> <AdjustmentSummary kind="tempo" value={current.tempo} />
      </>}</small>
    </button>
    <div ref={popup} id={id} popover="auto" className="track-adjust-panel" role="dialog" aria-labelledby={id + '-heading'}
      onFocusCapture={() => { focusedInside.current = true; }}
      onBlurCapture={event => { focusedInside.current = event.currentTarget.contains(event.relatedTarget); }}
      onKeyDownCapture={event => {
        if (event.key !== 'Escape' || !layers.active) return;
        event.preventDefault();
        event.stopPropagation();
        layers.hide(layers.active.kind === 'menu');
      }}
      onKeyDown={event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        closePanel(true);
      }}>
      <header className="track-adjust-heading">
        <h2 id={id + '-heading'}>Key &amp; Tempo</h2>
        <AdjustmentInfo id={id + '-scope'} symbol="?" label="About performance scope" layers={layers}>
          This performance only. Next song uses its own settings.
        </AdjustmentInfo>
        <AdjustmentInfo id={id + '-track'} label="Current track and singer" layers={layers}>{track}</AdjustmentInfo>
        <button ref={close} type="button" className="track-adjust-close" aria-label="Close Key and Tempo" onClick={() => closePanel(true)}>×</button>
      </header>
      {kinds.map(kind => <TrackAdjustmentRow key={kind + ':' + (generation ?? '')}
        id={id + '-' + kind} kind={kind} status={current[kind]} generation={current.generation}
        singer={current.singer} canSaveForSinger={current.canSaveForSinger} bridge={bridge} layers={layers} />)}
    </div>
  </>;
}

function AdjustmentSummary({ kind, value }: { kind: TrackAdjustmentKind; value: TrackAdjustmentValue }) {
  if (value.state === 'unconfirmed') return <span>{definition[kind].label} ?</span>;
  if (value.state === 'checking') return <span>{definition[kind].label} …</span>;
  if (value.state !== 'ready' && value.state !== 'applying') return <span>{definition[kind].label} —</span>;
  if (kind === 'tempo') return <span>{value.value}%</span>;
  return <span>{signed(value.value)} <span className="track-adjust-wide-unit">{semitoneLabel(value.value)}</span>
    <span className="track-adjust-short-unit">s/t</span></span>;
}

type Operation = 'apply' | 'save' | 'check';

function TrackAdjustmentRow({ id, kind, status, generation, singer, canSaveForSinger, bridge, layers }: {
  id: string;
  kind: TrackAdjustmentKind;
  status: TrackAdjustmentValue;
  generation: string | null;
  singer: string;
  canSaveForSinger: boolean;
  bridge: TrackAdjustmentsBridge | undefined;
  layers: AdjustmentLayers;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [pending, setPending] = useState<Operation | null>(null);
  const [result, setResult] = useState<{ message: string; error?: true } | null>(null);
  const activeRequest = useRef<symbol | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => () => { activeRequest.current = null; }, []);
  const label = definition[kind].label;
  const limits = TRACK_ADJUSTMENT_LIMITS[kind];
  const canEdit = status.state === 'ready' && !!bridge && !!generation && !pending;
  const supported = ['ready', 'applying', 'unconfirmed'].includes(status.state);
  const value = supported ? draft ?? (status.target ?? status.value) : '';
  const relative = supported ? relativeValue(kind, status.value) : '';
  const menuId = id + '-save-options';
  const menuOpen = layers.active?.id === menuId;
  useEffect(() => { if (menuOpen && !canEdit) layers.hide(true); }, [canEdit, menuOpen]);
  const valid = (amount: number) => Number.isInteger(amount) && amount >= limits.min && amount <= limits.max &&
    (amount - limits.min) % limits.step === 0;

  async function invoke(work: () => Promise<void>, operation: Operation, success?: string) {
    if (activeRequest.current) return false;
    const request = Symbol();
    activeRequest.current = request;
    setPending(operation);
    setResult(null);
    try {
      await work();
      if (activeRequest.current !== request) return false;
      if (success) setResult({ message: success });
      return true;
    } catch (error) {
      if (activeRequest.current !== request) return false;
      const message = error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : '';
      setResult({ message: message || 'Could not ' + (operation === 'save' ? 'save the default.' : 'confirm the change.'), error: true });
      return false;
    } finally {
      if (activeRequest.current === request) { activeRequest.current = null; setPending(null); }
    }
  }

  function discardDraft() {
    setDraft(null);
    setInvalid(false);
  }

  function apply(amount: number) {
    if (!canEdit || !generation || !bridge || !valid(amount)) return;
    discardDraft();
    if (amount !== status.value) void invoke(() => bridge.apply({ generation, kind, value: amount }), 'apply');
  }

  function save(scope: TrackAdjustmentScope) {
    if (!canEdit || !generation || !bridge || scope === 'singer' && !canSaveForSinger) return;
    layers.hide(true);
    const target = scope === 'track' ? 'all singers' : singer;
    void invoke(() => bridge.save({ generation, kind, scope }), 'save',
      'Saved ' + displayValue(kind, status.value) + ' for ' + target + ' on this track.');
  }

  function openMenu(anchor: HTMLButtonElement, last = false) {
    if (canEdit) layers.show({ id: menuId, anchor, kind: 'menu', last });
  }

  const statusMessage = status.state === 'applying' && status.target !== null
    ? 'Applying ' + displayValue(kind, status.target) + '… Last confirmed: ' + displayValue(kind, status.value) + '.'
    : status.state === 'unconfirmed'
      ? (status.reason || 'Couldn’t confirm the change.') + ' Last confirmed: ' + displayValue(kind, status.value) + '.'
      : status.state !== 'ready' ? status.reason
        : pending === 'apply' ? 'Submitting change…'
          : pending === 'save' ? 'Saving default…' : '';
  const validationMessage = 'Enter ' + (kind === 'key' ? signed(limits.min) + ' to ' + signed(limits.max) + ' in whole semitones.' :
    limits.min + '% to ' + limits.max + '% in ' + limits.step + '-point steps.');
  const error = invalid ? validationMessage : result?.error ? result.message : '';

  return <section className="track-adjust-row" aria-labelledby={id + '-label'} data-direction={direction(kind, status)}
    aria-busy={status.state === 'applying' || !!pending}>
    <div className="track-adjust-row-heading">
      <label id={id + '-label'} htmlFor={id + '-value'}>{label}</label>
      <AdjustmentInfo id={id + '-units'} label={'About ' + kind + ' units'} layers={layers}>{definition[kind].unit}</AdjustmentInfo>
      {relative && <span className="track-adjust-relative" id={id + '-relative'}>{relative}</span>}
    </div>
    <div className="track-adjust-actions">
      <div className="track-adjust-stepper">
        <button type="button" aria-label={'Decrease ' + kind + ' by ' + definition[kind].step}
          aria-disabled={!canEdit || status.value <= limits.min} onClick={() => apply(status.value - limits.step)}>−</button>
        <div className="track-adjust-number">
          <input ref={input} id={id + '-value'} type="number" min={limits.min} max={limits.max} step={limits.step}
            disabled={!supported} readOnly={!canEdit} placeholder="—" value={value}
            aria-invalid={invalid || undefined}
            aria-describedby={[id + '-units', relative && id + '-relative', id + '-hint', id + '-feedback'].filter(Boolean).join(' ')}
            aria-valuetext={supported ? displayValue(kind, status.target ?? status.value) : undefined}
            onChange={event => { setDraft(event.currentTarget.value); setInvalid(false); setResult(null); }}
            onBlur={() => {
              // Keep the guidance in place when the field restores its confirmed value and focus moves to a button.
              if (invalid) setResult({ message: validationMessage, error: true });
              discardDraft();
            }}
            onKeyDown={event => {
              if (event.key === 'Escape' && draft !== null) {
                event.preventDefault();
                event.stopPropagation();
                discardDraft();
              } else if (event.key === 'Enter' || event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                event.stopPropagation();
                if (!canEdit) return;
                const text = event.currentTarget.value.trim();
                const typed = text ? Number(text) : NaN;
                if (event.key === 'Enter') {
                  if (valid(typed)) apply(typed);
                  else setInvalid(true);
                } else {
                  const base = valid(typed) ? typed : status.value;
                  apply(base + (event.key === 'ArrowUp' ? limits.step : -limits.step));
                }
              }
            }} />
          <span className="track-adjust-unit" aria-hidden="true">{kind === 'tempo' ? '%' : <>
            <span className="track-adjust-wide-unit">{semitoneLabel(Number(value))}</span>
            <span className="track-adjust-short-unit">s/t</span>
          </>}</span>
        </div>
        <button type="button" aria-label={'Increase ' + kind + ' by ' + definition[kind].step}
          aria-disabled={!canEdit || status.value >= limits.max} onClick={() => apply(status.value + limits.step)}>+</button>
      </div>
      <div className="track-adjust-reset">
        <button type="button" aria-label={'Reset the ' + kind} title={'Reset the ' + kind}
          aria-disabled={!canEdit || status.value === limits.original} onClick={() => apply(limits.original)}>Reset</button>
        <button type="button" className="track-adjust-save" aria-label={'Save ' + kind + ' defaults'} aria-haspopup="menu"
          aria-controls={menuId} aria-expanded={menuOpen} aria-disabled={!canEdit}
          onClick={event => { if (menuOpen) layers.hide(true); else openMenu(event.currentTarget); }}
          onKeyDown={event => {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            event.preventDefault();
            if (!menuOpen) openMenu(event.currentTarget, event.key === 'ArrowUp');
          }}>▾</button>
        <div id={menuId} className="track-adjust-save-menu" role="menu" aria-label={'Save ' + kind + ' defaults'} popover="manual"
          onKeyDown={event => {
            if (event.key === 'Tab') { layers.hide(true); return; }
            const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')];
            const index = items.indexOf(document.activeElement as HTMLButtonElement);
            const offset = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
            const item = event.key === 'Home' ? items[0] : event.key === 'End' ? items.at(-1) :
              offset ? items[(index + offset + items.length) % items.length] : undefined;
            if (item) { event.preventDefault(); item.focus(); }
          }}>
          <button type="button" role="menuitem" tabIndex={-1} disabled={!canEdit} onClick={() => save('track')}>
            Save Globally<small>All singers for this track</small>
          </button>
          <button type="button" role="menuitem" tabIndex={-1} disabled={!canEdit || !canSaveForSinger} onClick={() => save('singer')}>
            Save for User<small>{canSaveForSinger ? singer + ' for this track' : 'Assign a singer first'}</small>
          </button>
        </div>
      </div>
    </div>
    <p id={id + '-hint'} className="track-adjust-input-hint" hidden={!supported}>Type a value, then Enter to apply.</p>
    <div id={id + '-feedback'} className="track-adjust-feedback">
      {error ? <span role="alert">{error}</span> : <span role="status">{statusMessage || result?.message}</span>}
      {status.state === 'unconfirmed' && <button type="button" disabled={!!pending} aria-label={'Check current ' + kind + ' status'}
        onClick={async () => {
          if (bridge && generation && await invoke(() => bridge.check({ generation, kind }), 'check')) input.current?.focus();
        }}>Check status</button>}
    </div>
  </section>;
}
