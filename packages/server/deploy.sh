#!/bin/bash
# ─── Deployment script for Albion Dungeon HUD Server ──────────────────
# Target: 185.103.102.157
#
# Usage:
#   1. SSH into your server:  ssh root@185.103.102.157
#   2. Clone the repo (or copy files)
#   3. Run this script:       bash deploy.sh
#
# Prerequisites:
#   - Node.js >= 20 installed
#   - npm installed
# ──────────────────────────────────────────────────────────────────────

set -e

echo "═══════════════════════════════════════════════"
echo "  Albion Dungeon HUD Server — Deploy"
echo "═══════════════════════════════════════════════"

# Navigate to server package
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo ""
echo "→ Installing dependencies..."
npm install --production

echo ""
echo "→ Creating .env if not exists..."
if [ ! -f .env ]; then
  cat > .env << 'EOF'
PORT=3001
NODE_ENV=production
JWT_SECRET="$(openssl rand -hex 32)"
EOF
  echo "  .env created with random JWT secret"
else
  echo "  .env already exists, skipping"
fi

echo ""
echo "→ Checking if pm2 is installed..."
if ! command -v pm2 &> /dev/null; then
  echo "  Installing pm2 globally..."
  npm install -g pm2
fi

echo ""
echo "→ Starting/restarting server with pm2..."
pm2 delete albion-hud-server 2>/dev/null || true
pm2 start npm --name "albion-hud-server" -- start
pm2 save

echo ""
echo "→ Setting up pm2 startup (auto-start on reboot)..."
pm2 startup 2>/dev/null || true

echo ""
echo "═══════════════════════════════════════════════"
echo "  ✅ Server deployed!"
echo ""
echo "  Health check: curl http://185.103.102.157:3001/health"
echo "  WebSocket:    ws://185.103.102.157:3001/ws"
echo "  REST API:     http://185.103.102.157:3001/api"
echo ""
echo "  Logs: pm2 logs albion-hud-server"
echo "  Stop: pm2 stop albion-hud-server"
echo "═══════════════════════════════════════════════"
