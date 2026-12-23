import React, { useEffect, useId, useRef, useState } from 'react';
import { DEFAULT_KARAFUN_MIX, KARAFUN_ROLE_LABELS, KARAFUN_STEM_ROLES, type KaraFunMixBridge, type KaraFunMixCommand, type KaraFunMixStatus } from '../domain/karafun-mix';
import { Icon } from './Icon';
import { Tooltip } from './Tooltip';
import '../styles/karafun-mix.scss';

export function KaraFunMixControl({ bridge, generation }: { bridge: KaraFunMixBridge; generation: string | null }) {
  const [status, setStatus] = useState<KaraFunMixStatus | null>(null);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true, published = false;
    const unsubscribe = bridge.subscribe(value => { published = true; if (alive) setStatus(value); });
    void bridge.status().then(value => { if (alive && !published) setStatus(value); }).catch(() => {});
    return () => { alive = false; unsubscribe(); };
  }, [bridge]);
  const current = status?.generation === generation ? status : null;
  const modified = current?.stems.some(stem => stem.volume !== (stem.defaultVolume ?? DEFAULT_KARAFUN_MIX[stem.role])) ?? false;

  function position() {
    const anchor = trigger.current?.getBoundingClientRect();
    if (!anchor || !panel.current) return;
    const width = Math.min(340, window.innerWidth - 16);
    const left = Math.min(window.innerWidth - width - 8, Math.max(8, anchor.left));
    const above = anchor.top;
    const below = window.innerHeight - anchor.bottom;
    const opensUp = above >= 240 || above >= below;
    Object.assign(panel.current.style, {
      width: width + 'px',
      left: left + 'px',
      top: opensUp ? 'auto' : (anchor.bottom + 6) + 'px',
      bottom: opensUp ? (window.innerHeight - anchor.top + 6) + 'px' : 'auto',
      maxHeight: Math.max(48, (opensUp ? above : below) - 14) + 'px',
    });
  }

  useEffect(() => {
    const reposition = () => { if (panel.current?.matches(':popover-open')) position(); };
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, []);

  function close() {
    panel.current?.hidePopover();
    trigger.current?.focus();
  }

  return <>
    <Tooltip placement="above" text={current ? 'Vocal Mix — adjust vocal and instrumental levels' + (modified ? ' · Adjusted for this song' : '') : 'Vocal Mix is available during playback with separate audio stems'}>
      <button ref={trigger} type="button" className="icon-button transport-setting" aria-label="Vocal Mix" aria-haspopup="dialog"
        data-modified={modified || undefined} aria-disabled={!current || undefined} popoverTarget={current ? id : undefined} onClick={position}>
        <Icon name="vocal-mix" />
      </button>
    </Tooltip>
    {current && <div key={current.generation} id={id} ref={panel} popover="auto" className="karafun-mix-popover" role="dialog" aria-labelledby={id + '-title'}>
      <KaraFunMixChannels status={current} bridge={bridge} titleId={id + '-title'} onClose={close} />
    </div>}
  </>;
}

function KaraFunMixChannels({ status, bridge, titleId, onClose }: {
  status: KaraFunMixStatus; bridge: KaraFunMixBridge; titleId: string; onClose(): void;
}) {
  const sequence = useRef(0), pending = useRef(false);
  const [draft, setDraft] = useState(status), [error, setError] = useState('');
  useEffect(() => () => { ++sequence.current; }, []);
  useEffect(() => { if (!pending.current) setDraft(status); }, [status]);
  const update = async (command: KaraFunMixCommand) => {
    const intent = ++sequence.current; pending.current = true; setError('');
    if ('stemId' in command) setDraft(current => ({ ...current, stems: current.stems.map(stem => stem.id === command.stemId ? { ...stem, volume: command.volume } : stem) }));
    try {
      const confirmed = await bridge.set(command);
      // Replies from an older drag position must not move the slider backwards.
      if (sequence.current === intent) setDraft(confirmed);
    } catch (reason) {
      if (sequence.current === intent) { setDraft(status); setError(reason instanceof Error ? reason.message : 'Could not adjust this channel. Reopen Vocal Mix.'); }
    } finally { if (sequence.current === intent) pending.current = false; }
  };
  return <>
    <header><h2 id={titleId}>Vocal Mix</h2><button type="button" className="karafun-mix-close" aria-label="Close Vocal Mix" onClick={onClose}>×</button></header>
    <div className="karafun-mix-channels">{KARAFUN_STEM_ROLES.filter(role => draft.stems.some(stem => stem.role === role)).map(role => {
      const stems = draft.stems.filter(stem => stem.role === role);
      return <div role="group" aria-label={KARAFUN_ROLE_LABELS[role]} key={role}>
        {stems.length > 1 && <strong>{KARAFUN_ROLE_LABELS[role]}</strong>}
        {stems.map(stem => <label className="karafun-mix-channel" key={stem.id}>
          <span>{stem.label}</span><input type="range" min="0" max="100" step="1" value={Math.round(stem.volume * 100)}
            aria-label={stem.label + ' Volume'} aria-valuetext={Math.round(stem.volume * 100) + '%'}
            onChange={event => void update({ generation: draft.generation, stemId: stem.id, volume: Number(event.target.value) / 100 })} />
          <output>{Math.round(stem.volume * 100)}%</output>
        </label>)}
      </div>;
    })}</div>
    {error && <p role="alert">{error}</p>}
    <footer><button type="button" onClick={() => void update({ generation: draft.generation, reset: true })}>Reset This Song</button></footer>
  </>;
}
