import { app, BrowserWindow, nativeTheme, screen, shell, type NativeImage } from 'electron';
import { join } from 'node:path';
import type { Settings } from '../domain/settings';
import { BOOTH_PRODUCT_NAME } from './application-menu';

const SITE = 'https://thepropervolume.com/';
const QUIT = 'about:blank#quit-karabooth-startup';
const VISIBLE_MS = 5_000;
const FADE_MS = 260;

/** A lightweight local window while the host loads its show. It receives no host preload or IPC. */
export class StartupSplash {
  private readonly window: BrowserWindow;
  private deadline?: ReturnType<typeof setTimeout>;
  private fadeTimer?: ReturnType<typeof setTimeout>;
  private fading = false;
  private elapsed = false;
  private handoffInactive = false;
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
    const unavailable = () => this.finishHandoff();
    window.webContents.once('render-process-gone', unavailable);
    this.deadline = setTimeout(unavailable, VISIBLE_MS);
    void window.loadFile(join(uiRoot, 'splash/index.html'), { query: { theme: night ? 'night' : 'day' } }).then(() => {
      if (this.elapsed || window.isDestroyed()) return;
      clearTimeout(this.deadline);
      window.show();
      this.deadline = setTimeout(() => this.startFade(), VISIBLE_MS);
      if (this.ready) this.showReadyStatus();
    }).catch(unavailable);
  }

  showHost(host: BrowserWindow, onShown: () => void): void {
    if (this.ready) return;
    this.ready = { host, onShown };
    if (this.elapsed || this.window.isDestroyed()) this.finishHandoff();
    else if (!this.fading) this.showReadyStatus();
  }

  private showReadyStatus(): void {
    void this.window.webContents.executeJavaScript("document.documentElement.dataset.startupState = 'ready'").catch(() => {});
  }

  private startFade(): void {
    if (this.window.isDestroyed()) return;
    this.fading = true;
    this.handoffInactive = this.webOpened || !this.window.isFocused();
    this.fadeTimer = setTimeout(() => this.finishHandoff(), FADE_MS);
    void this.window.webContents.executeJavaScript("document.documentElement.dataset.fading = 'true'").catch(() => {});
  }

  private finishHandoff(): void {
    const ready = this.ready;
    const inactive = this.handoffInactive || this.webOpened ||
      (!this.window.isDestroyed() && this.window.isVisible() && !this.window.isFocused());
    if (!ready) {
      this.elapsed = true;
      this.handoffInactive = inactive;
      clearTimeout(this.deadline);
      clearTimeout(this.fadeTimer);
      // Retain the hidden window until startup creates the host. Closing the
      // last window can terminate Electron during a slow workspace load.
      if (!this.window.isDestroyed()) this.window.hide();
      return;
    }
    this.dismiss();
    const { host, onShown } = ready;
    if (!host.isDestroyed()) {
      if (inactive) host.showInactive();
      else host.show();
    }
    onShown();
  }

  focus(): void {
    if (!this.window.isDestroyed() && this.window.isVisible()) this.window.focus();
  }

  dismiss(): void {
    clearTimeout(this.deadline);
    clearTimeout(this.fadeTimer);
    this.ready = undefined;
    this.dismissing = true;
    if (!this.window.isDestroyed()) this.window.destroy();
  }
}
