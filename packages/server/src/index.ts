import 'dotenv/config';
import express from 'express';
import http from 'http';
import cors from 'cors';
import helmet from 'helmet';
import { WebSocketServer } from 'ws';
import { RoomManager } from './ws/room-manager';
import { handleWSConnection } from './ws/handler';
import { authRouter } from './api/routes/auth';
import { createRoomRouter } from './api/routes/rooms';

const PORT = parseInt(process.env.PORT || '3001', 10);
const app = express();
const server = http.createServer(app);

// ─── Middleware ─────────────────────────────────────────────────────────
app.use(helmet());
app.use(cors());
app.use(express.json());

// ─── WebSocket Server ──────────────────────────────────────────────────
const wss = new WebSocketServer({ server, path: '/ws' });
const roomManager = new RoomManager();

wss.on('connection', (ws, req) => {
  handleWSConnection(ws, req, roomManager);
});

// ─── REST API Routes ───────────────────────────────────────────────────
app.use('/api/auth', authRouter);
app.use('/api/rooms', createRoomRouter(roomManager));

app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    uptime: process.uptime(),
    rooms: roomManager.roomCount,
    connections: roomManager.totalConnections,
  });
});

// ─── Cleanup stale rooms periodically ──────────────────────────────────
setInterval(() => {
  roomManager.cleanupStaleRooms();
}, 60_000);

// ─── Start ─────────────────────────────────────────────────────────────
const HOST = '0.0.0.0'; // listen on all interfaces for remote access
server.listen(PORT, HOST, () => {
  console.log(`🏰 Albion Dungeon HUD Server running on ${HOST}:${PORT}`);
  console.log(`   REST API:   http://0.0.0.0:${PORT}/api`);
  console.log(`   WebSocket:  ws://0.0.0.0:${PORT}/ws`);
  console.log(`   Health:     http://0.0.0.0:${PORT}/health`);
});
