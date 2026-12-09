import { app, BrowserWindow, nativeTheme, screen, shell, type NativeImage } from 'electron';
import { join } from 'node:path';
import type { Settings } from '../domain/settings';
import { BOOTH_PRODUCT_NAME } from './application-menu';

const SITE = 'https://thepropervolume.com/';
const QUIT = 'about:blank#quit-karabooth-startup';
const STALL_MS = 15_000;
const MINIMUM_VISIBLE_MS = 3_500;

/** A lightweight local window while the host loads its show. It receives no host preload or IPC. */
export class StartupSplash {
  private readonly window: BrowserWindow;
  private readonly deadline: ReturnType<typeof setTimeout>;
  private handoffTimer?: ReturnType<typeof setTimeout>;
  private shownAt?: number;
  private ready?: { host: BrowserWindow; onShown: () => void };
  private webOpened = false;
  private dismissing = false;

  constructor(uiRoot: string, appearance: Settings['appearance'], icon: NativeImage | string | undefined) {
    const { workArea } = screen.getPrimaryDisplay();
    const width = Math.max(1, Math.min(620, workArea.width - 32));
    const height = Math.max(1, Math.min(360, workArea.height - 32));
    const night = appearance === 'night' || (appearance === 'system' && nativeTheme.shouldUseDarkColors);
    const window = new BrowserWindow({
      x: workArea.x + Math.round((workArea.width - width) / 2),
      y: workArea.y + Math.round((workArea.height - height) / 2),
      width, height, title: BOOTH_PRODUCT_NAME, icon, backgroundColor: night ? '#090E18' : '#FDFEF8',
      show: false, frame: false, resizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true,
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true },
    });
    this.window = window;
    window.removeMenu();
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (url === SITE) {
        this.webOpened = true;
        void shell.openExternal(SITE).catch(() => { this.webOpened = false; });
      }
      if (url === QUIT) app.quit();
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('will-attach-webview', event => event.preventDefault());
    window.on('closed', () => {
      if (!this.dismissing) app.quit();
    });
    const unavailable = () => { if (this.ready) this.finishHandoff(); else this.dismiss(); };
    window.webContents.once('render-process-gone', unavailable);
    const loaded = window.loadFile(join(uiRoot, 'splash/index.html'), { query: { theme: night ? 'night' : 'day' } });
    void loaded.then(() => {
      if (window.isDestroyed()) return;
      window.show();
      this.shownAt = performance.now();
      if (this.ready) this.scheduleHandoff();
    }).catch(unavailable);
    this.deadline = setTimeout(() => {
      void loaded.then(() => {
        if (!window.isDestroyed() && !this.ready) return window.webContents.executeJavaScript("document.documentElement.dataset.startupState = 'waiting'");
      }).catch(() => {});
    }, STALL_MS);
    this.deadline.unref();
  }

  showHost(host: BrowserWindow, onShown: () => void): void {
    if (this.ready) return;
    this.ready = { host, onShown };
    clearTimeout(this.deadline);
    this.scheduleHandoff();
  }

  private scheduleHandoff(): void {
    clearTimeout(this.handoffTimer);
    if (this.window.isDestroyed()) { this.finishHandoff(); return; }
    const shownAt = this.shownAt;
    if (shownAt === undefined) {
      // If the splash itself stalls, don't hold an already usable workspace.
      this.handoffTimer = setTimeout(() => this.finishHandoff(), MINIMUM_VISIBLE_MS);
      return;
    }
    void this.window.webContents.executeJavaScript("document.documentElement.dataset.startupState = 'ready'").catch(() => {});
    this.handoffTimer = setTimeout(() => this.waitForPointer(), Math.max(0, MINIMUM_VISIBLE_MS - (performance.now() - shownAt)));
  }

  private waitForPointer(): void {
    if (!this.ready) return;
    if (this.webOpened || this.window.isDestroyed()) { this.finishHandoff(); return; }
    // Query the local window rather than global coordinates, which Wayland may not expose.
    // Keep a fallback in case the renderer stops responding during the handoff.
    this.handoffTimer = setTimeout(() => this.finishHandoff(), 1_000);
    void this.window.webContents.executeJavaScript("document.documentElement.matches(':hover')").then(hovered => {
      if (!this.ready) return;
      clearTimeout(this.handoffTimer);
      if (hovered === true) this.handoffTimer = setTimeout(() => this.waitForPointer(), 100);
      else this.finishHandoff();
    }).catch(() => this.finishHandoff());
  }

  private finishHandoff(): void {
    const ready = this.ready;
    if (!ready) return;
    const { host, onShown } = ready;
    // A website click or task switch should not pull focus back from another application.
    if (!host.isDestroyed()) {
      if (this.webOpened || (!this.window.isDestroyed() && this.window.isVisible() && !this.window.isFocused())) host.showInactive();
      else host.show();
    }
    this.dismiss();
    onShown();
  }

  focus(): void {
    if (!this.window.isDestroyed() && this.window.isVisible()) this.window.focus();
  }

  dismiss(): void {
    clearTimeout(this.deadline);
    clearTimeout(this.handoffTimer);
    this.ready = undefined;
    this.dismissing = true;
    if (!this.window.isDestroyed()) this.window.destroy();
  }
}
