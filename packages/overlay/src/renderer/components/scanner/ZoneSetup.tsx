import React, { useEffect, useState, useRef, useCallback } from 'react';
import Draggable, { DraggableData, DraggableEvent } from 'react-draggable';
import type { ScanZone } from '../../types';

const SLOTS: ScanZone['slot'][] = ['Q', 'W', 'E', 'R', 'F', 'D'];

const SLOT_COLORS: Record<string, string> = {
  Q: '#4FC3F7',
  W: '#81C784',
  E: '#FFB74D',
  R: '#E57373',
  F: '#BA68C8',
  D: '#FFD54F',
};

/** Default zone positions — approximating Albion's ability bar at 1920x1080 */
function getDefaultZones(): ScanZone[] {
  const baseY = 972;
  const startX = 810;
  const spacing = 56;
  const size = 48;

  return SLOTS.map((slot, i) => ({
    slot,
    x: startX + i * spacing,
    y: baseY,
    width: size,
    height: size,
  }));
}

interface ZoneSetupProps {
  onClose: () => void;
}

export const ZoneSetup: React.FC<ZoneSetupProps> = ({ onClose }) => {
  const [zones, setZones] = useState<ScanZone[]>([]);
  const [bgImage, setBgImage] = useState<string>('');
  const [loading, setLoading] = useState(true);

  // Load saved zones and take background screenshot
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [savedZones, screenshot] = await Promise.all([
        window.api.getScanZones(),
        window.api.captureScreenshot(),
      ]);

      if (cancelled) return;

      if (savedZones && savedZones.length > 0) {
        setZones(savedZones);
      } else {
        setZones(getDefaultZones());
      }

      if (screenshot) {
        setBgImage(screenshot);
      }
      setLoading(false);
    })();

    return () => { cancelled = true; };
  }, []);

  const handleSave = useCallback(async () => {
    await window.api.saveScanZones(zones);
    onClose();
  }, [zones, onClose]);

  const handleReset = useCallback(() => {
    setZones(getDefaultZones());
  }, []);

  const updateZone = useCallback((slot: string, updates: Partial<ScanZone>) => {
    setZones((prev) =>
      prev.map((z) => (z.slot === slot ? { ...z, ...updates } : z))
    );
  }, []);

  if (loading) {
    return (
      <div className="fixed inset-0 flex items-center justify-center bg-black/80 z-50">
        <div className="text-white text-lg">Loading...</div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50" style={{ pointerEvents: 'auto' }}>
      {/* Background: game screenshot for reference */}
      {bgImage && (
        <img
          src={bgImage}
          className="absolute inset-0 w-full h-full object-cover"
          style={{ opacity: 0.6 }}
          draggable={false}
          alt=""
        />
      )}

      {/* Dark overlay */}
      <div className="absolute inset-0 bg-black/40" />

      {/* Instruction bar */}
      <div
        className="absolute top-4 left-1/2 -translate-x-1/2 px-6 py-3 rounded-xl text-white text-sm font-medium z-10"
        style={{ background: 'rgba(0, 0, 0, 0.85)', backdropFilter: 'blur(10px)' }}
      >
        Drag each rectangle over its ability icon on the game screen. Resize with the corner handle.
      </div>

      {/* Zone rectangles */}
      {zones.map((zone) => (
        <ZoneRect
          key={zone.slot}
          zone={zone}
          onChange={(updates) => updateZone(zone.slot, updates)}
        />
      ))}

      {/* Control buttons */}
      <div
        className="absolute bottom-8 left-1/2 -translate-x-1/2 flex gap-3 z-10"
      >
        <button
          onClick={handleSave}
          className="px-6 py-2.5 rounded-lg text-white font-semibold text-sm transition-colors"
          style={{ background: '#4CAF50' }}
          onMouseEnter={(e) => (e.currentTarget.style.background = '#43A047')}
          onMouseLeave={(e) => (e.currentTarget.style.background = '#4CAF50')}
        >
          Save & Close
        </button>
        <button
          onClick={handleReset}
          className="px-6 py-2.5 rounded-lg text-white font-semibold text-sm transition-colors"
          style={{ background: '#FF9800' }}
          onMouseEnter={(e) => (e.currentTarget.style.background = '#F57C00')}
          onMouseLeave={(e) => (e.currentTarget.style.background = '#FF9800')}
        >
          Reset Defaults
        </button>
        <button
          onClick={onClose}
          className="px-6 py-2.5 rounded-lg text-white font-semibold text-sm transition-colors"
          style={{ background: '#757575' }}
          onMouseEnter={(e) => (e.currentTarget.style.background = '#616161')}
          onMouseLeave={(e) => (e.currentTarget.style.background = '#757575')}
        >
          Cancel
        </button>
      </div>
    </div>
  );
};

// ─── Individual Zone Rectangle ──────────────────────────────────────────

interface ZoneRectProps {
  zone: ScanZone;
  onChange: (updates: Partial<ScanZone>) => void;
}

const MIN_SIZE = 20;
const MAX_SIZE = 200;

const ZoneRect: React.FC<ZoneRectProps> = ({ zone, onChange }) => {
  const [isResizing, setIsResizing] = useState(false);
  const resizeStart = useRef<{ mouseX: number; mouseY: number; w: number; h: number } | null>(null);
  const color = SLOT_COLORS[zone.slot] || '#fff';

  const handleDrag = (_e: DraggableEvent, data: DraggableData) => {
    onChange({ x: data.x, y: data.y });
  };

  // Resize handler
  const handleResizeMouseDown = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    setIsResizing(true);
    resizeStart.current = { mouseX: e.clientX, mouseY: e.clientY, w: zone.width, h: zone.height };

    const handleMove = (ev: MouseEvent) => {
      if (!resizeStart.current) return;
      const dx = ev.clientX - resizeStart.current.mouseX;
      const dy = ev.clientY - resizeStart.current.mouseY;
      // Keep square aspect ratio (use max of dx, dy)
      const delta = Math.max(dx, dy);
      const newSize = Math.min(MAX_SIZE, Math.max(MIN_SIZE, resizeStart.current.w + delta));
      onChange({ width: newSize, height: newSize });
    };

    const handleUp = () => {
      setIsResizing(false);
      resizeStart.current = null;
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
  };

  return (
    <Draggable
      position={{ x: zone.x, y: zone.y }}
      onDrag={handleDrag}
      disabled={isResizing}
    >
      <div
        className="absolute cursor-move"
        style={{
          width: zone.width,
          height: zone.height,
          border: `2px solid ${color}`,
          background: `${color}20`,
          borderRadius: 4,
          userSelect: 'none',
        }}
      >
        {/* Slot label */}
        <div
          className="absolute inset-0 flex items-center justify-center font-bold text-lg"
          style={{ color, textShadow: '0 1px 3px rgba(0,0,0,0.8)' }}
        >
          {zone.slot}
        </div>

        {/* Size indicator */}
        <div
          className="absolute -top-5 left-0 text-xs"
          style={{ color: '#aaa', fontSize: 9 }}
        >
          {zone.width}x{zone.height}
        </div>

        {/* Resize handle (bottom-right corner) */}
        <div
          className="absolute cursor-se-resize"
          style={{
            right: -4,
            bottom: -4,
            width: 10,
            height: 10,
            background: color,
            borderRadius: 2,
          }}
          onMouseDown={handleResizeMouseDown}
        />
      </div>
    </Draggable>
  );
};
