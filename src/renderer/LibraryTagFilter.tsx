import { songTagKey } from '../domain/host-song-annotations';
import type { Version } from '../domain';
import { Tooltip } from './Tooltip';

export type LibraryTagOption = { key: string; label: string };

export function libraryTagOptions(versions: readonly Version[]): LibraryTagOption[] {
  const tags = new Map<string, string>();
  for (const version of versions) {
    if (version.source || version.removedFromLibrary) continue;
    for (const tag of version.hostAnnotations?.tags ?? []) {
      const key = songTagKey(tag);
      if (!tags.has(key)) tags.set(key, tag);
    }
  }
  return [...tags].map(([key, label]) => ({ key, label }))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base', numeric: true }));
}

export function matchesLibraryTag(version: Version, key: string): boolean {
  return !version.source && (version.hostAnnotations?.tags.some(tag => songTagKey(tag) === key) ?? false);
}

export function LibraryTagFilter({ options, selected, onChange }: {
  options: readonly LibraryTagOption[];
  selected: string;
  onChange: (key: string) => void;
}) {
  return <label>
    <span>Tag</span>
    <Tooltip text="Filter Filesystem songs by a host tag. Online search pauses while a tag is selected.">
      <select aria-label="Tag" value={selected} onChange={event => onChange(event.target.value)}>
        <option value="">All tags</option>
        {options.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
      </select>
    </Tooltip>
  </label>;
}
