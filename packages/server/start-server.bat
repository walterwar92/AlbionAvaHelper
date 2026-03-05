@echo off
echo ═══════════════════════════════════════════════
echo   Albion Dungeon HUD Server — Local Start
echo ═══════════════════════════════════════════════
echo.

cd /d "%~dp0"

echo Installing dependencies...
call npm install

echo.
echo Starting server...
echo.
call npm start
