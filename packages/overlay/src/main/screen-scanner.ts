import { EventEmitter } from 'events';
import { BrowserWindow } from 'electron';
import { uIOhook, UiohookKey } from 'uiohook-napi';
import Tesseract from 'tesseract.js';
import { SettingsManager, ScanZoneConfig } from './settings-manager';
import { OffscreenCapture } from './offscreen-capture';

/** Maps uiohook key codes to ability slots */
const KEY_TO_SLOT: Record<number, string> = {
  [UiohookKey.Q]: 'Q',
  [UiohookKey.W]: 'W',
  [UiohookKey.E]: 'E',
  [UiohookKey.R]: 'R',
  [UiohookKey.D]: 'D',
  [UiohookKey.F]: 'F',
};

/** How long to wait without seeing a number before stopping (accidental press) */
const GRACE_NO_NUMBER_MS = 4000;

/** Maximum scan duration */
const MAX_SCAN_DURATION_MS = 120_000;

/** Scan interval for reading cooldown digits */
const OCR_INTERVAL_MS = 800;

interface SlotScanState {
  isScanning: boolean;
  timer: NodeJS.Timeout | null;
  scanStartTime: number;
  lastNumberTime: number;
  lastNumber: number;
  everSawNumber: boolean;
}

/**
 * Screen Scanner v2: OCR-based digit recognition.
 *
 * Reads the cooldown number displayed on the ability icon using Tesseract OCR.
 *
 * Flow:
 *  1. User presses Q/W/E/R/D/F → start scanning that zone every ~800ms
 *  2. Each tick: capture zone → threshold preprocessing → OCR digits → parse
 *  3. If number found: emit cooldown event (remainingSeconds × 1000)
 *  4. If no number for 4s after keypress → accidental press, stop
 *  5. If number was visible but now gone → cooldown ended, emit 0, stop
 *
 * The SERVER independently counts down and syncs with the client readings.
 * This handles CDR aura correction: if the client sends a different number
 * than the server expects, the server adjusts.
 *
 * Events:
 *  - 'cooldown-detected': CooldownEvent
 */
export class ScreenScanner extends EventEmitter {
  private mainWindow: BrowserWindow;
  private settings: SettingsManager;
  private capture: OffscreenCapture;

  private zones = new Map<string, ScanZoneConfig>();
  private scanStates = new Map<string, SlotScanState>();
  private hookStarted = false;
  private enabled = false;
  private debugLogs = false;

  private ocrWorker: Tesseract.Worker | null = null;
  private ocrReady = false;

  constructor(mainWindow: BrowserWindow, settings: SettingsManager, capture: OffscreenCapture) {
    super();
    this.mainWindow = mainWindow;
    this.settings = settings;
    this.capture = capture;
  }

  async start(): Promise<void> {
    this.enabled = this.settings.get('scannerEnabled');
    if (!this.enabled) {
      console.log('[Scanner] Disabled in settings');
      return;
    }

    this.loadZones();
    this.debugLogs = this.settings.get('scannerDebugLogs');

    // Initialize Tesseract worker with digits-only mode
    if (!this.ocrWorker) {
      try {
        console.log('[Scanner] Initializing Tesseract OCR worker...');
        this.ocrWorker = await Tesseract.createWorker('eng');
        await this.ocrWorker.setParameters({
          tessedit_char_whitelist: '0123456789',
        });
        this.ocrReady = true;
        console.log('[Scanner] Tesseract OCR ready (digits only)');
      } catch (err: any) {
        console.error('[Scanner] Failed to init Tesseract:', err.message);
        this.ocrReady = false;
      }
    }

    if (!this.hookStarted) {
      uIOhook.on('keydown', (e) => this.handleKeyDown(e.keycode));
      uIOhook.start();
      this.hookStarted = true;
      console.log('[Scanner] Keyboard hook started');
    }

    console.log('[Scanner] Started (OCR mode) with', this.zones.size, 'zones');
  }

  stop(): void {
    for (const [slot, state] of this.scanStates) {
      if (state.timer) {
        clearInterval(state.timer);
        state.timer = null;
      }
      state.isScanning = false;
      this.notifyScanActive(slot, false);
    }

    if (this.hookStarted) {
      uIOhook.stop();
      this.hookStarted = false;
    }
    this.enabled = false;
  }

  async destroy(): Promise<void> {
    this.stop();
    if (this.ocrWorker) {
      await this.ocrWorker.terminate();
      this.ocrWorker = null;
      this.ocrReady = false;
    }
  }

  updateZones(zones: ScanZoneConfig[]): void {
    this.zones.clear();
    for (const zone of zones) this.zones.set(zone.slot, zone);
    console.log('[Scanner] Zones updated:', this.zones.size);
  }

  setEnabled(enabled: boolean): void {
    if (enabled && !this.enabled) {
      this.enabled = true;
      this.start();
    } else if (!enabled && this.enabled) {
      this.stop();
    }
  }

  resetLearnedDurations(): void {
    this.settings.set('learnedCooldowns', {});
    try {
      this.mainWindow.webContents.send('scanner:learned-updated', {});
    } catch { /* */ }
  }

  // ─── Private ──────────────────────────────────────────────────────────

  private loadZones(): void {
    const zones = this.settings.get('scanZones') as ScanZoneConfig[];
    this.zones.clear();
    for (const zone of zones) this.zones.set(zone.slot, zone);
  }

  private handleKeyDown(keycode: number): void {
    if (!this.enabled || !this.ocrReady) return;

    const slot = KEY_TO_SLOT[keycode];
    if (!slot) return;

    const zone = this.zones.get(slot);
    if (!zone) return;

    const state = this.getOrCreateState(slot);
    if (state.isScanning) {
      this.log(`[Scanner] ${slot} keydown ignored (already scanning)`);
      return;
    }

    console.log(`[Scanner] ${slot} keydown → starting OCR scan`);
    this.startOcrScan(slot, zone);
  }

  private startOcrScan(slot: string, zone: ScanZoneConfig): void {
    const state = this.getOrCreateState(slot);

    state.isScanning = true;
    state.scanStartTime = Date.now();
    state.lastNumberTime = 0;
    state.lastNumber = -1;
    state.everSawNumber = false;
    this.notifyScanActive(slot, true);

    state.timer = setInterval(async () => {
      if (Date.now() - state.scanStartTime > MAX_SCAN_DURATION_MS) {
        console.log(`[Scanner] ${slot} max duration reached, stopping`);
        this.stopSlotScan(slot);
        return;
      }

      const number = await this.recognizeDigit(zone);
      const now = Date.now();
      const elapsed = now - state.scanStartTime;

      if (number !== null && number > 0) {
        state.lastNumberTime = now;
        state.lastNumber = number;

        // Save first reading as learned duration (before setting everSawNumber)
        if (!state.everSawNumber) {
          console.log(`[Scanner] ${slot} first reading: ${number}s → saving as learned duration`);
          this.saveLearnedDuration(slot, number * 1000);
        }

        state.everSawNumber = true;
        console.log(`[Scanner] ${slot} → ${number}s`);
        this.emitCooldownEvent(slot, number * 1000);
      } else {
        this.log(`[Scanner] ${slot} → no digit (t=${elapsed}ms)`);

        if (state.everSawNumber) {
          // Was seeing numbers but now gone → cooldown ended
          console.log(`[Scanner] *** ${slot} COOLDOWN ENDED ***`);
          this.emitCooldownEvent(slot, 0);
          this.stopSlotScan(slot);
          return;
        }

        // Never saw a number — check grace period
        if (elapsed > GRACE_NO_NUMBER_MS) {
          console.log(`[Scanner] ${slot} no digit in ${GRACE_NO_NUMBER_MS}ms (accidental press), stopping`);
          this.stopSlotScan(slot);
          return;
        }
      }
    }, OCR_INTERVAL_MS);
  }

  /**
   * Run Tesseract OCR on a zone and parse cooldown digits (1-999).
   */
  private async recognizeDigit(zone: ScanZoneConfig): Promise<number | null> {
    if (!this.ocrWorker || !this.ocrReady) return null;

    try {
      const pngBuffer = await this.capture.captureZonePNG(zone);
      if (!pngBuffer) return null;

      const { data } = await this.ocrWorker.recognize(pngBuffer);
      const text = data.text.trim().replace(/\s/g, '');

      if (!text) return null;

      const num = parseInt(text, 10);
      if (isNaN(num) || num <= 0 || num > 999) return null;

      return num;
    } catch (err: any) {
      this.log(`[Scanner] OCR error: ${err.message}`);
      return null;
    }
  }

  private stopSlotScan(slot: string): void {
    const state = this.scanStates.get(slot);
    if (!state) return;
    if (state.timer) {
      clearInterval(state.timer);
      state.timer = null;
    }
    state.isScanning = false;
    state.lastNumber = -1;
    this.notifyScanActive(slot, false);
  }

  private getOrCreateState(slot: string): SlotScanState {
    let state = this.scanStates.get(slot);
    if (!state) {
      state = {
        isScanning: false,
        timer: null,
        scanStartTime: 0,
        lastNumberTime: 0,
        lastNumber: -1,
        everSawNumber: false,
      };
      this.scanStates.set(slot, state);
    }
    return state;
  }

  private emitCooldownEvent(slot: string, cooldownMs: number): void {
    const event = {
      playerId: 'local',
      playerName: (this.settings.get('playerName') as string) || 'Local',
      abilityId: `scan_${slot}`,
      slot,
      cooldownMs,
      timestamp: Date.now(),
    };
    this.emit('cooldown-detected', event);
  }

  private saveLearnedDuration(slot: string, durationMs: number): void {
    const saved = (this.settings.get('learnedCooldowns') as Record<string, number>) || {};
    saved[slot] = durationMs;
    this.settings.set('learnedCooldowns', saved);
    try {
      this.mainWindow.webContents.send('scanner:learned-updated', saved);
    } catch { /* */ }
  }

  private notifyScanActive(slot: string, isScanning: boolean): void {
    try {
      this.mainWindow.webContents.send('scanner:scan-active', { slot, isScanning });
    } catch { /* */ }
  }

  private log(msg: string): void {
    if (this.debugLogs) console.log(msg);
  }
}
