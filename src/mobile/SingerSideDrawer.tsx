import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { IonIcon } from '@ionic/react';
import { closeOutline } from 'ionicons/icons';
import type { SingerDrawer } from './singer-navigation';

type Point = { x: number; y: number };
const EDGE_WIDTH = 40;
const MINIMUM_TRAVEL = 64;

export function singerDrawerSwipe(start: Point, end: Point, width: number): SingerDrawer | undefined {
  const dx = end.x - start.x, dy = end.y - start.y;
  if (Math.abs(dx) < MINIMUM_TRAVEL || Math.abs(dy) > 42 || Math.abs(dx) < 1.6 * Math.abs(dy)) return;
  if (start.x <= EDGE_WIDTH && dx > 0) return 'queue';
  if (start.x >= width - EDGE_WIDTH && dx < 0) return 'menu';
}

const gestureExcluded = 'input,textarea,select,button[role="slider"],[role="slider"],[contenteditable="true"],ion-range,ion-modal,dialog,ion-item-sliding,.singer-search-swipe-content,[data-no-drawer-swipe]';
export function useSingerDrawerSwipe(workspace: React.RefObject<HTMLElement | null>, disabled: boolean, open: (side: SingerDrawer) => void) {
  const callback = useRef(open);
  callback.current = open;
  useEffect(() => {
    const target = workspace.current;
    if (!target || disabled) return;
    let start: Point & { id: number; at: number } | undefined;
    const cancel = () => { start = undefined; };
    const touchStart = (event: TouchEvent) => {
      cancel();
      if (event.touches.length !== 1 || (event.target instanceof Element && event.target.closest(gestureExcluded)) ||
          document.activeElement?.matches('input,textarea,select,[contenteditable="true"]')) return;
      const touch = event.touches[0];
      if (touch.clientX <= EDGE_WIDTH || touch.clientX >= window.innerWidth - EDGE_WIDTH)
        start = { x: touch.clientX, y: touch.clientY, id: touch.identifier, at: performance.now() };
    };
    const touchMove = (event: TouchEvent) => {
      if (!start || event.touches.length !== 1) { cancel(); return; }
      const touch = event.touches[0];
      if (touch.identifier !== start.id || Math.abs(touch.clientY - start.y) > 42) cancel();
    };
    const touchEnd = (event: TouchEvent) => {
      const previous = start;
      cancel();
      if (!previous || event.touches.length || performance.now() - previous.at > 900) return;
      const touch = Array.from(event.changedTouches).find(item => item.identifier === previous.id);
      if (!touch) return;
      const side = singerDrawerSwipe(previous, { x: touch.clientX, y: touch.clientY }, window.innerWidth);
      if (side) callback.current(side);
    };
    target.addEventListener('touchstart', touchStart, { passive: true });
    target.addEventListener('touchmove', touchMove, { passive: true });
    target.addEventListener('touchend', touchEnd, { passive: true });
    target.addEventListener('touchcancel', cancel, { passive: true });
    return () => {
      target.removeEventListener('touchstart', touchStart);
      target.removeEventListener('touchmove', touchMove);
      target.removeEventListener('touchend', touchEnd);
      target.removeEventListener('touchcancel', cancel);
    };
  }, [workspace, disabled]);
}

export function SingerSideDrawer({ side, title, dismiss, children }: {
  side: SingerDrawer; title: string; dismiss: () => void; children: React.ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null), closeRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    const viewport = window.visualViewport;
    const resize = () => {
      dialog.style.setProperty('--drawer-top', (viewport?.offsetTop ?? 0) + 'px');
      dialog.style.setProperty('--drawer-height', (viewport?.height ?? window.innerHeight) + 'px');
    };
    resize();
    viewport?.addEventListener('resize', resize);
    viewport?.addEventListener('scroll', resize);
    dialog.showModal();
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      viewport?.removeEventListener('resize', resize);
      viewport?.removeEventListener('scroll', resize);
      if (dialog.open) dialog.close();
      if (opener?.isConnected && document.activeElement === document.body) opener.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={dialogRef} className="singer-side-drawer" data-side={side} aria-label={title}
    onCancel={event => { event.preventDefault(); dismiss(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dismiss();
    }}>
    <header className="singer-side-drawer-heading">
      <h2>{title}</h2>
      <button ref={closeRef} type="button" className="singer-drawer-close" aria-label="Close" onClick={dismiss}>
        <IonIcon icon={closeOutline} aria-hidden="true" />
      </button>
    </header>
    <div className="singer-side-drawer-body">{children}</div>
  </dialog>;
}
