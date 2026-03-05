import Store from 'electron-store';

export interface ScanZoneConfig {
  slot: 'Q' | 'W' | 'E' | 'R' | 'F' | 'D';
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OverlaySettings {
  // Connection
  serverUrl: string;
  playerName: string;

  // Overlay appearance
  overlayOpacity: number;
  overlayScale: number;
  accentColor: string;
  theme: 'dark' | 'light' | 'transparent';

  // HUD positions (stored as {x, y} for each widget)
  widgetPositions: Record<string, { x: number; y: number }>;

  // Cooldown display
  showCooldownNumbers: boolean;
  showCooldownBars: boolean;
  cooldownBarStyle: 'circular' | 'linear';
  alertOnTeammateCooldownReady: boolean;
  alertSound: string;

  // Hotkeys (manual fallback)
  hotkeys: Record<string, string>; // abilitySlot -> key combo

  // Screen scanner
  scanZones: ScanZoneConfig[];
  scannerEnabled: boolean;
  scanIntervalMs: number;
  brightnessThreshold: number;
  scanDebounceCount: number;      // consecutive low-brightness ticks to confirm cooldown
  minCooldownMs: number;          // ignore cooldowns shorter than this (noise filter)
  scannerDebugLogs: boolean;      // verbose per-tick logs in console
  learnedCooldowns: Record<string, number>; // slot -> durationMs (persisted)

  // Advanced
  compactMode: boolean;
}

const defaults: OverlaySettings = {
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

  hotkeys: {
    Q: 'Q',
    W: 'W',
    E: 'E',
    R: 'R',
    D: 'D',
    F: 'F',
  },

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

export class SettingsManager {
  private store: Store<OverlaySettings>;

  constructor() {
    this.store = new Store<OverlaySettings>({
      name: 'albion-hud-settings',
      defaults,
    });

    // Migrate: reset serverUrl if it still points to old/placeholder URLs
    const savedUrl = this.store.get('serverUrl');
    const oldUrls = [
      'wss://api.albion-hud.com',
      'ws://api.albion-hud.com',
      'ws://localhost:3001/ws',
      'ws://localhost:3001',
    ];
    if (oldUrls.includes(savedUrl)) {
      this.store.set('serverUrl', defaults.serverUrl);
      console.log('[Settings] Migrated serverUrl →', defaults.serverUrl);
    }
  }

  getAll(): OverlaySettings {
    return this.store.store;
  }

  get<K extends keyof OverlaySettings>(key: K): OverlaySettings[K] {
    return this.store.get(key);
  }

  set<K extends keyof OverlaySettings>(key: K, value: OverlaySettings[K]): void {
    this.store.set(key, value);
  }

  reset(): void {
    this.store.clear();
  }
}
