import React, { useEffect, useState, useCallback } from 'react';
import Draggable from 'react-draggable';
import { TeammateBar } from '../hud/TeammateBar';
import { RoomPanel } from '../room/RoomPanel';
import { PingWheel, PingContainer } from '../ping/PingWheel';
import { ZoneSetup } from '../scanner/ZoneSetup';
import { useHUDStore } from '../../store/hud-store';

// Slot colors for dev display
const SLOT_COLORS: Record<string, string> = {
  Q: '#4FC3F7',
  W: '#81C784',
  E: '#FFB74D',
  R: '#E57373',
  D: '#BA68C8',
  F: '#FFD54F',
};

/**
 * Main overlay container. Renders the team HUD panel + dev cooldown display.
 */
export const OverlayContainer: React.FC = () => {
  const teammates = useHUDStore((s) => s.teammates);
  const localPlayer = useHUDStore((s) => s.localPlayer);
  const isEditMode = useHUDStore((s) => s.isEditMode);
  const compactMode = useHUDStore((s) => s.compactMode);
  const tickCooldowns = useHUDStore((s) => s.tickCooldowns);
  const syncStatus = useHUDStore((s) => s.syncStatus);
  const isZoneSetupMode = useHUDStore((s) => s.isZoneSetupMode);
  const setZoneSetupMode = useHUDStore((s) => s.setZoneSetupMode);
  const [showPingWheel, setShowPingWheel] = useState(false);

  // Dev: live cooldown readings from scanner
  const [scannerReadings, setScannerReadings] = useState<Record<string, { seconds: number; time: number }>>({});

  // Alt+P to toggle ping wheel
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setShowPingWheel((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  const closePingWheel = useCallback(() => setShowPingWheel(false), []);

  // Tick cooldowns at ~60fps
  useEffect(() => {
    const interval = setInterval(() => {
      tickCooldowns();
    }, 16);
    return () => clearInterval(interval);
  }, [tickCooldowns]);

  // Listen to IPC events from main process
  useEffect(() => {
    const cleanups: Array<() => void> = [];

    cleanups.push(
      window.api.on('cooldown:local-update', (event: unknown) => {
        const ev = event as { slot?: string; cooldownMs?: number; abilityId?: string };

        // Update HUD store
        useHUDStore.getState().updateCooldown(ev as any);

        // Dev display: show live scanner readings
        if (ev.slot) {
          const seconds = Math.ceil((ev.cooldownMs ?? 0) / 1000);
          setScannerReadings((prev) => ({
            ...prev,
            [ev.slot!]: { seconds, time: Date.now() },
          }));
        }
      })
    );

    cleanups.push(
      window.api.on('cooldown:teammate-update', (event: unknown) => {
        useHUDStore.getState().updateCooldown(event as any);
      })
    );

    cleanups.push(
      window.api.on('sync:status', (status: unknown) => {
        useHUDStore.getState().setSyncStatus(status as any);
      })
    );

    cleanups.push(
      window.api.on('overlay:click-through-changed', (isClickThrough: unknown) => {
        useHUDStore.getState().setEditMode(!(isClickThrough as boolean));
      })
    );

    cleanups.push(
      window.api.on('scanner:toggle-setup', () => {
        useHUDStore.getState().setZoneSetupMode(
          !useHUDStore.getState().isZoneSetupMode
        );
      })
    );

    return () => cleanups.forEach((fn) => fn());
  }, []);

  // Fade out old readings after 3s
  useEffect(() => {
    const interval = setInterval(() => {
      setScannerReadings((prev) => {
        const now = Date.now();
        const next: typeof prev = {};
        for (const [slot, r] of Object.entries(prev)) {
          if (now - r.time < 5000) {
            next[slot] = r;
          }
        }
        return next;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  const allPlayers = localPlayer ? [localPlayer, ...teammates] : teammates;
  const hasReadings = Object.keys(scannerReadings).length > 0;

  return (
    <div className="fixed inset-0 pointer-events-none">
      {/* Edit mode indicator */}
      {isEditMode && (
        <div
          className="fixed top-2 left-1/2 -translate-x-1/2 px-4 py-1 rounded-full text-white text-sm font-medium pointer-events-none"
          style={{ background: 'rgba(255, 152, 0, 0.8)' }}
        >
          ✎ Режим редактирования — Перетаскивайте виджеты | Alt+L для блокировки
        </div>
      )}

      {/* Status indicators + Room widget */}
      <div className="fixed top-2 right-2 flex items-center gap-2">
        <RoomPanel variant="overlay" />
        <StatusDot label="Sync" status={syncStatus} />
        <StatusDot label="Scanner" status={isZoneSetupMode ? 'setup' : 'connected'} />
      </div>

      {/* Team HUD panel */}
      <Draggable disabled={!isEditMode} bounds="parent">
        <div
          className="absolute flex flex-col gap-1"
          style={{
            top: 100,
            left: 20,
            pointerEvents: isEditMode ? 'auto' : 'none',
          }}
        >
          <div
            className="px-3 py-1 rounded-t-lg text-white text-xs font-semibold uppercase tracking-wider"
            style={{ background: 'rgba(0, 0, 0, 0.4)' }}
          >
            Team Cooldowns
          </div>

          {allPlayers.length > 0 ? (
            allPlayers.map((player) => (
              <TeammateBar
                key={player.id}
                player={player}
                compact={compactMode}
              />
            ))
          ) : (
            <div
              className="px-3 py-2 rounded-b-lg text-gray-400 text-sm"
              style={{ background: 'rgba(0, 0, 0, 0.4)' }}
            >
              Нет подключённых тиммейтов
            </div>
          )}
        </div>
      </Draggable>

      {/* ── Dev: Scanner live readings ── */}
      <div
        className="fixed flex flex-col gap-0.5"
        style={{ bottom: 60, left: 20, pointerEvents: 'none' }}
      >
        <div
          className="px-2 py-0.5 rounded-t text-white text-[10px] font-bold uppercase tracking-wider"
          style={{ background: 'rgba(0, 0, 0, 0.6)' }}
        >
          Scanner OCR {hasReadings ? '🟢' : '⚪'}
        </div>
        <div
          className="flex gap-1 px-2 py-1 rounded-b"
          style={{ background: 'rgba(0, 0, 0, 0.5)' }}
        >
          {['Q', 'W', 'E', 'R', 'D', 'F'].map((slot) => {
            const reading = scannerReadings[slot];
            const isActive = reading && reading.seconds > 0;
            return (
              <div
                key={slot}
                className="flex flex-col items-center"
                style={{ minWidth: 28 }}
              >
                <span
                  className="text-[10px] font-bold"
                  style={{ color: SLOT_COLORS[slot] || '#fff' }}
                >
                  {slot}
                </span>
                <span
                  className="text-xs font-mono"
                  style={{
                    color: isActive ? '#fff' : 'rgba(255,255,255,0.25)',
                  }}
                >
                  {isActive ? `${reading.seconds}` : '--'}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Ping notifications */}
      <PingContainer />

      {/* Ping wheel (Alt+P) */}
      {showPingWheel && <PingWheel onClose={closePingWheel} />}

      {/* Zone setup mode (Alt+Z) */}
      {isZoneSetupMode && (
        <ZoneSetup
          onClose={() => {
            setZoneSetupMode(false);
            window.api.setClickThrough(true);
          }}
        />
      )}
    </div>
  );
};

// ─── Helper Components ─────────────────────────────────────────────────

const StatusDot: React.FC<{ label: string; status: string }> = ({ label, status }) => {
  const color =
    status === 'connected' ? '#4CAF50'
    : status === 'error' ? '#F44336'
    : status === 'setup' ? '#FF9800'
    : '#757575';

  return (
    <div
      className="flex items-center gap-1 px-2 py-0.5 rounded-full text-white"
      style={{ background: 'rgba(0, 0, 0, 0.5)', fontSize: 10 }}
    >
      <div className="rounded-full" style={{ width: 6, height: 6, backgroundColor: color }} />
      {label}
    </div>
  );
};
