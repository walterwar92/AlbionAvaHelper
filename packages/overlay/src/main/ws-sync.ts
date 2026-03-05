import WebSocket from 'ws';
import { BrowserWindow } from 'electron';
import { v4 as uuidv4 } from 'uuid';

interface SyncMessage {
  type: string;
  payload: Record<string, unknown>;
  senderId?: string;
  timestamp?: number;
}

/**
 * WebSocket client for syncing cooldown data with teammates.
 * Connects to the backend relay server and manages room membership.
 */
export class WebSocketSync {
  private ws: WebSocket | null = null;
  private serverUrl: string;
  private mainWindow: BrowserWindow;
  private clientId: string;
  private playerName: string;
  private currentRoom: string | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts: number = 0;
  private maxReconnectAttempts: number = 5;
  private everConnected: boolean = false;
  private suppressLogs: boolean = false;
  private destroyed: boolean = false;

  constructor(serverUrl: string, mainWindow: BrowserWindow, playerName?: string) {
    this.serverUrl = serverUrl;
    this.mainWindow = mainWindow;
    this.playerName = playerName || 'Player';
    this.clientId = uuidv4();
  }

  /** Update player name (e.g. when user changes it in settings) */
  setPlayerName(name: string): void {
    this.playerName = name || 'Player';
  }

  /** Update server URL and reconnect */
  setServerUrl(url: string): void {
    if (url === this.serverUrl) return;
    this.serverUrl = url;
    this.disconnect();
    this.reconnectAttempts = 0;
    this.suppressLogs = false;
    this.connect().catch(() => {});
  }

  async connect(): Promise<void> {
    if (this.destroyed) return;

    return new Promise((resolve, reject) => {
      try {
        // Clean up previous connection
        if (this.ws) {
          try { this.ws.removeAllListeners(); this.ws.close(); } catch {}
          this.ws = null;
        }

        this.ws = new WebSocket(this.serverUrl);

        this.ws.on('open', () => {
          console.log(`[WS Sync] Connected to ${this.serverUrl}`);
          this.reconnectAttempts = 0;
          this.everConnected = true;
          this.suppressLogs = false;
          this.notifyStatus('connected');

          // Authenticate with playerName
          this.send({
            type: 'auth',
            payload: {
              clientId: this.clientId,
              playerName: this.playerName,
            },
          });

          resolve();
        });

        this.ws.on('message', (data: WebSocket.Data) => {
          this.handleMessage(data.toString());
        });

        this.ws.on('close', () => {
          if (!this.suppressLogs) {
            console.log('[WS Sync] Disconnected');
          }
          this.notifyStatus('disconnected');
          this.scheduleReconnect();
        });

        this.ws.on('error', (error) => {
          if (!this.suppressLogs) {
            console.warn('[WS Sync] Connection failed:', error.message);
            this.suppressLogs = true;
          }
          this.notifyStatus('error');
          reject(error);
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  disconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try { this.ws.removeAllListeners(); this.ws.close(); } catch {}
      this.ws = null;
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.disconnect();
  }

  get isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  // ─── Room Management ───────────────────────────────────────────────────

  async createRoom(): Promise<string | null> {
    this.send({
      type: 'room:create',
      payload: { clientId: this.clientId, playerName: this.playerName },
    });
    return null; // room code comes back via message handler
  }

  async joinRoom(roomCode: string): Promise<boolean> {
    this.send({
      type: 'room:join',
      payload: { clientId: this.clientId, roomCode, playerName: this.playerName },
    });
    this.currentRoom = roomCode;
    return true;
  }

  async leaveRoom(): Promise<void> {
    if (this.currentRoom) {
      this.send({
        type: 'room:leave',
        payload: { clientId: this.clientId, roomCode: this.currentRoom },
      });
      this.currentRoom = null;
    }
  }

  // ─── Data Sending ──────────────────────────────────────────────────────

  sendCooldownEvent(abilityId: string, cooldownMs?: number): void {
    if (!this.currentRoom) return;

    this.send({
      type: 'cooldown:used',
      payload: {
        clientId: this.clientId,
        playerName: this.playerName,
        roomCode: this.currentRoom,
        abilityId,
        cooldownMs: cooldownMs ?? 0,
        timestamp: Date.now(),
      },
    });
  }

  sendPing(pingType: string, message?: string): void {
    if (!this.currentRoom) return;

    this.send({
      type: 'ping:send',
      payload: {
        clientId: this.clientId,
        roomCode: this.currentRoom,
        pingType,
        message,
        timestamp: Date.now(),
      },
    });
  }

  // ─── Private ───────────────────────────────────────────────────────────

  private send(message: SyncMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    }
  }

  private notifyStatus(status: string): void {
    try {
      this.mainWindow.webContents.send('sync:status', status);
    } catch { /* window may be destroyed */ }
  }

  private handleMessage(raw: string): void {
    try {
      const message: SyncMessage = JSON.parse(raw);

      switch (message.type) {
        case 'auth:success':
          console.log('[WS Sync] Authenticated as', this.playerName);
          break;

        case 'room:created':
          this.currentRoom = message.payload.roomCode as string;
          console.log('[WS Sync] Room created:', this.currentRoom);
          this.mainWindow.webContents.send('sync:room-created', message.payload);
          break;

        case 'room:joined':
          this.currentRoom = message.payload.roomCode as string;
          console.log('[WS Sync] Joined room:', this.currentRoom);
          this.mainWindow.webContents.send('sync:room-joined', message.payload);
          break;

        case 'room:left':
          console.log('[WS Sync] Left room');
          this.currentRoom = null;
          break;

        case 'room:member-joined':
          console.log('[WS Sync] Member joined:', (message.payload as any).playerName);
          this.mainWindow.webContents.send('sync:member-joined', message.payload);
          break;

        case 'room:member-left':
          console.log('[WS Sync] Member left:', (message.payload as any).playerName);
          this.mainWindow.webContents.send('sync:member-left', message.payload);
          break;

        case 'cooldown:teammate-used':
          this.mainWindow.webContents.send('cooldown:teammate-update', message.payload);
          break;

        case 'ping:received':
          this.mainWindow.webContents.send('ping:received', message.payload);
          break;

        case 'room:expired':
          console.log('[WS Sync] Room expired');
          this.currentRoom = null;
          this.mainWindow.webContents.send('sync:error', { message: 'Room expired due to inactivity' });
          break;

        case 'error':
          console.error('[WS Sync] Server error:', message.payload);
          this.mainWindow.webContents.send('sync:error', message.payload);
          break;

        default:
          console.log('[WS Sync] Unknown message type:', message.type);
      }
    } catch {
      console.warn('[WS Sync] Invalid message');
    }
  }

  private scheduleReconnect(): void {
    if (this.destroyed) return;

    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      if (!this.suppressLogs) {
        console.log('[WS Sync] Max reconnect attempts reached, will retry in 60s');
      }
      // After exhausting fast retries, try again slowly every 60s
      this.reconnectTimer = setTimeout(() => {
        this.reconnectAttempts = 0;
        this.suppressLogs = false;
        this.connect().catch(() => {});
      }, 60_000);
      this.suppressLogs = true;
      return;
    }

    const delay = Math.min(2000 * 2 ** this.reconnectAttempts, 15000);
    this.reconnectAttempts++;

    if (this.reconnectAttempts === 1) {
      console.log(`[WS Sync] Reconnecting in ${delay}ms...`);
    }

    this.reconnectTimer = setTimeout(() => {
      this.suppressLogs = true;
      this.connect().catch(() => {});
    }, delay);
  }
}
