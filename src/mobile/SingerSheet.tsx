import React, { useLayoutEffect, useRef } from 'react';
import { IonButton, IonContent, IonIcon, IonModal } from '@ionic/react';
import { closeOutline } from 'ionicons/icons';

const detents = [0, 0.82, 1];
const expandedDetents = [0, 1];

type SingerSheetProps = {
  title: string;
  dismiss: () => void;
  busy: boolean;
  focusField?: boolean | 'select';
  fullHeight?: boolean;
  onPresented?: () => void;
  children: React.ReactNode;
};

function SheetBody({ title, busy, close, children }: Pick<SingerSheetProps, 'title' | 'busy' | 'children'> & { close: () => void }) {
  return <div className="singer-sheet-body">
    <header className="singer-sheet-heading">
      <h2>{title}</h2>
      <IonButton type="button" className="singer-ion-icon" fill="clear" shape="round"
        disabled={busy} aria-label="Close" onClick={close}>
        <IonIcon icon={closeOutline} aria-hidden="true" />
      </IonButton>
    </header>
    {children}
  </div>;
}

// Opening and focusing within the initiating tap is necessary for the iOS
// software keyboard. Ionic's asynchronous presentation blurs the active field.
function SingerNameSheet({ title, dismiss, busy, children }: SingerSheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const viewport = window.visualViewport;
    // Keep the same content accessible when the keyboard shrinks the visible
    // viewport, including in Safari where the layout viewport may stay fixed.
    const resize = () => {
      if (!viewport) return;
      dialog.style.setProperty('--name-sheet-top', `${viewport.offsetTop + viewport.height * .18}px`);
      dialog.style.setProperty('--name-sheet-height', `${viewport.height * .82}px`);
    };
    resize();
    viewport?.addEventListener('resize', resize);
    viewport?.addEventListener('scroll', resize);
    if (!dialog.open) dialog.showModal();
    const input = dialog.querySelector<HTMLInputElement>('input:not(:disabled)');
    input?.focus({ preventScroll: true });
    input?.select();
    return () => {
      viewport?.removeEventListener('resize', resize);
      viewport?.removeEventListener('scroll', resize);
      if (dialog.open) dialog.close();
    };
  }, []);
  return <dialog ref={ref} className="singer-sheet singer-name-sheet" aria-label={title}
    onCancel={event => { event.preventDefault(); if (!busy) dismiss(); }}
    onClick={event => {
      if (busy || event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dismiss();
    }}>
    <SheetBody title={title} busy={busy} close={dismiss}>{children}</SheetBody>
  </dialog>;
}

export function SingerSheet(props: SingerSheetProps) {
  const { title, dismiss, busy, focusField, fullHeight, onPresented, children } = props;
  const ref = useRef<HTMLIonModalElement>(null);
  if (focusField === 'select' && typeof HTMLDialogElement !== 'undefined' && typeof HTMLDialogElement.prototype.showModal === 'function') {
    return <SingerNameSheet {...props} />;
  }
  const className = 'singer-sheet' + (fullHeight ? ' singer-sheet-full' : '');
  return <IonModal ref={ref} isOpen className={className} aria-label={title}
    breakpoints={fullHeight ? expandedDetents : detents} initialBreakpoint={fullHeight ? 1 : 0.82}
    handle canDismiss={!busy} onDidDismiss={dismiss}
    onDidPresent={() => {
      if (focusField) {
        const input = ref.current?.querySelector<HTMLInputElement>('input:not(:disabled)');
        input?.focus();
        if (focusField === 'select') input?.select();
      }
      onPresented?.();
    }}>
    <IonContent className="singer-sheet-scroll">
      <SheetBody title={title} busy={busy} close={() => void ref.current?.dismiss()}>{children}</SheetBody>
    </IonContent>
  </IonModal>;
}
