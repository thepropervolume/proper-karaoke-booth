export const DROPBOX_REDIRECTS = ['http://localhost:48272/dropbox/callback', 'http://localhost:24872/dropbox/callback'] as const;
export const DROPBOX_SCOPES = 'files.metadata.read files.content.read';

export const isDropboxId = (value: unknown): value is string =>
  typeof value === 'string' && /^id:[A-Za-z0-9_-]{1,200}$/.test(value);

export type DropboxFolder = { id: string; name: string; path: string };
export type DropboxStatus = { state: 'unconfigured' | 'disconnected' | 'connected' | 'unavailable';
  selection?: DropboxFolder; error?: string; availableVersionIds: string[] };
export type DropboxCloudBridge = {
  status(): Promise<DropboxStatus>;
  connect(): Promise<DropboxStatus>;
  disconnect(): Promise<DropboxStatus>;
  folders(parent: string | null): Promise<DropboxFolder[]>;
  select(folder: string): Promise<DropboxStatus>;
  subscribe(callback: (status: DropboxStatus) => void): () => void;
};
