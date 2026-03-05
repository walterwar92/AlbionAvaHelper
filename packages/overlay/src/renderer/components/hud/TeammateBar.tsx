import React from 'react';
import { CooldownRing } from './CooldownRing';
import { useHUDStore } from '../../store/hud-store';
import type { Player } from '../../types';

interface TeammateBarProps {
  player: Player;
  accentColor?: string;
  compact?: boolean;
}

const SLOT_ORDER = ['Q', 'W', 'E', 'R', 'F', 'D'] as const;

/**
 * Horizontal bar showing a teammate's name and ability cooldowns.
 */
export const TeammateBar: React.FC<TeammateBarProps> = ({
  player,
  accentColor = '#4FC3F7',
  compact = false,
}) => {
  const cooldowns = useHUDStore((s) => s.cooldowns);
  const iconSize = compact ? 32 : 48;

  return (
    <div
      className="flex items-center gap-2 px-3 py-1.5 rounded-lg"
      style={{
        background: 'rgba(0, 0, 0, 0.5)',
        backdropFilter: 'blur(8px)',
      }}
    >
      {/* Player name */}
      <div
        className="text-white font-semibold truncate"
        style={{
          fontSize: compact ? 11 : 13,
          minWidth: compact ? 60 : 80,
          maxWidth: compact ? 80 : 120,
          opacity: player.isOnline ? 1 : 0.4,
        }}
      >
        {player.name}
      </div>

      {/* Connection indicator */}
      <div
        className="rounded-full flex-shrink-0"
        style={{
          width: 6,
          height: 6,
          backgroundColor: player.isOnline ? '#4CAF50' : '#757575',
        }}
      />

      {/* Ability slots */}
      <div className="flex items-center gap-1">
        {SLOT_ORDER.map((slot) => {
          const abilitySlot = player.abilities.find((a) => a.slot === slot);
          const ability = abilitySlot?.ability;
          const cdKey = `${player.id}:${ability?.id}`;
          const cooldown = ability ? cooldowns[cdKey] || null : null;

          return (
            <div key={slot} className="relative">
              <CooldownRing
                cooldown={cooldown}
                iconUrl={ability?.iconUrl}
                size={iconSize}
                accentColor={accentColor}
                showNumber={!compact}
              />
              {/* Slot label */}
              <div
                className="absolute -bottom-1 left-1/2 -translate-x-1/2 text-white font-bold"
                style={{
                  fontSize: 9,
                  textShadow: '0 1px 2px rgba(0,0,0,0.8)',
                }}
              >
                {slot}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
