import { BrowserWindow } from 'electron';
import type { BoothEvent, EventLogAppearance, EventLogView } from '../shared/event-logs';

export class EventLogWindow {
  private window: BrowserWindow | null = null;
  private loaded: Promise<void> | null = null;
  private context: string | null = null;
  private focus = 0;
  private update: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly page: string, private readonly preload: string, private readonly entries: () => BoothEvent[],
    private readonly appearance: () => EventLogAppearance, private readonly visibilityChanged: () => void) {}

  visible(): boolean { return !!this.window && !this.window.isDestroyed() && this.window.isVisible(); }
  close(): void { if (this.window && !this.window.isDestroyed()) this.window.close(); }
  allows(sender: number): boolean { return !!this.window && !this.window.isDestroyed() && this.window.webContents.id === sender; }
  snapshot(): EventLogView { return { ...this.appearance(), events: this.entries(), context: this.context, focus: this.focus }; }

  schedulePublish(): void {
    if (!this.visible() || this.update) return;
    this.update = setTimeout(() => {
      this.update = undefined;
      this.publish();
    }, 100);
  }

  async open(context: string | null = null): Promise<void> {
    this.context = context;
    this.focus++;
    let window = this.window;
    if (!window || window.isDestroyed()) {
      window = this.window = new BrowserWindow({
        title: 'KaraBooth Event Logs', width: 900, height: 580, minWidth: 390, minHeight: 330, show: false, autoHideMenuBar: true,
        webPreferences: { preload: this.preload, contextIsolation: true, nodeIntegration: false, sandbox: true },
      });
      window.on('page-title-updated', event => event.preventDefault());
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      window.webContents.on('will-navigate', event => event.preventDefault());
      window.on('show', this.visibilityChanged);
      window.on('hide', this.visibilityChanged);
      window.once('closed', () => {
        this.window = null;
        this.loaded = null;
        clearTimeout(this.update);
        this.update = undefined;
        this.visibilityChanged();
      });
      this.loaded = window.loadFile(this.page, { hash: 'event-logs' });
    }
    try { await this.loaded; } catch (error) {
      if (!window.isDestroyed()) window.destroy();
      throw error;
    }
    if (window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    this.publish();
  }

  private publish(): void {
    if (this.window && !this.window.isDestroyed() && this.visible()) this.window.webContents.send('event-logs:update', this.snapshot());
  }
}
