import { Fragment } from 'react';
import { isProfileSlug, type ProfilePerformer } from '../domain/room-profile-links';
import './singer-profile-link.css';

export type OpenSingerProfile = (slug: string) => void;

export function SingerProfileName({ name, profileSlug, onOpen }: ProfilePerformer & { onOpen?: OpenSingerProfile }) {
  if (!isProfileSlug(profileSlug)) return <>{name}</>;
  const label = 'View profile for ' + name;
  return onOpen
    ? <button type="button" className="singer-profile-link" aria-label={label} onClick={() => onOpen(profileSlug)}>{name}</button>
    : <a className="singer-profile-link" aria-label={label} href={'https://queue.thepropervolume.com/app/?profile=' + profileSlug}
        target="_blank" rel="noopener noreferrer">{name}</a>;
}

export function SingerProfileNames({ label, performers, onOpen }: {
  label: string; performers?: readonly ProfilePerformer[]; onOpen?: OpenSingerProfile;
}) {
  if (!performers?.some(item => isProfileSlug(item.profileSlug))) return <>{label}</>;
  return <>{performers.map((item, index) =>
    <Fragment key={index}>{index > 0 ? ' & ' : ''}<SingerProfileName {...item} onOpen={onOpen} /></Fragment>)}</>;
}
