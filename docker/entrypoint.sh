#!/bin/sh
set -e

echo "[entrypoint] waiting for database…"
cd /app/apps/server
# Retry prisma db push a few times (Postgres may still be starting)
i=0
until pnpm exec prisma db push --skip-generate; do
  i=$((i + 1))
  if [ "$i" -ge 30 ]; then
    echo "[entrypoint] database not ready"
    exit 1
  fi
  echo "[entrypoint] retry db push ($i)…"
  sleep 2
done

cd /app
echo "[entrypoint] starting API + UI on ${HOST:-0.0.0.0}:${PORT:-4000}"
exec node apps/server/dist/index.js
