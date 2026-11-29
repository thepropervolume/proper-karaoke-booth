import React from 'react';
import { Icon } from './Icon';
import '../styles/host-notices.scss';

export type NoticeTone = 'info' | 'success' | 'warning' | 'error';

export function HostNotice({ tone = 'info', title, message, onDismiss, children }: {
  tone?: NoticeTone;
  title?: string;
  message?: string;
  onDismiss?(): void;
  children?: React.ReactNode;
}) {
  const icon = tone === 'error' || tone === 'warning' ? 'warning' : tone === 'success' ? 'check' : 'info';
  return <section className={`host-notice host-notice--${tone}`} aria-label={title}>
    <Icon name={icon} />
    <div className="host-notice__body">
      {title && <strong>{title}</strong>}
      {message && <p role={tone === 'error' ? 'alert' : 'status'}>{message}</p>}
      {children}
    </div>
    {onDismiss && <button type="button" className="host-notice__dismiss" aria-label={title ? 'Dismiss ' + title : 'Dismiss message'} onClick={onDismiss}><Icon name="close" /></button>}
  </section>;
}
