import React, { useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { Tooltip } from './Tooltip';

export function LibraryOptionsPopover({ label, tooltip, children, trigger, triggerRef, className }: {
  label: string; tooltip?: string; children: React.ReactNode; trigger: React.ReactNode;
  triggerRef?: React.Ref<HTMLButtonElement>; className?: string;
}) {
  const id = useId();
  const popup = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  useImperativeHandle(triggerRef, () => button.current!, []);
  useEffect(() => {
    const panel = popup.current;
    const anchor = button.current;
    if (!panel || !anchor) return;
    const place = (initial = false) => {
      if (!initial && !panel.matches(':popover-open')) return;
      const box = anchor.getBoundingClientRect();
      const width = panel.offsetWidth || Math.min(214, window.innerWidth - 16);
      const left = Math.max(8, Math.min(box.right - width, window.innerWidth - width - 8));
      const below = window.innerHeight - box.bottom - 12;
      const above = box.top - 12;
      const opensAbove = below < (panel.scrollHeight || 265) && above > below;
      const room = opensAbove ? above : below;
      panel.style.left = left + 'px';
      panel.style.top = room < 120 ? '8px' : opensAbove ? 'auto' : box.bottom + 4 + 'px';
      panel.style.bottom = room >= 120 && opensAbove ? window.innerHeight - box.top + 4 + 'px' : 'auto';
      panel.style.maxHeight = (room < 120 ? window.innerHeight - 16 : room) + 'px';
    };
    const beforeToggle = (event: ToggleEvent) => { if (event.newState === 'open') place(true); };
    const reposition = () => place();
    const toggle = () => {
      setExpanded(panel.matches(':popover-open'));
      place();
    };
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !panel.matches(':popover-open')) return;
      event.preventDefault();
      panel.hidePopover();
      anchor.focus();
    };
    panel.addEventListener('beforetoggle', beforeToggle);
    panel.addEventListener('toggle', toggle);
    window.addEventListener('keydown', dismiss);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      panel.removeEventListener('beforetoggle', beforeToggle);
      panel.removeEventListener('toggle', toggle);
      window.removeEventListener('keydown', dismiss);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, []);
  return <>
    <Tooltip text={expanded ? '' : tooltip ?? ''}><button ref={button} type="button" className={className} aria-label={label}
      aria-expanded={expanded} popoverTarget={id}>{trigger}</button></Tooltip>
    <div id={id} ref={popup} popover="auto" className="library-options-popover" aria-label={label} role="group">{children}</div>
  </>;
}
