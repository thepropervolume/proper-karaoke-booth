import { useEffect, useId, useRef, useState } from 'react';
import type { BumperInfo } from './BumperPanel';
import { Icon } from './Icon';
import './bumper-toolbar.css';

export function BumperToolbar({ volume, muted, trackId, includeBuiltIn, onError }: {
  volume: number; muted: boolean; trackId: string; includeBuiltIn: boolean; onError(message: string): void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const hideTimer = useRef<number | undefined>(undefined);
  const saveIntent = useRef(0);
  const muteIntent = useRef(0);
  const savingVolume = useRef(false);
  const persistedVolume = useRef(volume);
  const [draft, setDraft] = useState(volume);
  const [pendingMute, setPendingMute] = useState<boolean | null>(null);
  const [info, setInfo] = useState<BumperInfo | null>(null);
  const [switching, setSwitching] = useState(false);

  useEffect(() => {
    let alive = true, received = false;
    const stop = window.tpv.onBumperState(value => { if (alive) { received = true; setInfo(value); } });
    void window.tpv.getBumpers().then(value => { if (alive && !received) setInfo(value); }).catch(() => {});
    return () => {
      alive = false;
      stop();
      window.clearTimeout(hideTimer.current);
    };
  }, []);
  useEffect(() => {
    persistedVolume.current = volume;
    if (!savingVolume.current) setDraft(volume);
  }, [volume]);

  function position() {
    const panel = popup.current, anchor = trigger.current?.getBoundingClientRect();
    if (!panel?.matches(':popover-open') || !anchor) return;
    const width = panel.offsetWidth, height = panel.offsetHeight;
    panel.style.left = Math.max(8, Math.min(window.innerWidth - width - 8, anchor.right - width)) + 'px';
    panel.style.top = (anchor.bottom + height <= window.innerHeight - 8 ? anchor.bottom : Math.max(8, anchor.top - height)) + 'px';
  }

  function show() {
    window.clearTimeout(hideTimer.current);
    const panel = popup.current;
    if (panel && !panel.matches(':popover-open')) panel.showPopover();
    position();
  }

  function hide() {
    window.clearTimeout(hideTimer.current);
    if (popup.current?.matches(':popover-open')) popup.current.hidePopover();
  }

  function scheduleHide() {
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (!root.current?.matches(':hover') && !root.current?.contains(document.activeElement)) hide();
    }, 140);
  }

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      const panel = popup.current;
      if (event.key !== 'Escape' || !panel?.matches(':popover-open')) return;
      if (root.current?.contains(document.activeElement)) {
        event.preventDefault();
        event.stopPropagation();
        if (panel.contains(document.activeElement)) trigger.current?.focus();
      }
      hide();
    };
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, []);

  function setVolume(value: number) {
    setDraft(value);
    savingVolume.current = true;
    const intent = ++saveIntent.current;
    void window.tpv.setBumperVolume(value).then(saved => {
      if (intent === saveIntent.current) { savingVolume.current = false; setDraft(saved); }
    }).catch(() => {
      if (intent !== saveIntent.current) return;
      savingVolume.current = false;
      setDraft(persistedVolume.current);
      onError('Bumper volume could not be saved. Try again.');
    });
  }

  function setMute(value: boolean) {
    const intent = ++muteIntent.current;
    setPendingMute(value);
    void window.tpv.saveSettings({ bumperMuted: value })
      .catch(() => {
        if (intent === muteIntent.current) onError('Bumper mute could not be saved. Try again.');
      })
      .finally(() => {
        if (intent === muteIntent.current) setPendingMute(null);
      });
  }

  const configured = info?.tracks.find(track => track.id === trackId && (includeBuiltIn || !track.builtIn));
  const showingMuted = pendingMute ?? muted;
  const playing = info?.status.status === 'playing';
  const starting = info?.status.status === 'starting';
  const blocked = !info || (!playing && !starting && (!configured || !info.canStart));
  const description = playing ? 'Playing' : starting ? 'Starting' : !info ? 'Checking availability' :
    !configured ? 'Choose a track in Audio settings' : !info.canStart ? 'Unavailable during active playback' : 'Stopped';

  async function toggle() {
    if (blocked || switching) return;
    setSwitching(true);
    try {
      const result = playing || starting ? await window.tpv.stopBumper() : await window.tpv.startBumper(configured!.id);
      setInfo(result);
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Could not change bumper playback.');
    } finally { setSwitching(false); }
  }

  return <div className="bumper-toolbar" ref={root} onMouseEnter={show} onMouseLeave={scheduleHide}
    onFocus={event => { if (!event.currentTarget.contains(event.relatedTarget)) show(); }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) scheduleHide(); }}>
    <button ref={trigger} type="button" className="icon-button bumper-toggle" aria-label="Bumper music"
      aria-describedby={id + '-status'} aria-pressed={playing || false} aria-busy={switching || starting || undefined}
      aria-disabled={blocked || switching || undefined} onClick={() => void toggle()}
      onKeyDown={event => {
        if (event.key !== 'ArrowDown') return;
        event.preventDefault();
        show();
        slider.current?.focus();
      }}><Icon name="bumper" /></button>
    <div id={id} ref={popup} popover="manual" className="bumper-volume-popover">
      <div className="bumper-volume-status">
        <strong>Bumper music</strong>
        <span id={id + '-status'} role="status">{description}{showingMuted ? ' · Muted' : ''}</span>
      </div>
      <label htmlFor={id + '-volume'}>Bumper volume <output aria-hidden="true">{Math.round(draft * 100)}%</output></label>
      <input id={id + '-volume'} ref={slider} type="range" min="0" max="100" value={Math.round(draft * 100)}
        onChange={event => setVolume(event.currentTarget.valueAsNumber / 100)} />
      <label className="bumper-volume-mute"><input type="checkbox" checked={showingMuted}
        onChange={event => setMute(event.currentTarget.checked)} /> Mute bumper music</label>
    </div>
  </div>;
}
