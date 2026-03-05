import React, { useState, useEffect, useCallback } from 'react';
import { useHUDStore } from '../../store/hud-store';
import type { Room, RoomMember } from '../../types';

// ─── Views ─────────────────────────────────────────────────────────────

type RoomView = 'idle' | 'creating' | 'joining' | 'connected';

/**
 * Room management panel.
 * Shown in the settings window under Connection section,
 * AND as a compact overlay widget when toggled.
 */
export const RoomPanel: React.FC<{ variant?: 'settings' | 'overlay' }> = ({
  variant = 'settings',
}) => {
  const room = useHUDStore((s) => s.room);
  const syncStatus = useHUDStore((s) => s.syncStatus);
  const setRoom = useHUDStore((s) => s.setRoom);

  const [view, setView] = useState<RoomView>(room ? 'connected' : 'idle');
  const [joinCode, setJoinCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  // Listen for room events from main process
  useEffect(() => {
    const cleanups: Array<() => void> = [];

    cleanups.push(
      window.api.on('sync:room-created', (payload: unknown) => {
        const data = payload as { roomCode: string; members: Array<{ clientId: string; playerName: string }> };
        setRoom({
          code: data.roomCode,
          members: data.members.map((m) => ({
            clientId: m.clientId,
            playerName: m.playerName,
            joinedAt: Date.now(),
            abilities: [],
            cooldowns: {},
          })),
          createdAt: Date.now(),
        });
        setView('connected');
        setLoading(false);
        setError(null);
      })
    );

    cleanups.push(
      window.api.on('sync:room-joined', (payload: unknown) => {
        const data = payload as { roomCode: string; members: Array<{ clientId: string; playerName: string }> };
        setRoom({
          code: data.roomCode,
          members: data.members.map((m) => ({
            clientId: m.clientId,
            playerName: m.playerName,
            joinedAt: Date.now(),
            abilities: [],
            cooldowns: {},
          })),
          createdAt: Date.now(),
        });
        setView('connected');
        setLoading(false);
        setError(null);
      })
    );

    cleanups.push(
      window.api.on('sync:member-joined', (payload: unknown) => {
        const data = payload as { clientId: string; playerName: string };
        const currentRoom = useHUDStore.getState().room;
        if (currentRoom) {
          const alreadyExists = currentRoom.members.some((m) => m.clientId === data.clientId);
          if (!alreadyExists) {
            setRoom({
              ...currentRoom,
              members: [
                ...currentRoom.members,
                {
                  clientId: data.clientId,
                  playerName: data.playerName,
                  joinedAt: Date.now(),
                  abilities: [],
                  cooldowns: {},
                },
              ],
            });
          }
        }
      })
    );

    cleanups.push(
      window.api.on('sync:member-left', (payload: unknown) => {
        const data = payload as { clientId: string };
        const currentRoom = useHUDStore.getState().room;
        if (currentRoom) {
          setRoom({
            ...currentRoom,
            members: currentRoom.members.filter((m) => m.clientId !== data.clientId),
          });
        }
      })
    );

    cleanups.push(
      window.api.on('sync:error', (payload: unknown) => {
        const data = payload as { message: string };
        setError(data.message);
        setLoading(false);
      })
    );

    return () => cleanups.forEach((fn) => fn());
  }, [setRoom]);

  // Sync view with room state
  useEffect(() => {
    setView(room ? 'connected' : 'idle');
  }, [room]);

  const handleCreate = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      await window.api.createRoom();
      // Response comes via IPC event above
    } catch {
      setError('Failed to create room');
      setLoading(false);
    }
  }, []);

  const handleJoin = useCallback(async () => {
    const code = joinCode.trim().toUpperCase();
    if (!code || code.length < 4) {
      setError('Enter a valid room code');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await window.api.joinRoom(code);
      // Response comes via IPC event above
    } catch {
      setError('Failed to join room');
      setLoading(false);
    }
  }, [joinCode]);

  const handleLeave = useCallback(async () => {
    try {
      await window.api.leaveRoom();
      setRoom(null);
      setView('idle');
      setJoinCode('');
    } catch {
      setError('Failed to leave room');
    }
  }, [setRoom]);

  const handleCopyCode = useCallback(() => {
    if (room?.code) {
      navigator.clipboard.writeText(room.code).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      });
    }
  }, [room]);

  const isOverlay = variant === 'overlay';

  // ─── Overlay variant (compact widget) ────────────────────────────────
  if (isOverlay) {
    return <OverlayRoomWidget room={room} syncStatus={syncStatus} onLeave={handleLeave} />;
  }

  // ─── Settings variant (full panel) ───────────────────────────────────
  return (
    <div className="space-y-4">
      {/* Status bar */}
      <div className="flex items-center gap-2">
        <div
          className="w-2 h-2 rounded-full"
          style={{
            backgroundColor:
              syncStatus === 'connected' ? '#4CAF50' : syncStatus === 'error' ? '#F44336' : '#757575',
          }}
        />
        <span className="text-xs text-gray-400">
          Server: {syncStatus === 'connected' ? 'Connected' : syncStatus === 'error' ? 'Error' : 'Disconnected'}
        </span>
      </div>

      {/* Error message */}
      {error && (
        <div className="px-3 py-2 rounded-md bg-red-500/10 border border-red-500/20 text-red-400 text-xs animate-fade-in">
          {error}
        </div>
      )}

      {view === 'idle' && (
        <IdleView
          syncStatus={syncStatus}
          loading={loading}
          joinCode={joinCode}
          onJoinCodeChange={setJoinCode}
          onCreate={handleCreate}
          onJoin={handleJoin}
        />
      )}

      {view === 'connected' && room && (
        <ConnectedView
          room={room}
          copied={copied}
          onCopyCode={handleCopyCode}
          onLeave={handleLeave}
        />
      )}
    </div>
  );
};

// ─── Idle View: Create or Join ──────────────────────────────────────────

interface IdleViewProps {
  syncStatus: string;
  loading: boolean;
  joinCode: string;
  onJoinCodeChange: (v: string) => void;
  onCreate: () => void;
  onJoin: () => void;
}

const IdleView: React.FC<IdleViewProps> = ({
  syncStatus,
  loading,
  joinCode,
  onJoinCodeChange,
  onCreate,
  onJoin,
}) => (
  <div className="space-y-4 animate-fade-in">
    {/* Create Room */}
    <div className="space-y-2">
      <button
        onClick={onCreate}
        disabled={loading || syncStatus !== 'connected'}
        className="w-full px-4 py-2.5 rounded-lg text-sm font-medium
                   transition-all duration-200
                   disabled:opacity-40 disabled:cursor-not-allowed"
        style={{
          background: 'linear-gradient(135deg, #4FC3F7 0%, #29B6F6 100%)',
          color: '#0a0e14',
        }}
      >
        {loading ? (
          <span className="flex items-center justify-center gap-2">
            <Spinner /> Creating...
          </span>
        ) : (
          'Create Room'
        )}
      </button>
      <p className="text-xs text-gray-600 text-center">
        Create a room and share the code with your team
      </p>
    </div>

    {/* Divider */}
    <div className="flex items-center gap-3">
      <div className="flex-1 h-px bg-white/[0.06]" />
      <span className="text-xs text-gray-600">or</span>
      <div className="flex-1 h-px bg-white/[0.06]" />
    </div>

    {/* Join Room */}
    <div className="space-y-2">
      <div className="flex gap-2">
        <input
          type="text"
          value={joinCode}
          onChange={(e) => onJoinCodeChange(e.target.value.toUpperCase())}
          onKeyDown={(e) => e.key === 'Enter' && onJoin()}
          placeholder="ROOM CODE"
          maxLength={8}
          className="flex-1 px-3 py-2 rounded-lg text-sm font-mono tracking-widest text-center
                     bg-white/[0.05] border border-white/[0.1] text-gray-200
                     placeholder-gray-600 outline-none focus:border-cyan-500/50
                     uppercase transition-colors duration-150"
        />
        <button
          onClick={onJoin}
          disabled={loading || syncStatus !== 'connected' || !joinCode.trim()}
          className="px-4 py-2 rounded-lg text-sm font-medium
                     bg-white/[0.08] border border-white/[0.1] text-gray-300
                     hover:bg-white/[0.12] hover:text-white
                     disabled:opacity-40 disabled:cursor-not-allowed
                     transition-all duration-150"
        >
          {loading ? <Spinner /> : 'Join'}
        </button>
      </div>
      <p className="text-xs text-gray-600 text-center">
        Enter the code shared by your team leader
      </p>
    </div>
  </div>
);

// ─── Connected View: Room Info ──────────────────────────────────────────

interface ConnectedViewProps {
  room: Room;
  copied: boolean;
  onCopyCode: () => void;
  onLeave: () => void;
}

const ConnectedView: React.FC<ConnectedViewProps> = ({ room, copied, onCopyCode, onLeave }) => (
  <div className="space-y-4 animate-fade-in">
    {/* Room code display */}
    <div className="p-4 rounded-lg bg-white/[0.03] border border-white/[0.06]">
      <div className="flex items-center justify-between mb-3">
        <span className="text-xs text-gray-500 uppercase tracking-wider">Room Code</span>
        <button
          onClick={onCopyCode}
          className="text-xs text-cyan-400 hover:text-cyan-300 transition-colors duration-150"
        >
          {copied ? 'Copied!' : 'Copy'}
        </button>
      </div>
      <button
        onClick={onCopyCode}
        className="w-full text-center text-2xl font-mono font-bold tracking-[0.3em] text-white
                   py-2 rounded-md hover:bg-white/[0.03] transition-colors duration-150"
      >
        {room.code}
      </button>
    </div>

    {/* Members list */}
    <div>
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs text-gray-500 uppercase tracking-wider">
          Members ({room.members.length})
        </span>
      </div>
      <div className="space-y-1">
        {room.members.map((member) => (
          <MemberRow key={member.clientId} member={member} />
        ))}
      </div>
    </div>

    {/* Leave button */}
    <button
      onClick={onLeave}
      className="w-full px-4 py-2 rounded-lg text-sm font-medium
                 bg-white/[0.05] border border-white/[0.08] text-gray-400
                 hover:bg-red-500/10 hover:border-red-500/20 hover:text-red-400
                 transition-all duration-200"
    >
      Leave Room
    </button>
  </div>
);

// ─── Member Row ─────────────────────────────────────────────────────────

const MemberRow: React.FC<{ member: RoomMember }> = ({ member }) => (
  <div className="flex items-center gap-2 px-3 py-2 rounded-md bg-white/[0.02] border border-white/[0.04]">
    <div className="w-2 h-2 rounded-full bg-green-500 flex-shrink-0" />
    <span className="text-sm text-gray-300 truncate">{member.playerName || 'Unknown'}</span>
  </div>
);

// ─── Overlay Compact Widget ──────────────────────────────────────────────

interface OverlayWidgetProps {
  room: Room | null;
  syncStatus: string;
  onLeave: () => void;
}

const OverlayRoomWidget: React.FC<OverlayWidgetProps> = ({ room, syncStatus, onLeave }) => {
  if (!room) {
    return (
      <div
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full"
        style={{
          background: 'rgba(0, 0, 0, 0.5)',
          backdropFilter: 'blur(8px)',
          fontSize: 10,
        }}
      >
        <div
          className="w-1.5 h-1.5 rounded-full"
          style={{
            backgroundColor:
              syncStatus === 'connected' ? '#4CAF50' : syncStatus === 'error' ? '#F44336' : '#757575',
          }}
        />
        <span className="text-gray-400">No room</span>
      </div>
    );
  }

  return (
    <div
      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg"
      style={{
        background: 'rgba(0, 0, 0, 0.5)',
        backdropFilter: 'blur(8px)',
      }}
    >
      <div className="w-1.5 h-1.5 rounded-full bg-green-500" />
      <span className="text-white font-mono text-xs tracking-wider">{room.code}</span>
      <span className="text-gray-500 text-xs">({room.members.length})</span>
    </div>
  );
};

// ─── Spinner ────────────────────────────────────────────────────────────

const Spinner: React.FC = () => (
  <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none">
    <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" opacity="0.25" />
    <path
      d="M12 2a10 10 0 0 1 10 10"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    />
  </svg>
);

export default RoomPanel;
