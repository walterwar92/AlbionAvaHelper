import { create } from 'zustand';
import type { Player, CooldownState, CooldownEvent, Room, SyncStatus } from '../types';

interface HUDState {
  // Local player
  localPlayer: Player | null;
  setLocalPlayer: (player: Player) => void;

  // Team members
  teammates: Player[];
  addTeammate: (player: Player) => void;
  removeTeammate: (playerId: string) => void;
  clearTeammates: () => void;

  // Cooldowns (keyed by `${playerId}:${abilityId}`)
  cooldowns: Record<string, CooldownState>;
  updateCooldown: (event: CooldownEvent) => void;
  tickCooldowns: () => void;

  // Room
  room: Room | null;
  setRoom: (room: Room | null) => void;

  // Connection status
  syncStatus: SyncStatus;
  setSyncStatus: (status: SyncStatus) => void;

  // UI state
  isEditMode: boolean;
  setEditMode: (enabled: boolean) => void;
  compactMode: boolean;
  setCompactMode: (enabled: boolean) => void;

  // Scanner
  isZoneSetupMode: boolean;
  setZoneSetupMode: (enabled: boolean) => void;
}

export const useHUDStore = create<HUDState>((set, get) => ({
  // Local player
  localPlayer: null,
  setLocalPlayer: (player) => set({ localPlayer: player }),

  // Teammates
  teammates: [],
  addTeammate: (player) =>
    set((state) => ({
      teammates: state.teammates.some((t) => t.id === player.id)
        ? state.teammates.map((t) => (t.id === player.id ? player : t))
        : [...state.teammates, player],
    })),
  removeTeammate: (playerId) =>
    set((state) => ({
      teammates: state.teammates.filter((t) => t.id !== playerId),
    })),
  clearTeammates: () => set({ teammates: [] }),

  // Cooldowns
  cooldowns: {},
  updateCooldown: (event) =>
    set((state) => {
      const key = `${event.playerId}:${event.abilityId}`;
      return {
        cooldowns: {
          ...state.cooldowns,
          [key]: {
            abilityId: event.abilityId,
            startTimestamp: event.timestamp,
            durationMs: event.cooldownMs,
            remainingMs: event.cooldownMs,
            isReady: false,
          },
        },
      };
    }),
  tickCooldowns: () =>
    set((state) => {
      const now = Date.now();
      const updated: Record<string, CooldownState> = {};

      for (const [key, cd] of Object.entries(state.cooldowns)) {
        const elapsed = now - cd.startTimestamp;
        const remaining = Math.max(0, cd.durationMs - elapsed);

        if (remaining > 0) {
          updated[key] = {
            ...cd,
            remainingMs: remaining,
            isReady: false,
          };
        } else {
          updated[key] = {
            ...cd,
            remainingMs: 0,
            isReady: true,
          };
        }
      }

      return { cooldowns: updated };
    }),

  // Room
  room: null,
  setRoom: (room) => set({ room }),

  // Status
  syncStatus: 'disconnected',
  setSyncStatus: (status) => set({ syncStatus: status }),

  // UI
  isEditMode: false,
  setEditMode: (enabled) => set({ isEditMode: enabled }),
  compactMode: false,
  setCompactMode: (enabled) => set({ compactMode: enabled }),

  // Scanner
  isZoneSetupMode: false,
  setZoneSetupMode: (enabled) => set({ isZoneSetupMode: enabled }),
}));
