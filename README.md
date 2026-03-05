# 🏰 Albion Dungeon HUD

Team overlay assistant for Albion Online dungeon clearing. Tracks and synchronizes ability cooldowns across team members in real-time.

## Overview

Albion Dungeon HUD is a desktop overlay that sits on top of Albion Online and displays your teammates' ability cooldowns. It helps dungeon groups coordinate by making everyone's ability timings visible.

**Key Features:**
- Real-time cooldown tracking via Photon packet sniffing
- Manual hotkey fallback for cooldown input
- Room-based team synchronization (create room → share code → teammates join)
- Fully customizable overlay (position, opacity, color, scale, compact mode)
- Circular cooldown indicators with countdown timers
- Audio/visual alerts when key abilities come off cooldown

## Architecture

```
albion-dungeon-hud/
├── packages/
│   ├── overlay/          # Electron + React desktop overlay
│   │   ├── src/
│   │   │   ├── main/            # Electron main process
│   │   │   │   ├── index.ts           # App entry, window management, IPC
│   │   │   │   ├── sniffer-bridge.ts  # C# sniffer child process bridge
│   │   │   │   ├── ws-sync.ts         # WebSocket sync client
│   │   │   │   └── settings-manager.ts
│   │   │   ├── preload/         # Electron context bridge
│   │   │   └── renderer/        # React UI
│   │   │       ├── components/
│   │   │       │   ├── hud/           # CooldownRing, TeammateBar
│   │   │       │   ├── overlay/       # OverlayContainer
│   │   │       │   ├── settings/      # Settings panels
│   │   │       │   └── friends/       # Room/friend management
│   │   │       ├── store/             # Zustand state management
│   │   │       ├── hooks/
│   │   │       ├── types/
│   │   │       └── styles/
│   │   └── assets/
│   │       ├── data/abilities.json    # Ability cooldown database
│   │       └── icons/
│   │
│   ├── server/           # Node.js backend
│   │   ├── src/
│   │   │   ├── api/routes/      # REST endpoints (auth, rooms)
│   │   │   ├── ws/              # WebSocket hub (room-manager, handler)
│   │   │   └── index.ts         # Server entry
│   │   └── prisma/schema.prisma # Database schema
│   │
│   └── sniffer/          # C# Photon packet sniffer
│       └── src/Program.cs
│
├── docs/
├── scripts/
└── package.json          # Workspace root
```

## Tech Stack

| Layer | Technology | Purpose |
|-------|-----------|---------|
| Desktop App | Electron 31 | Transparent overlay window, system tray, hotkeys |
| UI | React 18 + TypeScript | Component-based overlay interface |
| State | Zustand | Lightweight cooldown state management |
| Styling | Tailwind CSS | Utility-first CSS for overlay widgets |
| Network Sniffer | C# .NET 8 | Photon packet capture and parsing |
| Backend | Node.js + Express | REST API + WebSocket relay server |
| WebSocket | ws (Node.js) | Real-time cooldown synchronization |
| Database | PostgreSQL + Prisma | User accounts, settings, friends |
| Cache | Redis | Real-time state, sessions |

## Data Flow

1. **Packet Capture**: C# sniffer captures Albion Online's Photon UDP packets
2. **Event Extraction**: Sniffer parses ability usage operations and outputs NDJSON
3. **Bridge**: Electron reads sniffer stdout and routes events to renderer + sync
4. **Local Display**: React UI updates cooldown rings in real-time
5. **Sync**: Events are relayed to teammates via WebSocket server
6. **Remote Display**: Teammate cooldowns render alongside local player's

## Getting Started

### Prerequisites

- Node.js 20+
- .NET 8 SDK (for sniffer)
- PostgreSQL (for server)
- Npcap/WinPcap (for packet capture on Windows)

### Development

```bash
# Install dependencies
npm install

# Start server (dev mode)
npm run dev:server

# Start overlay (dev mode)  
npm run dev:overlay

# Or both together
npm run dev
```

### Building

```bash
# Build the sniffer (Windows)
cd packages/sniffer
dotnet publish -c Release -r win-x64 --self-contained

# Build the overlay (creates installer)
npm run build:overlay
npm run package --workspace=packages/overlay
```

## Hotkeys

| Key | Action |
|-----|--------|
| `Alt+H` | Toggle overlay visibility |
| `Alt+L` | Toggle edit mode (drag widgets) |
| `Alt+S` | Open settings window |
| `Q/W/E/R/F` | Manual cooldown trigger (configurable) |

## Roadmap

- [x] Project structure & architecture
- [ ] Core overlay window with transparency
- [ ] Cooldown ring component
- [ ] C# sniffer with Photon parsing
- [ ] WebSocket room-based sync
- [ ] Settings UI
- [ ] Build profiles & ability database
- [ ] Dungeon timer & boss respawn tracker
- [ ] Team ping system
- [ ] Session history & statistics

## License

MIT
