#!/usr/bin/env bash
# ==============================================================================
# StockPulse PostgreSQL Backup Script (Linux / macOS / Git Bash)
# ==============================================================================
# Reads DATABASE_URL from the environment (or ../../.env / ../.env) and writes
# a timestamped plain-SQL dump into server/backups/ (override with BACKUP_DIR).
#
# Usage:
#   ./server/scripts/backup.sh
#   BACKUP_DIR=/var/backups/stockpulse ./server/scripts/backup.sh
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="$(cd "$SERVER_DIR/.." && pwd)"

# Load .env if DATABASE_URL is not already set
if [[ -z "${DATABASE_URL:-}" ]]; then
  for env_file in "$SERVER_DIR/.env" "$ROOT_DIR/.env"; do
    if [[ -f "$env_file" ]]; then
      set -a
      # shellcheck disable=SC1090
      source "$env_file"
      set +a
    fi
    if [[ -n "${DATABASE_URL:-}" ]]; then
      break
    fi
  done
fi

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "Error: DATABASE_URL is not set in the environment or .env file." >&2
  exit 1
fi

if ! command -v pg_dump >/dev/null 2>&1; then
  echo "Error: pg_dump is not installed or not in PATH." >&2
  exit 1
fi

BACKUP_DIR="${BACKUP_DIR:-$SERVER_DIR/backups}"
mkdir -p "$BACKUP_DIR"

TIMESTAMP="$(date +"%Y%m%d-%H%M%S")"
OUT_FILE="$BACKUP_DIR/stockpulse-backup-${TIMESTAMP}.sql"

echo "Starting StockPulse database backup..."
pg_dump "$DATABASE_URL" --no-owner --no-acl -f "$OUT_FILE"
echo "Backup written successfully: $OUT_FILE"
