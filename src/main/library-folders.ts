import { createHash, randomUUID } from 'node:crypto';
import { readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { importedDirectoryId } from './imported-playlists';

export type LibraryLocations = { id: string; path: string; sourcePath: string | null }[];
export const pathKey = (path: string) => process.platform === 'win32' ? path.normalize('NFC').toLowerCase() : path;
function within(root: string, path: string) {
  const part = relative(root, path);
  return part !== '..' && !part.startsWith('..' + sep) && !isAbsolute(part);
}

// Keep picker permissions on this device. Never accept scan paths from the renderer.
export class LibraryFolders {
  private readonly filename: string;
  private roots = new Map<string, string>();
  private excluded = new Set<string>();
  constructor(profile: string, showId: string) {
    this.filename = join(profile, 'library-folders-' + createHash('sha256').update(showId).digest('hex') + '.json');
  }
  async load() {
    try {
      const data = JSON.parse(await readFile(this.filename, 'utf8'));
      for (const path of data.folders) if (typeof path === 'string' && isAbsolute(path)) this.roots.set(pathKey(path), path);
      for (const path of data.excluded) if (typeof path === 'string' && isAbsolute(path)) this.excluded.add(pathKey(path));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Could not read the saved library folders.');
    }
    return this;
  }
  private async save() {
    const tmp = this.filename + '.' + randomUUID();
    await writeFile(tmp, JSON.stringify({ folders: this.paths(), excluded: [...this.excluded] }), { flag: 'wx', mode: 0o600 });
    await rename(tmp, this.filename);
  }
  // Present the actual folder contents even when songs are reorganized in Imported.
  // Do not send filesystem paths to the renderer.
  groups(locations: LibraryLocations) {
    const folders = this.paths().map(root => ({
      id: importedDirectoryId(root), label: basename(root) || 'Filesystem root',
      ids: locations.filter(file => within(root, file.sourcePath ?? file.path)).map(file => file.id),
    }));
    const grouped = new Set(folders.flatMap(folder => folder.ids));
    const other = locations.filter(file => !grouped.has(file.id)).map(file => file.id);
    if (other.length) folders.push({id:'imported-other',label:'Other files',ids:other});
    return folders;
  }
  paths() { return [...this.roots.values()]; }
  skip(path: string) {
    if (!this.excluded.size) return false;
    let dir = pathKey(path);
    while (!this.roots.has(dir)) {
      if (this.excluded.has(dir)) return true;
      const parent = dirname(dir);
      if (dir === parent) break;
      dir = parent;
    }
    return false;
  }
  async remember(path: string) {
    this.roots.set(pathKey(path), path);
    for (const blocked of this.excluded) if (within(pathKey(path), blocked)) this.excluded.delete(blocked);
    await this.save();
  }
  async forget(path: string) {
    for (const [key, root] of this.roots) if (within(path, root)) this.roots.delete(key);
    this.excluded.add(pathKey(path));
    await this.save();
  }
  // Older releases only saved a hash of the real picker root. Match ancestors
  // exactly, including across Windows junctions. Never guess from a playlist name.
  async recover(locations: LibraryLocations, groupIds: Set<string>) {
    const visited = new Set<string>();
    for (const file of locations) {
      for (let dir = dirname(file.sourcePath ?? file.path); isAbsolute(dir) && dirname(dir) !== dir && !visited.has(dir); dir = dirname(dir)) {
        visited.add(dir);
        if (this.roots.has(pathKey(dir))) continue;
        if (this.skip(dir)) continue;
        let resolved: string;
        try { resolved = await realpath(dir); } catch { continue; }
        if (groupIds.has(importedDirectoryId(resolved)) && !this.skip(resolved)) this.roots.set(pathKey(dir), dir);
      }
    }
  }
}
