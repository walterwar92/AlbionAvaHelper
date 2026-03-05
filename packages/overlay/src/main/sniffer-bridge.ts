import { EventEmitter } from 'events';
import { spawn, ChildProcess } from 'child_process';
import { existsSync } from 'fs';
import path from 'path';
import { BrowserWindow } from 'electron';

export interface AbilityEvent {
  playerId: number;
  playerName: string;
  abilityId: string;   // mapped from C# spellId
  abilityName: string;
  slot: string;        // Q, W, E, R, F, D
  cooldownMs: number;
  timestamp: number;
}

/**
 * Bridge between the C# Photon packet sniffer and the Electron app.
 *
 * The C# sniffer runs as a separate process and outputs JSON events
 * to stdout, one per line (NDJSON format).
 *
 * Actual sniffer output format (camelCase from System.Text.Json):
 * {"type":"ability_used","playerId":123,"playerName":"...","spellId":5,"abilityName":"...","slot":"Q","cooldownMs":12000,"timestamp":...}
 * {"type":"player_entered","playerId":123,"playerName":"...","guildName":"...","equipment":[...],"timestamp":...}
 * {"type":"player_left","playerId":123,"timestamp":...}
 * {"type":"equipment_changed","playerId":123,"equipment":[...],"timestamp":...}
 * {"type":"sniffer_status","status":"starting","timestamp":...}
 * {"type":"sniffer_error","message":"...","timestamp":...}
 */
export class SnifferBridge extends EventEmitter {
  private process: ChildProcess | null = null;
  private mainWindow: BrowserWindow;
  private buffer: string = '';

  constructor(mainWindow: BrowserWindow) {
    super();
    this.mainWindow = mainWindow;
  }

  async start(): Promise<void> {
    const snifferPath = this.getSnifferPath();

    // Check existence before spawning — spawn ENOENT fires as an 'error' event
    // (not a thrown exception), which would be uncaught without a listener.
    if (!existsSync(snifferPath)) {
      const msg = `Sniffer binary not found at: ${snifferPath}`;
      console.warn('[Sniffer]', msg);
      this.mainWindow.webContents.send('sniffer:status', 'error');
      this.emit('error', new Error(msg));
      throw new Error(msg);
    }

    const dataDir = this.getDataDir();
    const snifferArgs = dataDir ? ['--data-dir', dataDir] : [];

    this.process = spawn(snifferPath, snifferArgs, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    // MUST attach 'error' listener immediately — without it, any spawn error
    // (ENOENT, EACCES, etc.) becomes an uncaught exception that kills the process.
    this.process.on('error', (err) => {
      console.error('[Sniffer] Spawn error:', err.message);
      this.mainWindow.webContents.send('sniffer:status', 'error');
      this.emit('error', err);
    });

    this.process.stdout?.on('data', (data: Buffer) => {
      this.handleData(data.toString());
    });

    this.process.stderr?.on('data', (data: Buffer) => {
      console.error('[Sniffer Error]', data.toString());
      this.mainWindow.webContents.send('sniffer:error', data.toString());
    });

    this.process.on('exit', (code) => {
      console.log(`[Sniffer] Process exited with code ${code}`);
      this.mainWindow.webContents.send('sniffer:status', 'disconnected');
      this.emit('disconnected');
    });

    this.mainWindow.webContents.send('sniffer:status', 'connected');
    this.emit('connected');
  }

  stop(): void {
    if (this.process) {
      this.process.kill();
      this.process = null;
    }
  }

  private getSnifferPath(): string {
    const isDev = process.env.NODE_ENV === 'development';
    if (isDev) {
      return path.join(__dirname, '../../../sniffer/bin/AlbionSniffer.exe');
    }
    return path.join(process.resourcesPath, 'sniffer', 'AlbionSniffer.exe');
  }

  private getDataDir(): string | null {
    const isDev = process.env.NODE_ENV === 'development';
    if (isDev) {
      // In dev: __dirname is packages/overlay/src/main, go up 4 levels to project root
      return path.join(__dirname, '../../../../data/generated');
    }
    // In production: data files are bundled alongside the app
    const resourcesData = path.join(process.resourcesPath, 'data', 'generated');
    return resourcesData;
  }

  private handleData(raw: string): void {
    this.buffer += raw;
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      try {
        const event = JSON.parse(trimmed);
        this.routeEvent(event);
      } catch {
        console.warn('[Sniffer] Invalid JSON line:', trimmed);
      }
    }
  }

  private routeEvent(event: Record<string, unknown>): void {
    switch (event.type) {
      case 'ability_used': {
        // C# emits "spellId"; remap to "abilityId" for the rest of the app
        const mapped: AbilityEvent = {
          playerId: event.playerId as number,
          playerName: event.playerName as string,
          abilityId: String(event.spellId),
          abilityName: event.abilityName as string,
          slot: (event.slot as string) || '?',
          cooldownMs: event.cooldownMs as number,
          timestamp: event.timestamp as number,
        };
        this.emit('ability-used', mapped);
        this.mainWindow.webContents.send('sniffer:ability-used', mapped);
        break;
      }

      case 'player_entered':
        this.mainWindow.webContents.send('sniffer:player-joined', event);
        break;

      case 'player_left':
        this.mainWindow.webContents.send('sniffer:player-left', event);
        break;

      case 'equipment_changed':
        this.mainWindow.webContents.send('sniffer:equipment-changed', event);
        break;

      case 'sniffer_status':
        console.log('[Sniffer] Status:', event.status);
        this.mainWindow.webContents.send('sniffer:status', 'connected');
        break;

      case 'sniffer_error':
        console.error('[Sniffer] Error from process:', event.message);
        this.mainWindow.webContents.send('sniffer:status', 'error');
        break;

      default:
        console.log('[Sniffer] Unknown event type:', event.type);
    }
  }
}
