@echo off
setlocal

set REDIS_HOST=127.0.0.1
set REDIS_PORT=6379
rem set REDIS_PASSWORD=your_password_if_enabled

set OPENCLAW_SESSIONS_DIR=%USERPROFILE%\.openclaw\agents\main\sessions
set OPENCLAW_MEMORY_DIR=%USERPROFILE%\.openclaw\workspace\memory
set SYNC_STATE_PATH=%~dp0..\redis-sync\sync-state.json
set SYNC_POLL_MS=5000
set SYNC_ALLOWED_ROLES=user,assistant
set SYNC_MAX_MESSAGE_CHARS=12000

node "%~dp0..\redis-sync\openclaw-redis-sync.js" --watch
