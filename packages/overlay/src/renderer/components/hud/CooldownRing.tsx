import React, { useEffect, useRef } from 'react';
import type { CooldownState } from '../../types';

interface CooldownRingProps {
  cooldown: CooldownState | null;
  iconUrl?: string;
  size?: number;
  accentColor?: string;
  showNumber?: boolean;
}

/**
 * Circular cooldown indicator with icon and countdown number.
 * Uses canvas for smooth animation at 60fps.
 */
export const CooldownRing: React.FC<CooldownRingProps> = ({
  cooldown,
  iconUrl,
  size = 48,
  accentColor = '#4FC3F7',
  showNumber = true,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animFrameRef = useRef<number>(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.scale(dpr, dpr);

    const center = size / 2;
    const radius = center - 4;
    const lineWidth = 3;

    const draw = () => {
      ctx.clearRect(0, 0, size, size);

      // Background circle
      ctx.beginPath();
      ctx.arc(center, center, radius, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
      ctx.fill();

      if (cooldown && !cooldown.isReady) {
        const progress = cooldown.remainingMs / cooldown.durationMs;
        const angle = Math.PI * 2 * (1 - progress);

        // Cooldown sweep (dark overlay)
        ctx.beginPath();
        ctx.moveTo(center, center);
        ctx.arc(center, center, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
        ctx.closePath();
        ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.fill();

        // Progress ring
        ctx.beginPath();
        ctx.arc(center, center, radius, -Math.PI / 2, -Math.PI / 2 + angle);
        ctx.strokeStyle = accentColor;
        ctx.lineWidth = lineWidth;
        ctx.lineCap = 'round';
        ctx.stroke();

        // Countdown text
        if (showNumber) {
          const seconds = Math.ceil(cooldown.remainingMs / 1000);
          ctx.fillStyle = '#FFFFFF';
          ctx.font = `bold ${size * 0.35}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`${seconds}`, center, center);
        }
      } else {
        // Ready state — bright ring
        ctx.beginPath();
        ctx.arc(center, center, radius, 0, Math.PI * 2);
        ctx.strokeStyle = accentColor;
        ctx.lineWidth = lineWidth;
        ctx.globalAlpha = 0.8;
        ctx.stroke();
        ctx.globalAlpha = 1.0;
      }

      animFrameRef.current = requestAnimationFrame(draw);
    };

    draw();

    return () => {
      cancelAnimationFrame(animFrameRef.current);
    };
  }, [cooldown, size, accentColor, showNumber]);

  return (
    <div className="relative" style={{ width: size, height: size }}>
      {iconUrl && (
        <img
          src={iconUrl}
          alt=""
          className="absolute inset-0 rounded-full object-cover pointer-events-none"
          style={{
            width: size - 8,
            height: size - 8,
            top: 4,
            left: 4,
            opacity: cooldown && !cooldown.isReady ? 0.4 : 1.0,
          }}
        />
      )}
      <canvas
        ref={canvasRef}
        className="absolute inset-0 pointer-events-none"
        style={{ width: size, height: size }}
      />
    </div>
  );
};
