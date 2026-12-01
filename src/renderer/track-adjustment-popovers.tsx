import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

type Layer = { id: string; anchor: HTMLButtonElement; kind: 'info' | 'menu'; pinned?: boolean; last?: boolean };

/** Convert viewport bounds to the host's CSS zoom units before positioning a top-layer popover. */
export function positionAdjustmentPopup(anchor: HTMLElement, popup: HTMLElement, maxWidth: number, alignment: 'end' | 'center', preferAbove: boolean) {
  const zoom = Number.parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
  const viewportWidth = window.innerWidth / zoom, viewportHeight = window.innerHeight / zoom;
  const rect = anchor.getBoundingClientRect();
  const above = rect.top / zoom, belowEdge = rect.bottom / zoom;
  const below = viewportHeight - belowEdge;
  const width = Math.max(1, Math.min(maxWidth, viewportWidth - 16));
  const wantedLeft = alignment === 'end' ? rect.right / zoom - width : (rect.left + rect.right) / (2 * zoom) - width / 2;
  const opensUp = preferAbove ? above >= 240 || above >= below : below < 140 && above > below;
  const left = Math.max(8, Math.min(wantedLeft, viewportWidth - width - 8));
  Object.assign(popup.style, {
    width: width + 'px', left: left + 'px',
    top: opensUp ? 'auto' : (belowEdge + 6) + 'px',
    bottom: opensUp ? (viewportHeight - above + 6) + 'px' : 'auto',
    maxHeight: Math.max(36, (opensUp ? above : below) - 14) + 'px',
  });
}

export function useAdjustmentLayers(panelOpen: boolean) {
  const [active, setActive] = useState<Layer | null>(null);
  const activeRef = useRef<Layer | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const mark = (next: Layer | null) => { activeRef.current = next; setActive(next); };
  const cancelHide = () => window.clearTimeout(timer.current);
  const hide = (returnFocus = false) => {
    cancelHide();
    const current = activeRef.current;
    if (returnFocus && current?.anchor.isConnected) {
      const popup = document.getElementById(current.id);
      // Let the browser finish its native focus restoration before focusing the intended anchor.
      if (popup?.matches(':popover-open')) popup.hidePopover();
      current.anchor.focus();
    }
    mark(null);
  };
  const show = (layer: Layer) => {
    // A help icon passing under a stationary pointer must not replace an open save menu.
    if (layer.kind === 'info' && !layer.pinned && activeRef.current?.kind === 'menu') return;
    cancelHide();
    mark(layer);
  };
  const scheduleHide = (id: string) => {
    cancelHide();
    timer.current = window.setTimeout(() => {
      const layer = activeRef.current;
      if (layer?.id === id && !layer.pinned && !layer.anchor.matches(':focus-visible')) hide();
    }, 150);
  };

  const activeId = active?.id;
  useLayoutEffect(() => {
    const current = activeRef.current;
    if (!panelOpen || !current || current.id !== activeId) return;
    const popup = document.getElementById(current.id);
    if (!popup) return;
    const reposition = () => positionAdjustmentPopup(current.anchor, popup, current.kind === 'menu' ? 228 : 255,
      current.kind === 'menu' ? 'end' : 'center', false);
    reposition();
    popup.showPopover();
    if (current.kind === 'menu') {
      const items = popup.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)');
      (current.last ? items[items.length - 1] : items[0])?.focus();
    }
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
      if (popup.matches(':popover-open')) popup.hidePopover();
    };
  }, [panelOpen, activeId]);

  useEffect(() => {
    if (!panelOpen) return;
    const dismissOutside = (event: PointerEvent) => {
      const current = activeRef.current, target = event.target;
      if (current && target instanceof Node && !current.anchor.contains(target) && !document.getElementById(current.id)?.contains(target)) hide();
    };
    document.addEventListener('pointerdown', dismissOutside, true);
    return () => { document.removeEventListener('pointerdown', dismissOutside, true); window.clearTimeout(timer.current); };
  }, [panelOpen]);

  return { active, show, hide, cancelHide, scheduleHide };
}

export type AdjustmentLayers = ReturnType<typeof useAdjustmentLayers>;

export function AdjustmentInfo({ id, symbol = 'i', label, children, layers }: {
  id: string;
  symbol?: 'i' | '?';
  label: string;
  children: React.ReactNode;
  layers: AdjustmentLayers;
}) {
  const selected = layers.active?.id === id;
  return <>
    <button type="button" className="track-adjust-info" aria-label={label} aria-describedby={id} aria-expanded={selected}
      onPointerEnter={event => {
        if (event.pointerType === 'touch') return;
        if (selected) layers.cancelHide();
        else layers.show({ id, anchor: event.currentTarget, kind: 'info' });
      }}
      onPointerLeave={() => { if (selected) layers.scheduleHide(id); }}
      onFocus={event => {
        if (!selected && event.currentTarget.matches(':focus-visible')) layers.show({ id, anchor: event.currentTarget, kind: 'info' });
      }}
      onBlur={() => { if (selected && !layers.active?.pinned) layers.scheduleHide(id); }}
      onClick={event => {
        if (selected && layers.active?.pinned) layers.hide();
        else layers.show({ id, anchor: event.currentTarget, kind: 'info', pinned: true });
      }}>{symbol}</button>
    <span id={id} className="track-adjust-info-tip" popover="manual" role="tooltip"
      onPointerEnter={layers.cancelHide} onPointerLeave={() => layers.scheduleHide(id)}>{children}</span>
  </>;
}
