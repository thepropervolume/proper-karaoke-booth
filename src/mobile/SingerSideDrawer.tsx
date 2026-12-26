import React, { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createGesture, IonIcon } from '@ionic/react';
import { closeOutline } from 'ionicons/icons';
import type { SingerDrawer } from './singer-navigation';

const EDGE_WIDTH = 40;
const SETTLE_MS = 180;
const DRAWER = '.singer-side-drawer';
const gestureExcluded = 'input,textarea,select,[role="slider"],[contenteditable="true"],ion-range,ion-modal,ion-item-sliding,.singer-search-swipe-content,[data-no-drawer-swipe]';

export function useSingerDrawerSwipe(
  workspace: React.RefObject<HTMLElement | null>,
  drawer: SingerDrawer | undefined,
  disabled: boolean,
  canOpenQueue: boolean,
  open: (side: SingerDrawer) => void,
  dismiss: () => void,
) {
  const [preview, setPreview] = useState<SingerDrawer>();
  const callbacks = useRef({ open, dismiss });
  callbacks.current = { open, dismiss };

  useLayoutEffect(() => {
    const host = workspace.current;
    setPreview(undefined);
    if (!host || disabled) return;

    let swipe: {
      side: SingerDrawer; start: number; touchId: number; width: number;
      lastMove: number; cancelled: boolean;
    } | undefined;
    let settling = false;
    let timer: number | undefined;
    const direction = (side: SingerDrawer) => (side === 'queue' ? 1 : -1) * (drawer ? -1 : 1);
    const paint = (progress: number) => host.style.setProperty('--singer-drawer-progress', String(progress));
    const traveled = (active: NonNullable<typeof swipe>, x: number) => direction(active.side) * (x - active.start);
    const followFinger = (active: NonNullable<typeof swipe>, x: number) => {
      if (!active.width) return;
      const fraction = Math.max(0, Math.min(1, traveled(active, x) / active.width));
      paint(drawer ? 1 - fraction : fraction);
    };
    const cancelMultiTouch = (event: TouchEvent) => {
      if (swipe && event.touches.length > 1) swipe.cancelled = true;
    };
    const gesture = createGesture({
      el: host,
      gestureName: 'singer-drawer-swipe',
      // Ionic's sliding items and reorders keep precedence over a page swipe.
      gesturePriority: 10,
      threshold: 10,
      maxAngle: 32,
      canStart: ({ event, startX }) => {
        swipe = undefined;
        if (settling || !(event instanceof TouchEvent) || event.touches.length !== 1 ||
            event.composedPath().some(target => target instanceof Element && target.matches(gestureExcluded))) return false;
        const bounds = host.getBoundingClientRect();
        let side = drawer;
        if (drawer) {
          const panel = host.querySelector<HTMLDialogElement>(DRAWER);
          const rect = panel?.getBoundingClientRect();
          if (!panel || !rect || !event.composedPath().includes(panel) || startX < rect.left || startX > rect.right) return false;
        } else if (startX >= bounds.right - EDGE_WIDTH) side = 'menu';
        else if (canOpenQueue && startX <= bounds.left + EDGE_WIDTH) side = 'queue';
        if (!side) return false;
        swipe = { side, start: startX, touchId: event.touches[0].identifier, width: 0, lastMove: 0, cancelled: false };
        return true;
      },
      onStart: ({ currentX, event }) => {
        const active = swipe;
        if (!active || active.cancelled || !(event instanceof TouchEvent) || event.touches.length !== 1 ||
            traveled(active, currentX) <= 0) {
          swipe = undefined;
          return;
        }
        host.dataset.drawerDragging = '';
        paint(drawer ? 1 : 0);
        if (!drawer) flushSync(() => setPreview(active.side));
        active.width = host.querySelector<HTMLDialogElement>(DRAWER)?.offsetWidth ?? 0;
        active.lastMove = event.timeStamp;
        followFinger(active, currentX);
      },
      onMove: ({ currentX, event }) => {
        if (!swipe || swipe.cancelled || !(event instanceof TouchEvent) || event.touches.length !== 1 ||
            event.touches[0].identifier !== swipe.touchId) return;
        swipe.lastMove = event.timeStamp;
        followFinger(swipe, currentX);
      },
      onEnd: ({ currentX, velocityX, event }) => {
        const active = swipe;
        swipe = undefined;
        if (!active?.width) return;
        delete host.dataset.drawerDragging;
        const distance = traveled(active, currentX);
        const complete = !active.cancelled && event instanceof TouchEvent && event.type === 'touchend' &&
          event.touches.length === 0 && event.changedTouches[0]?.identifier === active.touchId &&
          (distance >= active.width * .4 ||
            distance >= 45 && event.timeStamp - active.lastMove <= 100 && velocityX * direction(active.side) >= .25);
        settling = true;
        paint(complete ? (drawer ? 0 : 1) : (drawer ? 1 : 0));
        const finish = () => {
          if (complete && drawer) {
            // Browser Back commits asynchronously. Keep the panel offscreen until it does.
            callbacks.current.dismiss();
            return;
          }
          if (complete) callbacks.current.open(active.side);
          setPreview(undefined);
          settling = false;
        };
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) finish();
        else timer = window.setTimeout(finish, SETTLE_MS);
      },
    });
    host.addEventListener('touchstart', cancelMultiTouch, { capture: true, passive: true });
    gesture.enable();
    return () => {
      gesture.destroy();
      host.removeEventListener('touchstart', cancelMultiTouch, true);
      window.clearTimeout(timer);
      delete host.dataset.drawerDragging;
      host.style.removeProperty('--singer-drawer-progress');
    };
  }, [workspace, drawer, disabled, canOpenQueue]);

  return preview;
}

export function SingerSideDrawer({ side, title, active, dismiss, children }: {
  side: SingerDrawer; title: string; active: boolean; dismiss: () => void; children: React.ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null), closeRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const viewport = window.visualViewport;
    const resize = () => {
      dialog.style.setProperty('--drawer-top', (viewport?.offsetTop ?? 0) + 'px');
      dialog.style.setProperty('--drawer-height', (viewport?.height ?? window.innerHeight) + 'px');
    };
    resize();
    viewport?.addEventListener('resize', resize);
    viewport?.addEventListener('scroll', resize);
    return () => {
      viewport?.removeEventListener('resize', resize);
      viewport?.removeEventListener('scroll', resize);
    };
  }, []);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !active) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    dialog.showModal();
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      if (dialog.open) dialog.close();
      if (opener?.isConnected && document.activeElement === document.body) opener.focus({ preventScroll: true });
    };
  }, [active]);
  return <>
    {!active && <div className="singer-drawer-preview-backdrop" aria-hidden="true" />}
    <dialog ref={dialogRef} className="singer-side-drawer" data-side={side}
      open={!active} inert={!active} data-preview={!active || undefined} aria-label={title}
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
    </dialog>
  </>;
}
