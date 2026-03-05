import React, { useState, useEffect, useRef, useCallback } from 'react';

// ─── Section wrapper ────────────────────────────────────────────────────

interface SectionProps {
  icon: string;
  title: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}

export const SettingsSection: React.FC<SectionProps> = ({
  icon,
  title,
  children,
  defaultOpen = true,
}) => {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="mb-3">
      <button
        onClick={() => setOpen(!open)}
        className="w-full flex items-center gap-2 px-4 py-3 rounded-lg
                   bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.06]
                   transition-colors duration-150 text-left"
      >
        <span className="text-base opacity-70">{icon}</span>
        <span className="text-sm font-semibold tracking-wide text-gray-200 uppercase flex-1">
          {title}
        </span>
        <svg
          className={`w-4 h-4 text-gray-500 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      {open && (
        <div className="mt-1 ml-1 pl-4 border-l border-white/[0.06] space-y-4 py-3">
          {children}
        </div>
      )}
    </div>
  );
};

// ─── Row layout for a setting ───────────────────────────────────────────

interface RowProps {
  label: string;
  hint?: string;
  children: React.ReactNode;
}

export const SettingRow: React.FC<RowProps> = ({ label, hint, children }) => (
  <div className="flex items-center justify-between gap-4">
    <div className="flex-1 min-w-0">
      <div className="text-sm text-gray-300">{label}</div>
      {hint && <div className="text-xs text-gray-600 mt-0.5">{hint}</div>}
    </div>
    <div className="flex-shrink-0">{children}</div>
  </div>
);

// ─── Toggle switch ──────────────────────────────────────────────────────

interface ToggleProps {
  value: boolean;
  onChange: (v: boolean) => void;
  accentColor?: string;
}

export const Toggle: React.FC<ToggleProps> = ({ value, onChange, accentColor = '#4FC3F7' }) => (
  <button
    onClick={() => onChange(!value)}
    style={{
      position: 'relative',
      display: 'inline-block',
      width: 40,
      height: 22,
      borderRadius: 11,
      border: 'none',
      padding: 0,
      cursor: 'pointer',
      backgroundColor: value ? accentColor : '#374151',
      transition: 'background-color 0.2s',
      overflow: 'hidden',
      flexShrink: 0,
    }}
  >
    <span
      style={{
        position: 'absolute',
        top: 3,
        left: value ? 21 : 3,
        width: 16,
        height: 16,
        borderRadius: '50%',
        backgroundColor: '#fff',
        boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
        transition: 'left 0.2s ease',
        display: 'block',
      }}
    />
  </button>
);

// ─── Slider ─────────────────────────────────────────────────────────────

interface SliderProps {
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step: number;
  displayValue?: string;
  accentColor?: string;
}

export const Slider: React.FC<SliderProps> = ({
  value,
  onChange,
  min,
  max,
  step,
  displayValue,
  accentColor = '#4FC3F7',
}) => {
  const pct = ((value - min) / (max - min)) * 100;

  return (
    <div className="flex items-center gap-3 w-48">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="flex-1 h-1.5 rounded-full appearance-none cursor-pointer"
        style={{
          background: `linear-gradient(to right, ${accentColor} ${pct}%, rgba(255,255,255,0.1) ${pct}%)`,
        }}
      />
      <span className="text-xs text-gray-400 font-mono w-10 text-right">
        {displayValue ?? value}
      </span>
    </div>
  );
};

// ─── Select dropdown ────────────────────────────────────────────────────

interface SelectProps {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}

export const Select: React.FC<SelectProps> = ({ value, onChange, options }) => (
  <select
    value={value}
    onChange={(e) => onChange(e.target.value)}
    className="bg-white/[0.05] border border-white/[0.1] rounded-md px-3 py-1.5
               text-sm text-gray-300 outline-none focus:border-cyan-500/50
               cursor-pointer appearance-none pr-8"
    style={{
      backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20' fill='%236B7280'%3E%3Cpath fill-rule='evenodd' d='M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z'/%3E%3C/svg%3E")`,
      backgroundRepeat: 'no-repeat',
      backgroundPosition: 'right 8px center',
      backgroundSize: '16px',
    }}
  >
    {options.map((o) => (
      <option key={o.value} value={o.value} className="bg-gray-800">
        {o.label}
      </option>
    ))}
  </select>
);

// ─── Text input ─────────────────────────────────────────────────────────

interface TextInputProps {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
}

export const TextInput: React.FC<TextInputProps> = ({ value, onChange, placeholder, className }) => (
  <input
    type="text"
    value={value}
    onChange={(e) => onChange(e.target.value)}
    placeholder={placeholder}
    className={`bg-white/[0.05] border border-white/[0.1] rounded-md px-3 py-1.5
               text-sm text-gray-300 outline-none focus:border-cyan-500/50
               placeholder-gray-600 w-48 ${className ?? ''}`}
  />
);

// ─── Color picker ───────────────────────────────────────────────────────

interface ColorPickerProps {
  value: string;
  onChange: (v: string) => void;
  presets?: string[];
}

const DEFAULT_PRESETS = [
  '#4FC3F7', // cyan (default)
  '#81C784', // green
  '#FFB74D', // orange
  '#E57373', // red
  '#BA68C8', // purple
  '#FFD54F', // yellow
  '#4DB6AC', // teal
  '#F06292', // pink
  '#90A4AE', // grey-blue
  '#FFFFFF', // white
];

export const ColorPicker: React.FC<ColorPickerProps> = ({
  value,
  onChange,
  presets = DEFAULT_PRESETS,
}) => {
  const [showCustom, setShowCustom] = useState(false);

  return (
    <div className="flex items-center gap-2">
      <div className="flex gap-1.5">
        {presets.map((color) => (
          <button
            key={color}
            onClick={() => onChange(color)}
            className={`w-5 h-5 rounded-full border-2 transition-all duration-150 ${
              value === color ? 'border-white scale-110' : 'border-transparent hover:border-white/30'
            }`}
            style={{ backgroundColor: color }}
          />
        ))}
      </div>
      <div className="relative">
        <button
          onClick={() => setShowCustom(!showCustom)}
          className="w-5 h-5 rounded-full border border-dashed border-gray-600
                     flex items-center justify-center text-xs text-gray-500 hover:border-gray-400"
        >
          +
        </button>
        {showCustom && (
          <input
            type="color"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="absolute top-7 right-0 w-8 h-8 cursor-pointer bg-transparent border-0"
          />
        )}
      </div>
    </div>
  );
};

// ─── Hotkey recorder ────────────────────────────────────────────────────

interface HotkeyInputProps {
  value: string;
  onChange: (combo: string) => void;
  accentColor?: string;
}

export const HotkeyInput: React.FC<HotkeyInputProps> = ({
  value,
  onChange,
  accentColor = '#4FC3F7',
}) => {
  const [recording, setRecording] = useState(false);
  const inputRef = useRef<HTMLButtonElement>(null);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (!recording) return;
      e.preventDefault();
      e.stopPropagation();

      // Ignore lone modifier presses
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;

      const parts: string[] = [];
      if (e.ctrlKey) parts.push('Ctrl');
      if (e.shiftKey) parts.push('Shift');
      if (e.altKey) parts.push('Alt');

      // Normalise key display
      let key = e.key;
      if (key === ' ') key = 'Space';
      else if (key.length === 1) key = key.toUpperCase();

      parts.push(key);
      const combo = parts.join('+');
      onChange(combo);
      setRecording(false);
    },
    [recording, onChange],
  );

  // Escape to cancel recording
  const handleEscape = useCallback(
    (e: KeyboardEvent) => {
      if (recording && e.key === 'Escape') {
        e.preventDefault();
        setRecording(false);
      }
    },
    [recording],
  );

  useEffect(() => {
    if (recording) {
      window.addEventListener('keydown', handleKeyDown, true);
      window.addEventListener('keydown', handleEscape, true);
      return () => {
        window.removeEventListener('keydown', handleKeyDown, true);
        window.removeEventListener('keydown', handleEscape, true);
      };
    }
  }, [recording, handleKeyDown, handleEscape]);

  // Click outside to cancel
  useEffect(() => {
    if (!recording) return;
    const handleClick = (e: MouseEvent) => {
      if (inputRef.current && !inputRef.current.contains(e.target as Node)) {
        setRecording(false);
      }
    };
    window.addEventListener('mousedown', handleClick);
    return () => window.removeEventListener('mousedown', handleClick);
  }, [recording]);

  return (
    <button
      ref={inputRef}
      onClick={() => setRecording(true)}
      className={`min-w-[80px] px-3 py-1.5 rounded-md text-sm font-mono text-center
                  border transition-all duration-200 ${
                    recording
                      ? 'border-cyan-500/60 bg-cyan-500/10 text-cyan-300 animate-pulse'
                      : 'border-white/[0.1] bg-white/[0.05] text-gray-300 hover:bg-white/[0.08]'
                  }`}
      style={recording ? { borderColor: `${accentColor}80`, backgroundColor: `${accentColor}15` } : undefined}
    >
      {recording ? '⏺ Press a key...' : value || '—'}
    </button>
  );
};

// ─── Status dot ─────────────────────────────────────────────────────────

interface StatusDotProps {
  status: 'connected' | 'disconnected' | 'error';
  label: string;
}

export const StatusDot: React.FC<StatusDotProps> = ({ status, label }) => {
  const colorMap = {
    connected: 'bg-green-500',
    disconnected: 'bg-gray-600',
    error: 'bg-red-500',
  };

  return (
    <div className="flex items-center gap-2">
      <span className={`w-2 h-2 rounded-full ${colorMap[status]}`} />
      <span className="text-xs text-gray-400">{label}</span>
      <span className="text-xs text-gray-600 capitalize">{status}</span>
    </div>
  );
};
