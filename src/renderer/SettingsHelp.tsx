import React from 'react';
import { Tooltip } from './Tooltip';

export function SettingsHelp({ label, text, info = false }: { label: string; text: string; info?: boolean }) {
  return <Tooltip text={text}><button type="button" className="help-button" aria-label={label} aria-description={text}>{info ? 'i' : '?'}</button></Tooltip>;
}
