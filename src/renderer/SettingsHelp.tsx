import React from 'react';
import { Tooltip } from './Tooltip';

export function SettingsHelp({ label, text, info = false, hoverOnly = false }: { label: string; text: string; info?: boolean; hoverOnly?: boolean }) {
  return <Tooltip text={text} hoverOnly={hoverOnly}><button type="button" className="help-button" aria-label={label} aria-description={text}>{info ? 'i' : '?'}</button></Tooltip>;
}
