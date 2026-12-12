import { BrowserWindow, dialog, screen, type Display, type IpcMainEvent } from 'electron';
import type { QueuePageDirection, SingerQueueDisplayState } from '../shared/singer-queue-display';
import { DisplayFullscreen } from './display-fullscreen';
import { selectSingerDisplay } from './display-placement';
import { readDisplayPlacement, writeDisplayPlacement } from './display-placement-store';

type SingerOutput = { id: number | null; visible: boolean; fullscreen: boolean };
const separateFullscreenMessage = 'Use a separate monitor for Queue Display fullscreen while the Singer Display is open.';
type Options = {
  entry: string;
  preload: string;
  icon: string;
  placementPath(): string;
  hostWindow(): BrowserWindow | null;
  singerOutput(): SingerOutput;
  restrict(window: BrowserWindow): void;
  snapshot(): SingerQueueDisplayState;
  changed(): void;
  notice(message: string): void;
};

function boundsFor(display: Display) {
  const area = display.workArea;
  const width = Math.min(1280, area.width), height = Math.min(780, area.height);
  return { width, height, x: area.x + Math.floor((area.width - width) / 2), y: area.y + Math.floor((area.height - height) / 2) };
}

function waitForWindowed(window: BrowserWindow): Promise<boolean> {
  if (window.isDestroyed() || !window.isFullScreen()) return Promise.resolve(!window.isDestroyed());
  return new Promise(resolve => {
    const finish = () => {
      clearTimeout(timer);
      window.removeListener('leave-full-screen', finish);
      window.removeListener('closed', finish);
      resolve(!window.isDestroyed() && !window.isFullScreen());
    };
    const timer = setTimeout(finish, 2250);
    window.once('leave-full-screen', finish);
    window.once('closed', finish);
  });
}

/** A separate presentation window with no playback authority. */
export class QueueDisplayWindow {
  private window: BrowserWindow | null = null;
  private fullscreen: DisplayFullscreen | null = null;
  private displayId: number | null = null;
  private ready = false;
  private closed = false;
  private moving = false;
  private lastPlacement = '';

  constructor(private readonly options: Options) {}

  visible(): boolean { return !!this.window && !this.window.isDestroyed() && this.window.isVisible(); }
  isFullscreen(): boolean { return !!this.window && !this.window.isDestroyed() && this.window.isFullScreen(); }
  dismiss(): void { if (this.window && !this.window.isDestroyed()) this.window.close(); }
  hasRenderer(): boolean { return this.ready && !!this.window && !this.window.isDestroyed(); }
  canMove(): boolean { return this.visible() && this.destinations().some(display => display.id !== this.displayId); }

  private destinations(): Display[] {
    const all = screen.getAllDisplays();
    const separate = all.filter(display => display.id !== this.options.singerOutput().id);
    return separate.length ? separate : all;
  }

  private sharesVisibleSinger(window: BrowserWindow): boolean {
    const singer = this.options.singerOutput();
    return singer.visible && screen.getDisplayMatching(window.getBounds()).id === singer.id;
  }

  async open(): Promise<void> {
    if (this.closed) return;
    const existing = this.window;
    if (existing && !existing.isDestroyed()) {
      if (!this.ready) return;
      if (this.sharesVisibleSinger(existing) && this.options.singerOutput().fullscreen) {
        throw new Error(separateFullscreenMessage);
      }
      existing.show(); existing.focus();
      return;
    }
    const host = this.options.hostWindow();
    if (!host || host.isDestroyed()) return;
    const saved = readDisplayPlacement(this.options.placementPath());
    const target = selectSingerDisplay(this.destinations(), host.getBounds(), saved?.displayId);
    if (!target) throw new Error('No connected display is available for the queue.');
    const singer = this.options.singerOutput();
    if (target.id === singer.id && singer.visible && singer.fullscreen) throw new Error(separateFullscreenMessage);
    this.displayId = target.id;
    this.ready = false;
    this.lastPlacement = '';
    const window = new BrowserWindow({ ...boundsFor(target), title: 'Queue Display', show: false,
      paintWhenInitiallyHidden: true, backgroundColor: '#090e18', icon: this.options.icon,
      webPreferences: { preload: this.options.preload, contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true } });
    this.window = window;
    window.webContents.setAudioMuted(true);
    this.options.restrict(window);
    const fullscreen = new DisplayFullscreen(
      value => { if (!window.isDestroyed()) window.setFullScreen(value); },
      () => !window.isDestroyed() && window.isFullScreen(),
      () => this.options.notice('Could not change Queue Display fullscreen. Try the window controls.'),
    );
    this.fullscreen = fullscreen;
    window.on('enter-full-screen', () => {
      fullscreen.changed(true);
      if (this.protectSingerOutput()) this.options.notice(separateFullscreenMessage);
      else this.rememberPlacement(window);
      this.options.changed();
    });
    window.on('leave-full-screen', () => { fullscreen.changed(false); this.rememberPlacement(window); this.options.changed(); });
    window.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape' && fullscreen.exit()) event.preventDefault();
    });
    window.on('show', () => this.options.changed());
    window.on('hide', () => this.options.changed());
    window.on('move', () => {
      if (!this.protectSingerOutput() && !this.moving) this.rememberPlacement(window);
    });
    window.on('close', () => this.rememberPlacement(window));
    window.webContents.on('render-process-gone', () => {
      if (!window.isDestroyed()) window.destroy();
    });
    window.on('closed', () => {
      fullscreen.close();
      if (this.window !== window) return;
      this.window = null;
      this.fullscreen = null;
      this.displayId = null;
      this.ready = false;
      this.options.changed();
    });
    try {
      await window.loadFile(this.options.entry);
      if (window.isDestroyed() || this.closed) return;
      if (this.sharesVisibleSinger(window) && this.options.singerOutput().fullscreen) {
        window.destroy();
        this.options.notice(separateFullscreenMessage);
        return;
      }
      window.show();
      this.rememberPlacement(window);
      if (saved?.fullscreen && !this.sharesVisibleSinger(window)) fullscreen.set(true);
      this.options.changed();
    } catch {
      if (window.isDestroyed()) return;
      window.destroy();
      throw new Error('The queue window could not load. Reopen it from the Window menu.');
    }
  }

  rendererReady(event: IpcMainEvent): void {
    const view = this.window?.webContents;
    if (this.closed || !view || view.isDestroyed() || event.sender !== view || event.senderFrame !== view.mainFrame) return;
    this.ready = true;
    this.publish();
  }

  publish(): void {
    if (!this.closed && this.hasRenderer()) this.window!.webContents.send('queue-display:state', this.options.snapshot());
  }

  page(direction: QueuePageDirection): boolean {
    if (!this.visible() || !this.hasRenderer()) return false;
    this.window!.webContents.send('queue-display:page', direction);
    return true;
  }

  toggleFullscreen(): void {
    const window = this.window;
    if (!window || window.isDestroyed() || this.moving) return;
    if (!window.isFullScreen() && this.sharesVisibleSinger(window)) {
      this.options.notice(separateFullscreenMessage);
      return;
    }
    this.fullscreen?.toggle();
  }

  async move(): Promise<void> {
    const window = this.window, host = this.options.hostWindow();
    if (!window || window.isDestroyed() || !host || host.isDestroyed() || this.moving || this.closed) return;
    const monitors = this.destinations().filter(display => display.id !== this.displayId);
    if (!monitors.length) return;
    this.moving = true;
    try {
      const all = screen.getAllDisplays();
      const primary = screen.getPrimaryDisplay().id;
      const buttons = monitors.map(display => {
        const number = all.findIndex(candidate => candidate.id === display.id) + 1;
        const name = display.id === primary ? 'Primary display' : `Display ${number}`;
        return `${name}${display.label ? ' · ' + display.label : ''} (${display.bounds.width} × ${display.bounds.height})`;
      });
      const selection = await dialog.showMessageBox(host, { type: 'question', title: 'Move Queue Display',
        message: 'Choose a display for the queue', buttons: [...buttons, 'Cancel'], noLink: true,
        cancelId: buttons.length, defaultId: buttons.length });
      const selected = monitors[selection.response];
      if (!selected || this.closed || window.isDestroyed()) return;
      if (!this.destinations().some(display => display.id === selected.id)) {
        this.options.notice('That display is no longer available for the queue. Choose another display.');
        return;
      }
      const wasFullscreen = window.isFullScreen();
      if (wasFullscreen) {
        const leaving = waitForWindowed(window);
        this.fullscreen?.exit();
        if (!await leaving) {
          if (!window.isDestroyed()) this.options.notice('Could not exit Queue Display fullscreen. Use Escape and try again.');
          return;
        }
      }
      if (this.closed || window.isDestroyed()) return;
      const target = this.destinations().find(display => display.id === selected.id);
      if (!target) throw new Error('That display is no longer available for the queue.');
      window.setBounds(boundsFor(target));
      // A window manager can apply placement asynchronously or leave it to the user.
      if (screen.getDisplayMatching(window.getBounds()).id !== target.id)
        await new Promise<void>(resolve => setTimeout(resolve, 250));
      if (this.closed || window.isDestroyed()) return;
      this.rememberPlacement(window);
      if (this.displayId !== target.id) this.options.notice('Drag the Queue Display to the selected monitor to place it there.');
      else if (wasFullscreen && !this.sharesVisibleSinger(window)) this.fullscreen?.set(true);
    } finally {
      this.moving = false;
      if (!this.closed) this.options.changed();
    }
  }

  protectSingerOutput(): boolean {
    const window = this.window;
    if (!window || window.isDestroyed() || !this.sharesVisibleSinger(window)) return false;
    const leavingFullscreen = this.fullscreen?.exit();
    if (!leavingFullscreen && !this.options.singerOutput().fullscreen) return false;
    window.hide();
    return true;
  }

  displaysChanged(removedId?: number): void {
    if (removedId === this.displayId && this.window && !this.window.isDestroyed()) this.window.destroy();
    if (this.visible()) this.protectSingerOutput();
    if (!this.closed) this.options.changed();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.window && !this.window.isDestroyed()) this.window.destroy();
  }

  private rememberPlacement(window: BrowserWindow): void {
    if (window.isDestroyed() || !window.isVisible()) return;
    // The OS may move a window just before firing display-removed.
    if (this.displayId !== null && !screen.getAllDisplays().some(display => display.id === this.displayId)) return;
    const previous = this.displayId;
    const displayId = screen.getDisplayMatching(window.getBounds()).id;
    this.displayId = displayId;
    const fullscreen = window.isFullScreen();
    const signature = `${displayId}:${fullscreen}`;
    if (signature !== this.lastPlacement) {
      try { writeDisplayPlacement(this.options.placementPath(), { displayId, fullscreen }); this.lastPlacement = signature; }
      catch { this.options.notice('Could not save the Queue Display placement.'); }
    }
    if (previous !== displayId && !this.moving) this.options.changed();
  }
}
