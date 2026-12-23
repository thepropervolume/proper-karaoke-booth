import React from 'react';
import './singer-room-rules.css';

export const roomRulesUrl = 'https://thepropervolume.com/room-rules/';

export function SingerRoomRulesAgreement({ checked, disabled, onChange, remember }: {
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  remember?: boolean;
}) {
  return <div className="singer-room-rules">
    <p>Respect other singers. Harassment, threats, hate, sexual content, spam, and sharing photos without permission are prohibited.</p>
    <a href={roomRulesUrl} target="_blank" rel="noopener noreferrer">Read the full Room Rules</a>
    <label className="singer-room-rules-agreement">
      <input type="checkbox" checked={checked} required disabled={disabled}
        onChange={event => onChange(event.currentTarget.checked)} />
      <span>I agree to the Room Rules</span>
    </label>
    {remember && <p>This device remembers your agreement to this version of the Room Rules for future invitations.</p>}
  </div>;
}
