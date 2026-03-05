import { useState, useEffect, useCallback, useRef } from 'react';

/**
 * Settings shape mirrors OverlaySettings from main/settings-manager.ts
 */
export interface OverlaySettings {
  serverUrl: string;
  playerName: string;
  overlayOpacity: number;
  overlayScale: number;
  accentColor: string;
  theme: 'dark' | 'light' | 'transparent';
  widgetPositions: Record<string, { x: number; y: number }>;
  showCooldownNumbers: boolean;
  showCooldownBars: boolean;
  cooldownBarStyle: 'circular' | 'linear';
  alertOnTeammateCooldownReady: boolean;
  alertSound: string;
  hotkeys: Record<string, string>;
  // Screen scanner
  scanZones: unknown[];
  scannerEnabled: boolean;
  scanIntervalMs: number;
  brightnessThreshold: number;
  scanDebounceCount: number;
  minCooldownMs: number;
  scannerDebugLogs: boolean;
  learnedCooldowns: Record<string, number>;
  compactMode: boolean;
}

const DEFAULTS: OverlaySettings = {
  serverUrl: 'ws://185.103.102.157:3001/ws',
  playerName: '',
  overlayOpacity: 0.85,
  overlayScale: 1.0,
  accentColor: '#4FC3F7',
  theme: 'dark',
  widgetPositions: {},
  showCooldownNumbers: true,
  showCooldownBars: true,
  cooldownBarStyle: 'circular',
  alertOnTeammateCooldownReady: false,
  alertSound: 'ping',
  hotkeys: { Q: 'Q', W: 'W', E: 'E', R: 'R', D: 'D', F: 'F' },
  scanZones: [],
  scannerEnabled: true,
  scanIntervalMs: 300,
  brightnessThreshold: 80,
  scanDebounceCount: 2,
  minCooldownMs: 1500,
  scannerDebugLogs: false,
  learnedCooldowns: {},
  compactMode: false,
};

export function useSettings() {
  const [settings, setSettings] = useState<OverlaySettings>(DEFAULTS);
  const [isLoading, setIsLoading] = useState(true);
  const debounceTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  // Load all settings on mount
  useEffect(() => {
    window.api
      .getSettings()
      .then((raw) => {
        setSettings({ ...DEFAULTS, ...(raw as Partial<OverlaySettings>) });
      })
      .catch(() => {})
      .finally(() => setIsLoading(false));
  }, []);

  /**
   * Update a single setting. Optimistic local update + debounced IPC persist.
   */
  const updateSetting = useCallback(
    <K extends keyof OverlaySettings>(key: K, value: OverlaySettings[K]) => {
      setSettings((prev) => ({ ...prev, [key]: value }));

      // Debounce IPC calls for rapid changes (sliders, color pickers)
      if (debounceTimers.current[key]) {
        clearTimeout(debounceTimers.current[key]);
      }
      debounceTimers.current[key] = setTimeout(() => {
        window.api.setSetting(key, value);
      }, 150);
    },
    [],
  );

  /**
   * Update a nested hotkey. Merges into hotkeys record.
   */
  const updateHotkey = useCallback(
    (slot: string, combo: string) => {
      const next = { ...settings.hotkeys, [slot]: combo };
      updateSetting('hotkeys', next);
    },
    [settings.hotkeys, updateSetting],
  );

  /**
   * Reset all settings to defaults.
   */
  const resetAll = useCallback(() => {
    setSettings(DEFAULTS);
    // Persist each default
    Object.entries(DEFAULTS).forEach(([key, value]) => {
      window.api.setSetting(key, value);
    });
  }, []);

  return { settings, isLoading, updateSetting, updateHotkey, resetAll };
}
