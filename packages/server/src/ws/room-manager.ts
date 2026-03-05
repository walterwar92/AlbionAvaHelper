import { nanoid } from 'nanoid';
import type { WebSocket } from 'ws';

export interface RoomMember {
  clientId: string;
  playerName: string;
  ws: WebSocket;
  joinedAt: number;
}

export interface Room {
  code: string;
  members: Map<string, RoomMember>;
  createdAt: number;
  lastActivity: number;
}

const ROOM_CODE_LENGTH = 6;
const ROOM_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

/**
 * Manages rooms for team synchronization.
 * Rooms are lightweight — just a group of connected clients
 * that relay cooldown events to each other.
 */
export class RoomManager {
  private rooms = new Map<string, Room>();
  private clientToRoom = new Map<string, string>();

  createRoom(clientId: string, playerName: string, ws: WebSocket): Room {
    const code = nanoid(ROOM_CODE_LENGTH).toUpperCase();

    const room: Room = {
      code,
      members: new Map(),
      createdAt: Date.now(),
      lastActivity: Date.now(),
    };

    room.members.set(clientId, {
      clientId,
      playerName,
      ws,
      joinedAt: Date.now(),
    });

    this.rooms.set(code, room);
    this.clientToRoom.set(clientId, code);

    console.log(`[Room] Created: ${code} by ${playerName}`);
    return room;
  }

  joinRoom(code: string, clientId: string, playerName: string, ws: WebSocket): Room | null {
    const room = this.rooms.get(code);
    if (!room) return null;

    // Leave previous room if any
    this.leaveCurrentRoom(clientId);

    room.members.set(clientId, {
      clientId,
      playerName,
      ws,
      joinedAt: Date.now(),
    });

    room.lastActivity = Date.now();
    this.clientToRoom.set(clientId, code);

    console.log(`[Room] ${playerName} joined room ${code} (${room.members.size} members)`);

    // Notify existing members
    this.broadcastToRoom(code, clientId, {
      type: 'room:member-joined',
      payload: { clientId, playerName },
    });

    return room;
  }

  leaveCurrentRoom(clientId: string): void {
    const roomCode = this.clientToRoom.get(clientId);
    if (!roomCode) return;

    const room = this.rooms.get(roomCode);
    if (!room) return;

    const member = room.members.get(clientId);
    room.members.delete(clientId);
    this.clientToRoom.delete(clientId);

    // Notify remaining members
    this.broadcastToRoom(roomCode, clientId, {
      type: 'room:member-left',
      payload: { clientId, playerName: member?.playerName },
    });

    // Remove empty rooms
    if (room.members.size === 0) {
      this.rooms.delete(roomCode);
    }
  }

  /**
   * Broadcast a cooldown event to all room members except the sender.
   */
  relayCooldownEvent(clientId: string, payload: Record<string, unknown>): void {
    const roomCode = this.clientToRoom.get(clientId);
    if (!roomCode) return;

    const room = this.rooms.get(roomCode);
    if (!room) return;

    room.lastActivity = Date.now();

    this.broadcastToRoom(roomCode, clientId, {
      type: 'cooldown:teammate-used',
      payload,
    });
  }

  /**
   * Broadcast an arbitrary message to all room members except the sender.
   * Used for pings and other non-cooldown messages.
   */
  relayToRoom(clientId: string, type: string, payload: Record<string, unknown>): void {
    const roomCode = this.clientToRoom.get(clientId);
    if (!roomCode) return;

    const room = this.rooms.get(roomCode);
    if (!room) return;

    room.lastActivity = Date.now();

    this.broadcastToRoom(roomCode, clientId, { type, payload });
  }

  getRoomForClient(clientId: string): Room | null {
    const code = this.clientToRoom.get(clientId);
    if (!code) return null;
    return this.rooms.get(code) || null;
  }

  getRoomMembers(code: string): Array<{ clientId: string; playerName: string }> {
    const room = this.rooms.get(code);
    if (!room) return [];
    return Array.from(room.members.values()).map((m) => ({
      clientId: m.clientId,
      playerName: m.playerName,
    }));
  }

  cleanupStaleRooms(): void {
    const now = Date.now();
    for (const [code, room] of this.rooms) {
      if (now - room.lastActivity > ROOM_TTL_MS) {
        // Notify all members
        for (const member of room.members.values()) {
          this.sendTo(member.ws, {
            type: 'room:expired',
            payload: { roomCode: code },
          });
        }
        this.rooms.delete(code);
      }
    }
  }

  private broadcastToRoom(
    roomCode: string,
    excludeClientId: string,
    message: Record<string, unknown>
  ): void {
    const room = this.rooms.get(roomCode);
    if (!room) return;

    const data = JSON.stringify(message);
    for (const member of room.members.values()) {
      if (member.clientId !== excludeClientId && member.ws.readyState === 1) {
        member.ws.send(data);
      }
    }
  }

  private sendTo(ws: WebSocket, message: Record<string, unknown>): void {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(message));
    }
  }

  // Stats
  get roomCount(): number {
    return this.rooms.size;
  }
  get totalConnections(): number {
    return this.clientToRoom.size;
  }
}
