import React, { useId } from 'react';
import { Icon } from './Icon';
import '../styles/host-notices.scss';

export type NoticeTone = 'info' | 'success' | 'warning' | 'error';

export function HostNotice({ tone = 'info', title, label = title, message, action, onDismiss, children }: {
  tone?: NoticeTone;
  title?: string;
  label?: string;
  message?: string;
  action?: { label: string; run(): void; disabled?: boolean };
  onDismiss?(): void;
  children?: React.ReactNode;
}) {
  const messageId = useId();
  const icon = tone === 'error' || tone === 'warning' ? 'warning' : tone === 'success' ? 'check' : 'info';
  return <section className={`host-notice host-notice--${tone}`} aria-label={label}>
    <Icon name={icon} />
    <div className="host-notice__body">
      {action ? <button className="host-notice__primary" type="button" disabled={action.disabled} onClick={action.run}
          aria-label={action.label} aria-describedby={message ? messageId : undefined}>
          {title && <strong>{title}</strong>}
          {message && <span id={messageId} role={tone === 'error' ? 'alert' : 'status'}>{message}</span>}
          <span className="host-notice__action-label">{action.label}</span>
        </button> : <>
        {title && <strong>{title}</strong>}
        {message && <p role={tone === 'error' ? 'alert' : 'status'}>{message}</p>}
      </>}
      {children}
    </div>
    {onDismiss && <button type="button" className="host-notice__dismiss" aria-label={label ? 'Dismiss ' + label : 'Dismiss message'} onClick={onDismiss}><Icon name="close" /></button>}
  </section>;
}
