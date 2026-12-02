import { contextBridge, ipcRenderer } from 'electron';
import type { QueuePageDirection, SingerQueueDisplayState } from '../shared/singer-queue-display';

contextBridge.exposeInMainWorld('tpvQueueDisplay', {
  ready: () => ipcRenderer.send('queue-display:ready'),
  subscribe: (callback: (view: SingerQueueDisplayState) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, view: SingerQueueDisplayState) => callback(view);
    ipcRenderer.on('queue-display:state', listener);
    return () => ipcRenderer.removeListener('queue-display:state', listener);
  },
  onPage: (callback: (direction: QueuePageDirection) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, direction: QueuePageDirection) => callback(direction);
    ipcRenderer.on('queue-display:page', listener);
    return () => ipcRenderer.removeListener('queue-display:page', listener);
  },
});
