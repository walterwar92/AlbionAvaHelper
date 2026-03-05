// ─── Player & Team ─────────────────────────────────────────────────────

export interface Player {
  id: string;
  name: string;
  abilities: AbilitySlot[];
  isLocal: boolean;
  isOnline: boolean;
}

export interface AbilitySlot {
  slot: 'Q' | 'W' | 'E' | 'R' | 'F' | 'D';
  ability: Ability | null;
}

// ─── Abilities & Cooldowns ─────────────────────────────────────────────

export interface Ability {
  id: string;
  name: string;
  iconUrl: string;
  baseCooldownMs: number;
  category: AbilityCategory;
  description?: string;
}

export type AbilityCategory =
  | 'weapon_q'
  | 'weapon_w'
  | 'weapon_e'
  | 'helmet'
  | 'armor'
  | 'boots'
  | 'food'
  | 'potion';

export interface CooldownState {
  abilityId: string;
  startTimestamp: number;
  durationMs: number;
  remainingMs: number;
  isReady: boolean;
}

export interface CooldownEvent {
  playerId: string;
  playerName: string;
  abilityId: string;
  slot: string;
  cooldownMs: number;
  timestamp: number;
}

// ─── Room / Sync ───────────────────────────────────────────────────────

export interface Room {
  code: string;
  members: RoomMember[];
  createdAt: number;
}

export interface RoomMember {
  clientId: string;
  playerName: string;
  joinedAt: number;
  abilities: AbilitySlot[];
  cooldowns: Record<string, CooldownState>;
}

// ─── Ping System ──────────────────────────────────────────────────────

export type PingType = 'danger' | 'gather' | 'retreat' | 'ready' | 'omw';

export interface PingEvent {
  pingType: PingType;
  senderId: string;
  senderName: string;
  message?: string;
  timestamp: number;
}

export const PING_CONFIG: Record<PingType, { label: string; emoji: string; color: string; sound: string }> = {
  danger:  { label: 'Danger',   emoji: '⚠',  color: '#F44336', sound: 'alert' },
  gather:  { label: 'Gather',   emoji: '📍', color: '#4CAF50', sound: 'ping' },
  retreat: { label: 'Retreat',  emoji: '🔙', color: '#FF9800', sound: 'chime' },
  ready:   { label: 'Ready',    emoji: '✅', color: '#4FC3F7', sound: 'ping' },
  omw:     { label: 'On My Way', emoji: '🏃', color: '#AB47BC', sound: 'beep' },
};

// ─── Screen Scanner ───────────────────────────────────────────────────

export interface ScanZone {
  slot: 'Q' | 'W' | 'E' | 'R' | 'F' | 'D';
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ScannerStatus = 'idle' | 'scanning' | 'disabled';

// ─── Settings ──────────────────────────────────────────────────────────

export interface WidgetPosition {
  x: number;
  y: number;
}

export interface HotkeyMapping {
  slot: string;
  key: string;
}

// ─── Status ────────────────────────────────────────────────────────────

export type SyncStatus = 'connected' | 'disconnected' | 'error';

// ─── Electron API (exposed via preload) ────────────────────────────────

export interface ElectronAPI {
  getSettings: () => Promise<Record<string, unknown>>;
  setSetting: (key: string, value: unknown) => Promise<void>;
  setClickThrough: (enabled: boolean) => void;
  setOpacity: (opacity: number) => void;
  createRoom: () => Promise<string | null>;
  joinRoom: (code: string) => Promise<boolean>;
  leaveRoom: () => Promise<void>;
  sendPing: (pingType: PingType, message?: string) => void;
  // Screen scanner
  getScanZones: () => Promise<ScanZone[]>;
  saveScanZones: (zones: ScanZone[]) => Promise<void>;
  captureScreenshot: () => Promise<string>;
  setScannerEnabled: (enabled: boolean) => Promise<void>;
  getLearnedCooldowns: () => Promise<Record<string, number>>;
  resetLearnedCooldowns: () => Promise<void>;
  on: (channel: string, callback: (...args: unknown[]) => void) => () => void;
}

declare global {
  interface Window {
    api: ElectronAPI;
  }
}
