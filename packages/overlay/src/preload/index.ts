import { contextBridge, ipcRenderer } from 'electron';

/**
 * Exposes a safe API to the renderer process via contextBridge.
 */
contextBridge.exposeInMainWorld('api', {
  // Settings
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSetting: (key: string, value: unknown) => ipcRenderer.invoke('settings:set', key, value),

  // Overlay control
  setClickThrough: (enabled: boolean) => ipcRenderer.send('overlay:set-click-through', enabled),
  setOpacity: (opacity: number) => ipcRenderer.send('overlay:set-opacity', opacity),

  // Room / sync
  createRoom: () => ipcRenderer.invoke('sync:create-room'),
  joinRoom: (code: string) => ipcRenderer.invoke('sync:join-room', code),
  leaveRoom: () => ipcRenderer.invoke('sync:leave-room'),

  // Ping system
  sendPing: (pingType: string, message?: string) =>
    ipcRenderer.send('ping:send', pingType, message),

  // Screen scanner
  getScanZones: () => ipcRenderer.invoke('scanner:get-zones'),
  saveScanZones: (zones: unknown[]) => ipcRenderer.invoke('scanner:save-zones', zones),
  captureScreenshot: () => ipcRenderer.invoke('scanner:capture-screenshot'),
  setScannerEnabled: (enabled: boolean) => ipcRenderer.invoke('scanner:set-enabled', enabled),
  getLearnedCooldowns: () => ipcRenderer.invoke('scanner:get-learned-cooldowns'),
  resetLearnedCooldowns: () => ipcRenderer.invoke('scanner:reset-learned-cooldowns'),

  // Event listeners
  on: (channel: string, callback: (...args: unknown[]) => void) => {
    const validChannels = [
      'cooldown:local-update',
      'cooldown:teammate-update',
      'sync:status',
      'sync:room-created',
      'sync:room-joined',
      'sync:member-joined',
      'sync:member-left',
      'sync:error',
      'overlay:click-through-changed',
      'ping:received',
      'scanner:toggle-setup',
      'scanner:scan-active',
      'scanner:learned-updated',
    ];

    if (validChannels.includes(channel)) {
      const listener = (_event: Electron.IpcRendererEvent, ...args: unknown[]) => callback(...args);
      ipcRenderer.on(channel, listener);
      return () => ipcRenderer.removeListener(channel, listener);
    }
    return () => {};
  },
});
