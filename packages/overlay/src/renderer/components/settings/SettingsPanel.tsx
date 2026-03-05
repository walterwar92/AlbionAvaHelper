import React, { useState, useEffect } from 'react';
import { useSettings } from '../../hooks/useSettings';
import {
  SettingsSection,
  SettingRow,
  Toggle,
  Slider,
  Select,
  TextInput,
  ColorPicker,
  HotkeyInput,
} from './SettingsControls';
import { RoomPanel } from '../room/RoomPanel';

// ─── Ability slot labels ────────────────────────────────────────────────

const HOTKEY_SLOTS = [
  { slot: 'Q', label: 'Q — Оружие 1' },
  { slot: 'W', label: 'W — Оружие 2' },
  { slot: 'E', label: 'E — Оружие 3' },
  { slot: 'R', label: 'R — Шлем' },
  { slot: 'D', label: 'D — Ботинки' },
  { slot: 'F', label: 'F — Броня' },
] as const;

const ALERT_SOUNDS = [
  { value: 'ping', label: 'Ping' },
  { value: 'chime', label: 'Chime' },
  { value: 'beep', label: 'Beep' },
  { value: 'none', label: 'Нет' },
];

const LEARNED_SLOTS = ['Q', 'W', 'E', 'R', 'D', 'F'] as const;

// ─── Main Settings Panel ────────────────────────────────────────────────

export const SettingsPanel: React.FC = () => {
  const { settings, isLoading, updateSetting, updateHotkey, resetAll } = useSettings();
  const [learnedCooldowns, setLearnedCooldowns] = useState<Record<string, number>>({});

  useEffect(() => {
    window.api.getLearnedCooldowns().then(setLearnedCooldowns).catch(() => {});
    const cleanup = window.api.on('scanner:learned-updated', (data: unknown) => {
      setLearnedCooldowns(data as Record<string, number>);
    });
    return cleanup;
  }, []);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#0a0e14] flex items-center justify-center">
        <div className="text-cyan-400/60 text-sm animate-pulse">Loading settings...</div>
      </div>
    );
  }

  const accent = settings.accentColor;

  return (
    <div className="settings-root text-white">
      {/* ── Header ─────────────────────────────────────── */}
      <div className="sticky top-0 z-10 bg-[#0a0e14]/95 backdrop-blur border-b border-white/[0.06] px-6 py-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-bold tracking-tight" style={{ color: accent }}>
              Albion Dungeon HUD
            </h1>
            <p className="text-xs text-gray-600 mt-0.5">Настройки</p>
          </div>
          <button
            onClick={resetAll}
            className="text-xs text-gray-600 hover:text-red-400 px-3 py-1.5
                       border border-white/[0.06] rounded-md hover:border-red-400/30
                       transition-colors duration-200"
          >
            Сбросить всё
          </button>
        </div>
      </div>

      {/* ── Sections ───────────────────────────────────── */}
      <div className="max-w-2xl mx-auto px-6 py-5 space-y-1">

        {/* ▸ Appearance */}
        <SettingsSection icon="🎨" title="Внешний вид">
          <SettingRow label="Прозрачность оверлея" hint="Прозрачность интерфейса поверх игры">
            <Slider
              value={settings.overlayOpacity}
              onChange={(v) => updateSetting('overlayOpacity', v)}
              min={0.1}
              max={1}
              step={0.05}
              displayValue={`${Math.round(settings.overlayOpacity * 100)}%`}
              accentColor={accent}
            />
          </SettingRow>

          <SettingRow label="Масштаб интерфейса" hint="Размер элементов интерфейса">
            <Slider
              value={settings.overlayScale}
              onChange={(v) => updateSetting('overlayScale', v)}
              min={0.5}
              max={2}
              step={0.1}
              displayValue={`${settings.overlayScale.toFixed(1)}×`}
              accentColor={accent}
            />
          </SettingRow>

          <SettingRow label="Цвет акцента">
            <ColorPicker value={accent} onChange={(v) => updateSetting('accentColor', v)} />
          </SettingRow>

          <SettingRow label="Компактный режим" hint="Уменьшенные отступы между элементами">
            <Toggle
              value={settings.compactMode}
              onChange={(v) => updateSetting('compactMode', v)}
              accentColor={accent}
            />
          </SettingRow>
        </SettingsSection>

        {/* ▸ Cooldown Display */}
        <SettingsSection icon="⏱" title="Отображение кулдаунов">
          <SettingRow label="Показывать числа" hint="Числовой таймер внутри кольца кулдауна">
            <Toggle
              value={settings.showCooldownNumbers}
              onChange={(v) => updateSetting('showCooldownNumbers', v)}
              accentColor={accent}
            />
          </SettingRow>

          <SettingRow label="Показывать полоски кулдауна">
            <Toggle
              value={settings.showCooldownBars}
              onChange={(v) => updateSetting('showCooldownBars', v)}
              accentColor={accent}
            />
          </SettingRow>

          <SettingRow label="Стиль полоски">
            <Select
              value={settings.cooldownBarStyle}
              onChange={(v) => updateSetting('cooldownBarStyle', v as 'circular' | 'linear')}
              options={[
                { value: 'circular', label: 'Круговая' },
                { value: 'linear', label: 'Линейная' },
              ]}
            />
          </SettingRow>

          <SettingRow label="Оповещение при готовности" hint="Уведомить, когда способность тиммейта готова">
            <Toggle
              value={settings.alertOnTeammateCooldownReady}
              onChange={(v) => updateSetting('alertOnTeammateCooldownReady', v)}
              accentColor={accent}
            />
          </SettingRow>

          <SettingRow label="Звук оповещения">
            <Select
              value={settings.alertSound}
              onChange={(v) => updateSetting('alertSound', v)}
              options={ALERT_SOUNDS}
            />
          </SettingRow>
        </SettingsSection>

        {/* ▸ Hotkeys */}
        <SettingsSection icon="⌨" title="Горячие клавиши">
          <p className="text-xs text-gray-600 -mt-1 mb-3">
            Укажите клавиши способностей из Albion. Сканер будет запускаться при их нажатии.
          </p>
          {HOTKEY_SLOTS.map(({ slot, label }) => (
            <SettingRow key={slot} label={label}>
              <HotkeyInput
                value={settings.hotkeys[slot] ?? slot}
                onChange={(combo) => updateHotkey(slot, combo)}
                accentColor={accent}
              />
            </SettingRow>
          ))}
        </SettingsSection>

        {/* ▸ Connection */}
        <SettingsSection icon="🔗" title="Подключение">
          <SettingRow label="Имя игрока" hint="Ваше игровое имя для синхронизации">
            <TextInput
              value={settings.playerName}
              onChange={(v) => updateSetting('playerName', v)}
              placeholder="Введите имя"
            />
          </SettingRow>

          <SettingRow label="Адрес сервера" hint="WebSocket-сервер для синхронизации команды">
            <TextInput
              value={settings.serverUrl}
              onChange={(v) => updateSetting('serverUrl', v)}
              placeholder="wss://..."
            />
          </SettingRow>
        </SettingsSection>

        {/* ▸ Team Room */}
        <SettingsSection icon="👥" title="Командная комната">
          <RoomPanel variant="settings" />
        </SettingsSection>

        {/* ▸ Screen Scanner */}
        <SettingsSection icon="🎯" title="Сканер экрана">
          <SettingRow label="Включить сканер" hint="Определять кулдауны по снимку экрана">
            <Toggle
              value={settings.scannerEnabled}
              onChange={(v) => {
                updateSetting('scannerEnabled', v);
                window.api.setScannerEnabled(v);
              }}
              accentColor={accent}
            />
          </SettingRow>

          <SettingRow label="Интервал сканирования" hint="Как часто делать снимок (меньше = точнее, больше нагрузка)">
            <Slider
              value={settings.scanIntervalMs}
              onChange={(v) => updateSetting('scanIntervalMs', v)}
              min={100}
              max={1000}
              step={50}
              displayValue={`${settings.scanIntervalMs} мс`}
              accentColor={accent}
            />
          </SettingRow>

          <SettingRow label="Порог яркости" hint="Базовый порог яркости (используется при ошибке захвата)">
            <Slider
              value={settings.brightnessThreshold}
              onChange={(v) => updateSetting('brightnessThreshold', v)}
              min={30}
              max={180}
              step={5}
              displayValue={`${settings.brightnessThreshold}`}
              accentColor={accent}
            />
          </SettingRow>

          <SettingRow label="Подтверждение кулдауна" hint="Сколько подряд тёмных кадров для подтверждения (защита от мерцания)">
            <Slider
              value={settings.scanDebounceCount}
              onChange={(v) => updateSetting('scanDebounceCount', v)}
              min={1}
              max={5}
              step={1}
              displayValue={`${settings.scanDebounceCount} кадр.`}
              accentColor={accent}
            />
          </SettingRow>

          <SettingRow label="Мин. длительность кулдауна" hint="Кулдауны короче этого игнорируются (защита от ложных срабатываний)">
            <Slider
              value={settings.minCooldownMs}
              onChange={(v) => updateSetting('minCooldownMs', v)}
              min={500}
              max={5000}
              step={250}
              displayValue={`${(settings.minCooldownMs / 1000).toFixed(1)} с`}
              accentColor={accent}
            />
          </SettingRow>

          <SettingRow label="Подробные логи сканера" hint="Вывод детальных данных сканирования в консоль (для отладки)">
            <Toggle
              value={settings.scannerDebugLogs}
              onChange={(v) => updateSetting('scannerDebugLogs', v)}
              accentColor={accent}
            />
          </SettingRow>

          <SettingRow label="Настроить зоны" hint="Alt+Z — разместить рамки поверх иконок способностей">
            <div
              className="text-xs px-3 py-1.5 rounded border cursor-default"
              style={{ borderColor: `${accent}40`, color: accent }}
            >
              Alt + Z
            </div>
          </SettingRow>

          {/* Learned cooldowns display */}
          <div className="mt-3 p-3 rounded-md bg-white/[0.02] border border-white/[0.04]">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs text-gray-400 font-semibold uppercase tracking-wide">
                Запомненные кулдауны
              </span>
              <button
                onClick={() => {
                  window.api.resetLearnedCooldowns();
                  setLearnedCooldowns({});
                }}
                className="text-[10px] text-red-400/70 hover:text-red-400 px-2 py-0.5
                           border border-red-400/20 hover:border-red-400/40 rounded
                           transition-colors duration-200"
              >
                Сбросить
              </button>
            </div>
            <div className="grid grid-cols-3 gap-x-4 gap-y-1">
              {LEARNED_SLOTS.map((slot) => (
                <div key={slot} className="flex items-center gap-2 text-xs">
                  <span className="text-gray-500 font-mono w-4">{slot}</span>
                  <span className={learnedCooldowns[slot] ? 'text-gray-300' : 'text-gray-600'}>
                    {learnedCooldowns[slot]
                      ? `${(learnedCooldowns[slot] / 1000).toFixed(1)}с`
                      : '---'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-2 p-3 rounded-md bg-white/[0.02] border border-white/[0.04]">
            <p className="text-xs text-gray-600 leading-relaxed">
              Сканер захватывает область экрана над иконкой способности. При нажатии кнопки
              начинается периодическая съёмка — как только иконка потемнеет на несколько кадров подряд,
              фиксируется начало кулдауна; как только посветлеет — конец. Если иконка не потемнела
              в течение 4 секунд (случайное нажатие, чат, меню), сканирование отменяется.
              Длительность запоминается и при повторном использовании отправляется тиммейтам мгновенно.
            </p>
          </div>
        </SettingsSection>

        {/* ── Footer ───────────────────────────────────── */}
        <div className="pt-4 pb-8 text-center">
          <p className="text-xs text-gray-700">
            Albion Dungeon HUD v0.1.0 — Настройки сохраняются автоматически
          </p>
        </div>
      </div>
    </div>
  );
};
