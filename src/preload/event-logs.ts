import { contextBridge, ipcRenderer } from 'electron';
import type { EventLogsBridge, EventLogView } from '../shared/event-logs';

const bridge: EventLogsBridge = {
  current: () => ipcRenderer.invoke('event-logs:current'),
  subscribe(callback) {
    const listener = (_event: unknown, value: EventLogView) => callback(value);
    ipcRenderer.on('event-logs:update', listener);
    return () => ipcRenderer.removeListener('event-logs:update', listener);
  },
};
contextBridge.exposeInMainWorld('tpvEventLogs', bridge);
