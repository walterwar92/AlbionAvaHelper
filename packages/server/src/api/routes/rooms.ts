import { Router } from 'express';
import type { RoomManager } from '../../ws/room-manager';
import { optionalAuth, type AuthenticatedRequest } from '../middleware/auth';

/**
 * Creates room REST routes with access to the RoomManager instance.
 * Primary room management happens via WebSocket — these endpoints
 * provide read-only access and server stats.
 */
export function createRoomRouter(roomManager: RoomManager): Router {
  const router = Router();

  // ─── GET /api/rooms/stats ─────────────────────────────────────────────
  // Server statistics (public)
  router.get('/stats', (_req, res) => {
    res.json({
      activeRooms: roomManager.roomCount,
      totalConnections: roomManager.totalConnections,
    });
  });

  // ─── GET /api/rooms/:code ─────────────────────────────────────────────
  // Check if a room exists and get member count (for join preview)
  router.get('/:code', optionalAuth, (req: AuthenticatedRequest, res) => {
    const code = req.params.code?.toUpperCase();
    if (!code) {
      res.status(400).json({ error: 'Room code required' });
      return;
    }

    const members = roomManager.getRoomMembers(code);
    if (members.length === 0) {
      // Could be empty or non-existent — we check via getRoomForClient indirectly
      // For privacy, just say not found
      res.status(404).json({ error: 'Room not found or empty' });
      return;
    }

    res.json({
      code,
      memberCount: members.length,
      members: members.map((m) => ({
        playerName: m.playerName,
      })),
    });
  });

  return router;
}

// Keep legacy export for backward compatibility during migration
export const roomRouter = Router();
roomRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});
