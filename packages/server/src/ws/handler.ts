import type { WebSocket } from 'ws';
import type { IncomingMessage } from 'http';
import { RoomManager } from './room-manager';

interface WSMessage {
  type: string;
  payload: Record<string, unknown>;
}

/**
 * Handles individual WebSocket connections.
 * Routes messages to appropriate room manager methods.
 */
export function handleWSConnection(
  ws: WebSocket,
  _req: IncomingMessage,
  roomManager: RoomManager
): void {
  let clientId: string | null = null;
  let playerName: string = 'Unknown';

  console.log(`[WS] New connection from ${_req.socket.remoteAddress}`);

  ws.on('message', (raw: Buffer) => {
    try {
      const message: WSMessage = JSON.parse(raw.toString());

      switch (message.type) {
        // ─── Authentication ──────────────────────────────────────
        case 'auth': {
          clientId = message.payload.clientId as string;
          playerName = (message.payload.playerName as string) || 'Unknown';

          console.log(`[WS] Client authenticated: ${playerName} (${clientId})`);

          sendTo(ws, {
            type: 'auth:success',
            payload: { clientId, playerName },
          });
          break;
        }

        // ─── Room Management ─────────────────────────────────────
        case 'room:create': {
          if (!clientId) return sendError(ws, 'Not authenticated');
          // Update playerName if provided
          if (message.payload.playerName) playerName = message.payload.playerName as string;

          const room = roomManager.createRoom(clientId, playerName, ws);
          sendTo(ws, {
            type: 'room:created',
            payload: {
              roomCode: room.code,
              members: roomManager.getRoomMembers(room.code),
            },
          });
          break;
        }

        case 'room:join': {
          if (!clientId) return sendError(ws, 'Not authenticated');
          const roomCode = message.payload.roomCode as string;
          // Update playerName if provided
          if (message.payload.playerName) playerName = message.payload.playerName as string;

          const room = roomManager.joinRoom(roomCode, clientId, playerName, ws);
          if (!room) {
            return sendError(ws, `Room "${roomCode}" not found`);
          }

          sendTo(ws, {
            type: 'room:joined',
            payload: {
              roomCode: room.code,
              members: roomManager.getRoomMembers(room.code),
            },
          });
          break;
        }

        case 'room:leave': {
          if (!clientId) return sendError(ws, 'Not authenticated');
          roomManager.leaveCurrentRoom(clientId);
          sendTo(ws, { type: 'room:left', payload: {} });
          break;
        }

        // ─── Cooldown Events ─────────────────────────────────────
        case 'cooldown:used': {
          if (!clientId) return sendError(ws, 'Not authenticated');

          roomManager.relayCooldownEvent(clientId, {
            ...message.payload,
            senderId: clientId,
            senderName: playerName,
            timestamp: Date.now(),
          });
          break;
        }

        // ─── Ping System (team signals) ─────────────────────────
        case 'ping:send': {
          if (!clientId) return sendError(ws, 'Not authenticated');

          roomManager.relayToRoom(clientId, 'ping:received', {
            pingType: message.payload.pingType,  // 'danger' | 'gather' | 'retreat' | 'ready' | 'omw'
            senderId: clientId,
            senderName: playerName,
            message: message.payload.message,
            timestamp: Date.now(),
          });
          break;
        }

        default:
          sendError(ws, `Unknown message type: ${message.type}`);
      }
    } catch {
      sendError(ws, 'Invalid message format');
    }
  });

  ws.on('close', () => {
    if (clientId) {
      console.log(`[WS] Client disconnected: ${playerName} (${clientId})`);
      roomManager.leaveCurrentRoom(clientId);
    }
  });

  ws.on('error', (error) => {
    console.error(`[WS] Client error (${clientId}):`, error.message);
  });
}

function sendTo(ws: WebSocket, message: Record<string, unknown>): void {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(message));
  }
}

function sendError(ws: WebSocket, error: string): void {
  sendTo(ws, { type: 'error', payload: { message: error } });
}
