import React, { useState, useEffect, useCallback } from 'react';
import type { PingType, PingEvent } from '../../types';
import { PING_CONFIG } from '../../types';
import { useHUDStore } from '../../store/hud-store';

// ─── Ping Wheel (radial menu) ───────────────────────────────────────────

/**
 * Radial ping wheel — appears on Alt+P in edit mode.
 * Player selects a ping type to broadcast to the team.
 */
export const PingWheel: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [hoveredPing, setHoveredPing] = useState<PingType | null>(null);
  const room = useHUDStore((s) => s.room);

  const pingTypes: PingType[] = ['danger', 'gather', 'retreat', 'ready', 'omw'];

  const handleSend = useCallback(
    (pingType: PingType) => {
      if (!room) return;
      window.api.sendPing(pingType);
      onClose();
    },
    [room, onClose],
  );

  // Close on Escape
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  // Close on click outside
  const handleBackdropClick = useCallback(
    (e: React.MouseEvent) => {
      if (e.target === e.currentTarget) onClose();
    },
    [onClose],
  );

  const radius = 80;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ background: 'rgba(0, 0, 0, 0.3)', pointerEvents: 'auto' }}
      onClick={handleBackdropClick}
    >
      <div className="relative" style={{ width: radius * 2 + 80, height: radius * 2 + 80 }}>
        {/* Center label */}
        <div className="absolute inset-0 flex items-center justify-center">
          <div
            className="px-3 py-1.5 rounded-full text-xs font-medium text-white"
            style={{ background: 'rgba(0, 0, 0, 0.6)', backdropFilter: 'blur(8px)' }}
          >
            {hoveredPing ? PING_CONFIG[hoveredPing].label : 'Team Ping'}
          </div>
        </div>

        {/* Ping buttons arranged in a circle */}
        {pingTypes.map((pt, i) => {
          const angle = (i / pingTypes.length) * Math.PI * 2 - Math.PI / 2;
          const x = Math.cos(angle) * radius;
          const y = Math.sin(angle) * radius;
          const config = PING_CONFIG[pt];

          return (
            <button
              key={pt}
              onMouseEnter={() => setHoveredPing(pt)}
              onMouseLeave={() => setHoveredPing(null)}
              onClick={() => handleSend(pt)}
              className="absolute flex items-center justify-center rounded-full
                         transition-all duration-150 hover:scale-110"
              style={{
                width: 52,
                height: 52,
                left: `calc(50% + ${x}px - 26px)`,
                top: `calc(50% + ${y}px - 26px)`,
                background:
                  hoveredPing === pt
                    ? `${config.color}40`
                    : 'rgba(0, 0, 0, 0.6)',
                border: `2px solid ${hoveredPing === pt ? config.color : 'rgba(255,255,255,0.15)'}`,
                backdropFilter: 'blur(8px)',
              }}
            >
              <span className="text-xl">{config.emoji}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

// ─── Ping Toast (incoming notification) ─────────────────────────────────

interface PingToastProps {
  ping: PingEvent;
  onDismiss: () => void;
}

export const PingToast: React.FC<PingToastProps> = ({ ping, onDismiss }) => {
  const config = PING_CONFIG[ping.pingType];

  // Auto-dismiss after 4 seconds
  useEffect(() => {
    const timer = setTimeout(onDismiss, 4000);
    return () => clearTimeout(timer);
  }, [onDismiss]);

  return (
    <div
      className="flex items-center gap-3 px-4 py-2.5 rounded-lg animate-slide-down"
      style={{
        background: 'rgba(0, 0, 0, 0.7)',
        backdropFilter: 'blur(12px)',
        border: `1px solid ${config.color}40`,
        minWidth: 200,
      }}
    >
      <span className="text-xl">{config.emoji}</span>
      <div className="flex-1 min-w-0">
        <div className="text-xs font-semibold" style={{ color: config.color }}>
          {config.label}
        </div>
        <div className="text-xs text-gray-400 truncate">{ping.senderName}</div>
      </div>
      <button
        onClick={onDismiss}
        className="text-gray-600 hover:text-gray-400 text-xs"
      >
        ✕
      </button>
    </div>
  );
};

// ─── Ping Container (manages incoming pings) ────────────────────────────

export const PingContainer: React.FC = () => {
  const [pings, setPings] = useState<Array<PingEvent & { id: string }>>([]);

  useEffect(() => {
    const cleanup = window.api.on('ping:received', (payload: unknown) => {
      const ping = payload as PingEvent;
      const id = `${ping.timestamp}-${ping.senderId}`;
      setPings((prev) => [...prev.slice(-4), { ...ping, id }]); // Keep max 5

      // Play sound
      playPingSound(ping.pingType);
    });

    return cleanup;
  }, []);

  const dismissPing = useCallback((id: string) => {
    setPings((prev) => prev.filter((p) => p.id !== id));
  }, []);

  if (pings.length === 0) return null;

  return (
    <div className="fixed top-14 right-2 flex flex-col gap-1.5 z-40 pointer-events-auto">
      {pings.map((ping) => (
        <PingToast key={ping.id} ping={ping} onDismiss={() => dismissPing(ping.id)} />
      ))}
    </div>
  );
};

// ─── Sound System ───────────────────────────────────────────────────────

const audioCtx = typeof window !== 'undefined' ? new (window.AudioContext || (window as any).webkitAudioContext)() : null;

/**
 * Generates a simple synthesized sound for ping notifications.
 * No external audio files needed — uses Web Audio API.
 */
function playPingSound(pingType: PingType): void {
  if (!audioCtx) return;

  const config = PING_CONFIG[pingType];

  // Resume audio context if suspended (browser autoplay policy)
  if (audioCtx.state === 'suspended') {
    audioCtx.resume();
  }

  const oscillator = audioCtx.createOscillator();
  const gainNode = audioCtx.createGain();

  oscillator.connect(gainNode);
  gainNode.connect(audioCtx.destination);

  const now = audioCtx.currentTime;

  switch (config.sound) {
    case 'alert': // Danger — urgent two-tone beep
      oscillator.type = 'square';
      oscillator.frequency.setValueAtTime(880, now);
      oscillator.frequency.setValueAtTime(660, now + 0.1);
      oscillator.frequency.setValueAtTime(880, now + 0.2);
      gainNode.gain.setValueAtTime(0.15, now);
      gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      oscillator.start(now);
      oscillator.stop(now + 0.4);
      break;

    case 'chime': // Retreat — descending tone
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(660, now);
      oscillator.frequency.exponentialRampToValueAtTime(330, now + 0.3);
      gainNode.gain.setValueAtTime(0.12, now);
      gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      oscillator.start(now);
      oscillator.stop(now + 0.4);
      break;

    case 'beep': // OMW — short beep
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(520, now);
      gainNode.gain.setValueAtTime(0.1, now);
      gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      oscillator.start(now);
      oscillator.stop(now + 0.2);
      break;

    case 'ping': // Gather/Ready — pleasant ding
    default:
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(880, now);
      gainNode.gain.setValueAtTime(0.12, now);
      gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      oscillator.start(now);
      oscillator.stop(now + 0.35);
      break;
  }
}

/**
 * Play a sound alert when a teammate's ability comes off cooldown.
 * Used by the cooldown tracking system.
 */
export function playCooldownReadyAlert(soundType: string): void {
  if (!audioCtx) return;

  if (audioCtx.state === 'suspended') {
    audioCtx.resume();
  }

  const oscillator = audioCtx.createOscillator();
  const gainNode = audioCtx.createGain();
  oscillator.connect(gainNode);
  gainNode.connect(audioCtx.destination);

  const now = audioCtx.currentTime;

  switch (soundType) {
    case 'ping':
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(1047, now); // C6
      gainNode.gain.setValueAtTime(0.08, now);
      gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
      oscillator.start(now);
      oscillator.stop(now + 0.3);
      break;

    case 'chime':
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(784, now);  // G5
      oscillator.frequency.setValueAtTime(1047, now + 0.1); // C6
      gainNode.gain.setValueAtTime(0.08, now);
      gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      oscillator.start(now);
      oscillator.stop(now + 0.4);
      break;

    case 'beep':
      oscillator.type = 'square';
      oscillator.frequency.setValueAtTime(660, now);
      gainNode.gain.setValueAtTime(0.06, now);
      gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      oscillator.start(now);
      oscillator.stop(now + 0.15);
      break;

    case 'none':
    default:
      break;
  }
}

export default PingWheel;
